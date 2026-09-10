import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  gmailAttachmentIntakeStagesTable,
  recordsRequestsTable,
  reviewItemsTable,
} from "@workspace/db";
import { pool } from "@workspace/db";
import {
  downloadGmailAttachment,
  getConnectedGmailAddress,
  getGmailMessage,
  isInboundEligible,
  type ParsedGmailMessage,
} from "./gmailReplies";
import {
  lockExistingRequestLifecycle,
  lockGmailMessageRequestLifecycle,
} from "./request-lifecycle-lock";
import { messageMatches, type GmailReplyRequestMatch } from "./gmail-reply-discovery";
import { findPublicRecordsGmailLabel } from "./gmail-reply-discovery";
import { ObjectStorageService } from "./objectStorage";
import {
  isSupportedSourceFile,
  isValidSourceFilename,
  MAX_SOURCE_FILE_BYTES,
} from "./sourceFilePolicy";
import { createReviewItem } from "./review-items";
import { enqueueAutomaticVendorListProcessing } from "./vendor-list-proposals";
import { enqueueCoiExtraction } from "./coi-extraction";

export const STAGE_ONE_GMAIL_INTAKE_JOB_TYPE = "stage-one-gmail-intake";
export const STAGE_ONE_GMAIL_INTAKE_PROBLEM_REVIEW_TYPE =
  "stage-one-gmail-intake-problem";

const storage = new ObjectStorageService();
export const gmailReplyImportDependencies = {
  getConnectedAddress: getConnectedGmailAddress,
  getMessage: getGmailMessage,
  downloadAttachment: downloadGmailAttachment,
  storeAttachment: (input: {
    bytes: Buffer;
    contentType: string;
    objectId: string;
  }) =>
    storage.storeImmutableSourceFileBytesAtId(input),
  deleteAttachment: (objectPath: string) =>
    storage.deleteObjectEntity(objectPath),
  findPublicRecordsLabel: findPublicRecordsGmailLabel,
  verifyAttachment: (objectPath: string, generation?: string | null) =>
    storage.verifyObjectEntity(objectPath, generation),
  afterAttachmentStored: undefined as
    | undefined
    | ((input: {
        messageId: string;
        attachmentId: string;
        objectPath: string;
      }) => Promise<void>),
  afterSourceFileInserted: undefined as
    | undefined
    | ((input: {
        messageId: string;
        attachmentId: string;
        sourceFileId: string;
      }) => Promise<void>),
};

export class GmailReplyImportCrashError extends Error {
  constructor() {
    super("Injected crash after Gmail object save.");
    this.name = "GmailReplyImportCrashError";
  }
}

export class GmailReplyImportError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = "GmailReplyImportError";
  }
}

export type ImportGmailReplyOptions = {
  messageId: string;
  recordsRequestId: string;
  processingJobId?: string;
  deliveryType?: string;
  shortSummary?: string;
  requireSingleExactMatch: boolean;
  confirmRequestSelection?: boolean;
};

async function requests(): Promise<GmailReplyRequestMatch[]> {
  return db
    .select({
      id: recordsRequestsTable.id,
      externalCaseNumber: recordsRequestsTable.externalCaseNumber,
      gmailThreadId: recordsRequestsTable.gmailThreadId,
      dateSent: recordsRequestsTable.dateSent,
    })
    .from(recordsRequestsTable);
}

function isObviousSignatureImage(
  attachment: ParsedGmailMessage["attachments"][number],
) {
  return (
    attachment.contentType.toLowerCase().startsWith("image/") &&
    /(?:^|[-_.\s])(signature|logo|image\d{2,}|spacer|facebook|twitter|linkedin)(?:[-_.\s]|$)/i
      .test(attachment.filename)
  );
}

function needsHumanReview(message: ParsedGmailMessage) {
  const text = `${message.subject ?? ""}\n${message.bodyText}\n${message.snippet}`;
  return /\b(question|clarif(?:y|ication)|fee|cost|payment|narrow(?:ing)?|subset|scope|agree|decision|approve|deny|denied|denial|no records?|extension|portal|log ?in|inaccessible|link|access)\b/i
    .test(text);
}

/**
 * Stage 2 exceptions are deliberately consolidated into one Review Queue item
 * per Gmail response.  A custodian can, for example, ask a fee question while
 * attaching an unsupported file; that is one operator decision, not two
 * independently actionable reviews.
 */
function stageTwoExceptionSummary(message: ParsedGmailMessage) {
  const text = `${message.subject ?? ""}\n${message.bodyText}\n${message.snippet}`;
  if (/\b(fee|cost|payment)\b/i.test(text)) {
    return "Review Stage 2 Gmail response: custodian requests a fee or payment";
  }
  if (/\b(question|clarif(?:y|ication)|approve|decision)\b/i.test(text)) {
    return "Review Stage 2 Gmail response: custodian has a question or needs a decision";
  }
  if (/\b(deny|denied|denial|no records?)\b/i.test(text)) {
    return "Review Stage 2 Gmail response: custodian denied the request or reports no records";
  }
  if (/\b(portal|log ?in|inaccessible|link|access)\b/i.test(text)) {
    return "Review Stage 2 Gmail response: files require portal or link access";
  }
  if (/\b(narrow(?:ing)?|subset|scope)\b/i.test(text)) {
    return "Review Stage 2 Gmail response: custodian asks to narrow the request";
  }
  return null;
}

function messageUrls(message: ParsedGmailMessage) {
  return [...new Set(
    `${message.bodyText}\n${message.snippet}`.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [],
  )].slice(0, 20);
}

async function addProblem(
  options: ImportGmailReplyOptions,
  message: ParsedGmailMessage,
  key: string,
  summary: string,
  attachment?: ParsedGmailMessage["attachments"][number],
) {
  return createReviewItem({
    reviewType: STAGE_ONE_GMAIL_INTAKE_PROBLEM_REVIEW_TYPE,
    idempotencyKey: `${message.id}:${options.recordsRequestId}:${key}`,
    processingJobId: options.processingJobId,
    relatedRecordType: "records_request",
    relatedRecordId: options.recordsRequestId,
    summary,
    proposedData: {
      requestId: options.recordsRequestId,
      senderEmail: message.senderEmail,
      subject: message.subject,
      receivedAt: message.receivedAt.toISOString(),
      preview: message.snippet,
      ...(attachment
        ? {
            attachmentStageId: `GIS-${createHash("sha256").update(`${message.id}\0${attachment.attachmentId}`).digest("hex").toUpperCase()}`,
            objectPath: `/objects/source-files/${createHash("sha256").update(`${message.id}\0${attachment.attachmentId}`).digest("hex")}`,
            attachmentName: attachment.filename,
            attachmentContentType: attachment.contentType,
            attachmentSizeBytes: attachment.sizeBytes,
          }
        : {}),
    },
  });
}

/**
 * Imports a Gmail reply idempotently. The Delivery is committed first and each
 * attachment is committed independently, so a retry resumes only missing files.
 */
async function importGmailReplyUnlocked(options: ImportGmailReplyOptions) {
  if (options.requireSingleExactMatch) {
    const [[priorDecision], [existingDelivery]] = await Promise.all([
      db
        .select({ status: reviewItemsTable.status })
        .from(reviewItemsTable)
        .where(
          and(
            eq(reviewItemsTable.reviewType, "stage-one-gmail-reply"),
            eq(reviewItemsTable.idempotencyKey, options.messageId),
          ),
        )
        .limit(1),
      db
        .select({ id: deliveriesTable.id })
        .from(deliveriesTable)
        .where(eq(deliveriesTable.gmailMessageId, options.messageId))
        .limit(1),
    ]);
    if (
      !existingDelivery &&
      priorDecision &&
      ["Resolved", "Rejected"].includes(priorDecision.status)
    ) {
      throw new GmailReplyImportError(
        "A prior review decision prevents automatic Gmail intake.",
        false,
      );
    }
  }
  const allRequests = await requests();
  const target = allRequests.find((request) => request.id === options.recordsRequestId);
  if (!target) throw new GmailReplyImportError("Records request not found.", false);
  const [targetState] = await db
    .select({
      stage: recordsRequestsTable.stage,
      status: recordsRequestsTable.status,
    })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, target.id));
  if (
    options.requireSingleExactMatch &&
    (!["Stage 1", "Stage 2"].includes(targetState?.stage ?? "") ||
      !["Sent", "Acknowledged", "Action needed", "Partial return"].includes(
        targetState.status,
      ))
  ) {
    throw new GmailReplyImportError(
      "Records request is no longer eligible for automatic Gmail intake.",
      false,
    );
  }
  const connectedAddress =
    await gmailReplyImportDependencies.getConnectedAddress();
  const message = await gmailReplyImportDependencies.getMessage(options.messageId);
  if (!message) throw new GmailReplyImportError("Gmail message not found.", true);
  if (!isInboundEligible(message, connectedAddress)) {
    throw new GmailReplyImportError("Gmail message is not eligible for import.", false);
  }
  const matches = messageMatches(message, allRequests);
  const targetMatches = matches.filter(
    (match) => match.recordsRequestId === target.id,
  );
  const labelId = targetMatches.length
    ? null
    : await gmailReplyImportDependencies.findPublicRecordsLabel();
  const fallbackEligible = Boolean(
    !matches.length &&
      options.confirmRequestSelection &&
      target.dateSent &&
      labelId &&
      message.labelIds.includes(labelId) &&
      message.receivedAt >= new Date(`${target.dateSent}T00:00:00.000Z`),
  );
  if (!targetMatches.length && !fallbackEligible) {
    throw new GmailReplyImportError(
      "Gmail message no longer exactly matches the selected request.",
      false,
    );
  }
  if (options.requireSingleExactMatch && matches.length !== 1) {
    throw new GmailReplyImportError(
      "Gmail message match is ambiguous and requires review.",
      false,
    );
  }
  if (
    !options.requireSingleExactMatch &&
    matches.length > 1 &&
    !options.confirmRequestSelection
  ) {
    throw new GmailReplyImportError(
      "Explicit request selection confirmation is required.",
      false,
    );
  }

  const delivery = await db.transaction(async (tx) => {
    if (!(await lockGmailMessageRequestLifecycle(tx, message.id, target.id))) {
      throw new GmailReplyImportError("The selected Request was deleted.", false);
    }
    const [existing] = await tx
      .select()
      .from(deliveriesTable)
      .where(eq(deliveriesTable.gmailMessageId, message.id))
      .limit(1);
    if (existing) {
      if (existing.recordsRequestId !== target.id) {
        throw new GmailReplyImportError(
          "Gmail message is already imported under another request.",
          false,
        );
      }
      return existing;
    }
    const [created] = await tx
      .insert(deliveriesTable)
      .values({
        id: `DLV-${randomUUID().toUpperCase()}`,
        recordsRequestId: target.id,
        dateReceived: message.receivedAt.toISOString().slice(0, 10),
        deliveryType: options.deliveryType ?? "Other",
        deliveryMethod: "Email",
        senderName: message.senderName,
        senderEmail: message.senderEmail,
        messageSubject: message.subject,
        shortSummary:
          options.shortSummary?.trim() ||
          message.subject ||
          message.snippet ||
          "Gmail response received",
        notes: message.bodyText.trim() || message.snippet || null,
        gmailMessageId: message.id,
        gmailThreadId: message.threadId,
      })
      .returning();
    return created!;
  });

  const stageTwoException = targetState?.stage === "Stage 2"
    ? stageTwoExceptionSummary(message)
    : null;
  const addMessageProblem = (
    key: string,
    summary: string,
    attachment?: ParsedGmailMessage["attachments"][number],
  ) => targetState?.stage === "Stage 2"
    ? addProblem(
        options,
        message,
        "stage-two-reply-exception",
        stageTwoException ?? summary,
        attachment,
      )
    : addProblem(options, message, key, summary, attachment);

  let importedFiles = 0;
  let problems = 0;
  let retryableFailure: Error | null = null;
  for (const attachment of message.attachments) {
    const sourceIdentity = createHash("sha256")
      .update(`${message.id}\0${attachment.attachmentId}`).digest("hex");
    const stageId = `GIS-${sourceIdentity.toUpperCase()}`;
    const sourceFileId = `SRC-${sourceIdentity.toUpperCase()}`;
    const deterministicPath = `/objects/source-files/${sourceIdentity}`;
    const [existing] = await db
      .select()
      .from(deliverySourceFilesTable)
      .where(
        and(
          eq(deliverySourceFilesTable.gmailMessageId, message.id),
          eq(deliverySourceFilesTable.gmailAttachmentId, attachment.attachmentId),
        ),
      )
      .limit(1);
    if (existing) {
      // Reconcile legacy/interrupted state where the source insert committed but
      // the stage update did not. This must happen before the idempotent skip.
      await db.transaction(async (tx) => {
        if (!(await lockExistingRequestLifecycle(tx, target.id))) {
          throw new GmailReplyImportError("The selected Request was deleted.", false);
        }
        await tx.insert(gmailAttachmentIntakeStagesTable).values({
          id: stageId, gmailMessageId: message.id,
          gmailAttachmentId: attachment.attachmentId,
          recordsRequestId: target.id, deliveryId: delivery.id,
          objectPath: deterministicPath, originalFilename: attachment.filename,
          contentType: attachment.contentType,
          expectedSizeBytes: attachment.sizeBytes,
        }).onConflictDoNothing();
        await tx.update(gmailAttachmentIntakeStagesTable).set({
          state: "Committed",
          sourceFileId: existing.id,
          committedAt: new Date(),
          lastError: null,
        }).where(eq(gmailAttachmentIntakeStagesTable.id, stageId));
        if (targetState?.stage === "Stage 1") await enqueueAutomaticVendorListProcessing({
          id: existing.id,
          deliveryId: existing.deliveryId,
          recordsRequestId: target.id,
          storageGeneration: existing.storageGeneration,
          sha256: existing.sha256,
        }, tx);
        await enqueueCoiExtraction({
          ...existing,
          originalFilename: existing.originalFilename,
          contentType: existing.contentType,
        }, tx);
      });
      continue;
    }
    if (isObviousSignatureImage(attachment)) continue;
    const stage = await db.transaction(async (tx) => {
      if (!(await lockExistingRequestLifecycle(tx, target.id))) {
        throw new GmailReplyImportError("The selected Request was deleted.", false);
      }
      await tx.insert(gmailAttachmentIntakeStagesTable).values({
        id: stageId, gmailMessageId: message.id,
        gmailAttachmentId: attachment.attachmentId,
        recordsRequestId: target.id, deliveryId: delivery.id,
        objectPath: deterministicPath, originalFilename: attachment.filename,
        contentType: attachment.contentType,
        expectedSizeBytes: attachment.sizeBytes,
      }).onConflictDoNothing();
      const [locked] = await tx.select().from(gmailAttachmentIntakeStagesTable)
        .where(eq(gmailAttachmentIntakeStagesTable.id, stageId)).for("update");
      return locked!;
    });
    if (stage.state === "Committed") continue;
    if (
      !isValidSourceFilename(attachment.filename) ||
      !isSupportedSourceFile(attachment.filename, attachment.contentType)
    ) {
      await addMessageProblem(
        `attachment:${attachment.attachmentId}:unsupported`,
        `Review unsupported Gmail attachment: ${attachment.filename}`,
        attachment,
      );
      problems += 1;
      await db.update(gmailAttachmentIntakeStagesTable).set({
        state: "Problem", lastError: "Unsupported source file.",
      }).where(eq(gmailAttachmentIntakeStagesTable.id, stageId));
      continue;
    }
    if (attachment.sizeBytes > MAX_SOURCE_FILE_BYTES) {
      await addMessageProblem(
        `attachment:${attachment.attachmentId}:oversized`,
        `Gmail attachment exceeds the 100 MiB source-file limit: ${attachment.filename}`,
        attachment,
      );
      problems += 1;
      await db.update(gmailAttachmentIntakeStagesTable).set({
        state: "Problem", lastError: "Attachment exceeds 100 MiB.",
      }).where(eq(gmailAttachmentIntakeStagesTable.id, stageId));
      continue;
    }

    try {
      let stored: { objectPath: string; storageGeneration: string; sizeBytes: number };
      let sha256 = stage.sha256;
      if (stage.state === "Stored" && stage.storageGeneration && stage.sha256) {
        const verified = await gmailReplyImportDependencies.verifyAttachment(
          stage.objectPath, stage.storageGeneration,
        );
        if (!verified.exists) {
          await db.update(gmailAttachmentIntakeStagesTable).set({
            state: "Pending", sha256: null, storageGeneration: null,
            storedSizeBytes: null, storedAt: null,
          }).where(eq(gmailAttachmentIntakeStagesTable.id, stageId));
          throw new Error("Previously stored attachment object is missing.");
        }
        stored = {
          objectPath: stage.objectPath,
          storageGeneration: stage.storageGeneration,
          sizeBytes: stage.storedSizeBytes ?? verified.sizeBytes ?? 0,
        };
      } else {
        await gmailReplyImportDependencies.deleteAttachment(stage.objectPath);
        const bytes = await gmailReplyImportDependencies.downloadAttachment(
          message.id, attachment.attachmentId,
        );
      if (bytes.byteLength > MAX_SOURCE_FILE_BYTES) {
        await addMessageProblem(
          `attachment:${attachment.attachmentId}:oversized`,
          `Downloaded Gmail attachment exceeds the 100 MiB source-file limit: ${attachment.filename}`,
          attachment,
        );
        problems += 1;
        await db.update(gmailAttachmentIntakeStagesTable).set({
          state: "Problem", lastError: "Downloaded attachment exceeds 100 MiB.",
        }).where(eq(gmailAttachmentIntakeStagesTable.id, stageId));
        continue;
      }
        sha256 = createHash("sha256").update(bytes).digest("hex");
        stored = await gmailReplyImportDependencies.storeAttachment({
          bytes, contentType: attachment.contentType, objectId: sourceIdentity,
        });
        await db.update(gmailAttachmentIntakeStagesTable).set({
          state: "Stored", sha256, storageGeneration: stored.storageGeneration,
          storedSizeBytes: stored.sizeBytes, storedAt: new Date(), lastError: null,
        }).where(eq(gmailAttachmentIntakeStagesTable.id, stageId));
      }
      await gmailReplyImportDependencies.afterAttachmentStored?.({
        messageId: message.id,
        attachmentId: attachment.attachmentId,
        objectPath: stored.objectPath,
      });
      const created = await db.transaction(async (tx) => {
        if (!(await lockExistingRequestLifecycle(tx, target.id))) {
          throw new GmailReplyImportError("The selected Request was deleted.", false);
        }
        const [inserted] = await tx
          .insert(deliverySourceFilesTable)
          .values({
            id: sourceFileId,
            deliveryId: delivery.id,
            objectPath: stored.objectPath,
            originalFilename: attachment.filename,
            contentType: attachment.contentType,
            sizeBytes: stored.sizeBytes,
            sha256: sha256!,
            storageGeneration: stored.storageGeneration,
            gmailMessageId: message.id,
            gmailAttachmentId: attachment.attachmentId,
          })
          .onConflictDoNothing()
          .returning({ id: deliverySourceFilesTable.id });
        const committed = inserted ?? (await tx
          .select({ id: deliverySourceFilesTable.id })
          .from(deliverySourceFilesTable)
          .where(
            and(
              eq(deliverySourceFilesTable.gmailMessageId, message.id),
              eq(
                deliverySourceFilesTable.gmailAttachmentId,
                attachment.attachmentId,
              ),
            ),
          )
          .limit(1))[0];
        if (!committed) {
          throw new Error("Source-file conflict could not be reconciled.");
        }
        if (inserted) {
          await gmailReplyImportDependencies.afterSourceFileInserted?.({
            messageId: message.id,
            attachmentId: attachment.attachmentId,
            sourceFileId: inserted.id,
          });
        }
        await tx.update(gmailAttachmentIntakeStagesTable).set({
          state: "Committed",
          sourceFileId: committed.id,
          committedAt: new Date(),
          lastError: null,
        }).where(eq(gmailAttachmentIntakeStagesTable.id, stageId));
        if (targetState?.stage === "Stage 1") await enqueueAutomaticVendorListProcessing({
          id: committed.id,
          deliveryId: delivery.id,
          recordsRequestId: target.id,
          storageGeneration: stored.storageGeneration,
          sha256: sha256!,
        }, tx);
        await enqueueCoiExtraction({
          id: committed.id, deliveryId: delivery.id, storageGeneration: stored.storageGeneration,
          sha256: sha256!, originalFilename: attachment.filename, contentType: attachment.contentType,
        }, tx);
        return Boolean(inserted);
      });
      if (created) {
        importedFiles += 1;
      }
      await db
        .update(reviewItemsTable)
        .set({
          status: "Resolved",
          resolutionNotes: "Attachment was retrieved and stored on retry.",
          resolvedAt: new Date(),
        })
        .where(
          and(
            eq(
              reviewItemsTable.reviewType,
              STAGE_ONE_GMAIL_INTAKE_PROBLEM_REVIEW_TYPE,
            ),
            eq(
              reviewItemsTable.idempotencyKey,
              `${message.id}:${options.recordsRequestId}:attachment:${attachment.attachmentId}:unavailable`,
            ),
            eq(reviewItemsTable.status, "Open"),
          ),
        );
    } catch (error) {
      if (error instanceof GmailReplyImportCrashError) throw error;
      await db.update(gmailAttachmentIntakeStagesTable).set({
        state: "Problem",
        lastError: error instanceof Error ? error.message : String(error),
      }).where(eq(gmailAttachmentIntakeStagesTable.id, stageId));
      await addMessageProblem(
        `attachment:${attachment.attachmentId}:unavailable`,
        `Gmail attachment could not be downloaded or stored: ${attachment.filename}`,
        attachment,
      );
      problems += 1;
      retryableFailure = error instanceof Error ? error : new Error(String(error));
    }
  }

  if (!message.attachments.length) {
    const urls = messageUrls(message);
    await addMessageProblem(
      urls.length ? "linked-files-access" : "files-required",
      urls.length
        ? "Gmail response links to files; review access and retrieve them"
        : "Gmail response received without source files",
    );
    // Keep access URLs actionable without exposing Gmail identity fields.
    if (urls.length) {
      await db.update(reviewItemsTable).set({
        proposedData: { requestId: options.recordsRequestId, sourceUrls: urls },
      }).where(and(
        eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_INTAKE_PROBLEM_REVIEW_TYPE),
        eq(
          reviewItemsTable.idempotencyKey,
          `${message.id}:${options.recordsRequestId}:${
            targetState?.stage === "Stage 2"
              ? "stage-two-reply-exception"
              : "linked-files-access"
          }`,
        ),
      ));
    }
    problems += 1;
  }
  if (needsHumanReview(message)) {
    await addMessageProblem(
      "response-review",
      stageTwoException ?? "Review Gmail response language before taking any action",
    );
    problems += 1;
  }

  const importedSourceFiles = await db
    .select({ id: deliverySourceFilesTable.id })
    .from(deliverySourceFilesTable)
    .where(eq(deliverySourceFilesTable.deliveryId, delivery.id));

  await db.transaction(async (tx) => {
    // Intake boundary: status derives only from committed source rows. A reply
    // can acknowledge or partially return records, but intake never completes it.
    await tx
      .update(recordsRequestsTable)
      .set({
        status: importedSourceFiles.length ? "Partial return" : "Acknowledged",
        nextAction: !message.attachments.length && messageUrls(message).length
          ? "Review linked file access and retrieve source files"
          : problems
          ? "Review received response and resolve intake problems"
          : "Review received files",
      })
      .where(
        and(
          eq(recordsRequestsTable.id, target.id),
          eq(recordsRequestsTable.status, targetState!.status),
        ),
      );
    if (!retryableFailure) {
      await tx
        .update(reviewItemsTable)
        .set({
          status: "Resolved",
          resolutionNotes: `Imported as delivery ${delivery.id}`,
          resolvedAt: new Date(),
        })
        .where(
          and(
            eq(reviewItemsTable.reviewType, "stage-one-gmail-reply"),
            eq(reviewItemsTable.idempotencyKey, message.id),
            eq(reviewItemsTable.status, "Open"),
          ),
        );
    }
  });

  if (retryableFailure) {
    throw new GmailReplyImportError(
      `One or more Gmail attachments remain unavailable: ${retryableFailure.message}`,
      true,
    );
  }
  return { delivery, importedFiles, problems };
}

/** A cross-process lock covers delivery and independently committed attachments. */
export async function importGmailReply(options: ImportGmailReplyOptions) {
  const client = await pool.connect();
  const lockKey = createHash("sha256").update(options.messageId).digest().readBigInt64BE();
  try {
    await client.query("select pg_advisory_lock($1)", [lockKey.toString()]);
    return await importGmailReplyUnlocked(options);
  } finally {
    await client.query("select pg_advisory_unlock($1)", [lockKey.toString()]).catch(() => undefined);
    client.release();
  }
}