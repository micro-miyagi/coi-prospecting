import { createInsertSchema } from "drizzle-zod";
import { index, pgTable, text, timestamp, integer } from "drizzle-orm/pg-core";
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
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    deliveryCreatedAtIndex: index(
      "delivery_source_files_delivery_created_at_idx",
    ).on(table.deliveryId, table.createdAt),
  }),
);

export const insertDeliverySourceFileSchema = createInsertSchema(
  deliverySourceFilesTable,
).omit({ createdAt: true });

export type InsertDeliverySourceFile = z.infer<
  typeof insertDeliverySourceFileSchema
>;
export type DeliverySourceFile = typeof deliverySourceFilesTable.$inferSelect;