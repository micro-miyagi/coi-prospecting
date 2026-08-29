import { createInsertSchema } from "drizzle-zod";
import { index, pgTable, text, timestamp, integer, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { z } from "zod/v4";
import { deliveriesTable } from "./deliveries";

export const deliverySourceFilesTable = pgTable(
  "delivery_source_files",
  {
    id: text("id").primaryKey(),
    deliveryId: text("delivery_id")
      .notNull()
      .references(() => deliveriesTable.id, { onDelete: "cascade" }),
    objectPath: text("object_path").notNull().unique(),
    originalFilename: text("original_filename").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    storageGeneration: text("storage_generation").notNull(),
    notes: text("notes"),
    gmailMessageId: text("gmail_message_id"),
    gmailAttachmentId: text("gmail_attachment_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    deliveryCreatedAtIndex: index(
      "delivery_source_files_delivery_created_at_idx",
    ).on(table.deliveryId, table.createdAt),
    gmailAttachmentUnique: uniqueIndex(
      "delivery_source_files_gmail_attachment_idx",
    )
      .on(table.gmailMessageId, table.gmailAttachmentId)
      .where(
        sql`${table.gmailMessageId} is not null and ${table.gmailAttachmentId} is not null`,
      ),
  }),
);

export const insertDeliverySourceFileSchema = createInsertSchema(
  deliverySourceFilesTable,
).omit({ createdAt: true });

export type InsertDeliverySourceFile = z.infer<
  typeof insertDeliverySourceFileSchema
>;
export type DeliverySourceFile = typeof deliverySourceFilesTable.$inferSelect;