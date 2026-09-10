import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  db,
  insertReviewItemSchema,
  reviewItemsTable,
  type ReviewItem,
  type ReviewItemStatus,
} from "@workspace/db";

export interface CreateReviewItemInput {
  reviewType: string;
  idempotencyKey: string;
  processingJobId?: string | null;
  relatedRecordType?: string | null;
  relatedRecordId?: string | null;
  summary: string;
  proposedData?: Record<string, unknown> | null;
  status?: ReviewItemStatus;
  resolutionNotes?: string | null;
  resolvedAt?: Date | null;
}

import { lockExistingRequestLifecycle } from "./request-lifecycle-lock";

type ReviewItemDbExecutor = Pick<typeof db, "insert" | "select"> & {
  execute?: typeof db.execute;
};

function normalizeOptional(value: string | null | undefined) {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function permanentId() {
  return `REV-${randomUUID().toUpperCase()}`;
}

export async function createReviewItem(
  input: CreateReviewItemInput,
  executor: ReviewItemDbExecutor = db,
): Promise<ReviewItem> {
  const relatedRecordType = normalizeOptional(input.relatedRecordType);
  const relatedRecordId = normalizeOptional(input.relatedRecordId);

  if (relatedRecordType === "records_request" && relatedRecordId && executor === db) {
    return db.transaction((tx) => createReviewItem(input, tx));
  }
  if (
    relatedRecordType === "records_request" &&
    relatedRecordId &&
    executor.execute &&
    !(await lockExistingRequestLifecycle(
      executor as Pick<typeof db, "execute" | "select">,
      relatedRecordId,
    ))
  ) {
    throw new Error(`Cannot create review: Request ${relatedRecordId} no longer exists.`);
  }

  if ((relatedRecordType === null) !== (relatedRecordId === null)) {
    throw new Error(
      "relatedRecordType and relatedRecordId must be supplied together.",
    );
  }

  const values = {
    id: permanentId(),
    reviewType: input.reviewType.trim(),
    idempotencyKey: input.idempotencyKey.trim(),
    processingJobId: normalizeOptional(input.processingJobId),
    relatedRecordType,
    relatedRecordId,
    summary: input.summary.trim(),
    proposedData: input.proposedData ?? null,
    status: input.status ?? "Open",
    resolutionNotes: normalizeOptional(input.resolutionNotes),
    resolvedAt: input.resolvedAt ?? null,
  };

  insertReviewItemSchema.parse(values);

  const [created] = await executor
    .insert(reviewItemsTable)
    .values(values)
    .onConflictDoNothing({
      target: [reviewItemsTable.reviewType, reviewItemsTable.idempotencyKey],
    })
    .returning();

  if (created) return created;

  const [existing] = await executor
    .select()
    .from(reviewItemsTable)
    .where(
      and(
        eq(reviewItemsTable.reviewType, values.reviewType),
        eq(reviewItemsTable.idempotencyKey, values.idempotencyKey),
      ),
    );

  if (!existing) {
    throw new Error(
      "Review item creation conflicted, but the existing item could not be read.",
    );
  }

  return existing;
}