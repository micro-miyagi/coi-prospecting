import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { processingJobsTable } from "./processing-jobs";

export const reviewItemStatuses = [
  "Open",
  "Approved",
  "Rejected",
  "Resolved",
] as const;

export type ReviewItemStatus = (typeof reviewItemStatuses)[number];

export const reviewItemsTable = pgTable(
  "review_items",
  {
    id: text("id").primaryKey(),
    reviewType: text("review_type").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    processingJobId: text("processing_job_id").references(
      () => processingJobsTable.id,
      { onDelete: "set null" },
    ),
    relatedRecordType: text("related_record_type"),
    relatedRecordId: text("related_record_id"),
    summary: text("summary").notNull(),
    proposedData: jsonb("proposed_data").$type<Record<string, unknown> | null>(),
    status: text("status").notNull().default("Open"),
    resolutionNotes: text("resolution_notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (table) => ({
    reviewTypeIdempotencyUnique: uniqueIndex(
      "review_items_review_type_idempotency_key_idx",
    ).on(table.reviewType, table.idempotencyKey),
    openItemsIndex: index("review_items_open_items_idx").on(
      table.status,
      table.createdAt,
    ),
    relatedRecordIndex: index("review_items_related_record_idx").on(
      table.relatedRecordType,
      table.relatedRecordId,
    ),
    processingJobIndex: index("review_items_processing_job_idx").on(
      table.processingJobId,
    ),
    reviewTypeNotBlank: check(
      "review_items_review_type_not_blank",
      sql`length(trim(${table.reviewType})) > 0`,
    ),
    idempotencyKeyNotBlank: check(
      "review_items_idempotency_key_not_blank",
      sql`length(trim(${table.idempotencyKey})) > 0`,
    ),
    summaryNotBlank: check(
      "review_items_summary_not_blank",
      sql`length(trim(${table.summary})) > 0`,
    ),
    relatedRecordPair: check(
      "review_items_related_record_pair_check",
      sql`(${table.relatedRecordType} IS NULL) = (${table.relatedRecordId} IS NULL)`,
    ),
    statusCheck: check(
      "review_items_status_check",
      sql`${table.status} IN ('Open', 'Approved', 'Rejected', 'Resolved')`,
    ),
  }),
);

export const insertReviewItemSchema = createInsertSchema(reviewItemsTable).omit({
  createdAt: true,
  updatedAt: true,
});

export type InsertReviewItem = z.infer<typeof insertReviewItemSchema>;
export type ReviewItem = typeof reviewItemsTable.$inferSelect;