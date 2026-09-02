import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  publicEntitiesTable,
  recordsRequestCountersTable,
  recordsRequestsTable,
} from "@workspace/db";
import type {
  Stage1RecordsRequestBatchPreview,
  Stage1RecordsRequestBatchResult,
} from "@workspace/api-zod";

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

async function loadEligibleEntities(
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

  const ordered = input.publicEntityIds.map((id) => byId.get(id)!);
  const nonOhio = ordered.filter(
    (entity) => entity.state.trim().toUpperCase() !== "OH",
  );
  if (nonOhio.length > 0) {
    throw new Stage1BatchValidationError(
      `Only Ohio public entities are eligible: ${nonOhio.map((entity) => entity.officialName).join(", ")}.`,
    );
  }

  const invalidEmail = ordered.filter(
    (entity) => !isValidRecordsEmail(entity.publicRecordsEmail),
  );
  if (invalidEmail.length > 0) {
    throw new Stage1BatchValidationError(
      `A valid public-records email is required: ${invalidEmail.map((entity) => entity.officialName).join(", ")}.`,
    );
  }

  return ordered;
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

export async function createStage1RecordsRequests(
  input: Stage1BatchInput,
): Promise<Stage1RecordsRequestBatchResult> {
  return db.transaction(async (tx) => {
    const entities = await loadEligibleEntities(tx, input);
    const existing = await findExistingStage1Requests(tx, input);
    const skippedEntityIds = new Set(
      existing.map((request) => request.publicEntityId),
    );
    const createdRequestIds: string[] = [];

    for (const entity of entities) {
      if (skippedEntityIds.has(entity.id)) continue;

      const identity = await allocateRecordsRequestIdentity(tx, "OH");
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
          requestText: buildStage1RequestText(
            entity.officialName,
            input.recordsStartDate,
            input.recordsEndDate,
          ),
          recipientEmail: entity.publicRecordsEmail,
          portalUrl: entity.publicRecordsPortalUrl,
          recordsStartDate: input.recordsStartDate,
          recordsEndDate: input.recordsEndDate,
          dateSent: null,
          nextAction: "Create Gmail draft",
          followUpDate: null,
          gmailDraftId: null,
          gmailThreadId: null,
          gmailDraftCreatedAt: null,
        })
        .onConflictDoNothing()
        .returning({ id: recordsRequestsTable.id });

      if (created) {
        createdRequestIds.push(created.id);
      } else {
        skippedEntityIds.add(entity.id);
      }
    }

    return {
      createdCount: createdRequestIds.length,
      skippedCount: skippedEntityIds.size,
      createdRequestIds,
      skippedPublicEntityIds: input.publicEntityIds.filter((id) =>
        skippedEntityIds.has(id),
      ),
    };
  });
}