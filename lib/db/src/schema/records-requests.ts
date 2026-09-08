import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import { date, integer, pgTable, text, timestamp, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { publicEntitiesTable } from "./public-entities";

export const recordsRequestsTable = pgTable(
  "records_requests",
  {
    id: text("id").primaryKey(),
    publicEntityId: text("public_entity_id")
      .notNull()
      .references(() => publicEntitiesTable.id),
    state: text("state").notNull(),
    sequenceNumber: integer("sequence_number").notNull(),
    shortTitle: text("short_title").notNull(),
    stage: text("stage").notNull(),
    status: text("status").notNull(),
    requestText: text("request_text").notNull(),
    recipientEmail: text("recipient_email"),
    portalUrl: text("portal_url"),
    recordsStartDate: date("records_start_date", { mode: "string" }),
    recordsEndDate: date("records_end_date", { mode: "string" }),
    dateSent: date("date_sent", { mode: "string" }),
    externalCaseNumber: text("external_case_number"),
    nextAction: text("next_action"),
    followUpDate: date("follow_up_date", { mode: "string" }),
    notes: text("notes"),
    gmailDraftId: text("gmail_draft_id"),
    gmailThreadId: text("gmail_thread_id"),
    gmailDraftCreatedAt: timestamp("gmail_draft_created_at", {
      withTimezone: true,
    }),
    gmailSentMessageId: text("gmail_sent_message_id"),
    gmailSentAt: timestamp("gmail_sent_at", { withTimezone: true }),
    stageOneAutomationStartedAt: timestamp("stage_one_automation_started_at", {
      withTimezone: true,
    }),
    stageTwoAutomationAuthorizedAt: timestamp("stage_two_automation_authorized_at", {
      withTimezone: true,
    }),
    stageOneAutomationAttentionAt: timestamp("stage_one_automation_attention_at", {
      withTimezone: true,
    }),
    stageOneAutomationPreparingAt: timestamp("stage_one_automation_preparing_at", {
      withTimezone: true,
    }),
    stageOneAutomationPreparationOwner: text(
      "stage_one_automation_preparation_owner",
    ),
    originatingStageOneRequestId: text("originating_stage_one_request_id")
      .references((): AnyPgColumn => recordsRequestsTable.id),
    vendorListSourceFileId: text("vendor_list_source_file_id"),
    vendorListSourceSha256: text("vendor_list_source_sha256"),
    outboundAttachmentPath: text("outbound_attachment_path"),
    outboundAttachmentSha256: text("outbound_attachment_sha256"),
    outboundAttachmentGeneration: text("outbound_attachment_generation"),
    outboundAttachmentSizeBytes: integer("outbound_attachment_size_bytes"),
    outboundAttachmentName: text("outbound_attachment_name"),
    outboundAttachmentContentType: text("outbound_attachment_content_type"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    stateSequenceUnique: uniqueIndex("records_requests_state_sequence_idx").on(
      table.state,
      table.sequenceNumber,
    ),
    stageOneEntityDateRangeUnique: uniqueIndex(
      "records_requests_stage_one_entity_date_range_idx",
    )
      .on(
        table.publicEntityId,
        table.recordsStartDate,
        table.recordsEndDate,
      )
      .where(
        sql`${table.stage} = 'Stage 1' and ${table.recordsStartDate} is not null and ${table.recordsEndDate} is not null`,
      ),
    gmailSentMessageUnique: uniqueIndex(
      "records_requests_gmail_sent_message_idx",
    ).on(table.gmailSentMessageId),
    stageTwoSourceUnique: uniqueIndex(
      "records_requests_stage_two_source_idx",
    )
      .on(table.originatingStageOneRequestId, table.vendorListSourceSha256)
      .where(sql`${table.stage} = 'Stage 2'`),
  }),
);

export const insertRecordsRequestSchema = createInsertSchema(
  recordsRequestsTable,
).omit({ createdAt: true, updatedAt: true });

export type InsertRecordsRequest = z.infer<typeof insertRecordsRequestSchema>;
export type RecordsRequest = typeof recordsRequestsTable.$inferSelect;