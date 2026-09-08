import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  db,
  deliverySourceFilesTable,
  publicEntitiesTable,
  recordsRequestCountersTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  type RecordsRequest,
} from "@workspace/db";
import { enqueueJob } from "../jobs/queue";
import { createReviewItem } from "./review-items";
import { ObjectStorageService } from "./objectStorage";

export const STAGE_TWO_ATTACHMENT_CONTENT_TYPE = "text/csv";
export const STAGE_TWO_REVIEW_TYPE = "stage-two-authorization";
export const STAGE_TWO_CREATE_JOB_TYPE = "stage-two.records.create";
const GMAIL_PREPARATION_JOB_TYPE = "stage-one.gmail.prepare";
function validRecipient(value: string | null | undefined): value is string {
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
  if (!origin?.authorizedAt || !origin.stageTwoAuthorizedAt) {
    await createReviewItem({
      reviewType: STAGE_TWO_REVIEW_TYPE,
      idempotencyKey: `${proposal.recordsRequestId}:${proposal.sourceFileSha256}:authorization`,
      relatedRecordType: "records_request",
      relatedRecordId: proposal.recordsRequestId,
      summary: "Vendor List imported, but Stage 2 lacks automatic-start authorization.",
      proposedData: { sourceFileId: proposal.sourceFileId, sourceSha256: proposal.sourceFileSha256 },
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
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${proposal.recordsRequestId}:${proposal.sourceFileSha256}`}, 1515))`);
    const [existing] = await tx.select().from(recordsRequestsTable).where(and(
      eq(recordsRequestsTable.originatingStageOneRequestId, proposal.recordsRequestId),
      eq(recordsRequestsTable.vendorListSourceSha256, proposal.sourceFileSha256),
      eq(recordsRequestsTable.stage, "Stage 2"),
    ));
    if (existing) return existing;
    const [entity] = await tx.select().from(publicEntitiesTable)
      .where(eq(publicEntitiesTable.id, origin.publicEntityId));
    if (!validRecipient(entity?.publicRecordsEmail)) {
      await createReviewItem({
        reviewType: STAGE_TWO_REVIEW_TYPE,
        idempotencyKey: `${proposal.recordsRequestId}:${proposal.sourceFileSha256}:recipient`,
        relatedRecordType: "records_request",
        relatedRecordId: proposal.recordsRequestId,
        summary: "Vendor List imported, but Stage 2 has no records-contact email.",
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