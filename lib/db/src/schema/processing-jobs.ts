import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const processingJobStatuses = [
  "Pending",
  "Running",
  "Completed",
  "Failed",
] as const;

export type ProcessingJobStatus = (typeof processingJobStatuses)[number];

export const processingJobsTable = pgTable(
  "processing_jobs",
  {
    id: text("id").primaryKey(),
    jobType: text("job_type").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    relatedRecordType: text("related_record_type"),
    relatedRecordId: text("related_record_id"),
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text("status").notNull().default("Pending"),
    runAt: timestamp("run_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    attemptCount: integer("attempt_count").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    claimedBy: text("claimed_by"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    claimExpiresAt: timestamp("claim_expires_at", { withTimezone: true }),
    result: jsonb("result").$type<Record<string, unknown>>(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => ({
    jobTypeIdempotencyUnique: uniqueIndex(
      "processing_jobs_job_type_idempotency_key_idx",
    ).on(table.jobType, table.idempotencyKey),
    pendingReadyIndex: index("processing_jobs_pending_ready_idx").on(
      table.status,
      table.runAt,
      table.createdAt,
    ),
    expiredClaimIndex: index("processing_jobs_expired_claim_idx").on(
      table.status,
      table.claimExpiresAt,
    ),
    statusCheck: check(
      "processing_jobs_status_check",
      sql`${table.status} IN ('Pending', 'Running', 'Completed', 'Failed')`,
    ),
    attemptCountCheck: check(
      "processing_jobs_attempt_count_check",
      sql`${table.attemptCount} >= 0 AND ${table.attemptCount} <= ${table.maxAttempts}`,
    ),
    maxAttemptsCheck: check(
      "processing_jobs_max_attempts_check",
      sql`${table.maxAttempts} > 0`,
    ),
  }),
);

export const insertProcessingJobSchema = createInsertSchema(
  processingJobsTable,
).omit({
  createdAt: true,
  updatedAt: true,
});

export type InsertProcessingJob = z.infer<typeof insertProcessingJobSchema>;
export type ProcessingJob = typeof processingJobsTable.$inferSelect;