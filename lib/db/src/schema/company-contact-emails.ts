import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { companyContactRecordsTable } from "./company-contact-records";

export const companyContactEmailsTable = pgTable(
  "company_contact_emails",
  {
    id: text("id").primaryKey(),
    contactRecordId: text("contact_record_id")
      .notNull()
      .references(() => companyContactRecordsTable.id, { onDelete: "cascade" }),
    value: text("value").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    contactIndex: index("company_contact_emails_contact_idx").on(
      table.contactRecordId,
      table.createdAt,
    ),
    nonblankValue: check(
      "company_contact_emails_nonblank_value_check",
      sql`btrim(${table.value}) <> ''`,
    ),
  }),
);

export const insertCompanyContactEmailSchema = createInsertSchema(
  companyContactEmailsTable,
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({ value: z.string().trim().min(1) });

export type InsertCompanyContactEmail = z.infer<
  typeof insertCompanyContactEmailSchema
>;
export type CompanyContactEmail = typeof companyContactEmailsTable.$inferSelect;
