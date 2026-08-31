import { createInsertSchema } from "drizzle-zod";
import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { companiesTable } from "./companies";

export const companyContactRecordsTable = pgTable(
  "company_contact_records",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companiesTable.id, { onDelete: "cascade" }),
    companyRepresentative: text("company_representative"),
    representativeTitle: text("representative_title"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    companyIndex: index("company_contact_records_company_idx").on(
      table.companyId,
      table.createdAt,
    ),
  }),
);

export const insertCompanyContactRecordSchema = createInsertSchema(
  companyContactRecordsTable,
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    companyRepresentative: z.string().trim().min(1).nullable().optional(),
    representativeTitle: z.string().trim().min(1).nullable().optional(),
  });

export type InsertCompanyContactRecord = z.infer<
  typeof insertCompanyContactRecordSchema
>;
export type CompanyContactRecord =
  typeof companyContactRecordsTable.$inferSelect;
