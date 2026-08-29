import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { deliveriesTable } from "./deliveries";

export const sourceFileUploadIntentsTable = pgTable(
  "source_file_upload_intents",
  {
    id: text("id").primaryKey(),
    deliveryId: text("delivery_id")
      .notNull()
      .references(() => deliveriesTable.id, { onDelete: "cascade" }),
    objectPath: text("object_path").notNull().unique(),
    originalFilename: text("original_filename").notNull(),
    expectedSizeBytes: integer("expected_size_bytes").notNull(),
    expectedContentType: text("expected_content_type").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    expiryIndex: index("source_file_upload_intents_expiry_idx").on(
      table.expiresAt,
      table.consumedAt,
    ),
  }),
);