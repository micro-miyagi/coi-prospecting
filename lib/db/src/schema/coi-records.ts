import { createInsertSchema } from "drizzle-zod";
import {
  date,
  index,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { returnedBusinessRecordsTable } from "./returned-business-records";
import { deliverySourceFilesTable } from "./delivery-source-files";

export const coiRecordsTable = pgTable(
  "coi_records",
  {
    id: text("id").primaryKey(),
    returnedBusinessRecordId: text("returned_business_record_id")
      .notNull()
      .references(() => returnedBusinessRecordsTable.id, {
        onDelete: "cascade",
      }),
    sourceFileId: text("source_file_id")
      .notNull()
      .references(() => deliverySourceFilesTable.id, { onDelete: "cascade" }),
    insuredName: text("insured_name").notNull(),
    certificateHolder: text("certificate_holder"),
    certificateIssueDate: date("certificate_issue_date", { mode: "string" }),
    // The COI text is never renamed. This records only the conservative
    // association path used to connect it to the Stage 1 Business.
    businessMatchMethod: text("business_match_method"),
    sourceLocation: text("source_location"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    returnedBusinessRecordIndex: index("coi_records_returned_business_record_idx").on(
      table.returnedBusinessRecordId,
      table.createdAt,
    ),
    sourceFileIndex: index("coi_records_source_file_idx").on(table.sourceFileId),
  }),
);

export const insertCoiRecordSchema = createInsertSchema(coiRecordsTable).omit({
  createdAt: true,
  updatedAt: true,
});

export type InsertCoiRecord = z.infer<typeof insertCoiRecordSchema>;
export type CoiRecord = typeof coiRecordsTable.$inferSelect;