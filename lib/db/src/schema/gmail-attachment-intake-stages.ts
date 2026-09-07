import { sql } from "drizzle-orm";
import { check, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { recordsRequestsTable } from "./records-requests";
import { deliveriesTable } from "./deliveries";
import { deliverySourceFilesTable } from "./delivery-source-files";

export const gmailAttachmentIntakeStagesTable = pgTable(
  "gmail_attachment_intake_stages",
  {
    id: text("id").primaryKey(),
    gmailMessageId: text("gmail_message_id").notNull(),
    gmailAttachmentId: text("gmail_attachment_id").notNull(),
    recordsRequestId: text("records_request_id").notNull().references(() => recordsRequestsTable.id, { onDelete: "cascade" }),
    deliveryId: text("delivery_id").references(() => deliveriesTable.id, { onDelete: "cascade" }),
    sourceFileId: text("source_file_id").references(() => deliverySourceFilesTable.id, { onDelete: "set null" }),
    objectPath: text("object_path").notNull(),
    originalFilename: text("original_filename").notNull(),
    contentType: text("content_type").notNull(),
    expectedSizeBytes: integer("expected_size_bytes").notNull(),
    state: text("state").notNull().default("Pending"),
    sha256: text("sha256"),
    storageGeneration: text("storage_generation"),
    storedSizeBytes: integer("stored_size_bytes"),
    lastError: text("last_error"),
    storedAt: timestamp("stored_at", { withTimezone: true }),
    committedAt: timestamp("committed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => ({
    messageAttachmentUnique: uniqueIndex("gmail_attachment_intake_message_attachment_idx")
      .on(table.gmailMessageId, table.gmailAttachmentId),
    stateCheck: check("gmail_attachment_intake_state_check",
      sql`${table.state} IN ('Pending', 'Stored', 'Committed', 'Problem')`),
  }),
);

export type GmailAttachmentIntakeStage = typeof gmailAttachmentIntakeStagesTable.$inferSelect;