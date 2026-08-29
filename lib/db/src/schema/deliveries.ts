import { createInsertSchema } from "drizzle-zod";
import { date, index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { z } from "zod/v4";
import { recordsRequestsTable } from "./records-requests";

export const deliveriesTable = pgTable(
  "records_request_deliveries",
  {
    id: text("id").primaryKey(),
    recordsRequestId: text("records_request_id")
      .notNull()
      .references(() => recordsRequestsTable.id, { onDelete: "cascade" }),
    dateReceived: date("date_received", { mode: "string" }).notNull(),
    deliveryType: text("delivery_type").notNull(),
    deliveryMethod: text("delivery_method").notNull(),
    senderName: text("sender_name"),
    senderEmail: text("sender_email"),
    messageSubject: text("message_subject"),
    externalReferenceNumber: text("external_reference_number"),
    shortSummary: text("short_summary").notNull(),
    notes: text("notes"),
    gmailMessageId: text("gmail_message_id"),
    gmailThreadId: text("gmail_thread_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    requestReceivedDateIndex: index(
      "records_request_deliveries_request_date_idx",
    ).on(table.recordsRequestId, table.dateReceived),
    gmailMessageUnique: uniqueIndex(
      "records_request_deliveries_gmail_message_idx",
    )
      .on(table.gmailMessageId)
      .where(sql`${table.gmailMessageId} is not null`),
  }),
);

export const insertDeliverySchema = createInsertSchema(deliveriesTable).omit({
  createdAt: true,
  updatedAt: true,
});

export type InsertDelivery = z.infer<typeof insertDeliverySchema>;
export type Delivery = typeof deliveriesTable.$inferSelect;