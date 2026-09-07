import { createInsertSchema } from "drizzle-zod";
import {
  date,
  index,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { publicEntitiesTable } from "./public-entities";
import { recordsRequestsTable } from "./records-requests";
import { deliveriesTable } from "./deliveries";
import { deliverySourceFilesTable } from "./delivery-source-files";
import { companiesTable } from "./companies";

export const returnedBusinessRecordsTable = pgTable(
  "returned_business_records",
  {
    id: text("id").primaryKey(),
    publicEntityId: text("public_entity_id")
      .notNull()
      .references(() => publicEntitiesTable.id),
    recordsRequestId: text("records_request_id")
      .notNull()
      .references(() => recordsRequestsTable.id, { onDelete: "cascade" }),
    deliveryId: text("delivery_id").references(() => deliveriesTable.id, {
      onDelete: "set null",
    }),
    sourceFileId: text("source_file_id").references(
      () => deliverySourceFilesTable.id,
      { onDelete: "set null" },
    ),
    companyId: text("company_id").references(() => companiesTable.id, {
      onDelete: "set null",
    }),
    businessName: text("business_name").notNull(),
    vendorNumber: text("vendor_number"),
    contractOrOrderNumber: text("contract_or_order_number"),
    relevantDate: date("relevant_date", { mode: "string" }),
    workDescription: text("work_description"),
    responsibleDepartment: text("responsible_department"),
    sourceLocation: text("source_location"),
    notes: text("notes"),
    excludedAt: timestamp("excluded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    requestIndex: index("returned_business_records_request_idx").on(
      table.recordsRequestId,
      table.createdAt,
    ),
    entityIndex: index("returned_business_records_entity_idx").on(
      table.publicEntityId,
    ),
    deliveryIndex: index("returned_business_records_delivery_idx").on(
      table.deliveryId,
    ),
    sourceFileIndex: index("returned_business_records_source_file_idx").on(
      table.sourceFileId,
    ),
    companyIndex: index("returned_business_records_company_idx").on(
      table.companyId,
    ),
  }),
);

export const insertReturnedBusinessRecordSchema = createInsertSchema(
  returnedBusinessRecordsTable,
).omit({ createdAt: true, updatedAt: true });

export type InsertReturnedBusinessRecord = z.infer<
  typeof insertReturnedBusinessRecordSchema
>;
export type ReturnedBusinessRecord =
  typeof returnedBusinessRecordsTable.$inferSelect;