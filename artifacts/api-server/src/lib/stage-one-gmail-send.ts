import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  db,
  processingJobsTable,
  recordsRequestsTable,
  stageOneGmailSendSettingsTable,
  STAGE_ONE_GMAIL_SEND_SETTINGS_ID,
} from "@workspace/db";
import { GmailDraftError, gmailDraftOperations, type GmailDraftAttachment } from "./gmailDrafts";
import { stageTwoGmailInput } from "./stage-two-records-requests";
import { enqueueJob } from "../jobs/queue";
import { automaticStageOneDependencies } from "./stage-one-gmail-preparation-lease";

export const STAGE_ONE_GMAIL_SEND_JOB_TYPE = "stage-one.gmail.send";
const STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE = "stage-one.gmail.prepare";
export const MAX_MISSING_DRAFT_RECOVERIES = 3;
export const STAGE_ONE_GMAIL_SEND_DEFAULTS = {
  id: STAGE_ONE_GMAIL_SEND_SETTINGS_ID,
  paused: true,
  dailyLimit: 25,
  sendingDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  windowStart: "00:00",
  windowEnd: "23:59",
  timeZone: "America/New_York" as const,
  minimumSpacingMinutes: 10,
};

export function isValidStageOneRecipient(value: string | null): value is string {
  return Boolean(value && value.length <= 320 && !/[\r\n]/.test(value) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
}

export function stageOneGmailInput(request: {
  id: string; shortTitle: string; recipientEmail: string; requestText: string;
}) {
  return { to: request.recipientEmail, subject: `${request.id} — ${request.shortTitle}`, body: request.requestText };
}

export async function getStageOneGmailSendSettings() {
  await db.insert(stageOneGmailSendSettingsTable).values(STAGE_ONE_GMAIL_SEND_DEFAULTS)
    .onConflictDoNothing({ target: stageOneGmailSendSettingsTable.id });
  const [settings] = await db.select().from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_SETTINGS_ID));
  if (!settings) throw new Error("Stage 1 Gmail send settings could not be created.");
  return settings;
}

/** Initialize safe defaults when absent, then change only the pause control. */
export async function pauseStageOneGmailSendSettings() {
  await getStageOneGmailSendSettings();
  const [settings] = await db
    .update(stageOneGmailSendSettingsTable)
    .set({ paused: true })
    .where(eq(
      stageOneGmailSendSettingsTable.id,
      STAGE_ONE_GMAIL_SEND_SETTINGS_ID,
    ))
    .returning();
  if (!settings) throw new Error("Stage 1 Gmail send settings could not be paused.");
  return settings;
}

export function newYorkCalendarDate(date: Date): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (type: string) => p.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export class StageOneGmailSendError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly requiresReview = false) { super(message); this.name = "StageOneGmailSendError"; }
}
export const stageOneGmailSendDependencies = {
  afterSendBeforePersistence: async () => {},
  afterSendTransactionCommit: async () => {},
};

function eligible(request: typeof recordsRequestsTable.$inferSelect) {
  return ["Stage 1", "Stage 2"].includes(request.stage) && request.status === "Ready to send" &&
    (request.stage !== "Stage 2" ||
      Boolean(request.stageTwoAutomationAuthorizedAt &&
        request.originatingStageOneRequestId)) &&
    !request.dateSent && !request.gmailSentMessageId && !request.gmailSentAt &&
    Boolean(request.gmailDraftId && request.gmailThreadId) &&
    isValidStageOneRecipient(request.recipientEmail);
}

function automaticRecoveryAuthorized(
  request: typeof recordsRequestsTable.$inferSelect,
) {
  return request.stage === "Stage 1"
    ? Boolean(request.stageOneAutomationStartedAt)
    : request.stage === "Stage 2"
      ? Boolean(
          request.stageTwoAutomationAuthorizedAt &&
            request.originatingStageOneRequestId,
        )
      : false;
}

/** Worker-only side effect: reconciles first, then sends an approved draft. */
export async function sendStageOneGmailJob(requestId: string) {
  let attempted = false;
  let reconciliation: {
    threadId: string;
    input: { to: string; subject: string; body: string; attachment?: GmailDraftAttachment };
  } | null = null;
  const gmailReviewError = (error: unknown, fallback: string) =>
    new StageOneGmailSendError(
      error instanceof GmailDraftError && [401, 403, 429].includes(error.status)
        ? `Gmail request blocked (${error.status}).` : fallback,
      false, error instanceof GmailDraftError && [401, 403, 429].includes(error.status),
    );
  try {
    const result = await db.transaction(async (tx) => {
      const [request] = await tx.select().from(recordsRequestsTable)
        .where(eq(recordsRequestsTable.id, requestId)).for("update", { of: recordsRequestsTable });
      if (!request || !eligible(request)) throw new StageOneGmailSendError("Request is no longer eligible for controlled Gmail sending.", false);
      if (request.stageOneAutomationAttentionAt) {
        throw new StageOneGmailSendError(
          "This automatic request is marked for attention and cannot recover without review.",
          false,
          true,
        );
      }
      if (
        request.stageOneAutomationPreparingAt &&
        Date.now() - request.stageOneAutomationPreparingAt.getTime() <
          automaticStageOneDependencies.preparationLeaseTtlMs
      ) {
        throw new StageOneGmailSendError(
          "Automatic Gmail draft preparation is already in progress; recovery was not started.",
          false,
          true,
        );
      }
      const input = request.stage === "Stage 2"
        ? await stageTwoGmailInput({ ...request, recipientEmail: request.recipientEmail! })
        : stageOneGmailInput({ ...request, recipientEmail: request.recipientEmail! });
      reconciliation = { threadId: request.gmailThreadId!, input };
      let sent;
      try {
        sent = await gmailDraftOperations.findSent(request.gmailThreadId!, input);
      } catch (error) {
        if (!(error instanceof GmailDraftError && error.status === 404)) throw gmailReviewError(error, "Gmail Sent could not be checked safely.");
      }
      if (!sent) {
        let refreshed;
        try {
          refreshed = await gmailDraftOperations.update(request.gmailDraftId!, input);
        } catch (error) {
          if (error instanceof GmailDraftError && error.status === 404) {
            let broadlySent;
            try {
              broadlySent = await gmailDraftOperations.findSentByCorrelation(input);
            } catch (reconcileError) {
              throw new StageOneGmailSendError(
                reconcileError instanceof GmailDraftError &&
                    [401, 403, 429].includes(reconcileError.status)
                  ? `Gmail request blocked (${reconcileError.status}).`
                  : "The approved Gmail draft is missing and Gmail Sent could not be reconciled safely.",
                false,
                true,
              );
            }
            if (broadlySent.kind === "uncertain") {
              throw new StageOneGmailSendError(
                broadlySent.reason,
                false,
                true,
              );
            }
            if (broadlySent.kind === "confirmed") {
              sent = broadlySent.message;
            } else {
              if (!automaticRecoveryAuthorized(request)) {
                throw new StageOneGmailSendError(
                  "The approved Gmail draft is missing and automatic replacement is not authorized.",
                  false,
                  true,
                );
              }
              const [recoveryCount] = await tx.select({
                count: sql<number>`count(*)::int`,
              }).from(processingJobsTable).where(and(
                eq(processingJobsTable.jobType, STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE),
                eq(processingJobsTable.relatedRecordId, request.id),
                sql`${processingJobsTable.payload}->>'recoveryReason' = 'missing-draft'`,
              ));
              const nextRecovery = (recoveryCount?.count ?? 0) + 1;
              if (nextRecovery > MAX_MISSING_DRAFT_RECOVERIES) {
                throw new StageOneGmailSendError(
                  `The approved Gmail draft is missing after ${MAX_MISSING_DRAFT_RECOVERIES} automatic recoveries.`,
                  false,
                  true,
                );
              }
              await tx.update(recordsRequestsTable).set({
                gmailDraftId: null,
                gmailThreadId: null,
                gmailDraftCreatedAt: null,
                stageOneAutomationPreparingAt: null,
                stageOneAutomationPreparationOwner: null,
                status: "Draft",
                nextAction: "Prepare replacement Gmail draft",
              }).where(and(
                eq(recordsRequestsTable.id, request.id),
                eq(recordsRequestsTable.gmailDraftId, request.gmailDraftId!),
              ));
              const preparation = await enqueueJob({
                jobType: STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE,
                idempotencyKey: `${request.id}:missing-draft:${request.gmailDraftId}`,
                relatedRecordType: "records_request",
                relatedRecordId: request.id,
                payload: {
                  requestId: request.id,
                  recoveryReason: "missing-draft",
                  missingDraftId: request.gmailDraftId,
                  recoveryNumber: nextRecovery,
                },
                maxAttempts: 10,
              }, tx);
              return {
                kind: "replacement-queued" as const,
                requestId: request.id,
                preparationJobId: preparation.id,
                recoveryNumber: nextRecovery,
                sentMessageId: undefined,
                sentAt: undefined,
              };
            }
          }
          if (!sent) {
            throw gmailReviewError(error, "Gmail draft could not be refreshed safely.");
          }
        }
        if (refreshed) {
          reconciliation = { threadId: refreshed.threadId, input };
          await tx.update(recordsRequestsTable).set({ gmailThreadId: refreshed.threadId }).where(eq(recordsRequestsTable.id, request.id));
        }
        if (refreshed && refreshed.threadId !== request.gmailThreadId) {
          try { sent = await gmailDraftOperations.findSent(refreshed.threadId, input); }
          catch (error) { throw gmailReviewError(error, "Gmail Sent could not be checked safely."); }
        }
        if (!sent) {
          attempted = true;
          try {
            sent = await gmailDraftOperations.send(refreshed!.draftId);
            await stageOneGmailSendDependencies.afterSendBeforePersistence();
          }
          catch (error) {
            try { sent = await gmailDraftOperations.findSent(refreshed!.threadId, input); }
            catch (reconcileError) { throw gmailReviewError(reconcileError, "Gmail send outcome is uncertain; review Gmail Sent."); }
            if (!sent) throw gmailReviewError(error, "Gmail send outcome is uncertain; review Gmail Sent.");
          }
        }
      }
      if (!sent) {
        throw new StageOneGmailSendError(
          "Gmail send outcome is uncertain; review Gmail Sent.",
          false,
          true,
        );
      }
      const updated = await tx.update(recordsRequestsTable).set({
        gmailSentMessageId: sent.messageId, gmailSentAt: sent.sentAt, gmailThreadId: sent.threadId,
        gmailDraftId: null, status: "Sent", dateSent: newYorkCalendarDate(sent.sentAt), nextAction: "Monitor for response",
      }).where(and(eq(recordsRequestsTable.id, requestId), eq(recordsRequestsTable.gmailDraftId, request.gmailDraftId!))).returning({ id: recordsRequestsTable.id });
      if (!updated.length) throw new StageOneGmailSendError("Sent Gmail delivery could not be persisted safely.", false, true);
      return { requestId, sentMessageId: sent.messageId, sentAt: sent.sentAt.toISOString() };
    });
    if ("kind" in result && result.kind === "replacement-queued") {
      return result;
    }
    await stageOneGmailSendDependencies.afterSendTransactionCommit();
    return result;
  } catch (error) {
    // Once Gmail has been attempted, a transaction/commit failure must reconcile
    // before a worker can report failure. Never retry an ambiguous outcome.
    if (attempted) {
      try {
        const context = reconciliation as unknown as {
          threadId: string;
          input: { to: string; subject: string; body: string; attachment?: GmailDraftAttachment };
        };
        const sent = await gmailDraftOperations.findSent(context.threadId, context.input);
        if (sent) {
          const updated = await db.update(recordsRequestsTable).set({
            gmailSentMessageId: sent.messageId, gmailSentAt: sent.sentAt, gmailThreadId: sent.threadId,
            gmailDraftId: null, status: "Sent", dateSent: newYorkCalendarDate(sent.sentAt), nextAction: "Monitor for response",
          }).where(eq(recordsRequestsTable.id, requestId)).returning({ id: recordsRequestsTable.id });
          if (updated.length) return { requestId, sentMessageId: sent.messageId, sentAt: sent.sentAt.toISOString() };
        }
      } catch (reconcileError) {
        if (reconcileError instanceof GmailDraftError && [401, 403, 429].includes(reconcileError.status)) {
          throw gmailReviewError(reconcileError, "Gmail send outcome is uncertain; review Gmail Sent.");
        }
      }
    }
    if (attempted) throw new StageOneGmailSendError("Gmail send outcome is uncertain; review Gmail Sent.", false, true);
    throw error;
  }
}

export async function mostRecentConfirmedStageOneSend() {
  const [row] = await db.select({ sentAt: recordsRequestsTable.gmailSentAt }).from(recordsRequestsTable)
    .where(and(
      inArray(recordsRequestsTable.stage, ["Stage 1", "Stage 2"]),
      isNotNull(recordsRequestsTable.gmailSentAt),
    ))
    .orderBy(desc(recordsRequestsTable.gmailSentAt)).limit(1);
  return row?.sentAt ?? null;
}