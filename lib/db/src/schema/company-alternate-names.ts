import { createInsertSchema } from "drizzle-zod";
import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { companiesTable } from "./companies";

export const companyAlternateNamesTable = pgTable(
  "company_alternate_names",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companiesTable.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    companyIndex: index("company_alternate_names_company_idx").on(
      table.companyId,
      table.createdAt,
    ),
  }),
);

export const insertCompanyAlternateNameSchema = createInsertSchema(
  companyAlternateNamesTable,
).omit({ id: true, createdAt: true, updatedAt: true });

export type InsertCompanyAlternateName = z.infer<
  typeof insertCompanyAlternateNameSchema
>;
export type CompanyAlternateName = typeof companyAlternateNamesTable.$inferSelect;