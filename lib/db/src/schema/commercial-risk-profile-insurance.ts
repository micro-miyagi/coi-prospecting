import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import {
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { coiRecordsTable } from "./coi-records";
import { commercialRiskProfilesTable } from "./commercial-risk-profiles";

export const commercialRiskProfileInsuranceInformationTable = pgTable(
  "commercial_risk_profile_insurance_information",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id")
      .notNull()
      .references(() => commercialRiskProfilesTable.id, { onDelete: "cascade" }),
    incumbentAgency: text("incumbent_agency"),
    incumbentAgencyAddress: text("incumbent_agency_address"),
    incumbentProducer: text("incumbent_producer"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    profileUniqueIndex: uniqueIndex(
      "commercial_risk_profile_insurance_profile_unique_idx",
    ).on(table.profileId),
  }),
);

export const commercialRiskProfileInsuranceNamedInsuredsTable = pgTable(
  "commercial_risk_profile_insurance_named_insureds",
  {
    id: text("id").primaryKey(),
    insuranceInformationId: text("insurance_information_id")
      .notNull()
      .references(() => commercialRiskProfileInsuranceInformationTable.id, {
        onDelete: "cascade",
      }),
    namedInsuredAsShown: text("named_insured_as_shown").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    informationIndex: index(
      "commercial_risk_profile_insurance_named_insureds_information_idx",
    ).on(table.insuranceInformationId, table.createdAt),
  }),
);

export const commercialRiskProfileInsuranceAgencyPhonesTable = pgTable(
  "commercial_risk_profile_insurance_agency_phones",
  {
    id: text("id").primaryKey(),
    insuranceInformationId: text("insurance_information_id")
      .notNull()
      .references(() => commercialRiskProfileInsuranceInformationTable.id, {
        onDelete: "cascade",
      }),
    phoneNumber: text("phone_number").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    informationIndex: index(
      "commercial_risk_profile_insurance_agency_phones_information_idx",
    ).on(table.insuranceInformationId, table.createdAt),
  }),
);

export const commercialRiskProfileInsuranceAgencyEmailsTable = pgTable(
  "commercial_risk_profile_insurance_agency_emails",
  {
    id: text("id").primaryKey(),
    insuranceInformationId: text("insurance_information_id")
      .notNull()
      .references(() => commercialRiskProfileInsuranceInformationTable.id, {
        onDelete: "cascade",
      }),
    emailAddress: text("email_address").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    informationIndex: index(
      "commercial_risk_profile_insurance_agency_emails_information_idx",
    ).on(table.insuranceInformationId, table.createdAt),
  }),
);

export const commercialRiskProfileInsuranceProducerPhonesTable = pgTable(
  "commercial_risk_profile_insurance_producer_phones",
  {
    id: text("id").primaryKey(),
    insuranceInformationId: text("insurance_information_id")
      .notNull()
      .references(() => commercialRiskProfileInsuranceInformationTable.id, {
        onDelete: "cascade",
      }),
    phoneNumber: text("phone_number").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    informationIndex: index(
      "commercial_risk_profile_insurance_producer_phones_information_idx",
    ).on(table.insuranceInformationId, table.createdAt),
  }),
);

export const commercialRiskProfileInsuranceProducerEmailsTable = pgTable(
  "commercial_risk_profile_insurance_producer_emails",
  {
    id: text("id").primaryKey(),
    insuranceInformationId: text("insurance_information_id")
      .notNull()
      .references(() => commercialRiskProfileInsuranceInformationTable.id, {
        onDelete: "cascade",
      }),
    emailAddress: text("email_address").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    informationIndex: index(
      "commercial_risk_profile_insurance_producer_emails_information_idx",
    ).on(table.insuranceInformationId, table.createdAt),
  }),
);

export const commercialRiskProfilePolicyRecordsTable = pgTable(
  "commercial_risk_profile_policy_records",
  {
    id: text("id").primaryKey(),
    insuranceInformationId: text("insurance_information_id")
      .notNull()
      .references(() => commercialRiskProfileInsuranceInformationTable.id, {
        onDelete: "cascade",
      }),
    coverage: text("coverage").notNull(),
    carrier: text("carrier").notNull(),
    carrierIdentifier: text("carrier_identifier"),
    policyNumber: text("policy_number"),
    effectiveDate: date("effective_date", { mode: "string" }),
    expirationDate: date("expiration_date", { mode: "string" }),
    policyFormBasis: text("policy_form_basis"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    informationIndex: index(
      "commercial_risk_profile_policy_records_information_idx",
    ).on(table.insuranceInformationId, table.createdAt),
  }),
);

export const commercialRiskProfilePolicyDeductiblesTable = pgTable(
  "commercial_risk_profile_policy_deductibles",
  {
    id: text("id").primaryKey(),
    policyRecordId: text("policy_record_id")
      .notNull()
      .references(() => commercialRiskProfilePolicyRecordsTable.id, {
        onDelete: "cascade",
      }),
    amount: numeric("amount", { precision: 14, scale: 2, mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    policyIndex: index(
      "commercial_risk_profile_policy_deductibles_policy_idx",
    ).on(table.policyRecordId, table.createdAt),
  }),
);

export const commercialRiskProfilePolicyLimitRecordsTable = pgTable(
  "commercial_risk_profile_policy_limit_records",
  {
    id: text("id").primaryKey(),
    policyRecordId: text("policy_record_id")
      .notNull()
      .references(() => commercialRiskProfilePolicyRecordsTable.id, {
        onDelete: "cascade",
      }),
    limitType: text("limit_type").notNull(),
    limitAmount: numeric("limit_amount", {
      precision: 14,
      scale: 2,
      mode: "number",
    }),
    statedLimitValue: text("stated_limit_value"),
    currency: text("currency"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    policyIndex: index(
      "commercial_risk_profile_policy_limit_records_policy_idx",
    ).on(table.policyRecordId, table.createdAt),
    valueCheck: check(
      "commercial_risk_profile_policy_limit_records_value_check",
      sql`(
        (
          ${table.limitAmount} IS NOT NULL
          AND ${table.statedLimitValue} IS NULL
          AND ${table.currency} IS NOT NULL
        )
        OR
        (
          ${table.limitAmount} IS NULL
          AND ${table.statedLimitValue} IS NOT NULL
          AND ${table.currency} IS NULL
        )
      )`,
    ),
  }),
);

export const commercialRiskProfilePolicyLimitIdCountersTable = pgTable(
  "commercial_risk_profile_policy_limit_id_counters",
  {
    key: text("key").primaryKey(),
    nextValue: integer("next_value").notNull().default(0),
  },
  (table) => ({
    valueRangeCheck: check(
      "commercial_risk_profile_policy_limit_id_counters_range_check",
      sql`${table.nextValue} >= 0 AND ${table.nextValue} <= 1000000`,
    ),
  }),
);

export const commercialRiskProfilePolicyCoiRecordsTable = pgTable(
  "commercial_risk_profile_policy_coi_records",
  {
    policyRecordId: text("policy_record_id")
      .notNull()
      .references(() => commercialRiskProfilePolicyRecordsTable.id, {
        onDelete: "cascade",
      }),
    coiRecordId: text("coi_record_id")
      .notNull()
      .references(() => coiRecordsTable.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    primaryKey: primaryKey({
      columns: [table.policyRecordId, table.coiRecordId],
    }),
    coiIndex: index("commercial_risk_profile_policy_coi_records_coi_idx").on(
      table.coiRecordId,
    ),
  }),
);

export const insertCommercialRiskProfileInsuranceInformationSchema =
  createInsertSchema(commercialRiskProfileInsuranceInformationTable).omit({
    createdAt: true,
    updatedAt: true,
  });

export type InsertCommercialRiskProfileInsuranceInformation = z.infer<
  typeof insertCommercialRiskProfileInsuranceInformationSchema
>;
export type CommercialRiskProfileInsuranceInformation =
  typeof commercialRiskProfileInsuranceInformationTable.$inferSelect;
export type CommercialRiskProfilePolicyRecord =
  typeof commercialRiskProfilePolicyRecordsTable.$inferSelect;
export type CommercialRiskProfilePolicyLimitRecord =
  typeof commercialRiskProfilePolicyLimitRecordsTable.$inferSelect;