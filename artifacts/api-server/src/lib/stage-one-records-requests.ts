import { and, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  db,
  publicEntitiesTable,
  recordsRequestCountersTable,
  recordsRequestsTable,
} from "@workspace/db";
import type {
  Stage1RecordsRequestBatchPreview,
  Stage1RecordsRequestBatchResult,
  AutomaticStage1RecordsRequestBatchPreview,
  AutomaticStage1RecordsRequestBatchResult,
} from "@workspace/api-zod";
import { enqueueJob } from "../jobs/queue";
import { gmailDraftOperations } from "./gmailDrafts";
import { GmailDraftError } from "./gmailDrafts";
import type { GmailDraftCorrelationIndex } from "./gmailDrafts";
import {
  getStageOneGmailSendSettings,
  stageOneGmailInput,
  STAGE_ONE_GMAIL_SEND_JOB_TYPE,
} from "./stage-one-gmail-send";
import { logger } from "./logger";
import { createReviewItem } from "./review-items";
import { stageTwoGmailInput } from "./stage-two-records-requests";
import { automaticStageOneDependencies } from "./stage-one-gmail-preparation-lease";

export { automaticStageOneDependencies } from "./stage-one-gmail-preparation-lease";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type SelectionExecutor = Pick<Transaction, "select">;
type InsertExecutor = Pick<Transaction, "insert">;

export type Stage1BatchInput = {
  publicEntityIds: string[];
  recordsStartDate: string;
  recordsEndDate: string;
};

type EligibleEntity = {
  id: string;
  officialName: string;
  state: string;
  publicRecordsEmail: string | null;
  publicRecordsPortalUrl: string | null;
};

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const readableDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export class Stage1BatchValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Stage1BatchValidationError";
  }
}

export class AutomaticDraftCrashSimulationError extends Error {}
class AutomaticDraftPreparationLeaseLostError extends Error {}
export class AutomaticDraftPreparationDeferredError extends Error {
  constructor(readonly runAt: Date) {
    super("Automatic Gmail preparation is already in progress.");
    this.name = "AutomaticDraftPreparationDeferredError";
  }
}
export const STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE =
  "stage-one.gmail.prepare";

export const stageOneRequestConflictMessage =
  "A Stage 1 request already exists for this Public Entity and date range.";

const stageOneRequestConstraint =
  "records_requests_stage_one_entity_date_range_idx";

export function isStageOneRequestConflict(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;

  while (typeof current === "object" && current !== null && !seen.has(current)) {
    if (
      "code" in current &&
      (current as { code?: string }).code === "23505" &&
      "constraint" in current &&
      (current as { constraint?: string }).constraint ===
        stageOneRequestConstraint
    ) {
      return true;
    }
    seen.add(current);
    current =
      "cause" in current
        ? (current as { cause?: unknown }).cause
        : undefined;
  }

  return false;
}

export function permanentRecordsRequestId(
  state: string,
  sequenceNumber: number,
): string {
  return `${state}-PRR-${String(sequenceNumber).padStart(6, "0")}`;
}

export function isValidRecordsEmail(
  value: string | null | undefined,
): value is string {
  return Boolean(
    value &&
      value.length <= 320 &&
      !/[\r\n]/.test(value) &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
  );
}

function parseIsoDate(value: string): Date | null {
  if (!datePattern.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10) === value ? date : null;
}

export function validateStage1DateRange(
  recordsStartDate: string,
  recordsEndDate: string,
): string | null {
  const start = parseIsoDate(recordsStartDate);
  const end = parseIsoDate(recordsEndDate);
  if (!start || !end) {
    return "Records start and end dates must be valid dates in YYYY-MM-DD format.";
  }
  if (start.getTime() > end.getTime()) {
    return "Records start date must be on or before the records end date.";
  }
  return null;
}

export function buildStage1RequestText(
  districtName: string,
  recordsStartDate: string,
  recordsEndDate: string,
): string {
  const start = parseIsoDate(recordsStartDate);
  const end = parseIsoDate(recordsEndDate);
  if (!start || !end) {
    throw new Stage1BatchValidationError(
      "Records start and end dates must be valid dates in YYYY-MM-DD format.",
    );
  }

  return `Hello,

Pursuant to Ohio Revised Code §149.43, please provide an electronic copy of an existing report, list, index, or database export that identifies all vendors or payees with financial activity involving ${districtName} from ${readableDateFormatter.format(start)} through ${readableDateFormatter.format(end)}.

The record(s) must include:

1. Vendor/payee name
2. Vendor/payee ID, number, or code

If available, please provide the record in CSV or Excel format.

If this request cannot be fulfilled as stated, pursuant to Ohio Revised Code §149.43(B)(2), please explain how the relevant records are kept so that I may revise the request accordingly.

Thank you for your time.`;
}

export function validateStage1BatchInput(input: Stage1BatchInput) {
  if (input.publicEntityIds.length === 0) {
    throw new Stage1BatchValidationError(
      "Select at least one Ohio public entity.",
    );
  }
  if (input.publicEntityIds.length > 1000) {
    throw new Stage1BatchValidationError(
      "A batch cannot contain more than 1,000 public entities.",
    );
  }
  if (new Set(input.publicEntityIds).size !== input.publicEntityIds.length) {
    throw new Stage1BatchValidationError(
      "Each public entity may be selected only once.",
    );
  }
  const dateError = validateStage1DateRange(
    input.recordsStartDate,
    input.recordsEndDate,
  );
  if (dateError) throw new Stage1BatchValidationError(dateError);
}

async function loadSelectedEntities(
  executor: SelectionExecutor,
  input: Stage1BatchInput,
): Promise<EligibleEntity[]> {
  validateStage1BatchInput(input);
  const selected = await executor
    .select({
      id: publicEntitiesTable.id,
      officialName: publicEntitiesTable.officialName,
      state: publicEntitiesTable.state,
      publicRecordsEmail: publicEntitiesTable.publicRecordsEmail,
      publicRecordsPortalUrl: publicEntitiesTable.publicRecordsPortalUrl,
    })
    .from(publicEntitiesTable)
    .where(inArray(publicEntitiesTable.id, input.publicEntityIds));

  const byId = new Map(selected.map((entity) => [entity.id, entity]));
  const missingIds = input.publicEntityIds.filter((id) => !byId.has(id));
  if (missingIds.length > 0) {
    throw new Stage1BatchValidationError(
      `Public entities not found: ${missingIds.join(", ")}.`,
    );
  }

  return input.publicEntityIds.map((id) => byId.get(id)!);
}

function entityBlockReason(entity: EligibleEntity): string | null {
  if (entity.state.trim().toUpperCase() !== "OH") {
    return "Only Ohio Custodians are eligible for automatic Stage 1.";
  }
  if (!entity.publicRecordsEmail && entity.publicRecordsPortalUrl) {
    return "Portal-only Custodians require manual handling.";
  }
  if (!isValidRecordsEmail(entity.publicRecordsEmail)) {
    return "A valid public-records email is required.";
  }
  return null;
}

async function loadEligibleEntities(
  executor: SelectionExecutor,
  input: Stage1BatchInput,
): Promise<EligibleEntity[]> {
  const entities = await loadSelectedEntities(executor, input);
  const blocked = entities.filter(entityBlockReason);
  if (blocked.length > 0) {
    throw new Stage1BatchValidationError(
      `Only Ohio public entities with a valid public-records email are eligible: ${blocked.map((entity) => entity.officialName).join(", ")}.`,
    );
  }
  return entities;
}

async function findExistingStage1Requests(
  executor: SelectionExecutor,
  input: Stage1BatchInput,
) {
  return executor
    .select({
      id: recordsRequestsTable.id,
      publicEntityId: recordsRequestsTable.publicEntityId,
    })
    .from(recordsRequestsTable)
    .where(
      and(
        inArray(recordsRequestsTable.publicEntityId, input.publicEntityIds),
        eq(recordsRequestsTable.stage, "Stage 1"),
        eq(recordsRequestsTable.recordsStartDate, input.recordsStartDate),
        eq(recordsRequestsTable.recordsEndDate, input.recordsEndDate),
      ),
    );
}

export async function allocateRecordsRequestIdentity(
  executor: InsertExecutor,
  state: string,
) {
  const [counter] = await executor
    .insert(recordsRequestCountersTable)
    .values({ state, lastNumber: 1 })
    .onConflictDoUpdate({
      target: recordsRequestCountersTable.state,
      set: {
        lastNumber: sql`${recordsRequestCountersTable.lastNumber} + 1`,
      },
    })
    .returning({ lastNumber: recordsRequestCountersTable.lastNumber });

  return {
    sequenceNumber: counter.lastNumber,
    id: permanentRecordsRequestId(state, counter.lastNumber),
  };
}

export async function previewStage1RecordsRequests(
  input: Stage1BatchInput,
): Promise<Stage1RecordsRequestBatchPreview> {
  const entities = await loadEligibleEntities(db, input);
  const existing = await findExistingStage1Requests(db, input);
  const existingByEntity = new Map(
    existing.map((request) => [request.publicEntityId, request.id]),
  );
  const previewEntities = entities.map((entity) => {
    const existingRequestId = existingByEntity.get(entity.id) ?? null;
    return {
      publicEntityId: entity.id,
      officialName: entity.officialName,
      recipientEmail: entity.publicRecordsEmail!,
      portalUrl: entity.publicRecordsPortalUrl,
      status: existingRequestId
        ? ("already_exists" as const)
        : ("ready" as const),
      existingRequestId,
      requestText: buildStage1RequestText(
        entity.officialName,
        input.recordsStartDate,
        input.recordsEndDate,
      ),
    };
  });

  const readyCount = previewEntities.filter(
    (entity) => entity.status === "ready",
  ).length;
  return {
    selectedCount: previewEntities.length,
    readyCount,
    skippedCount: previewEntities.length - readyCount,
    recordsStartDate: input.recordsStartDate,
    recordsEndDate: input.recordsEndDate,
    entities: previewEntities,
    exampleRequestText: previewEntities[0].requestText,
  };
}

export async function previewAutomaticStage1RecordsRequests(
  input: Stage1BatchInput,
): Promise<AutomaticStage1RecordsRequestBatchPreview> {
  const entities = await loadSelectedEntities(db, input);
  const existing = await findExistingStage1Requests(db, input);
  const existingByEntity = new Map(existing.map((request) => [request.publicEntityId, request.id]));
  const previewEntities = entities.map((entity) => {
    const blockReason = entityBlockReason(entity);
    const existingRequestId = existingByEntity.get(entity.id) ?? null;
    return {
      publicEntityId: entity.id, officialName: entity.officialName,
      recipientEmail: entity.publicRecordsEmail, portalUrl: entity.publicRecordsPortalUrl,
      status: blockReason ? "blocked" as const : existingRequestId ? "already_exists" as const : "ready" as const,
      existingRequestId, blockReason,
      requestText: buildStage1RequestText(entity.officialName, input.recordsStartDate, input.recordsEndDate),
    };
  });
  const readyCount = previewEntities.filter((entity) => entity.status === "ready").length;
  return {
    selectedCount: previewEntities.length, readyCount,
    skippedCount: previewEntities.length - readyCount,
    recordsStartDate: input.recordsStartDate, recordsEndDate: input.recordsEndDate,
    entities: previewEntities, exampleRequestText: previewEntities[0]!.requestText,
  };
}

/** Legacy manual batch creation: creates request records only. */
export async function createStage1RecordsRequests(
  input: Stage1BatchInput,
): Promise<Stage1RecordsRequestBatchResult> {
  return db.transaction(async (tx) => {
    const entities = await loadEligibleEntities(tx, input);
    const existing = await findExistingStage1Requests(tx, input);
    const skippedEntityIds = new Set(existing.map((request) => request.publicEntityId));
    const createdRequestIds: string[] = [];
    for (const entity of entities) {
      if (skippedEntityIds.has(entity.id)) continue;
      const identity = await allocateRecordsRequestIdentity(tx, "OH");
      const [created] = await tx.insert(recordsRequestsTable).values({
        id: identity.id, publicEntityId: entity.id, state: "OH",
        sequenceNumber: identity.sequenceNumber, shortTitle: "Vendor/payee list",
        stage: "Stage 1", status: "Draft",
        requestText: buildStage1RequestText(entity.officialName, input.recordsStartDate, input.recordsEndDate),
        recipientEmail: entity.publicRecordsEmail, portalUrl: entity.publicRecordsPortalUrl,
        recordsStartDate: input.recordsStartDate, recordsEndDate: input.recordsEndDate,
        dateSent: null, nextAction: "Create Gmail draft", followUpDate: null,
        gmailDraftId: null, gmailThreadId: null, gmailDraftCreatedAt: null,
      }).onConflictDoNothing().returning({ id: recordsRequestsTable.id });
      if (created) createdRequestIds.push(created.id);
      else skippedEntityIds.add(entity.id);
    }
    const skippedPublicEntityIds = input.publicEntityIds.filter((id) => skippedEntityIds.has(id));
    return {
      createdCount: createdRequestIds.length,
      skippedCount: skippedPublicEntityIds.length,
      createdRequestIds,
      skippedPublicEntityIds,
    };
  });
}

export async function startAutomaticStage1RecordsRequests(
  input: Stage1BatchInput,
): Promise<AutomaticStage1RecordsRequestBatchResult> {
  const entities = await loadSelectedEntities(db, input);
  const existing = await findExistingStage1Requests(db, input);
  const existingByEntity = new Map(
    existing.map((request) => [request.publicEntityId, request.id]),
  );
  const settings = await getStageOneGmailSendSettings();
  const items: AutomaticStage1RecordsRequestBatchResult["items"] = [];
  const createdRequestIds: string[] = [];

  await db.transaction(async (batchTx) => {
  for (const entity of entities) {
    const blockReason = entityBlockReason(entity);
    if (blockReason) {
      items.push({
        publicEntityId: entity.id,
        officialName: entity.officialName,
        status: "blocked",
        reason: blockReason,
        requestId: null,
        gmailDraftId: null,
        jobId: null,
      });
      continue;
    }

    const existingRequestId = existingByEntity.get(entity.id);
    let requestId = existingRequestId ?? null;
    if (existingRequestId) {
      const [existingRequest] = await batchTx
        .select({
          id: recordsRequestsTable.id,
          stageOneAutomationStartedAt: recordsRequestsTable.stageOneAutomationStartedAt,
          stageOneAutomationAttentionAt: recordsRequestsTable.stageOneAutomationAttentionAt,
          status: recordsRequestsTable.status,
          dateSent: recordsRequestsTable.dateSent,
          gmailSentMessageId: recordsRequestsTable.gmailSentMessageId,
          gmailDraftId: recordsRequestsTable.gmailDraftId,
        })
        .from(recordsRequestsTable)
        .where(eq(recordsRequestsTable.id, existingRequestId));
      if (existingRequest?.stageOneAutomationAttentionAt) {
        items.push({
          publicEntityId: entity.id,
          officialName: entity.officialName,
          status: "attention",
          reason: "This automatic request requires review and was not retried.",
          requestId: existingRequest.id,
          gmailDraftId: existingRequest.gmailDraftId,
          jobId: null,
        });
        continue;
      } else if (
        existingRequest?.stageOneAutomationStartedAt &&
        !existingRequest.dateSent &&
        !existingRequest.gmailSentMessageId &&
        existingRequest.status !== "Sent" &&
        !existingRequest.gmailDraftId
      ) {
        requestId = existingRequest.id;
      } else {
      items.push({
        publicEntityId: entity.id,
        officialName: entity.officialName,
        status: "already_exists",
        reason: "A matching Stage 1 request already exists and was not changed.",
        requestId: existingRequestId,
        gmailDraftId: null,
        jobId: null,
      });
      continue;
      }
    }

    if (!requestId) {
      const created = await (async () => {
        const tx = batchTx;
        const identity = await allocateRecordsRequestIdentity(tx, "OH");
        const requestText = buildStage1RequestText(
          entity.officialName,
          input.recordsStartDate,
          input.recordsEndDate,
        );
        const [created] = await tx
          .insert(recordsRequestsTable)
          .values({
            id: identity.id,
            publicEntityId: entity.id,
            state: "OH",
            sequenceNumber: identity.sequenceNumber,
            shortTitle: "Vendor/payee list",
            stage: "Stage 1",
            status: "Draft",
            requestText,
            recipientEmail: entity.publicRecordsEmail,
            portalUrl: entity.publicRecordsPortalUrl,
            recordsStartDate: input.recordsStartDate,
            recordsEndDate: input.recordsEndDate,
            dateSent: null,
            nextAction: "Prepare automatic Gmail draft",
            followUpDate: null,
            gmailDraftId: null,
            gmailThreadId: null,
            gmailDraftCreatedAt: null,
            stageOneAutomationStartedAt: new Date(),
            stageTwoAutomationAuthorizedAt: new Date(),
            stageOneAutomationAttentionAt: null,
            stageOneAutomationPreparingAt: null,
          })
          .onConflictDoNothing()
          .returning({ id: recordsRequestsTable.id });
        if (!created) return null;
        const job = await enqueueJob({
          jobType: STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE,
          idempotencyKey: created.id,
          relatedRecordType: "records_request",
          relatedRecordId: created.id,
          payload: { requestId: created.id },
          maxAttempts: 10,
        }, tx);
        return { requestId: created.id, jobId: job.id };
      })();
      if (!created) {
        const [raced] = await batchTx.select({
          id: recordsRequestsTable.id,
          stageOneAutomationStartedAt: recordsRequestsTable.stageOneAutomationStartedAt,
          stageOneAutomationAttentionAt: recordsRequestsTable.stageOneAutomationAttentionAt,
          gmailDraftId: recordsRequestsTable.gmailDraftId,
        }).from(recordsRequestsTable).where(and(
          eq(recordsRequestsTable.publicEntityId, entity.id),
          eq(recordsRequestsTable.stage, "Stage 1"),
          eq(recordsRequestsTable.recordsStartDate, input.recordsStartDate),
          eq(recordsRequestsTable.recordsEndDate, input.recordsEndDate),
        )).limit(1);
        if (!raced?.stageOneAutomationStartedAt || raced.stageOneAutomationAttentionAt || raced.gmailDraftId) {
          items.push({
            publicEntityId: entity.id, officialName: entity.officialName,
            status: raced?.stageOneAutomationAttentionAt ? "attention" : "already_exists",
            reason: raced?.stageOneAutomationAttentionAt
              ? "This automatic request requires review and was not retried."
              : "A matching Stage 1 request already exists and was not changed.",
            requestId: raced?.id ?? null, gmailDraftId: raced?.gmailDraftId ?? null, jobId: null,
          });
          continue;
        }
        requestId = raced.id;
      } else {
        requestId = created.requestId;
        createdRequestIds.push(created.requestId);
        items.push({
          publicEntityId: entity.id,
          officialName: entity.officialName,
          status: "scheduled",
          reason: "Scheduled for durable Gmail draft preparation. Nothing was sent.",
          requestId,
          gmailDraftId: null,
          jobId: created.jobId,
        });
        continue;
      }
    }

    try {
      const job = await enqueueJob({
        jobType: STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE,
        idempotencyKey: requestId,
        relatedRecordType: "records_request",
        relatedRecordId: requestId,
        payload: { requestId },
        maxAttempts: 10,
      }, batchTx);
      items.push({
        publicEntityId: entity.id,
        officialName: entity.officialName,
        status: "scheduled",
        reason: "Scheduled for durable Gmail draft preparation. Nothing was sent.",
        requestId,
        gmailDraftId: null,
        jobId: job.id,
      });
    } catch (error) {
      logger.error(
        { err: error, publicEntityId: entity.id },
        "Automatic Stage 1 item failed",
      );
      items.push({
        publicEntityId: entity.id,
        officialName: entity.officialName,
        status: "failed",
        reason: error instanceof Error ? error.message : "Preparation scheduling failed. Nothing was sent.",
        requestId,
        gmailDraftId: null,
        jobId: null,
      });
    }
  }
  });

  const scheduledItems = items.filter((item) => item.status === "scheduled");
  const skippedItems = items.filter((item) => item.status !== "scheduled");
  return {
    createdCount: createdRequestIds.length,
    skippedCount: skippedItems.length,
    createdRequestIds,
    skippedPublicEntityIds: skippedItems.map((item) => item.publicEntityId),
    preparedCount: 0,
    queuedCount: scheduledItems.length,
    scheduledCount: scheduledItems.length,
    blockedCount: items.filter((item) => item.status === "blocked").length,
    failedCount: items.filter((item) => item.status === "failed").length,
    queuePaused: settings.paused,
    items,
  };
}

export async function prepareAutomaticStageOneRequest(
  requestId: string,
  correlationIndex?: GmailDraftCorrelationIndex,
) {
  const preparationLeaseTtlMs =
    automaticStageOneDependencies.preparationLeaseTtlMs;
  const now = new Date();
  const preparationOwner = randomUUID();
  const claimed = await db.transaction(async (tx) => {
    const [request] = await tx.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, requestId))
      .for("update", { of: recordsRequestsTable });
    if (
      !request ||
      (request.stage === "Stage 1" && !request.stageOneAutomationStartedAt) ||
      (request.stage === "Stage 2" &&
        (!request.stageTwoAutomationAuthorizedAt || !request.originatingStageOneRequestId)) ||
      request.stageOneAutomationAttentionAt ||
      !["Stage 1", "Stage 2"].includes(request.stage)
    ) {
      throw new Error("Automatic request requires manual recovery.");
    }
    if (
      request.stageOneAutomationPreparingAt &&
      now.getTime() - request.stageOneAutomationPreparingAt.getTime() <
        preparationLeaseTtlMs
    ) {
      throw new AutomaticDraftPreparationDeferredError(
        new Date(
          request.stageOneAutomationPreparingAt.getTime() +
            preparationLeaseTtlMs,
        ),
      );
    }
    await tx.update(recordsRequestsTable).set({
      stageOneAutomationPreparingAt: now,
      stageOneAutomationPreparationOwner: preparationOwner,
    }).where(eq(recordsRequestsTable.id, request.id));
    return request;
  });

  let draft;
  try {
    if (claimed.gmailDraftId && claimed.gmailThreadId) {
      draft = { draftId: claimed.gmailDraftId, threadId: claimed.gmailThreadId };
    } else {
      const input = claimed.stage === "Stage 2"
        ? await stageTwoGmailInput({ ...claimed, recipientEmail: claimed.recipientEmail! })
        : stageOneGmailInput({ ...claimed, recipientEmail: claimed.recipientEmail! });
      let correlated;
      try {
        correlated = correlationIndex
          ? correlationIndex.find(input)
          : await gmailDraftOperations.findDraftByCorrelation(input);
      } catch (error) {
        await renewAutomaticPreparationLease(requestId, preparationOwner);
        await markAutomaticDraftAttention(
          requestId,
          preparationOwner,
          "draft-search",
          "Gmail drafts could not be reconciled safely before creation.",
        );
        throw new Error("Gmail draft reconciliation failed. Nothing was sent; manual review is required.");
      }
      await renewAutomaticPreparationLease(requestId, preparationOwner);
      if (correlated.length > 1) {
        await markAutomaticDraftAttention(
          requestId,
          preparationOwner,
          "multiple-drafts",
          `Multiple exact Gmail drafts match this automatic ${claimed.stage} request.`,
          { draftIds: correlated.map((match) => match.draftId) },
        );
        throw new Error("Multiple matching Gmail drafts require manual review. Nothing was sent.");
      }
      if (correlated[0]) {
        draft = correlated[0];
      } else {
        draft = await gmailDraftOperations.create(input);
        correlationIndex?.add(input, draft);
        await automaticStageOneDependencies.afterDraftCreateBeforePersistence();
      }
    }
  } catch (error) {
    if (
      error instanceof AutomaticDraftCrashSimulationError ||
      error instanceof AutomaticDraftPreparationLeaseLostError
    ) throw error;
    const [attention] = await db.select({
      attentionAt: recordsRequestsTable.stageOneAutomationAttentionAt,
    }).from(recordsRequestsTable).where(eq(recordsRequestsTable.id, requestId));
    if (attention?.attentionAt) throw error;
    const ambiguous = !(error instanceof GmailDraftError && [400, 401, 403].includes(error.status));
    await db.update(recordsRequestsTable).set({
      stageOneAutomationPreparingAt: null,
      stageOneAutomationPreparationOwner: null,
      ...(ambiguous ? {
        stageOneAutomationAttentionAt: new Date(),
        nextAction: "Review automatic Gmail draft outcome",
      } : { nextAction: "Retry automatic Gmail draft preparation" }),
    }).where(and(
      eq(recordsRequestsTable.id, requestId),
      eq(recordsRequestsTable.stageOneAutomationPreparationOwner, preparationOwner),
    ));
    if (ambiguous) {
      await createReviewItem({
        reviewType: "stage-one.gmail.automatic-draft",
        idempotencyKey: `${requestId}:draft-outcome`,
        relatedRecordType: "records_request",
        relatedRecordId: requestId,
        summary: "Automatic Gmail draft outcome is uncertain; review Gmail before recovery.",
        proposedData: { requestId },
      });
      throw new Error("Gmail draft outcome is uncertain. Nothing was sent; manual review is required.");
    }
    throw new Error("Gmail draft preparation failed. The automatic start can be retried.");
  }

  try {
    await db.transaction(async (tx) => {
      const persisted = await tx.update(recordsRequestsTable).set({
        gmailDraftId: draft.draftId, gmailThreadId: draft.threadId,
        gmailDraftCreatedAt: new Date(), stageOneAutomationPreparingAt: null,
        stageOneAutomationPreparationOwner: null,
        status: "Draft", nextAction: "Review Gmail draft",
      }).where(and(
        eq(recordsRequestsTable.id, requestId),
        eq(recordsRequestsTable.stageOneAutomationPreparationOwner, preparationOwner),
      )).returning({ id: recordsRequestsTable.id });
      if (!persisted[0]) throw new AutomaticDraftPreparationLeaseLostError();
    });
  } catch (error) {
    if (error instanceof AutomaticDraftPreparationLeaseLostError) throw error;
    await db.update(recordsRequestsTable).set({
      stageOneAutomationPreparingAt: null,
      stageOneAutomationPreparationOwner: null,
      stageOneAutomationAttentionAt: new Date(),
      nextAction: "Review automatic Gmail draft outcome",
    }).where(and(
      eq(recordsRequestsTable.id, requestId),
      eq(recordsRequestsTable.stageOneAutomationPreparationOwner, preparationOwner),
    ));
    await createReviewItem({
      reviewType: "stage-one.gmail.automatic-draft",
      idempotencyKey: `${requestId}:draft-persist`,
      relatedRecordType: "records_request",
      relatedRecordId: requestId,
      summary: "Automatic Gmail draft was created but could not be persisted safely.",
      proposedData: { requestId, draftId: draft.draftId },
    });
    throw new Error("Gmail draft persistence is uncertain. Nothing was sent; manual review is required.");
  }
  // This is the same Gmail refresh used by manual approval before readiness.
  const refreshed = await gmailDraftOperations.update(
    draft.draftId,
    claimed.stage === "Stage 2"
      ? await stageTwoGmailInput({ ...claimed, recipientEmail: claimed.recipientEmail! })
      : stageOneGmailInput({ ...claimed, recipientEmail: claimed.recipientEmail! }),
  );
  return db.transaction(async (tx) => {
    await tx.update(recordsRequestsTable).set({
      gmailDraftId: refreshed.draftId, gmailThreadId: refreshed.threadId,
      status: "Ready to send", nextAction: "Send Gmail draft",
    }).where(eq(recordsRequestsTable.id, requestId));
    const job = await enqueueJob({
      jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
      idempotencyKey: `${requestId}:${refreshed.draftId}`,
      relatedRecordType: "records_request", relatedRecordId: requestId,
      payload: { requestId, draftId: refreshed.draftId },
    }, tx);
    return { draftId: refreshed.draftId, jobId: job.id };
  });
}

async function markAutomaticDraftAttention(
  requestId: string,
  preparationOwner: string,
  key: string,
  summary: string,
  proposedData: Record<string, unknown> = {},
) {
  const updated = await db.update(recordsRequestsTable).set({
    stageOneAutomationPreparingAt: null,
    stageOneAutomationPreparationOwner: null,
    stageOneAutomationAttentionAt: new Date(),
    nextAction: "Review automatic Gmail draft outcome",
  }).where(and(
    eq(recordsRequestsTable.id, requestId),
    eq(recordsRequestsTable.stageOneAutomationPreparationOwner, preparationOwner),
  )).returning({ id: recordsRequestsTable.id });
  if (!updated[0]) {
    throw new AutomaticDraftPreparationLeaseLostError(
      "Automatic Gmail preparation lease ownership was lost.",
    );
  }
  await createReviewItem({
    reviewType: "stage-one.gmail.automatic-draft",
    idempotencyKey: `${requestId}:${key}`,
    relatedRecordType: "records_request",
    relatedRecordId: requestId,
    summary,
    proposedData: { requestId, ...proposedData },
  });
}

async function renewAutomaticPreparationLease(
  requestId: string,
  preparationOwner: string,
) {
  await db.transaction(async (tx) => {
    const [request] = await tx.select({
      owner: recordsRequestsTable.stageOneAutomationPreparationOwner,
    }).from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, requestId))
      .for("update", { of: recordsRequestsTable });
    if (request?.owner !== preparationOwner) {
      throw new AutomaticDraftPreparationLeaseLostError(
        "Automatic Gmail preparation lease ownership was lost.",
      );
    }
    await tx.update(recordsRequestsTable).set({
      stageOneAutomationPreparingAt: new Date(),
    }).where(and(
      eq(recordsRequestsTable.id, requestId),
      eq(recordsRequestsTable.stageOneAutomationPreparationOwner, preparationOwner),
    ));
  });
}