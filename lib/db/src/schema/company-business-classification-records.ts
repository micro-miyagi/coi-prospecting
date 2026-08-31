import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { companiesTable } from "./companies";

export const companyBusinessClassificationRecordsTable = pgTable(
  "company_business_classification_records",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companiesTable.id, { onDelete: "cascade" }),
    classificationSystem: text("classification_system").notNull(),
    classificationCode: text("classification_code"),
    classificationDescription: text("classification_description"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    companyIndex: index(
      "company_business_classification_records_company_idx",
    ).on(table.companyId, table.createdAt),
    approvedSystem: check(
      "company_business_classification_records_approved_system_check",
      sql`${table.classificationSystem} = 'NAICS'`,
    ),
    hasCodeOrDescription: check(
      "company_business_classification_records_has_value_check",
      sql`nullif(btrim(${table.classificationCode}), '') is not null or nullif(btrim(${table.classificationDescription}), '') is not null`,
    ),
  }),
);

export const insertCompanyBusinessClassificationRecordSchema =
  createInsertSchema(companyBusinessClassificationRecordsTable)
    .omit({ id: true, createdAt: true, updatedAt: true })
    .extend({
      classificationSystem: z.literal("NAICS"),
      classificationCode: z.string().trim().min(1).nullable().optional(),
      classificationDescription: z.string().trim().min(1).nullable().optional(),
    })
    .refine(
      (value) =>
        value.classificationCode !== null &&
          value.classificationCode !== undefined ||
        value.classificationDescription !== null &&
          value.classificationDescription !== undefined,
      {
        message: "Classification code or description is required",
        path: ["classificationCode"],
      },
    );

export type InsertCompanyBusinessClassificationRecord = z.infer<
  typeof insertCompanyBusinessClassificationRecordSchema
>;
export type CompanyBusinessClassificationRecord =
  typeof companyBusinessClassificationRecordsTable.$inferSelect;