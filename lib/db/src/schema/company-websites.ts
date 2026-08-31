import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { companiesTable } from "./companies";

export const companyWebsitesTable = pgTable(
  "company_websites",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companiesTable.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    companyIndex: index("company_websites_company_idx").on(
      table.companyId,
      table.createdAt,
    ),
    nonblankUrl: check(
      "company_websites_nonblank_url_check",
      sql`btrim(${table.url}) <> ''`,
    ),
  }),
);

export const insertCompanyWebsiteSchema = createInsertSchema(
  companyWebsitesTable,
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    url: z
      .string()
      .trim()
      .url()
      .refine((value) => {
        const protocol = new URL(value).protocol;
        return protocol === "http:" || protocol === "https:";
      }),
  });

export type InsertCompanyWebsite = z.infer<typeof insertCompanyWebsiteSchema>;
export type CompanyWebsite = typeof companyWebsitesTable.$inferSelect;