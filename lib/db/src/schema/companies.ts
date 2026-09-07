import { createInsertSchema } from "drizzle-zod";
import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const companiesTable = pgTable(
  "companies",
  {
    id: text("id").primaryKey(),
    legalName: text("legal_name").notNull(),
    dbaName: text("dba_name"),
    streetAddress: text("street_address"),
    city: text("city"),
    state: text("state"),
    zipCode: text("zip_code"),
    phone: text("phone"),
    email: text("email"),
    website: text("website"),
    contactName: text("contact_name"),
    naicsCode: text("naics_code"),
    naicsDescription: text("naics_description"),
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
    legalNameIndex: index("companies_legal_name_idx").on(table.legalName),
    stateIndex: index("companies_state_idx").on(table.state),
  }),
);

export const insertCompanySchema = createInsertSchema(companiesTable).omit({
  createdAt: true,
  updatedAt: true,
});

export type InsertCompany = z.infer<typeof insertCompanySchema>;
export type Company = typeof companiesTable.$inferSelect;