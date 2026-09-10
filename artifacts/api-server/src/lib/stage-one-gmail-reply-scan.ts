import { randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull, inArray, sql } from "drizzle-orm";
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
import { lockGmailMessageRequestLifecycle } from "./request-lifecycle-lock";
import {
  findPublicRecordsGmailLabel,
  messageMatches,
  readFallbackGmailReplyCandidates,
  readStrongGmailReplyCandidates,
  toGmailReplyCandidate,
  type GmailReplyRequestMatch,
} from "./gmail-reply-discovery";
import {
  getConnectedGmailAddress,
  getGmailMessage,
  getGmailThreadMessageIdsChunk,
  isInboundEligible,
  listGmailMessagesPage,
} from "./gmailReplies";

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
  listMessagesPage?: typeof listGmailMessagesPage;
  getThreadMessageIds?: typeof getGmailThreadMessageIdsChunk;
  getMessage?: typeof getGmailMessage;
  findPublicRecordsLabel?: typeof findPublicRecordsGmailLabel;
  beforeCandidateLock?: (messageId: string) => Promise<void>;
}

const defaultPagedDependencies = {
  listMessagesPage: listGmailMessagesPage,
  getThreadMessageIds: getGmailThreadMessageIdsChunk,
  getMessage: getGmailMessage,
  findPublicRecordsLabel: findPublicRecordsGmailLabel,
};

export const stageOneGmailReplyScanDependencies: GmailReplyScanDependencies = {
  getConnectedAddress: getConnectedGmailAddress,
  readStrongCandidates: readStrongGmailReplyCandidates,
  readFallbackCandidates: readFallbackGmailReplyCandidates,
  ...defaultPagedDependencies,
};

export type GmailReplyScanCursor = {
  requestId?: string;
  afterRequestId?: string;
  requestIdPageToken?: string;
  externalCasePageToken?: string;
  fallbackPageToken?: string;
  threadOffset?: number;
  requestIdDone?: boolean;
  externalCaseDone?: boolean;
  fallbackDone?: boolean;
  threadDone?: boolean;
};

function scanCursor(payload: Record<string, unknown> | undefined): GmailReplyScanCursor {
  const value = payload?.gmailReplyScanCursor;
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const stringValue = (key: string) =>
    typeof raw[key] === "string" ? raw[key] as string : undefined;
  const booleanValue = (key: string) => raw[key] === true ? true : undefined;
  return {
    requestId: stringValue("requestId"),
    afterRequestId: stringValue("afterRequestId"),
    requestIdPageToken: stringValue("requestIdPageToken"),
    externalCasePageToken: stringValue("externalCasePageToken"),
    fallbackPageToken: stringValue("fallbackPageToken"),
    threadOffset: typeof raw.threadOffset === "number" &&
      Number.isSafeInteger(raw.threadOffset) && raw.threadOffset >= 0
      ? raw.threadOffset
      : undefined,
    requestIdDone: booleanValue("requestIdDone"),
    externalCaseDone: booleanValue("externalCaseDone"),
    fallbackDone: booleanValue("fallbackDone"),
    threadDone: booleanValue("threadDone"),
  };
}

export async function scanStageOneGmailReplies(
  processingJobId: string,
  dependencies: GmailReplyScanDependencies = stageOneGmailReplyScanDependencies,
  requestIds?: readonly string[],
  payload?: Record<string, unknown>,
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
        inArray(recordsRequestsTable.stage, ["Stage 1", "Stage 2"]),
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
    )
    .orderBy(asc(recordsRequestsTable.id));

  const connectedEmail = await dependencies.getConnectedAddress();
  if (!rows.length) {
    return { candidatesFound: 0, reviewItemsCreated: 0, intakeJobsCreated: 0 };
  }

  const requests: GmailReplyRequestMatch[] = rows.map((row) => ({
    id: row.id,
    externalCaseNumber: row.externalCaseNumber,
    gmailThreadId: row.gmailThreadId,
    dateSent: row.dateSent,
  }));
  const cursor = scanCursor(payload);
  const row = rows.find((item) => item.id === cursor.requestId) ??
    rows.find((item) => item.id > (cursor.requestId ?? cursor.afterRequestId ?? ""));
  if (!row) {
    return { candidatesFound: 0, reviewItemsCreated: 0, intakeJobsCreated: 0 };
  }
  const continuingCurrent = row.id === cursor.requestId;
  const current = continuingCurrent ? cursor : {};
  const request = requests.find((item) => item.id === row.id)!;
  const candidates = new Map<
    string,
    {
      candidate: ReturnType<typeof toGmailReplyCandidate>;
      fallbackRequestIds: Set<string>;
      observedStrong: boolean;
    }
  >();

  let nextCursor: GmailReplyScanCursor | undefined;
  const usingLegacyReaders =
    dependencies.readStrongCandidates !== readStrongGmailReplyCandidates ||
    dependencies.readFallbackCandidates !== readFallbackGmailReplyCandidates;

  if (usingLegacyReaders) {
    for (const legacyRow of rows) {
      const request = requests.find((item) => item.id === legacyRow.id)!;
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
            existing.fallbackRequestIds.add(legacyRow.id);
          } else {
            existing.candidate = candidate;
            existing.observedStrong = true;
          }
        } else candidates.set(candidate.messageId, {
          candidate,
          fallbackRequestIds: new Set(
            strongCandidates.length ? [] : [legacyRow.id],
          ),
          observedStrong: strongCandidates.length > 0,
        });
      }
    }
  } else {
    const listPage = dependencies.listMessagesPage!;
    const getThreadIds = dependencies.getThreadMessageIds!;
    const getMessage = dependencies.getMessage!;
    const findLabel = dependencies.findPublicRecordsLabel!;
    const queryBase =
      `-label:SENT -label:DRAFT -label:SPAM -label:TRASH -from:${connectedEmail}`;
    const requestPage = current.requestIdDone
      ? { ids: [], nextPageToken: null }
      : await listPage(
          `${queryBase} "${request.id}"`,
          undefined,
          current.requestIdPageToken,
        );
    const casePage = !request.externalCaseNumber || current.externalCaseDone
      ? { ids: [], nextPageToken: null }
      : await listPage(
          `${queryBase} "${request.externalCaseNumber}"`,
          undefined,
          current.externalCasePageToken,
        );
    const labelId = request.dateSent && !current.fallbackDone
      ? await findLabel()
      : null;
    const fallbackPage = !request.dateSent || current.fallbackDone || !labelId
      ? { ids: [], nextPageToken: null }
      : await listPage(
          `after:${request.dateSent.replaceAll("-", "/")} ${queryBase}`,
          labelId,
          current.fallbackPageToken,
        );
    const threadChunk = !request.gmailThreadId || current.threadDone
      ? { ids: [], nextOffset: null }
      : await getThreadIds(
          request.gmailThreadId,
          current.threadOffset ?? 0,
          50,
        );
    const strongIds = new Set([
      ...requestPage.ids,
      ...casePage.ids,
      ...threadChunk.ids,
    ]);
    const fallbackIds = new Set(fallbackPage.ids);
    const ids = new Set([...strongIds, ...fallbackIds]);
    const messages = (await Promise.all([...ids].map(getMessage))).filter(
      (message): message is NonNullable<Awaited<ReturnType<typeof getMessage>>> =>
        Boolean(message && isInboundEligible(message, connectedEmail)),
    );
    const strongCandidates = messages
      .filter((message) => strongIds.has(message.id))
      .map((message) => ({ message, matches: messageMatches(message, requests) }))
      .filter(({ matches }) =>
        matches.some((match) => match.recordsRequestId === request.id)
      )
      .map(({ message, matches }) =>
        toGmailReplyCandidate(message, matches, false)
      );
    const foundById = new Map(
      messages
        .filter((message) => fallbackIds.has(message.id))
        .map((message) => [
          message.id,
          toGmailReplyCandidate(
            message,
            messageMatches(message, requests),
            true,
          ),
        ]),
    );
    for (const candidate of strongCandidates) {
      foundById.set(candidate.messageId, candidate);
    }
    const found = [...foundById.values()];
    for (const candidate of found) {
      const observedStrong = strongCandidates.some(
        (strong) => strong.messageId === candidate.messageId,
      );
      candidates.set(candidate.messageId, {
        candidate,
        fallbackRequestIds: new Set(observedStrong ? [] : [row.id]),
        observedStrong,
      });
    }
    const progressed: GmailReplyScanCursor = {
      requestId: row.id,
      afterRequestId: current.afterRequestId,
      requestIdPageToken: requestPage.nextPageToken ?? undefined,
      externalCasePageToken: casePage.nextPageToken ?? undefined,
      fallbackPageToken: fallbackPage.nextPageToken ?? undefined,
      threadOffset: threadChunk.nextOffset ?? undefined,
      requestIdDone: current.requestIdDone || !requestPage.nextPageToken,
      externalCaseDone: current.externalCaseDone ||
        !request.externalCaseNumber || !casePage.nextPageToken,
      fallbackDone: current.fallbackDone || !request.dateSent || !labelId ||
        !fallbackPage.nextPageToken,
      threadDone: current.threadDone || !request.gmailThreadId ||
        threadChunk.nextOffset === null,
    };
    const requestDone = progressed.requestIdDone &&
      progressed.externalCaseDone && progressed.fallbackDone &&
      progressed.threadDone;
    nextCursor = requestDone
      ? rows.some((item) => item.id > row.id)
        ? { afterRequestId: row.id }
        : undefined
      : progressed;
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
      if (!(await lockGmailMessageRequestLifecycle(tx, messageId, requestId))) {
        return null;
      }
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
    continuationPayload: nextCursor
      ? { ...(payload ?? {}), gmailReplyScanCursor: nextCursor }
      : undefined,
  };
}