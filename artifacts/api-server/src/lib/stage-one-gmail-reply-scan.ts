import { randomUUID } from "node:crypto";
import { and, eq, isNotNull, inArray, sql } from "drizzle-orm";
import {
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  reviewItemsTable,
} from "@workspace/db";
import { createReviewItem } from "./review-items";
import { enqueueJob } from "../jobs/queue";
import { STAGE_ONE_GMAIL_INTAKE_JOB_TYPE } from "./gmail-reply-import";
import { getConnectedGmailAddress } from "./gmailReplies";
import {
  messageMatches,
  readFallbackGmailReplyCandidates,
  readStrongGmailReplyCandidates,
  toGmailReplyCandidate,
  type GmailReplyRequestMatch,
} from "./gmail-reply-discovery";

export const STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE =
  "stage-one-gmail-reply-scan";
export const STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE =
  "stage-one-gmail-reply";

/** Atomically creates a scan only when no scan is pending or running. */
export async function enqueueStageOneGmailReplyScan() {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(818202509)`);
    const [active] = await tx
      .select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(
        and(
          eq(
            processingJobsTable.jobType,
            STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
          ),
          inArray(processingJobsTable.status, ["Pending", "Running"]),
        ),
      )
      .limit(1);
    if (active) return null;
    const id = `JOB-${randomUUID().toUpperCase()}`;
    const [created] = await tx
      .insert(processingJobsTable)
      .values({
        id,
        jobType: STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
        idempotencyKey: id,
        maxAttempts: 3,
      })
      .returning();
    return created!;
  });
}

export interface GmailReplyScanDependencies {
  getConnectedAddress: typeof getConnectedGmailAddress;
  readStrongCandidates: typeof readStrongGmailReplyCandidates;
  readFallbackCandidates: typeof readFallbackGmailReplyCandidates;
  beforeCandidateLock?: (messageId: string) => Promise<void>;
}

export const stageOneGmailReplyScanDependencies: GmailReplyScanDependencies = {
  getConnectedAddress: getConnectedGmailAddress,
  readStrongCandidates: readStrongGmailReplyCandidates,
  readFallbackCandidates: readFallbackGmailReplyCandidates,
};

export async function scanStageOneGmailReplies(
  processingJobId: string,
  dependencies: GmailReplyScanDependencies = stageOneGmailReplyScanDependencies,
  requestIds?: readonly string[],
) {
  const rows = await db
    .select({
      id: recordsRequestsTable.id,
      externalCaseNumber: recordsRequestsTable.externalCaseNumber,
      gmailThreadId: recordsRequestsTable.gmailThreadId,
      dateSent: recordsRequestsTable.dateSent,
      custodian: publicEntitiesTable.officialName,
    })
    .from(recordsRequestsTable)
    .innerJoin(
      publicEntitiesTable,
      eq(recordsRequestsTable.publicEntityId, publicEntitiesTable.id),
    )
    .where(
      and(
        eq(recordsRequestsTable.stage, "Stage 1"),
        inArray(recordsRequestsTable.status, [
          "Sent",
          "Acknowledged",
          "Action needed",
          "Partial return",
        ]),
        isNotNull(recordsRequestsTable.dateSent),
        requestIds
          ? requestIds.length
            ? inArray(recordsRequestsTable.id, [...requestIds])
            : sql`false`
          : undefined,
      ),
    );

  const connectedEmail = await dependencies.getConnectedAddress();
  if (!rows.length) return { candidatesFound: 0, reviewItemsCreated: 0 };

  const requests: GmailReplyRequestMatch[] = rows.map((row) => ({
    id: row.id,
    externalCaseNumber: row.externalCaseNumber,
    gmailThreadId: row.gmailThreadId,
    dateSent: row.dateSent,
  }));
  const candidates = new Map<
    string,
    {
      candidate: ReturnType<typeof toGmailReplyCandidate>;
      fallbackRequestIds: Set<string>;
      observedStrong: boolean;
    }
  >();

  for (const row of rows) {
    const request = requests.find((item) => item.id === row.id)!;
    const strong = await dependencies.readStrongCandidates(
      request,
      connectedEmail,
    );
    const strongCandidates = strong
      .map((message) => ({
        message,
        matches: messageMatches(message, requests),
      }))
      .filter(({ matches }) =>
        matches.some((match) => match.recordsRequestId === request.id),
      )
      .map(({ message, matches }) =>
        toGmailReplyCandidate(message, matches, false),
      );
    const found = strongCandidates.length
      ? strongCandidates
      : await dependencies.readFallbackCandidates(
          request,
          connectedEmail,
          requests,
        );
    for (const candidate of found) {
      const existing = candidates.get(candidate.messageId);
      if (existing) {
        if (!strongCandidates.length) {
          existing.fallbackRequestIds.add(row.id);
        } else {
          existing.candidate = candidate;
          existing.observedStrong = true;
        }
      } else candidates.set(candidate.messageId, {
        candidate,
        fallbackRequestIds: new Set(strongCandidates.length ? [] : [row.id]),
        observedStrong: strongCandidates.length > 0,
      });
    }
  }

  if (!candidates.size) {
    return { candidatesFound: 0, reviewItemsCreated: 0 };
  }

  let created = 0;
  let intakeJobsCreated = 0;
  const custodians = new Map(rows.map((row) => [row.id, row.custodian]));
  for (const [messageId, item] of candidates) {
    const requestId = [...item.candidate.matchedRequestIds].sort()[0] ??
      [...item.fallbackRequestIds].sort()[0];
    if (!requestId) continue;
    await dependencies.beforeCandidateLock?.(messageId);
    const result = await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${messageId}, 818202509))`,
      );
      const [delivery] = await tx
        .select({ id: deliveriesTable.id })
        .from(deliveriesTable)
        .where(eq(deliveriesTable.gmailMessageId, messageId))
        .limit(1);
      if (delivery) return null;
      const [sourceFile] = await tx
        .select({ id: deliverySourceFilesTable.id })
        .from(deliverySourceFilesTable)
        .where(eq(deliverySourceFilesTable.gmailMessageId, messageId))
        .limit(1);
      if (sourceFile) return null;
      const [priorDecision] = await tx
        .select({ status: reviewItemsTable.status })
        .from(reviewItemsTable)
        .where(and(
          eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE),
          eq(reviewItemsTable.idempotencyKey, messageId),
        ))
        .limit(1);
      if (priorDecision && priorDecision.status !== "Open") return null;
      const exactRequestIds = [...new Set(item.candidate.matchedRequestIds)];
      const isSingleStrongMatch =
        item.observedStrong &&
        exactRequestIds.length === 1 &&
        !item.candidate.requiresExplicitRequestSelection;
      if (isSingleStrongMatch) {
        const intake = await enqueueJob({
          jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE,
          idempotencyKey: `${messageId}:${exactRequestIds[0]}`,
          relatedRecordType: "records_request",
          relatedRecordId: exactRequestIds[0],
          payload: {
            gmailMessageId: messageId,
            recordsRequestId: exactRequestIds[0],
          },
          maxAttempts: 5,
        }, tx);
        return { kind: "intake", processingJobId: intake.id };
      }
      return createReviewItem({
        reviewType: STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE,
        idempotencyKey: messageId,
        processingJobId,
        relatedRecordType: "records_request",
        relatedRecordId: requestId,
        summary: `Gmail reply from ${item.candidate.senderEmail}`,
        proposedData: {
          gmailMessageId: messageId,
          gmailThreadId: item.candidate.threadId,
          custodian: custodians.get(requestId) ?? "Unknown custodian",
          requestId,
          senderName: item.candidate.senderName,
          senderEmail: item.candidate.senderEmail,
          subject: item.candidate.subject,
          receivedAt: item.candidate.receivedAt.toISOString(),
          preview: item.candidate.snippet,
          attachmentNames: item.candidate.attachments.map(
            (attachment) => attachment.filename,
          ),
          attachmentCount: item.candidate.attachments.length,
          matchedRequestIds: item.candidate.matchedRequestIds,
          matchReasons: item.candidate.reasons,
          requiresExplicitRequestSelection:
            item.candidate.requiresExplicitRequestSelection,
        },
      }, tx);
    });
    if (result && "kind" in result && result.kind === "intake") {
      intakeJobsCreated += 1;
    } else if (result?.processingJobId === processingJobId) created += 1;
  }
  return {
    candidatesFound: candidates.size,
    reviewItemsCreated: created,
    intakeJobsCreated,
  };
}