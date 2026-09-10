import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  db,
  deliverySourceFilesTable,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestCountersTable,
  recordsRequestsTable,
  reviewItemsTable,
  returnedBusinessRecordsTable,
  type RecordsRequest,
} from "@workspace/db";
import { enqueueJob } from "../jobs/queue";
import { createReviewItem } from "./review-items";
import { ObjectStorageService } from "./objectStorage";
import { lockExistingRequestLifecycle } from "./request-lifecycle-lock";

export const STAGE_TWO_ATTACHMENT_CONTENT_TYPE = "text/csv";
export const STAGE_TWO_REVIEW_TYPE = "stage-two-authorization";
export const STAGE_TWO_CREATE_JOB_TYPE = "stage-two.records.create";
const GMAIL_PREPARATION_JOB_TYPE = "stage-one.gmail.prepare";
export function validStageTwoRecipient(value: string | null | undefined): value is string {
  return Boolean(value && value.length <= 320 && !/[\r\n]/.test(value) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
}

const storage = new ObjectStorageService();
export const stageTwoDependencies = {
  store: (bytes: Buffer, objectId: string) =>
    storage.storeImmutableSourceFileBytesAtId({
      bytes,
      objectId,
      contentType: STAGE_TWO_ATTACHMENT_CONTENT_TYPE,
    }),
  read: async (path: string, generation: string) => {
    const verified = await storage.verifyObjectEntity(path, generation);
    if (!verified.exists) throw new Error("Stage 2 outbound attachment is missing or changed.");
    const file = await storage.getObjectEntityFile(path);
    const [bytes] = await file.download();
    return bytes;
  },
};

function csvCell(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

export function buildStageTwoCsv(rows: Array<{ vendorName: string; vendorNumber: string }>) {
  return Buffer.from(
    ["vendorName,vendorNumber", ...rows.map((row) =>
      `${csvCell(row.vendorName)},${csvCell(row.vendorNumber)}`
    )].join("\r\n") + "\r\n",
    "utf8",
  );
}

export function buildStageTwoRequestText(custodian: string) {
  return `Hello,

Please provide electronic copies of all existing certificates of insurance, including ACORD 25 or equivalent certificates, held by ${custodian} for the vendors/payees on the attached list.

Where multiple certificates are held for a listed vendor/payee, please provide all certificates. No explanation is needed for any listed vendor/payee for whom no certificate is held.

Thank you for your time.`;
}

type Proposal = {
  recordsRequestId: string;
  publicEntityId: string;
  sourceFileId: string;
  sourceFileSha256: string;
  rows: Array<{ vendorName: string; vendorNumber: string }>;
};

/** Called only after the complete approved import has been validated. */
export async function enqueueStageTwoCreation(proposal: Proposal, executor: Pick<typeof db, "insert" | "select"> = db) {
  return enqueueJob({
    jobType: STAGE_TWO_CREATE_JOB_TYPE,
    idempotencyKey: `${proposal.recordsRequestId}:${proposal.sourceFileSha256}`,
    relatedRecordType: "records_request",
    relatedRecordId: proposal.recordsRequestId,
    payload: { recordsRequestId: proposal.recordsRequestId, sourceFileId: proposal.sourceFileId, sourceSha256: proposal.sourceFileSha256 },
    maxAttempts: 10,
  }, executor);
}

/** Worker-only: reloads authoritative imported rows; caller payload is identity only. */
export async function createStageTwoForApprovedVendorList(proposal: Proposal) {
  const rows = await db.select({
    vendorName: returnedBusinessRecordsTable.businessName,
    vendorNumber: returnedBusinessRecordsTable.vendorNumber,
  }).from(returnedBusinessRecordsTable)
    .innerJoin(deliverySourceFilesTable, eq(returnedBusinessRecordsTable.sourceFileId, deliverySourceFilesTable.id))
    .where(and(
      eq(returnedBusinessRecordsTable.recordsRequestId, proposal.recordsRequestId),
      eq(returnedBusinessRecordsTable.sourceFileId, proposal.sourceFileId),
      eq(deliverySourceFilesTable.sha256, proposal.sourceFileSha256),
    ))
    .orderBy(returnedBusinessRecordsTable.sourceLocation);
  if (!rows.length) throw new Error("Approved vendor-list rows are unavailable for Stage 2.");
  const [origin] = await db.select({
    id: recordsRequestsTable.id,
    state: recordsRequestsTable.state,
    publicEntityId: recordsRequestsTable.publicEntityId,
    authorizedAt: recordsRequestsTable.stageOneAutomationStartedAt,
    stageTwoAuthorizedAt: recordsRequestsTable.stageTwoAutomationAuthorizedAt,
  }).from(recordsRequestsTable).where(eq(recordsRequestsTable.id, proposal.recordsRequestId));
  if (!origin?.stageTwoAuthorizedAt) {
    await createReviewItem({
      reviewType: STAGE_TWO_REVIEW_TYPE,
      idempotencyKey: `${proposal.recordsRequestId}:${proposal.sourceFileSha256}:authorization`,
      relatedRecordType: "records_request",
      relatedRecordId: proposal.recordsRequestId,
      summary: "Vendor List imported, but Stage 2 lacks automatic-start authorization.",
      proposedData: {
        blocker: "authorization",
        recordsRequestId: proposal.recordsRequestId,
        sourceFileId: proposal.sourceFileId,
        sourceSha256: proposal.sourceFileSha256,
      },
    });
    return null;
  }
  const bytes = buildStageTwoCsv(rows.map((row) => ({
    vendorName: row.vendorName,
    vendorNumber: row.vendorNumber ?? "",
  })));
  const hash = createHash("sha256").update(bytes).digest("hex");
  const filename = `vendor-payee-list-${proposal.recordsRequestId}.csv`;
  const stored = await stageTwoDependencies.store(bytes, hash);
  return db.transaction(async (tx) => {
    // Request creation takes an FK key-share lock on its Custodian. Acquire it
    // before the parent lifecycle lock so Custodian deletion and this producer
    // always use the same custodian-before-request ordering.
    const [lifecycleEntity] = await tx.select({ id: publicEntitiesTable.id })
      .from(publicEntitiesTable)
      .where(eq(publicEntitiesTable.id, origin.publicEntityId))
      .for("key share");
    if (!lifecycleEntity) return null;
    if (!(await lockExistingRequestLifecycle(tx, proposal.recordsRequestId))) {
      return null;
    }
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${proposal.recordsRequestId}:${proposal.sourceFileSha256}`}, 1515))`);
    const [producer] = await tx.select({
      payload: processingJobsTable.payload,
    }).from(processingJobsTable).where(and(
      eq(processingJobsTable.jobType, STAGE_TWO_CREATE_JOB_TYPE),
      eq(
        processingJobsTable.idempotencyKey,
        `${proposal.recordsRequestId}:${proposal.sourceFileSha256}`,
      ),
    )).limit(1);
    if (producer?.payload.deletedStageTwoSource === true) return null;
    const [existing] = await tx.select().from(recordsRequestsTable).where(and(
      eq(recordsRequestsTable.originatingStageOneRequestId, proposal.recordsRequestId),
      eq(recordsRequestsTable.vendorListSourceSha256, proposal.sourceFileSha256),
      eq(recordsRequestsTable.stage, "Stage 2"),
    ));
    if (existing) return existing;
    const [entity] = await tx.select().from(publicEntitiesTable)
      .where(eq(publicEntitiesTable.id, origin.publicEntityId));
    if (!validStageTwoRecipient(entity?.publicRecordsEmail)) {
      await createReviewItem({
        reviewType: STAGE_TWO_REVIEW_TYPE,
        idempotencyKey: `${proposal.recordsRequestId}:${proposal.sourceFileSha256}:recipient`,
        relatedRecordType: "records_request",
        relatedRecordId: proposal.recordsRequestId,
        summary: "Vendor List imported, but Stage 2 has no records-contact email.",
        proposedData: {
          blocker: "recipient",
          recordsRequestId: proposal.recordsRequestId,
          sourceFileId: proposal.sourceFileId,
          sourceSha256: proposal.sourceFileSha256,
        },
      }, tx);
      return null;
    }
    const [counter] = await tx.insert(recordsRequestCountersTable)
      .values({ state: origin.state, lastNumber: 1 })
      .onConflictDoUpdate({
        target: recordsRequestCountersTable.state,
        set: { lastNumber: sql`${recordsRequestCountersTable.lastNumber} + 1` },
      }).returning();
    const id = `${origin.state}-PRR-${String(counter!.lastNumber).padStart(6, "0")}`;
    const [created] = await tx.insert(recordsRequestsTable).values({
      id,
      publicEntityId: origin.publicEntityId,
      state: origin.state,
      sequenceNumber: counter!.lastNumber,
      shortTitle: "Certificates of insurance",
      stage: "Stage 2",
      status: "Draft",
      requestText: buildStageTwoRequestText(entity.officialName),
      recipientEmail: entity.publicRecordsEmail,
      nextAction: "Prepare automatic Gmail draft",
       stageOneAutomationStartedAt: origin.authorizedAt,
      stageTwoAutomationAuthorizedAt: origin.stageTwoAuthorizedAt,
      originatingStageOneRequestId: origin.id,
      vendorListSourceFileId: proposal.sourceFileId,
      vendorListSourceSha256: proposal.sourceFileSha256,
      outboundAttachmentPath: stored.objectPath,
      outboundAttachmentSha256: hash,
      outboundAttachmentGeneration: stored.storageGeneration,
      outboundAttachmentSizeBytes: bytes.byteLength,
      outboundAttachmentName: filename,
      outboundAttachmentContentType: STAGE_TWO_ATTACHMENT_CONTENT_TYPE,
    }).returning();
    await enqueueJob({
      jobType: GMAIL_PREPARATION_JOB_TYPE,
      idempotencyKey: created!.id,
      relatedRecordType: "records_request",
      relatedRecordId: created!.id,
      payload: { requestId: created!.id },
      maxAttempts: 10,
    }, tx);
    return created!;
  });
}

type StageTwoRecoveryResult =
  | { review: typeof reviewItemsTable.$inferSelect; reason?: undefined; status?: undefined }
  | { review: typeof reviewItemsTable.$inferSelect; reason: string; status: 409 | 422 }
  | { review: undefined; reason: string; status: 404 };

function stageTwoJobKey(review: typeof reviewItemsTable.$inferSelect) {
  return review.idempotencyKey.replace(/:(authorization|recipient)$/, "");
}

/**
 * Resolves one Stage 2 blocker and, only when creation is still needed, resets
 * the original creation job.  The review row lock makes retries idempotent.
 */
export async function recoverStageTwoReview(reviewId: string): Promise<StageTwoRecoveryResult> {
  return db.transaction(async (tx) => {
    const [candidateReview] = await tx.select({
      relatedRecordId: reviewItemsTable.relatedRecordId,
      relatedRecordType: reviewItemsTable.relatedRecordType,
    }).from(reviewItemsTable).where(eq(reviewItemsTable.id, reviewId));
    if (!candidateReview) {
      return { review: undefined, reason: "Review item not found.", status: 404 };
    }
    if (
      candidateReview.relatedRecordType === "records_request" &&
      candidateReview.relatedRecordId &&
      !(await lockExistingRequestLifecycle(tx, candidateReview.relatedRecordId))
    ) {
      return { review: undefined, reason: "The linked Request was deleted.", status: 404 };
    }
    const [review] = await tx.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, reviewId))
      .for("update", { of: reviewItemsTable });
    if (!review) return { review: undefined, reason: "Review item not found.", status: 404 };
    if (review.reviewType !== STAGE_TWO_REVIEW_TYPE) {
      return { review, reason: "Review item is not a Stage 2 blocker.", status: 409 };
    }
    if (review.status === "Resolved") return { review };
    if (review.status !== "Open") {
      return { review, reason: "Only an Open Stage 2 blocker can be recovered.", status: 409 };
    }
    if (!review.relatedRecordId || review.relatedRecordType !== "records_request") {
      await tx.update(reviewItemsTable).set({
        status: "Open",
        resolutionNotes: "Stage 2 blocker has no linked records request.",
      }).where(eq(reviewItemsTable.id, review.id));
      return { review: { ...review, resolutionNotes: "Stage 2 blocker has no linked records request." }, reason: "Stage 2 blocker has no linked records request.", status: 409 };
    }

    // New reviews carry this identity.  Older reviews deterministically derive
    // it from their original idempotency suffix and the original job key.
    const [jobByKey] = await tx.select().from(processingJobsTable).where(and(
      eq(processingJobsTable.jobType, STAGE_TWO_CREATE_JOB_TYPE),
      eq(processingJobsTable.idempotencyKey, stageTwoJobKey(review)),
    ));
    if (!jobByKey) {
      const reason = "The original Stage 2 creation job is unavailable.";
      await tx.update(reviewItemsTable).set({ status: "Open", resolutionNotes: reason })
        .where(eq(reviewItemsTable.id, review.id));
      return { review: { ...review, resolutionNotes: reason }, reason, status: 409 };
    }
    const [job] = await tx.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, jobByKey.id))
      .for("update", { of: processingJobsTable });
    const requestId = job?.payload.recordsRequestId;
    const sourceFileId = job?.payload.sourceFileId;
    const sourceSha256 = job?.payload.sourceSha256;
    if (!job || job.relatedRecordType !== "records_request" ||
      job.relatedRecordId !== review.relatedRecordId ||
      requestId !== review.relatedRecordId ||
      typeof sourceFileId !== "string" || !sourceFileId ||
      typeof sourceSha256 !== "string" || !sourceSha256) {
      const reason = "The original Stage 2 creation job has invalid source identity.";
      await tx.update(reviewItemsTable).set({ status: "Open", resolutionNotes: reason })
        .where(eq(reviewItemsTable.id, review.id));
      return { review: { ...review, resolutionNotes: reason }, reason, status: 409 };
    }
    const data = review.proposedData;
    if (data && (
      (typeof data.sourceFileId === "string" && data.sourceFileId !== sourceFileId) ||
      (typeof data.sourceSha256 === "string" && data.sourceSha256 !== sourceSha256) ||
      (typeof data.recordsRequestId === "string" && data.recordsRequestId !== requestId)
    )) {
      const reason = "Stage 2 blocker source identity no longer matches its creation job.";
      await tx.update(reviewItemsTable).set({ status: "Open", resolutionNotes: reason })
        .where(eq(reviewItemsTable.id, review.id));
      return { review: { ...review, resolutionNotes: reason }, reason, status: 409 };
    }
    if (
      job.status === "Running" &&
      (!job.claimExpiresAt || job.claimExpiresAt.getTime() > Date.now())
    ) {
      const reason = "Stage 2 creation is currently running. Wait for its worker lease to finish, then try again.";
      await tx.update(reviewItemsTable).set({ status: "Open", resolutionNotes: reason })
        .where(eq(reviewItemsTable.id, review.id));
      return { review: { ...review, resolutionNotes: reason }, reason, status: 409 };
    }
    const imported = await tx.select({ id: returnedBusinessRecordsTable.id })
      .from(returnedBusinessRecordsTable)
      .innerJoin(deliverySourceFilesTable,
        eq(returnedBusinessRecordsTable.sourceFileId, deliverySourceFilesTable.id))
      .where(and(
        eq(returnedBusinessRecordsTable.recordsRequestId, requestId),
        eq(returnedBusinessRecordsTable.sourceFileId, sourceFileId),
        eq(deliverySourceFilesTable.sha256, sourceSha256),
      )).limit(1);
    if (!imported.length) {
      const reason = "Approved Stage 2 vendor-list source is unavailable.";
      await tx.update(reviewItemsTable).set({ status: "Open", resolutionNotes: reason })
        .where(eq(reviewItemsTable.id, review.id));
      return { review: { ...review, resolutionNotes: reason }, reason, status: 409 };
    }
    const [origin] = await tx.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, requestId))
      .for("update", { of: recordsRequestsTable });
    if (!origin) {
      const reason = "The linked Stage 1 records request is unavailable.";
      await tx.update(reviewItemsTable).set({ status: "Open", resolutionNotes: reason })
        .where(eq(reviewItemsTable.id, review.id));
      return { review: { ...review, resolutionNotes: reason }, reason, status: 409 };
    }
    const [existingStageTwo] = await tx.select({ id: recordsRequestsTable.id })
      .from(recordsRequestsTable).where(and(
        eq(recordsRequestsTable.originatingStageOneRequestId, requestId),
        eq(recordsRequestsTable.vendorListSourceSha256, sourceSha256),
        eq(recordsRequestsTable.stage, "Stage 2"),
      ));
    if (existingStageTwo) {
      const [resolved] = await tx.update(reviewItemsTable).set({
        status: "Resolved",
        resolutionNotes: "Stage 2 request already exists.",
        resolvedAt: new Date(),
      }).where(eq(reviewItemsTable.id, review.id)).returning();
      return { review: resolved! };
    }

    const blocker = data?.blocker;
    const authorizationBlocker = blocker === "authorization" ||
      review.idempotencyKey.endsWith(":authorization");
    if (authorizationBlocker) {
      await tx.update(recordsRequestsTable).set({
        stageTwoAutomationAuthorizedAt: new Date(),
      }).where(eq(recordsRequestsTable.id, origin.id));
    } else {
      if (!origin.stageTwoAutomationAuthorizedAt) {
        const reason = "Stage 2 automatic-start authorization is still required.";
        await tx.update(reviewItemsTable).set({ status: "Open", resolutionNotes: reason })
          .where(eq(reviewItemsTable.id, review.id));
        return { review: { ...review, resolutionNotes: reason }, reason, status: 422 };
      }
      const [entity] = await tx.select().from(publicEntitiesTable)
        .where(eq(publicEntitiesTable.id, origin.publicEntityId));
      if (!validStageTwoRecipient(entity?.publicRecordsEmail)) {
        const reason = "Custodian records-contact email is missing or invalid.";
        await tx.update(reviewItemsTable).set({ status: "Open", resolutionNotes: reason })
          .where(eq(reviewItemsTable.id, review.id));
        return { review: { ...review, resolutionNotes: reason }, reason, status: 422 };
      }
    }
    const [resolved] = await tx.update(reviewItemsTable).set({
      status: "Resolved",
      resolutionNotes: "Stage 2 recovery confirmed; original creation job requeued.",
      resolvedAt: new Date(),
    }).where(eq(reviewItemsTable.id, review.id)).returning();
    await tx.update(processingJobsTable).set({
      status: "Pending", runAt: new Date(), attemptCount: 0,
      claimedBy: null, claimedAt: null, claimExpiresAt: null,
      result: null, lastError: null, startedAt: null, completedAt: null,
    }).where(eq(processingJobsTable.id, job.id));
    return { review: resolved! };
  });
}

export async function processStageTwoCreateJob(job: { payload: Record<string, unknown> }) {
  const requestId = job.payload.recordsRequestId;
  const sourceFileId = job.payload.sourceFileId;
  const sourceSha256 = job.payload.sourceSha256;
  if (![requestId, sourceFileId, sourceSha256].every((value) => typeof value === "string" && value)) {
    throw new Error("Stage 2 creation job has incomplete identity.");
  }
  return createStageTwoForApprovedVendorList({
    recordsRequestId: requestId as string,
    sourceFileId: sourceFileId as string,
    sourceFileSha256: sourceSha256 as string,
    // Reloaded data supersedes this value; it is not trusted.
    publicEntityId: "",
    rows: [],
  });
}

export async function stageTwoGmailInput(request: RecordsRequest & { recipientEmail: string }) {
  if (
    !request.outboundAttachmentPath || !request.outboundAttachmentGeneration ||
    !request.outboundAttachmentSha256 || !request.outboundAttachmentName ||
    !request.outboundAttachmentContentType
  ) throw new Error("Stage 2 outbound attachment metadata is incomplete.");
  const bytes = await stageTwoDependencies.read(
    request.outboundAttachmentPath,
    request.outboundAttachmentGeneration,
  );
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== request.outboundAttachmentSha256 ||
      bytes.byteLength !== request.outboundAttachmentSizeBytes) {
    throw new Error("Stage 2 outbound attachment verification failed.");
  }
  return {
    to: request.recipientEmail,
    subject: `${request.id} — ${request.shortTitle}`,
    body: request.requestText,
    attachment: {
      filename: request.outboundAttachmentName,
      contentType: request.outboundAttachmentContentType,
      bytes,
    },
  };
}