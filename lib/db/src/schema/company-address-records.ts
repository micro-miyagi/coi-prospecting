import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { companiesTable } from "./companies";

export const companyAddressRecordsTable = pgTable(
  "company_address_records",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companiesTable.id, { onDelete: "cascade" }),
    addressType: text("address_type"),
    addressLine1: text("address_line_1"),
    addressLine2: text("address_line_2"),
    city: text("city"),
    state: text("state"),
    zipCode: text("zip_code"),
    country: text("country"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    companyIndex: index("company_address_records_company_idx").on(
      table.companyId,
      table.createdAt,
    ),
    allowedAddressType: check(
      "company_address_records_allowed_type_check",
      sql`${table.addressType} is null or ${table.addressType} in ('Insured', 'Business', 'Mailing', 'Other')`,
    ),
    hasAddressValue: check(
      "company_address_records_has_value_check",
      sql`nullif(btrim(${table.addressLine1}), '') is not null
        or nullif(btrim(${table.addressLine2}), '') is not null
        or nullif(btrim(${table.city}), '') is not null
        or nullif(btrim(${table.state}), '') is not null
        or nullif(btrim(${table.zipCode}), '') is not null
        or nullif(btrim(${table.country}), '') is not null`,
    ),
  }),
);

export const insertCompanyAddressRecordSchema = createInsertSchema(
  companyAddressRecordsTable,
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    addressType: z
      .enum(["Insured", "Business", "Mailing", "Other"])
      .nullable()
      .optional(),
    addressLine1: z.string().trim().min(1).nullable().optional(),
    addressLine2: z.string().trim().min(1).nullable().optional(),
    city: z.string().trim().min(1).nullable().optional(),
    state: z.string().trim().min(1).nullable().optional(),
    zipCode: z.string().trim().min(1).nullable().optional(),
    country: z.string().trim().min(1).nullable().optional(),
  })
  .refine(
    (value) =>
      Boolean(
        value.addressLine1 ||
          value.addressLine2 ||
          value.city ||
          value.state ||
          value.zipCode ||
          value.country,
      ),
    {
      message: "At least one address value is required",
      path: ["addressLine1"],
    },
  );

export type InsertCompanyAddressRecord = z.infer<
  typeof insertCompanyAddressRecordSchema
>;
export type CompanyAddressRecord = typeof companyAddressRecordsTable.$inferSelect;