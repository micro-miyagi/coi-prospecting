import {
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { companiesTable } from "./companies";
import { coiRecordsTable } from "./coi-records";
import { returnedBusinessRecordsTable } from "./returned-business-records";

export const commercialRiskProfilesTable = pgTable(
  "commercial_risk_profiles",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companiesTable.id, { onDelete: "cascade" }),
    profileVersion: integer("profile_version").notNull().default(1),
    schemaVersion: text("schema_version").notNull().default("0.1"),
    profileStatus: text("profile_status").notNull().default("Draft"),
    lastVerifiedDate: date("last_verified_date", { mode: "string" }),
    dataAsOfDate: date("data_as_of_date", { mode: "string" }),
    internalNotes: text("internal_notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    companyUniqueIndex: uniqueIndex(
      "commercial_risk_profiles_company_unique_idx",
    ).on(table.companyId),
    statusIndex: index("commercial_risk_profiles_status_idx").on(
      table.profileStatus,
      table.updatedAt,
    ),
  }),
);

export const commercialRiskProfileReturnedBusinessRecordsTable = pgTable(
  "commercial_risk_profile_returned_business_records",
  {
    profileId: text("profile_id")
      .notNull()
      .references(() => commercialRiskProfilesTable.id, { onDelete: "cascade" }),
    returnedBusinessRecordId: text("returned_business_record_id")
      .notNull()
      .references(() => returnedBusinessRecordsTable.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    primaryKey: primaryKey({
      columns: [table.profileId, table.returnedBusinessRecordId],
    }),
    recordIndex: index(
      "commercial_risk_profile_returned_business_records_record_idx",
    ).on(table.returnedBusinessRecordId),
  }),
);

export const commercialRiskProfileCoiRecordsTable = pgTable(
  "commercial_risk_profile_coi_records",
  {
    profileId: text("profile_id")
      .notNull()
      .references(() => commercialRiskProfilesTable.id, { onDelete: "cascade" }),
    coiRecordId: text("coi_record_id")
      .notNull()
      .references(() => coiRecordsTable.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    primaryKey: primaryKey({
      columns: [table.profileId, table.coiRecordId],
    }),
    recordIndex: index("commercial_risk_profile_coi_records_record_idx").on(
      table.coiRecordId,
    ),
  }),
);

export const insertCommercialRiskProfileSchema = createInsertSchema(
  commercialRiskProfilesTable,
).omit({
  createdAt: true,
  updatedAt: true,
});

export type InsertCommercialRiskProfile = z.infer<
  typeof insertCommercialRiskProfileSchema
>;
export type CommercialRiskProfile = typeof commercialRiskProfilesTable.$inferSelect;