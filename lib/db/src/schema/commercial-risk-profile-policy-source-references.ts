import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { coiRecordsTable } from "./coi-records";
import { deliverySourceFilesTable } from "./delivery-source-files";
import { commercialRiskProfilePolicyRecordsTable } from "./commercial-risk-profile-insurance";

export const policySourceReferenceMappedProfileFields = [
  "Coverage",
  "Carrier",
  "Carrier Identifier",
  "Policy Number",
  "Effective Date",
  "X-Date",
  "Policy Form / Basis",
] as const;

export const policySourceReferenceReviewStatuses = [
  "Extracted",
  "Verified",
  "Unclear",
  "Rejected",
] as const;

export const commercialRiskProfilePolicySourceReferencesTable = pgTable(
  "commercial_risk_profile_policy_source_references",
  {
    id: text("id").primaryKey(),
    policyRecordId: text("policy_record_id")
      .notNull()
      .references(() => commercialRiskProfilePolicyRecordsTable.id, {
        onDelete: "cascade",
      }),
    sourceFileId: text("source_file_id")
      .notNull()
      .references(() => deliverySourceFilesTable.id, {
        onDelete: "restrict",
      }),
    relatedInformationGroup: text("related_information_group")
      .notNull()
      .default("Insurance Information"),
    relatedRecordId: text("related_record_id")
      .notNull()
      .references(() => commercialRiskProfilePolicyRecordsTable.id, {
        onDelete: "cascade",
      }),
    mappedProfileField: text("mapped_profile_field").notNull(),
    originalValue: text("original_value").notNull(),
    normalizedValue: text("normalized_value").notNull(),
    // Narrow, source-bound provenance for a value resolved from a certificate
    // roster (rather than printed directly in its policy row).
    resolutionData: jsonb("resolution_data").$type<Record<string, unknown> | null>(),
    reviewStatus: text("review_status").notNull(),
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
      "commercial_risk_profile_policy_source_references_policy_idx",
    ).on(table.policyRecordId, table.createdAt),
    sourceFileIndex: index(
      "commercial_risk_profile_policy_source_references_source_file_idx",
    ).on(table.sourceFileId),
    valueCheck: check(
      "commercial_risk_profile_policy_source_references_value_check",
      sql`btrim(${table.originalValue}) <> '' AND btrim(${table.normalizedValue}) <> ''`,
    ),
    fixedRelationshipCheck: check(
      "commercial_risk_profile_policy_source_references_relationship_check",
      sql`${table.relatedInformationGroup} = 'Insurance Information' AND ${table.relatedRecordId} = ${table.policyRecordId}`,
    ),
    mappedFieldCheck: check(
      "commercial_risk_profile_policy_source_references_mapped_field_check",
      sql`${table.mappedProfileField} IN ('Coverage', 'Carrier', 'Carrier Identifier', 'Policy Number', 'Effective Date', 'X-Date', 'Policy Form / Basis')`,
    ),
    reviewStatusCheck: check(
      "commercial_risk_profile_policy_source_references_review_status_check",
      sql`${table.reviewStatus} IN ('Extracted', 'Verified', 'Unclear', 'Rejected')`,
    ),
  }),
);

export const commercialRiskProfilePolicySourceReferenceLocationsTable =
  pgTable(
    "commercial_risk_profile_policy_source_reference_locations",
    {
      id: text("id").primaryKey(),
      sourceReferenceId: text("source_reference_id")
        .notNull()
        .references(
          () => commercialRiskProfilePolicySourceReferencesTable.id,
          { onDelete: "cascade" },
        ),
      value: text("value").notNull(),
      createdAt: timestamp("created_at", { withTimezone: true })
        .notNull()
        .defaultNow(),
    },
    (table) => ({
      referenceIndex: index(
        "commercial_risk_profile_policy_source_reference_locations_reference_idx",
      ).on(table.sourceReferenceId, table.createdAt),
      valueCheck: check(
        "commercial_risk_profile_policy_source_reference_locations_value_check",
        sql`btrim(${table.value}) <> ''`,
      ),
    }),
  );

export const insertCommercialRiskProfilePolicySourceReferenceSchema =
  createInsertSchema(
    commercialRiskProfilePolicySourceReferencesTable,
  ).omit({
    createdAt: true,
    updatedAt: true,
  });

export const insertCommercialRiskProfilePolicySourceReferenceLocationSchema =
  createInsertSchema(
    commercialRiskProfilePolicySourceReferenceLocationsTable,
  ).omit({
    createdAt: true,
  });

export type InsertCommercialRiskProfilePolicySourceReference = z.infer<
  typeof insertCommercialRiskProfilePolicySourceReferenceSchema
>;
export type CommercialRiskProfilePolicySourceReference =
  typeof commercialRiskProfilePolicySourceReferencesTable.$inferSelect;
export type InsertCommercialRiskProfilePolicySourceReferenceLocation = z.infer<
  typeof insertCommercialRiskProfilePolicySourceReferenceLocationSchema
>;
export type CommercialRiskProfilePolicySourceReferenceLocation =
  typeof commercialRiskProfilePolicySourceReferenceLocationsTable.$inferSelect;