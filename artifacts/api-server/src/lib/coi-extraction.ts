import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  coiRecordsTable, commercialRiskProfileCoiRecordsTable,
  commercialRiskProfileInsuranceInformationTable,
  commercialRiskProfileInsuranceNamedInsuredsTable,
  commercialRiskProfilePolicyCoiRecordsTable,
  commercialRiskProfilePolicyLimitRecordsTable,
  commercialRiskProfilePolicyRecordsTable,
  commercialRiskProfilePolicySourceReferenceLocationsTable,
  commercialRiskProfilePolicySourceReferencesTable,
  commercialRiskProfileReturnedBusinessRecordsTable, commercialRiskProfilesTable,
  companiesTable, companyAlternateNamesTable, companyAddressRecordsTable, db, deliveriesTable, pool,
  deliverySourceFilesTable, recordsRequestsTable, returnedBusinessRecordsTable,
  type DeliverySourceFile, type ProcessingJob,
  reviewItemsTable,
} from "@workspace/db";
import { enqueueJob } from "../jobs/queue";
import { createReviewItem } from "./review-items";
import { CoiPdfRendererUnavailableError, renderPdfPages } from "./coi-pdf-renderer";
import {
  groupReviewSummary,
  hasGroupedCoiCertificates,
  samePageGroup,
  type CoiDocumentPage,
} from "./coi-extraction-grouping";
import { lockExistingRequestLifecycle } from "./request-lifecycle-lock";
import { readVerifiedSourceFile } from "./source-files";
import { visualCheckboxRowIssue } from "./coi-checkbox-row-association";

export { addRenderedPageBytes } from "./coi-pdf-renderer";

export const COI_EXTRACTION_JOB_TYPE = "coi-extraction";
export const COI_EXTRACTION_REVIEW_TYPE = "coi-extraction";
export const COI_EXTRACTION_SCHEMA_VERSION = "6";
export const COI_MATCHING_REVIEW_SCHEMA_VERSION = "2";
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_PAGES = 25;
const MODEL = "gpt-5.6-sol";
const DEFAULT_INPUT_USD_PER_MILLION = 4;
const DEFAULT_OUTPUT_USD_PER_MILLION = 20;

export class CoiExtractionError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly sourceFileId?: string,
    readonly ai?: CoiExtractionAiMetadata,
  ) {
    super(message);
    this.name = "CoiExtractionError";
  }
}

/** A durable deferral, deliberately raised before PDF rendering or AI usage. */
export class CoiBusinessResolutionPendingError extends Error {
  constructor(readonly recordsRequestId: string, readonly unresolvedRecords: number) {
    super(
      `COI extraction is waiting for ${unresolvedRecords} accepted vendor Business identity decision${unresolvedRecords === 1 ? "" : "s"}.`,
    );
    this.name = "CoiBusinessResolutionPendingError";
  }
}

const nullableText = z.string().trim().min(1).nullable();
const isoTwentyFirstCenturyDate = z.string().regex(
  /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/,
  "Date must be an ISO 8601 date with a four-digit 20xx year.",
);
const evidence = z.object({ page: z.number().int().positive().max(MAX_PAGES), text: z.string().trim().min(1).max(500) }).strict();
const limitBase = {
  type: z.string().trim().min(1),
  evidence,
};
const limit = z.union([
  z.object({
    ...limitBase,
    amount: z.number().nonnegative(),
    statedValue: z.null(),
    currency: z.string().trim().min(1),
  }).strict(),
  z.object({
    ...limitBase,
    amount: z.null(),
    statedValue: z.string().trim().min(1),
    currency: z.null(),
  }).strict(),
]);
const policy = z.object({
  coverage: nullableText, carrier: nullableText, carrierIdentifier: nullableText,
  insurerLetter: z.string().trim().min(1).nullable().optional(),
  insurerLetterObservation: z.object({
    state: z.enum(["blank", "present", "unreadable", "unknown"]),
    evidence,
  }).strict().optional(),
  policyNumber: nullableText, effectiveDate: isoTwentyFirstCenturyDate.nullable(),
  expirationDate: isoTwentyFirstCenturyDate.nullable(), formBasis: nullableText,
  limits: z.array(limit).max(40), evidence: z.array(evidence).max(20),
  // Assigned by this server after reading; never accepted as model evidence.
  sourceRowToken: z.string().uuid().optional(),
}).strict();
const insurerRosterEntry = z.object({
  letter: z.string().trim().regex(/^[A-Z]$/),
  carrier: z.string().trim().min(1),
  naic: nullableText,
  evidence,
}).strict();
const checkboxSelection = z.enum([
  "Any Auto",
  "Owned Auto",
  "Scheduled Auto",
  "Hired Auto",
  "Non-Owned Auto",
  "Claims-Made",
  "Occurrence",
  "Umbrella",
  "Excess Liability",
  "Policy Aggregate",
  "Project Aggregate",
  "Location Aggregate",
  "Per Statute",
  "Other",
  "Follow Form",
  "Additional Insured",
  "Waiver of Subrogation",
]);
const checkboxAuditItem = z.object({
  policyIndex: z.number().int().nonnegative().max(39),
  selection: checkboxSelection,
  state: z.enum(["checked", "unmarked", "not-present", "printed-applicable", "unclear"]),
  evidence: evidence.extend({
    /**
     * Machine-readable relation observed by an independent reader.  These
     * fields avoid making acceptance depend on an explanation sentence while
     * still requiring the mark, option, row, and page to agree.
     */
    optionLabel: z.string().trim().min(1).max(100).optional(),
    mark: z.enum(["X", "check", "Y", "blank"]).optional(),
    markRelationship: z.enum(["aligned-option", "same-row", "same-column", "not-present"]).optional(),
    policyRow: z.string().trim().min(1).max(200).optional(),
  }),
}).strict();
export const CoiExtractionSchema = z.object({
  documentType: z.enum(["coi", "other"]),
  insuredLegalName: nullableText, insuredDbas: z.array(z.string().trim().min(1)).max(20),
  insuredAddress: nullableText, certificateHolder: nullableText,
  agencyName: nullableText, agencyAddress: nullableText, producerName: nullableText,
  issueDate: isoTwentyFirstCenturyDate.nullable(), insurers: z.array(z.string().trim().min(1)).max(20),
  // Observations describe source facts, not an application inference.
  insurerRoster: z.array(insurerRosterEntry).max(20).optional(),
  insurerRosterObservation: z.object({
    status: z.enum(["complete", "unreadable", "unknown"]),
    evidence: z.array(evidence).min(1).max(MAX_PAGES),
  }).strict().optional(),
  policies: z.array(policy).max(40), uncertainFields: z.array(z.string().trim().min(1)).max(30),
  evidence: z.array(evidence).max(30),
}).strict();
/**
 * A visual reading has to carry the source observations which make a
 * carrier-letter association auditable.  Keep the ordinary extraction schema
 * permissive for stored/structured and legacy records; only new visual
 * request/response schemas require these fields.
 */
const CoiVisualExtractionSchema = CoiExtractionSchema.extend({
  insurerRoster: CoiExtractionSchema.shape.insurerRoster.unwrap(),
  insurerRosterObservation: CoiExtractionSchema.shape.insurerRosterObservation.unwrap(),
  policies: z.array(policy.extend({
    insurerLetter: policy.shape.insurerLetter.unwrap(),
    insurerLetterObservation: policy.shape.insurerLetterObservation.unwrap(),
  })).max(40),
});
export const CoiVerificationSchema = z.object({
  extraction: CoiVisualExtractionSchema,
  checkboxAudit: z.array(checkboxAuditItem).max(400),
}).strict();
// Older provider responses did not include the typed visual observations.
// Keep parsing those responses for saved-source compatibility, but callers
// must treat the result as independently unverified (see
// retainVisualDocumentMetadata).
const CoiLegacyVerificationSchema = z.object({
  extraction: CoiExtractionSchema,
  checkboxAudit: z.array(checkboxAuditItem).max(400),
}).strict();
export const CoiCheckboxAdjudicationSchema = z.object({
  checkboxAudit: z.array(checkboxAuditItem).max(400),
}).strict();
export type CoiExtraction = z.infer<typeof CoiExtractionSchema>;
export type CoiCheckboxAudit = z.infer<typeof checkboxAuditItem>[];
const coiDocumentPage = z.object({
  page: z.number().int().positive().max(MAX_PAGES),
  kind: z.enum(["certificate", "continuation", "unknown", "blank"]),
  certificateId: z.string().min(1).nullable(),
  evidence: z.string().trim().min(1).max(500),
}).strict();
const coiCertificateResult = z.object({
  id: z.string().trim().min(1),
  pages: z.array(z.number().int().positive().max(MAX_PAGES)).min(1).max(MAX_PAGES),
  extraction: CoiExtractionSchema,
  checkboxAudit: z.array(checkboxAuditItem).max(400).optional(),
  method: z.enum(["acroform", "visual"]).optional(),
  issues: z.array(z.string().trim().min(1)).max(30).optional(),
  sourceReadings: z.array(z.object({
    method: z.enum(["acroform", "visual"]),
    pages: z.array(z.number().int().positive().max(MAX_PAGES)).min(1).max(MAX_PAGES),
    extraction: CoiExtractionSchema,
    checkboxAudit: z.array(checkboxAuditItem).max(400).optional(),
    issues: z.array(z.string().trim().min(1)).max(30).optional(),
  }).strict()).max(4).optional(),
}).strict();
export type CoiCertificateExtraction = z.infer<typeof coiCertificateResult>;
export type CoiExtractionAiMetadata = {
  provider: "openai";
  model: typeof MODEL;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  pricingEstimate: {
    inputUsdPerMillionTokens: number;
    outputUsdPerMillionTokens: number;
    estimated: true;
  };
};
export type CoiExtractionResponse = {
  extraction: CoiExtraction;
  ai: CoiExtractionAiMetadata;
  aiAttempts?: CoiAiAttemptSummary[];
  checkboxAudit?: CoiCheckboxAudit;
  verificationCheckboxAudit?: CoiCheckboxAudit;
  /**
   * A document result is intentionally additive. `extraction` remains for
   * legacy single-certificate callers, but callers must not persist it when
   * this contains more than one certificate.
   */
  certificates?: CoiCertificateExtraction[];
  documentPages?: CoiDocumentPage[];
  readingProvenance?: unknown;
  documentIssues?: string[];
  requiresDocumentReview?: boolean;
  /** False/omitted means a legacy visual response lacked typed proof. */
  visualProofEstablished?: boolean;
};
export type CoiAiAttemptSummary = CoiExtractionAiMetadata & {
  attempt: number;
  outcome: "success" | "error";
  recordedAt: string;
  reason?: string;
};
export type CoiAiAccounting = {
  actualCostUsd: number;
  attempts: CoiAiAttemptSummary[];
  reservation: { attempt: number; usd: number; startedAt: string } | null;
};
export const CoiExtractionCandidateSchema = z.object({
  returnedBusinessRecordId: z.string().min(1),
  businessName: z.string().min(1),
  companyId: z.string().min(1),
  legalName: z.string().nullable(),
  dbaName: z.string().nullable(),
}).strict();
export const CoiExtractionReviewProposalSchema = z.object({
  // Optional preserves legacy proposals, which deliberately remain reviewable
  // but cannot gain an inference without the durable source proof below.
  matchingSchemaVersion: z.literal(COI_MATCHING_REVIEW_SCHEMA_VERSION).optional(),
  sourceFileId: z.string().min(1),
  deliveryId: z.string().min(1),
  sourceSha256: z.string().min(1),
  sourceStorageGeneration: z.string().min(1),
  extraction: CoiExtractionSchema,
  // Preserve the raw reading and record automatic decisions separately so a
  // source blank never becomes indistinguishable from a printed association.
  resolvedExtraction: CoiExtractionSchema.optional(),
  carrierAssociations: z.array(z.object({
    policyIndex: z.number().int().nonnegative().max(39),
    kind: z.literal("inferred-single-insurer"),
    originalInsurerLetter: z.null(),
    roster: insurerRosterEntry,
  }).strict()).max(40).optional(),
  businessMatch: z.object({
    method: z.enum(["exact", "alias", "legal-suffix"]),
    returnedBusinessRecordId: z.string().min(1),
    companyId: z.string().min(1),
  }).strict().optional(),
  remainingMatchingIssues: z.array(z.string().trim().min(1)).max(30).optional(),
  checkboxAudit: z.array(checkboxAuditItem).max(400).optional(),
  verificationCheckboxAudit: z.array(checkboxAuditItem).max(400).optional(),
  certificates: z.array(coiCertificateResult).max(MAX_PAGES).optional(),
  documentPages: z.array(coiDocumentPage).max(MAX_PAGES).optional(),
  readingProvenance: z.unknown().optional(),
  documentIssues: z.array(z.string().trim().min(1)).max(30).optional(),
  requiresDocumentReview: z.boolean().optional(),
  policySourceRows: z.array(z.object({
    token: z.string().uuid(),
    index: z.number().int().nonnegative().max(39),
    coverage: nullableText,
    evidencePages: z.array(z.number().int().positive().max(MAX_PAGES)).max(MAX_PAGES),
    sourceEvidence: z.array(evidence).max(60),
    sourceEvidenceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict()).max(40).optional(),
  candidates: z.array(CoiExtractionCandidateSchema),
  approvedExtraction: CoiExtractionSchema.optional(),
  resolvedUncertainties: z.array(z.string().trim().min(1)).optional(),
}).strict();
export type CoiExtractionCandidate = z.infer<typeof CoiExtractionCandidateSchema>;
export const CoiCarrierAssociationSchema = z.object({
  policyIndex: z.number().int().nonnegative().max(39),
  kind: z.literal("inferred-single-insurer"),
  originalInsurerLetter: z.null(),
  roster: insurerRosterEntry,
}).strict();
export type CoiCarrierAssociation = z.infer<typeof CoiCarrierAssociationSchema>;
const CoiBusinessMatchSchema = z.object({
  method: z.enum(["exact", "alias", "legal-suffix"]),
  returnedBusinessRecordId: z.string().min(1),
  companyId: z.string().min(1),
}).strict();
export type CoiBusinessMatch = z.infer<typeof CoiBusinessMatchSchema>;
const CoiVisualDocumentSchema = z.object({
  certificates: z.array(coiCertificateResult.extend({
    method: z.literal("visual").optional(),
  })).min(1).max(MAX_PAGES),
  documentPages: z.array(coiDocumentPage).min(1).max(MAX_PAGES),
  documentIssues: z.array(z.string().trim().min(1)).max(30),
}).strict();
// New visual reads must report these facts even when they are unknown.
// Stored/legacy parsing remains backward compatible, but missing proof never
// authorizes inference.
const CoiVisualReadingSchema = CoiVisualDocumentSchema.extend({
  certificates: z.array(coiCertificateResult.extend({
    method: z.literal("visual").optional(),
    extraction: CoiVisualExtractionSchema,
  })).min(1).max(MAX_PAGES),
});

function hasDocumentAssociationIssue(
  pages: readonly CoiDocumentPage[],
  issues: readonly string[],
) {
  return pages.some((page) => page.kind === "unknown") ||
    issues.some((issue) => /\b(?:association|continuation|schedule|endorsement)\b.{0,80}\b(?:unclear|unknown|unresolved|ambiguous)\b/i.test(issue));
}

function hasUnresolvedStructuredSourceConflict(issues: readonly string[]) {
  return issues.some((issue) =>
    /\/V.*\/AS\s+(?:disagreement|conflict)|rendered appearance.*differs from\s*\/V/i.test(issue)
  );
}

/**
 * A document result is safe to treat as one certificate only when its page
 * inventory is a complete, internally consistent partition of the rendered
 * PDF. Keep this independent of model prose: page IDs, page ownership, and
 * evidence locations are all deterministic checks.
 */
export function validateCoiDocumentInventory(
  certificates: readonly CoiCertificateExtraction[],
  documentPages: readonly CoiDocumentPage[],
  expectedPageCount?: number,
  knownCertificateStartPages: readonly number[] = [],
) {
  const issues: string[] = [];
  const ids = new Set<string>();
  const certificatesById = new Map<string, CoiCertificateExtraction>();
  for (const certificate of certificates) {
    if (ids.has(certificate.id)) {
      issues.push(`Document inventory has duplicate certificate ID ${certificate.id}.`);
    }
    ids.add(certificate.id);
    certificatesById.set(certificate.id, certificate);
    if (!certificate.pages.length || new Set(certificate.pages).size !== certificate.pages.length) {
      issues.push(`Certificate ${certificate.id} has empty or duplicate page references.`);
    }
  }
  const pageRecords = new Map<number, CoiDocumentPage[]>();
  for (const page of documentPages) {
    const records = pageRecords.get(page.page) ?? [];
    records.push(page);
    pageRecords.set(page.page, records);
    if (expectedPageCount && (page.page < 1 || page.page > expectedPageCount)) {
      issues.push(`Document inventory references out-of-range page ${page.page}.`);
    }
    if (page.certificateId && !certificatesById.has(page.certificateId)) {
      issues.push(`Document inventory page ${page.page} references unknown certificate ${page.certificateId}.`);
    }
    if (
      (page.kind === "certificate" || page.kind === "continuation") &&
      !page.certificateId
    ) {
      issues.push(`Document inventory ${page.kind} page ${page.page} has no certificate association.`);
    }
    if (page.kind === "unknown") {
      issues.push(`Document inventory page ${page.page} remains unknown or unassociated.`);
    }
  }
  if (expectedPageCount) {
    for (let page = 1; page <= expectedPageCount; page += 1) {
      const records = pageRecords.get(page) ?? [];
      if (records.length !== 1) {
        issues.push(
          records.length
            ? `Document inventory lists page ${page} more than once.`
            : `Document inventory is missing rendered page ${page}.`,
        );
      }
    }
  }
  for (const knownStart of knownCertificateStartPages) {
    const records = pageRecords.get(knownStart) ?? [];
    const record = records[0];
    if (
      records.length !== 1 || record?.kind !== "certificate" ||
      !record.certificateId ||
      !certificatesById.get(record.certificateId)?.pages.includes(knownStart)
    ) {
      issues.push(`Visual inventory reclassified known certificate-start page ${knownStart} as a continuation, blank, or unassociated page.`);
    }
  }
  for (const certificate of certificates) {
    const certificatePages = new Set(certificate.pages);
    const inventoryPages = documentPages
      .filter((page) => page.certificateId === certificate.id)
      .map((page) => page.page);
    if (
      inventoryPages.length !== certificatePages.size ||
      inventoryPages.some((page) => !certificatePages.has(page))
    ) {
      issues.push(`Certificate ${certificate.id} pages do not match its document inventory references.`);
    }
    const starts = documentPages.filter((page) =>
      page.certificateId === certificate.id && page.kind === "certificate"
    );
    if (starts.length !== 1) {
      issues.push(`Certificate ${certificate.id} must have exactly one certificate-start page.`);
    }
    const readings = [
      {
        pages: certificate.pages,
        extraction: certificate.extraction,
        checkboxAudit: certificate.checkboxAudit,
      },
      ...(certificate.sourceReadings ?? []),
    ];
    for (const reading of readings) {
      const readingPages = new Set(reading.pages);
      const evidence = [
        ...reading.extraction.evidence.map((item) => ({ item, label: "evidence" })),
        ...(reading.extraction.insurerRoster?.map((entry) => ({
          item: entry.evidence,
          label: "insurerRoster evidence",
        })) ?? []),
        ...(reading.extraction.insurerRosterObservation?.evidence.map((item) => ({
          item,
          label: "insurerRosterObservation evidence",
        })) ?? []),
        ...reading.extraction.policies.flatMap((policy, policyIndex) => [
          ...policy.evidence.map((item) => ({ item, label: "policy evidence" })),
          ...policy.limits.map((limit) => ({ item: limit.evidence, label: "policy limit evidence" })),
          ...(policy.insurerLetterObservation
            ? [{
                item: policy.insurerLetterObservation.evidence,
                label: `policy ${policyIndex + 1} insurerLetterObservation (insurer letter observation) evidence`,
              }]
            : []),
        ]),
        ...(reading.checkboxAudit ?? []).map((item) => ({
          item: item.evidence,
          label: "checkbox evidence",
        })),
      ];
      for (const { item, label } of evidence) {
        if (!readingPages.has(item.page)) {
          issues.push(`Certificate ${certificate.id} has ${label} on page ${item.page}, outside its ${"method" in reading ? reading.method : "primary"} reading page group.`);
        }
      }
    }
  }
  return [...new Set(issues)].slice(0, 30);
}

export class CoiExtractionReviewError extends Error {
  constructor(message: string, readonly status: 404 | 409 = 409) {
    super(message);
    this.name = "CoiExtractionReviewError";
  }
}

export const coiExtractionDependencies = {
  readSourceFile: readVerifiedSourceFile,
  extract: extractCoi,
  // Focused extraction tests can exercise actual rendering with a bounded
  // direct-reader fixture; production always invokes the reader below.
  readStructuredCoi: undefined as undefined | ((bytes: Buffer) => Promise<StructuredCoiReaderResult>),
  // Tests can exercise real PDF parsing and rendering without credentials or
  // a paid request. Production leaves this unset and uses the configured
  // OpenAI client below.
  openaiClient: undefined as undefined | {
    responses: { create: (request: unknown) => Promise<unknown> };
  },
  // Kept injectable so focused tests can exercise cap decisions without a DB
  // connection or an OpenAI request.
  reserveAndExtract: extractWithoutDailyCap,
  // Test-only synchronization point for the review-insert/identity-resolution
  // race; production leaves it undefined.
  beforeReviewInsert: undefined as undefined | (() => Promise<void>),
};

function positiveNumberEnv(name: string, fallback: number) {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new CoiExtractionError(`${name} must be a positive finite number.`, false);
  }
  return parsed;
}

/** Server-only estimate configuration; model selection is deliberately fixed. */
export function coiExtractionCostSettings() {
  return {
    inputUsdPerMillionTokens: positiveNumberEnv(
      "COI_EXTRACTION_INPUT_USD_PER_MILLION",
      DEFAULT_INPUT_USD_PER_MILLION,
    ),
    outputUsdPerMillionTokens: positiveNumberEnv(
      "COI_EXTRACTION_OUTPUT_USD_PER_MILLION",
      DEFAULT_OUTPUT_USD_PER_MILLION,
    ),
  };
}

export function coiExtractionAiMetadata(
  usage: { inputTokens: number; outputTokens: number; totalTokens?: number },
  settings = coiExtractionCostSettings(),
): CoiExtractionAiMetadata {
  const inputTokens = usage.inputTokens;
  const outputTokens = usage.outputTokens;
  const totalTokens = usage.totalTokens ?? inputTokens + outputTokens;
  if (![inputTokens, outputTokens, totalTokens].every(
    (value) => Number.isSafeInteger(value) && value >= 0,
  ) || totalTokens < inputTokens + outputTokens) {
    throw new CoiExtractionError("COI extraction response usage is invalid.", false);
  }
  const estimatedCostUsd =
    (inputTokens * settings.inputUsdPerMillionTokens + outputTokens * settings.outputUsdPerMillionTokens) / 1_000_000;
  return {
    provider: "openai",
    model: MODEL,
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd,
    pricingEstimate: {
      inputUsdPerMillionTokens: settings.inputUsdPerMillionTokens,
      outputUsdPerMillionTokens: settings.outputUsdPerMillionTokens,
      estimated: true,
    },
  };
}

function combineAiMetadata(
  first: CoiExtractionAiMetadata,
  second: CoiExtractionAiMetadata,
): CoiExtractionAiMetadata {
  return coiExtractionAiMetadata(
    {
      inputTokens: first.inputTokens + second.inputTokens,
      outputTokens: first.outputTokens + second.outputTokens,
      totalTokens: first.totalTokens + second.totalTokens,
    },
    {
      inputUsdPerMillionTokens: first.pricingEstimate.inputUsdPerMillionTokens,
      outputUsdPerMillionTokens: first.pricingEstimate.outputUsdPerMillionTokens,
    },
  );
}

function pageCount(bytes: Buffer) {
  const pdf = bytes.toString("latin1");
  const pageObjects = (pdf.match(/\/Type\s*\/Page\b/g) ?? []).length;
  const counts = [...pdf.matchAll(/\/Count\s+(\d+)/g)].map((match) => Number(match[1]));
  // Object-stream PDFs may hide page dictionaries; a visible page-tree Count is
  // a safe upper bound. Refuse PDFs whose count cannot be established.
  const declared = counts.length ? Math.max(...counts) : 0;
  const count = Math.max(pageObjects, declared);
  if (!count || !Number.isSafeInteger(count)) throw new Error("COI PDF page count cannot be established.");
  return count;
}

function normalize(value: string) {
  return value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
}
function conflictsWithConfirmed(existing: string | null, extracted: string | null) {
  return Boolean(existing && extracted && normalize(existing) !== normalize(extracted));
}
type CoiBusinessMatchDecision =
  | { kind: "matched"; match: CoiBusinessMatch }
  | { kind: "unmatched"; reason: string }
  | { kind: "ambiguous"; reason: string };

export function resolveCoiInsurerAssociations(extraction: CoiExtraction): {
  extraction: CoiExtraction;
  associations: CoiCarrierAssociation[];
} {
  const roster = extraction.insurerRoster;
  const sole = roster?.length === 1 ? roster[0] : null;
  const evidenceNames = [...new Set(extraction.insurers.map(normalize))];
  const duplicateLetters = Boolean(roster && new Set(roster.map((entry) => entry.letter)).size !== roster.length);
  const hasCompetingInsurerName = Boolean(
    sole && evidenceNames.some((name) => name !== normalize(sole.carrier)),
  );
  const conflictingExplicitPolicies = new Set(extraction.policies.flatMap((policy, index) => {
    if (!sole) return [];
    return (Boolean(policy.insurerLetter) && policy.insurerLetter !== sole.letter) ||
      (policy.carrier !== null && normalize(policy.carrier) !== normalize(sole.carrier)) ||
      (policy.carrierIdentifier !== null && policy.carrierIdentifier !== sole.naic)
      ? [index]
      : [];
  }));
  const hasConflictingExplicitPolicyMapping = conflictingExplicitPolicies.size > 0;
  const supported = Boolean(
    sole &&
    /^[A-Z]$/.test(sole.letter) &&
    sole.carrier &&
    sole.evidence.text &&
    extraction.insurerRosterObservation?.status === "complete" &&
    extraction.insurerRosterObservation.evidence.length > 0 &&
    !duplicateLetters &&
    !hasCompetingInsurerName &&
    !hasConflictingExplicitPolicyMapping,
  );
  const associations: CoiCarrierAssociation[] = [];
  const policies = extraction.policies.map((policy, policyIndex) => {
    // Null is intentionally distinct from omitted: only a retained, visibly
    // blank INSR LTR field supports inference. The policy evidence must retain
    // that source row too; a model/legacy omission never qualifies.
    const observation = policy.insurerLetterObservation;
    const letterLabel = /(?:insr[\s_-]*(?:ltr|letter)|insurer[\s_-]*letter)/i;
    const unreadable = /\b(?:unreadable|illegible|unknown|unclear|obscured|not\s+readable|not\s+blank)\b/i;
    const hasBlankLetterEvidence = observation?.state === "blank" &&
      letterLabel.test(observation.evidence.text) &&
      /\b(?:blank|empty)\b/i.test(observation.evidence.text) &&
      !unreadable.test(observation.evidence.text) &&
      policy.evidence.some((item) => item.page === observation.evidence.page &&
        letterLabel.test(item.text) && /\b(?:blank|empty)\b/i.test(item.text) &&
        !unreadable.test(item.text)) &&
      !policy.evidence.some((item) => letterLabel.test(item.text) && unreadable.test(item.text));
    if (
      !supported ||
      !hasBlankLetterEvidence ||
      policy.insurerLetter !== null ||
      policy.carrier !== null ||
      policy.carrierIdentifier !== null
    ) return policy;
    associations.push({ policyIndex, kind: "inferred-single-insurer", originalInsurerLetter: null, roster: sole! });
    return { ...policy, carrier: sole!.carrier, carrierIdentifier: sole!.naic };
  });
  const inferredIndexes = new Set(associations.map((association) => association.policyIndex));
  const labelsWithUnresolvedPolicy = new Set(policies.flatMap((policy, index) => {
    const label = policy.coverage ?? policy.policyNumber ?? `Policy ${index + 1}`;
    return !policy.carrier && !inferredIndexes.has(index) ? [label] : [];
  }));
  const inferredLabels = new Set(associations.map(({ policyIndex }) => {
    const policy = extraction.policies[policyIndex]!;
    return policy.coverage ?? policy.policyNumber ?? `Policy ${policyIndex + 1}`;
  }));
  const fullyResolvedCarrierWarningLabels = new Set(
    [...inferredLabels].filter((label) => !labelsWithUnresolvedPolicy.has(label)),
  );
  const resolutionIssues = [
    ...(duplicateLetters ? ["Insurer roster has duplicate letter rows; carrier mapping requires review."] : []),
    ...(hasCompetingInsurerName ? ["Insurer roster conflicts with other insurer names in the certificate; carrier mapping requires review."] : []),
    ...[...conflictingExplicitPolicies].map((index) => {
      const policy = extraction.policies[index]!;
      const label = policy.coverage ?? policy.policyNumber ?? `Policy ${index + 1}`;
      return `${label}: explicit insurer-letter/carrier/NAIC mapping conflicts with the insurer roster.`;
    }),
  ];
  return {
    extraction: {
      ...extraction,
      policies,
      uncertainFields: [...new Set(extraction.uncertainFields.filter((issue) =>
        ![...fullyResolvedCarrierWarningLabels].some((label) =>
          issue === `${label}: carrier mapping is missing or unreadable.`)
      ).concat(
        policies.flatMap((policy, index) => !policy.carrier
          ? [`${policy.coverage ?? policy.policyNumber ?? `Policy ${index + 1}`}: carrier mapping is missing or unreadable.`]
          : []
        ),
        resolutionIssues,
      ))].slice(0, 30),
    },
    associations,
  };
}

function comparableBusinessName(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("en-US")
    .replace(/[’']/g, "'").replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
}
const legalSuffixes: Array<[RegExp, string]> = [
  [/\b(?:l\.?\s*l\.?\s*c\.?|limited liability company)\s*$/i, "llc"],
  [/\b(?:p\.?\s*l\.?\s*l\.?\s*c\.?|professional limited liability company)\s*$/i, "pllc"],
  [/\b(?:l\.?\s*l\.?\s*p\.?|limited liability partnership)\s*$/i, "llp"],
  [/\b(?:l\.?\s*p\.?|limited partnership)\s*$/i, "lp"],
  [/\b(?:inc\.?|incorporated)\s*$/i, "inc"],
  [/\b(?:corp\.?|corporation)\s*$/i, "corp"],
  [/\b(?:ltd\.?|limited)\s*$/i, "ltd"],
  [/\b(?:p\.?\s*c\.?|professional corporation)\s*$/i, "pc"],
  [/\b(?:p\.?\s*a\.?|professional association)\s*$/i, "pa"],
];
function legalSuffixParts(value: string) {
  const comparable = comparableBusinessName(value);
  for (const [pattern, suffix] of legalSuffixes) {
    if (pattern.test(comparable)) return { base: comparable.replace(pattern, "").trim(), suffix };
  }
  return { base: comparable, suffix: null };
}
function businessNamesEquivalent(left: string, right: string) {
  const first = legalSuffixParts(left);
  const second = legalSuffixParts(right);
  if (first.suffix || second.suffix) {
    return Boolean(
      first.suffix &&
      second.suffix &&
      first.suffix === second.suffix &&
      normalize(first.base) === normalize(second.base),
    );
  }
  return normalize(left) === normalize(right);
}
function conflictingLegalForms(left: string, right: string) {
  const first = legalSuffixParts(left);
  const second = legalSuffixParts(right);
  return Boolean(
    first.base &&
    second.base &&
    first.suffix &&
    second.suffix &&
    first.suffix !== second.suffix &&
    normalize(first.base) === normalize(second.base),
  );
}
function suffixOnlyBusinessMatch(left: string, right: string) {
  const first = legalSuffixParts(left);
  const second = legalSuffixParts(right);
  return Boolean(
    first.base &&
    second.base &&
    normalize(first.base) === normalize(second.base) &&
    ((first.suffix === null) !== (second.suffix === null)),
  );
}
function candidateIdentityHasConflictingLegalForm(
  sourceNames: readonly string[],
  candidateNames: readonly string[],
) {
  for (let index = 0; index < candidateNames.length; index += 1) {
    for (const candidateName of candidateNames.slice(index + 1)) {
      if (conflictingLegalForms(candidateNames[index]!, candidateName)) return true;
    }
    for (const sourceName of sourceNames) {
      if (conflictingLegalForms(sourceName, candidateNames[index]!)) return true;
    }
  }
  return false;
}
function businessMatch(
  method: CoiBusinessMatch["method"],
  candidate: CoiExtractionCandidate,
): CoiBusinessMatch {
  return {
    method,
    returnedBusinessRecordId: candidate.returnedBusinessRecordId,
    companyId: candidate.companyId,
  };
}
type ComparableAddress = {
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
};
function comparableAddressPart(value: string | null) {
  return value ? normalize(value) : null;
}
function addressTokens(value: string) {
  return value.normalize("NFKD")
    .toLocaleLowerCase("en-US")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9-]+/)
    .filter(Boolean);
}
function parseAddressTail(segment: string, segmentCount: number) {
  const tokens = addressTokens(segment);
  if (!tokens.length) return null;
  const cleanToken = (token: string) => token.replace(/[^A-Za-z0-9-]/g, "");
  const last = cleanToken(tokens[tokens.length - 1]!);
  const hasZip = /^\d{5}(?:-\d{4})?$/.test(last);
  const stateIndex = hasZip
    ? tokens.length - 2
    : segmentCount > 1 && /^[A-Za-z]{2}$/.test(cleanToken(tokens[tokens.length - 1]!))
      ? tokens.length - 1
      : -1;
  if (stateIndex < 0 && !hasZip) return null;
  const state = stateIndex >= 0 ? cleanToken(tokens[stateIndex]!) : null;
  const city = tokens.slice(0, stateIndex >= 0 ? stateIndex : tokens.length - 1).join(" ").trim() || null;
  return {
    city,
    state,
    zip: hasZip ? last : null,
  };
}
type StoredAddressParts = {
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
};
function comparableSuppliedAddress(value: string): ComparableAddress {
  const segments = value.split(/[,\n]+/).map((segment) => segment.trim()).filter(Boolean);
  if (!segments.length) return { line1: null, line2: null, city: null, state: null, zip: null };
  const parts: ComparableAddress = { line1: null, line2: null, city: null, state: null, zip: null };
  const tail = parseAddressTail(segments[segments.length - 1]!, segments.length);
  const prefix = tail ? segments.slice(0, -1) : segments.slice();
  if (tail) {
    parts.city = tail.city;
    parts.state = tail.state;
    parts.zip = tail.zip;
    // In "street, Columbus, OH 43215", the city is a separate segment from
    // the state/ZIP tail. Keep that segment in the city component.
    if (!parts.city && prefix.length > 0) parts.city = prefix.pop()!;
  } else if (prefix.length > 1) {
    parts.city = prefix.pop()!;
  }
  parts.line1 = prefix.shift() ?? null;
  parts.line2 = prefix.length ? prefix.join(" ") : null;
  return {
    line1: comparableAddressPart(parts.line1),
    line2: comparableAddressPart(parts.line2),
    city: comparableAddressPart(parts.city),
    state: comparableAddressPart(parts.state),
    zip: comparableAddressPart(parts.zip),
  };
}
function comparableSingleLineAddress(value: string, known: StoredAddressParts): ComparableAddress | null {
  if (/[,\n]/.test(value)) return null;
  const source = addressTokens(value);
  if (!source.length) return null;
  const lineOne = known.addressLine1 ? addressTokens(known.addressLine1) : [];
  if (lineOne.length && source.slice(0, lineOne.length).every((word, index) => word === lineOne[index])) {
    const remainder = source.slice(lineOne.length).join(" ");
    const tail = remainder ? parseAddressTail(remainder, 2) : null;
    const parts: ComparableAddress = {
      line1: comparableAddressPart(known.addressLine1),
      line2: null,
      city: null,
      state: tail?.state ?? null,
      zip: tail?.zip ?? null,
    };
    if (tail?.city) parts.city = comparableAddressPart(tail.city);
    else if (remainder) {
      // Without a delimiter, an exact stored line-two or city value is the
      // only safe boundary; otherwise retain the remainder as one component.
      parts.line2 = known.addressLine2 &&
        comparableAddressPart(known.addressLine2) === comparableAddressPart(remainder)
        ? comparableAddressPart(known.addressLine2)
        : null;
      if (!parts.line2) parts.city = comparableAddressPart(remainder);
    }
    return parts;
  }
  // When no stored street line is available, use an exact known city as an
  // anchor only when the remaining tail is unambiguously state/ZIP. This
  // handles "12 Main Street Columbus OH 43215" without treating the street
  // as the city, while avoiding fuzzy word-boundary guesses.
  const city = known.city ? addressTokens(known.city) : [];
  if (city.length) {
    for (let index = 0; index <= source.length - city.length; index += 1) {
      if (!city.every((word, offset) => source[index + offset] === word)) continue;
      const remainder = source.slice(index + city.length).join(" ");
      const tail = remainder ? parseAddressTail(remainder, 2) : null;
      if (!tail || tail.city) continue;
      return {
        line1: index ? comparableAddressPart(source.slice(0, index).join(" ")) : null,
        line2: null,
        city: comparableAddressPart(known.city),
        state: tail.state,
        zip: tail.zip,
      };
    }
  }
  return null;
}
function storedComparableAddress(address: StoredAddressParts): ComparableAddress {
  return {
    line1: comparableAddressPart(address.addressLine1),
    line2: comparableAddressPart(address.addressLine2),
    city: comparableAddressPart(address.city),
    state: comparableAddressPart(address.state),
    zip: comparableAddressPart(address.zipCode),
  };
}
function compatibleAddressParts(supplied: ComparableAddress, stored: ComparableAddress) {
  for (const component of ["line1", "line2", "city", "state", "zip"] as const) {
    // An omitted component is not evidence of a conflict. When both readings
    // identify the same component, compare it in order; never compare an
    // unordered token bag (for example, "12 Main" versus "Main 12").
    if (supplied[component] && stored[component] && supplied[component] !== stored[component]) {
      return false;
    }
  }
  return true;
}
async function addressConflictsWithCandidate(
  insuredAddress: string | null,
  candidate: CoiBusinessMatch,
  executor: Pick<typeof db, "select">,
) {
  if (!insuredAddress) return false;
  const addresses = await executor.select({
    addressLine1: companyAddressRecordsTable.addressLine1,
    addressLine2: companyAddressRecordsTable.addressLine2,
    city: companyAddressRecordsTable.city,
    state: companyAddressRecordsTable.state,
    zipCode: companyAddressRecordsTable.zipCode,
  }).from(companyAddressRecordsTable)
    .where(eq(companyAddressRecordsTable.companyId, candidate.companyId));
  if (!addresses.length) return false;
  return !addresses.some((address) => {
    const supplied = comparableSingleLineAddress(insuredAddress, address) ??
      comparableSuppliedAddress(insuredAddress);
    return compatibleAddressParts(supplied, storedComparableAddress(address));
  });
}
/** Shared new-intake and saved-review matcher; candidates are Stage-1 scoped. */
export async function matchCoiBusiness(
  extraction: CoiExtraction,
  candidates: CoiExtractionCandidate[],
  executor: Pick<typeof db, "select"> = db,
): Promise<CoiBusinessMatchDecision> {
  const sourceNames = extraction.insuredLegalName ? [extraction.insuredLegalName, ...extraction.insuredDbas] : [];
  if (!sourceNames.length) return { kind: "unmatched", reason: "Insured legal name is missing or unreadable." };
  const direct = (candidate: CoiExtractionCandidate) =>
    [candidate.businessName, candidate.legalName, candidate.dbaName].filter((name): name is string => Boolean(name));
  const exact = candidates.filter((candidate) => direct(candidate).some((candidateName) =>
    sourceNames.some((sourceName) => businessNamesEquivalent(sourceName, candidateName))));
  const aliasesByCompany = new Map<string, string[]>();
  if (exact.length <= 1) {
    const companyIds = [...new Set(candidates.map((candidate) => candidate.companyId))];
    const aliases = companyIds.length
      ? (await executor.select({ companyId: companyAlternateNamesTable.companyId, name: companyAlternateNamesTable.name })
        .from(companyAlternateNamesTable).where(inArray(companyAlternateNamesTable.companyId, companyIds))) ?? []
      : [];
    for (const aliasName of aliases) {
      const names = aliasesByCompany.get(aliasName.companyId) ?? [];
      names.push(aliasName.name);
      aliasesByCompany.set(aliasName.companyId, names);
    }
  }
  if (exact.length > 1) {
    return { kind: "ambiguous", reason: "COI extraction matches multiple returned businesses exactly." };
  }
  if (exact.length === 1) {
    const candidate = exact[0]!;
    const identityNames = [...direct(candidate), ...(aliasesByCompany.get(candidate.companyId) ?? [])];
    if (candidateIdentityHasConflictingLegalForm(sourceNames, identityNames)) {
      return { kind: "unmatched", reason: "COI exact Business identity has a conflicting legal form." };
    }
    const match = businessMatch("exact", candidate);
    return await addressConflictsWithCandidate(extraction.insuredAddress, match, executor)
      ? { kind: "unmatched", reason: "COI insured address conflicts with the matched eligible Business address." }
      : { kind: "matched", match };
  }
  const alias = candidates.filter((candidate) => {
    const aliasNames = aliasesByCompany.get(candidate.companyId) ?? [];
    return aliasNames.some((aliasName) => sourceNames.some((sourceName) =>
      businessNamesEquivalent(sourceName, aliasName)));
  });
  if (alias.length === 1) {
    const candidate = alias[0]!;
    const identityNames = [...direct(candidate), ...(aliasesByCompany.get(candidate.companyId) ?? [])];
    if (candidateIdentityHasConflictingLegalForm(sourceNames, identityNames)) {
      return { kind: "unmatched", reason: "COI alias Business identity has a conflicting legal form." };
    }
    const match = businessMatch("alias", candidate);
    return await addressConflictsWithCandidate(extraction.insuredAddress, match, executor)
      ? { kind: "unmatched", reason: "COI insured address conflicts with the matched eligible Business address." }
      : { kind: "matched", match };
  }
  if (alias.length > 1) return { kind: "ambiguous", reason: "COI extraction matches multiple returned-business aliases." };
  const suffix = candidates.filter((candidate) => {
    const comparedNames = [...direct(candidate), ...(aliasesByCompany.get(candidate.companyId) ?? [])];
    return !candidateIdentityHasConflictingLegalForm(sourceNames, comparedNames) &&
      comparedNames.some((candidateName) => sourceNames.some((sourceName) =>
        suffixOnlyBusinessMatch(sourceName, candidateName)));
  });
  if (suffix.length === 1) {
    const match = businessMatch("legal-suffix", suffix[0]!);
    return await addressConflictsWithCandidate(extraction.insuredAddress, match, executor)
      ? { kind: "unmatched", reason: "COI insured address conflicts with the matched eligible Business address." }
      : { kind: "matched", match };
  }
  return suffix.length > 1
    ? { kind: "ambiguous", reason: "COI legal-suffix comparison matches multiple eligible returned businesses." }
    : { kind: "unmatched", reason: "COI extraction does not match an eligible returned business." };
}
function id(prefix: string) { return `${prefix}-${randomUUID().toUpperCase()}`; }
function pdfSource(source: { originalFilename: string; contentType: string }) {
  return source.contentType.toLowerCase() === "application/pdf" ||
    source.originalFilename.toLowerCase().endsWith(".pdf");
}
function sourceLocation(items: { page: number; text: string }[]) {
  return items.map((item) => `page ${item.page}: ${item.text}`).join("; ").slice(0, 4000) || null;
}

export const COI_EXTRACTION_PROMPT = [
  "Extract this entire PDF certificate of insurance accurately and concisely.",
  "First inventory every page. Return certificates as separate results: never merge two certificate forms or their insurer rosters, insureds, policies, or evidence. Return documentPages with each page's certificate, continuation, unknown, or blank classification and certificateId. A continuation belongs to a certificate only when the source identifies that association; otherwise record a specific documentIssues entry.",
  "Return only supported schema fields and never infer from filenames or folders.",
  "The certificate holder is not the insured; include each visible full address with the correct party.",
  "If the holder box says FOR INFORMATIONAL PURPOSES ONLY, use a null certificateHolder unless a holder entity is actually named there.",
  "An agency is not an individual producer; leave producerName null when no person or separately labeled producer is shown.",
  "Map each policy's INSR LTR to the insurer roster by the visible letter, not roster order or similar insurer names; populate the carrier and NAIC only from that exact letter.",
  "For each certificate separately, read every insurer roster slot and every associated continuation page. Return insurerRosterObservation.status complete only when the entire roster is readable and all associated pages have been checked for additional insurers; otherwise return unreadable or unknown, with page-specific evidence. A single returned insurer is not proof of completeness. Include all populated roster entries, preserving duplicates and conflicts.",
  "For every coverage row return insurerLetterObservation.state blank only when the actual INSR LTR cell is visibly empty, present for a readable printed letter, unreadable for an obscured/illegible cell, or unknown when the cell cannot be located or checked. Evidence must identify the row/page and explicitly describe the observed state, for example INSR LTR: blank. A bare INSR LTR label is not blank evidence. Keep insurerLetter null for blank/unreadable/unknown; do not infer a carrier or NAIC from a blank letter.",
  "Retain any carrier or NAIC explicitly printed in a coverage row even if its insurer letter is blank or unreadable, including contradictions with the roster. Do not repair conflicting source facts. The application, not this reading, decides any sole-insurer inference.",
  "A NAIC printed on one insurer-letter line does not apply to another line, even when both lines show the same insurer name.",
  "Include the visible INSR LTR, carrier, and NAIC together in each policy's exact evidence so the mapping can be audited.",
  "Inspect every page in order, including certificate forms, remarks, schedules, and endorsements, before returning the result.",
  "Use top-level evidence to show that every page containing insurance data was inspected.",
  "Within each certificate result, return one policy item per distinct coverage row found on that certificate or its associated continuation pages, even when several coverages share one package policy number.",
  "Never merge General Liability, Auto, Umbrella/Excess, Workers Compensation, Crime, or EPL into one item.",
  "A blank coverage row is not a policy, and printed example values on an otherwise blank certificate form are not issued coverage.",
  "An endorsement is evidence for an existing policy, not a new policy, unless it explicitly identifies a distinct coverage row.",
  "Deduplicate only repeated references to the same coverage and policy.",
  "Keep each policy's carrier, number, coverage, effective date, expiration date, and limits together.",
  "When several readable policy numbers share one coverage and one unallocated limits block, keep all numbers in one policyNumber separated by semicolons and attach the shared limits once; flag the allocation specifically.",
  "Populate formBasis with every visibly checked or printed applicable selection for that policy, including claims-made, occurrence, follow-form, umbrella, per statute, OTHER/jurisdiction text, Any Auto, Scheduled/Hired/Non-Owned Auto, and aggregate Policy/Project/Location selections.",
  "For each ACORD policy row, explicitly inspect every applicable selection group before returning: coverage-type check, claims-made versus occurrence, aggregate Policy/Project/Location, all Auto categories, Umbrella versus Excess plus occurrence/claims-made and deductible/retention, and Workers Per Statute/Other plus jurisdiction.",
  "Include checked Additional Insured and Waiver of Subrogation row markers and readable operational or endorsement terms in formBasis or policy evidence for the affected policy.",
  "A printed checkbox label is not selected unless its own box has a visible mark; use the exact spatially aligned mark and never assume Any Auto, Occurrence, or Umbrella.",
  "For every checkbox-based formBasis value, policy evidence must quote the visible mark and nearby label together, such as X OCCUR or X HIRED AUTOS ONLY; otherwise omit the value and flag it.",
  "For every rendered certificate, return checkboxAudit for applicable selections. A checked audit item must include evidence.optionLabel, a positive evidence.mark, evidence.markRelationship, and evidence.policyRow from the visible form geometry; never use an explanatory sentence in place of these fields.",
  "A checkbox mark may appear immediately before or after its label; align each mark with its own row or column label before deciding it is ambiguous.",
  "Use formBasis for policy basis, jurisdiction, or OTHER text such as Ohio Stop Gap; those values are not limits.",
  "Convert printed MM/DD/YYYY or MM/DD/YY dates to YYYY-MM-DD with a four-digit 20xx year; never swap date components or emit another century.",
  "Extract only nonblank values from an actual LIMITS column or clearly labeled limit schedule.",
  "Transcribe each numeric limit digit-for-digit from the source, then compare amount to an exact evidence excerpt containing both the printed label and printed value.",
  "If the digits cannot be read confidently, omit that limit and flag the exact policy and limit label; never substitute a common industry value.",
  "Policy-number annotations such as total coverage with umbrella are not separate limits.",
  "Keep parenthetical total-coverage commentary out of policyNumber and formBasis; preserve it only in exact policy evidence.",
  "Never copy a combined single limit into blank bodily-injury or property-damage cells.",
  "Preserve every readable policy number listed in a schedule, even when its limits refer back to the certificate; flag only the unresolved limit allocation.",
  "When endorsement pages show a different insured, certificate reference, policy number, cancellation term, or coverage condition, do not turn it into a DBA or silently choose one value; retain supported policy evidence and flag the exact conflict.",
  "If any relevant limit, carrier mapping, policy number, date, endorsement linkage, or conflicting source value is unreadable, missing, or uncertain, add a concise policy-specific uncertainFields entry.",
  "Missing scalar values must be null. Return each explicitly labeled DBA as one array item without the DBA label, but do not split identifiers that are part of one DBA name.",
  "When et al directly introduces a fully readable enumerated DBA list in the insured block, extract every listed DBA and do not add uncertainty solely for et al; if any name is unreadable, omitted, conflicting, unidentified, or not enumerated, flag that exact identity issue.",
  "Evidence text must be a short exact label/value excerpt, not a sentence.",
  "Fields not present in this schema, such as certificate number and separate phone/fax/email fields, may be preserved in evidence but are not uncertainties by themselves.",
].join(" ");

const COI_VERIFICATION_PROMPT = [
  "Independently audit the proposed extraction against every original page and return a corrected final extraction; do not trust the proposal.",
  "First inventory each page as populated certificate, blank/duplicate form, remarks, policy schedule, or endorsement, then account for every page containing insurance data in evidence or a specific uncertainty.",
  "Remove every value not directly supported by the document, including fabricated policies, insurers, dates, checked options, and values copied into blank cells.",
  "Restore any readable carrier-letter mapping, policy row, date, actual limit, full party address, and distinct coverage omitted from the proposal.",
  "For every numeric limit, compare every digit to the original image and include the exact printed label and value in that limit's evidence.",
  "Zoom scanned pages before declaring printed numeric limits unreadable.",
  "Rebuild every carrier and NAIC association from the visible INSR LTR and roster; do not carry a proposed association forward merely because the insurer names look alike.",
  "A NAIC belongs only to the insurer-letter line where it is visibly printed; another same-named line with a blank NAIC remains blank.",
  "Restore all visibly checked form selections, auto symbols, aggregate bases, per-statute or OTHER jurisdictions, and follow-form/umbrella bases.",
  "Audit every applicable selection group for each policy row: coverage-type check, claims-made/occurrence, aggregate Policy/Project/Location, all Auto categories, Umbrella/Excess plus retention, and Workers Per Statute/Other plus jurisdiction.",
  "Preserve checked Additional Insured and Waiver of Subrogation row markers, including a clearly printed Y in that option's exact column, and readable remarks or endorsement terms in formBasis or policy evidence for the affected policy.",
  "For every checkbox-based formBasis value, include exact policy evidence containing the visible mark and its aligned label, or a clearly printed Y in the option's exact column; a label without its own visible mark or column value is not selected.",
  "A checkbox mark may be printed immediately before or after its label; use the page layout to align each mark with its own row or column label.",
  "Return checkboxAudit with one item for every named selection applicable to each policy coverage: Auto must audit Any Auto, Owned Auto, Scheduled Auto, Hired Auto, Non-Owned Auto, Additional Insured, and Waiver of Subrogation; General Liability must audit Claims-Made, Occurrence, Policy Aggregate, Project Aggregate, Location Aggregate, Additional Insured, and Waiver of Subrogation; Umbrella or Excess must audit Umbrella, Excess Liability, Claims-Made, Occurrence, Follow Form, Additional Insured, and Waiver of Subrogation; Workers Compensation must audit Per Statute, Other, Additional Insured, and Waiver of Subrogation.",
  "For checkboxAudit state, use checked only for a visibly aligned mark, unmarked for a visible blank option, not-present when that option is absent from the row, printed-applicable only for unambiguously applicable printed wording such as follow form, and unclear when alignment cannot be read.",
  "For each checkboxAudit item, return evidence text plus optionLabel, mark, markRelationship, and a policyRow descriptor from the original page. A checked item needs its exact optionLabel, a positive mark, aligned-option relationship (or same-column Y only for ADDL INSD/SUBR WVD), and the same policy row; do not infer it from formBasis or the proposal.",
  "Independently re-observe and return insurerRoster, insurerRosterObservation, every policy's insurerLetter, and every policy's insurerLetterObservation even when the proposal already contains them. These are required source facts, not optional corrections: copy no proposed observation, do not infer a roster, letter, blank cell, carrier, or NAIC from the proposal, and use unreadable or unknown with page evidence when the original image cannot establish the fact.",
  "A verification response that cannot establish these observations must preserve the uncertainty in its returned facts; never borrow a missing observation from the proposed initial extraction.",
  "A signature date is not a certificate issue date unless the form labels it as the issue date.",
  "Blank rows are not policies and blank limit cells are not uncertain values.",
  "For several policy numbers under one coverage with one shared limits block, preserve all identifiers in one policy item, attach the limits once, and add a concise uncertainty only when allocation remains unresolved.",
  "Do not create a policy for an endorsement; use its exact text as evidence for the referenced policy and flag conflicting names, identifiers, certificate references, terms, or linkage.",
  "If any material source conflict or unreadable association remains, describe it specifically in uncertainFields so the result cannot auto-persist.",
  "When et al directly introduces a fully readable enumerated DBA list in the insured block, preserve every listed DBA and do not add uncertainty solely for et al; retain uncertainty for any unreadable, omitted, conflicting, unidentified, or unenumerated name.",
  "Do not invent uncertainty for clearly printed fields.",
  "Do not add uncertainty merely because certificate number, phone, fax, or email lacks a separate destination field; preserve it in evidence when useful.",
].join(" ");

const COI_CHECKBOX_ADJUDICATION_PROMPT = [
  "Independently inspect the original page images and adjudicate checkbox or printed form selections for the listed policies.",
  "Do not infer from policy formBasis, prior audits, common insurance practice, or nearby marks.",
  "For each policy, return every selection required for its coverage type with the same policyIndex; do not omit an entry even when it is blank or absent.",
  "General Liability requires Claims-Made, Occurrence, Policy Aggregate, Project Aggregate, Location Aggregate, Additional Insured, and Waiver of Subrogation; Auto requires Any Auto, Owned Auto, Scheduled Auto, Hired Auto, Non-Owned Auto, Additional Insured, and Waiver of Subrogation; Umbrella or Excess requires Umbrella, Excess Liability, Claims-Made, Occurrence, Follow Form, Additional Insured, and Waiver of Subrogation; Workers Compensation requires Per Statute, Other, Additional Insured, and Waiver of Subrogation.",
  "Use checked only when the option's own mark is visibly aligned with its exact label, or when a clearly printed Y appears in that option's exact ADDL INSD or SUBR WVD column.",
  "Use unmarked for a visible blank option, not-present when the option is absent, printed-applicable only for non-negated Follow Form, Statutory Limits/Per Statute, or an exact custom Excess Liability (follow form) row, and unclear for unreadable alignment.",
  "Populate evidence.optionLabel, evidence.mark, evidence.markRelationship, and evidence.policyRow from the visible form geometry. These typed relationships, not an explanation sentence, establish a checked selection.",
  "Never treat a mark beside OWNED AUTOS as evidence for NON-OWNED AUTOS, or vice versa.",
].join(" ");

function requiredCheckboxAuditSelections(coverage: string | null) {
  if (/general liability/i.test(coverage ?? "")) {
    return [
      "Claims-Made", "Occurrence", "Policy Aggregate", "Project Aggregate",
      "Location Aggregate", "Additional Insured", "Waiver of Subrogation",
    ] as const;
  }
  if (/auto(?:mobile)? liability/i.test(coverage ?? "")) {
    return [
      "Any Auto", "Owned Auto", "Scheduled Auto", "Hired Auto",
      "Non-Owned Auto", "Additional Insured", "Waiver of Subrogation",
    ] as const;
  }
  if (/umbrella|excess liability/i.test(coverage ?? "")) {
    return [
      "Umbrella", "Excess Liability", "Claims-Made", "Occurrence",
      "Follow Form", "Additional Insured", "Waiver of Subrogation",
    ] as const;
  }
  if (/workers.? compensation|employers.? liability/i.test(coverage ?? "")) {
    return [
      "Per Statute", "Other", "Additional Insured", "Waiver of Subrogation",
    ] as const;
  }
  return [] as const;
}

function checkboxAuditStates(
  extraction: CoiExtraction,
  audit: CoiCheckboxAudit,
  options: { trustedStructuredEvidence?: boolean; requireTypedVisualCheckedEvidence?: boolean } = {},
) {
  const states = new Map<string, CoiCheckboxAudit[number]["state"]>();
  const sourceRows = new Map<string, number>();
  const issues: string[] = [];
  for (const item of audit) {
    const policy = extraction.policies[item.policyIndex];
    if (!policy) {
      issues.push(`Checkbox audit references missing policy ${item.policyIndex + 1}.`);
      continue;
    }
    const key = `${item.policyIndex}:${item.selection}`;
    const prior = states.get(key);
    if (prior && prior !== item.state) {
      issues.push(`${policy.coverage ?? `Policy ${item.policyIndex + 1}`}: checkbox audit conflicts for ${item.selection}.`);
      continue;
    }
    if (!options.trustedStructuredEvidence &&
      !checkboxAuditNamesExactOption(item.selection, item.evidence)) {
      issues.push(`${policy.coverage ?? `Policy ${item.policyIndex + 1}`}: checkbox audit evidence does not identify ${item.selection}.`);
    }
    if (!options.trustedStructuredEvidence &&
      (item.state === "checked" || item.state === "printed-applicable")) {
      const rowIssue = visualCheckboxRowIssue(extraction.policies, item.policyIndex, item.evidence);
      if (rowIssue) issues.push(rowIssue);
    }
    if (item.evidence.policyRow) {
      const rowKey = `${item.evidence.page}:${item.evidence.policyRow}`;
      const boundPolicy = sourceRows.get(rowKey);
      if (boundPolicy !== undefined && boundPolicy !== item.policyIndex) {
        issues.push(
          `Checkbox audit source row ${item.evidence.policyRow} on page ${item.evidence.page} is assigned to more than one policy.`,
        );
      } else {
        sourceRows.set(rowKey, item.policyIndex);
      }
      if (!policy.evidence.some((evidence) => evidence.page === item.evidence.page)) {
        issues.push(
          `${policy.coverage ?? `Policy ${item.policyIndex + 1}`}: checkbox audit row is not bound to that policy's source page.`,
        );
      }
    }
    if (
      item.state === "checked" &&
      !options.trustedStructuredEvidence &&
      !(
        options.requireTypedVisualCheckedEvidence
          ? checkboxAuditHasTypedCheckedEvidence(item.selection, item.evidence)
          : checkboxAuditHasAlignedCheckedEvidence(item.selection, item.evidence)
      )
    ) {
      issues.push(`${policy.coverage ?? `Policy ${item.policyIndex + 1}`}: checked ${item.selection} lacks a tightly aligned visible mark in its evidence.`);
    }
    const supportedPrintedApplicable =
      !checkboxEvidenceIsNegated(item.evidence.text) &&
      (
        item.selection === "Follow Form" ||
        item.selection === "Per Statute" ||
        (
          item.selection === "Excess Liability" &&
          /\bexcess liability\b/i.test(policy.coverage ?? "") &&
          /\bEXCESS LIABILITY\s*\(\s*FOLLOW[- ]FORM\s*\)/i.test(item.evidence.text)
        )
      );
    if (
      item.state === "printed-applicable" &&
      !options.trustedStructuredEvidence &&
      !supportedPrintedApplicable
    ) {
      issues.push(`${policy.coverage ?? `Policy ${item.policyIndex + 1}`}: printed wording cannot establish ${item.selection} without a visible mark.`);
    }
    states.set(key, item.state);
  }
  extraction.policies.forEach((item, index) => {
    const label = item.coverage ?? item.policyNumber ?? `Policy ${index + 1}`;
    for (const selection of requiredCheckboxAuditSelections(item.coverage)) {
      const state = states.get(`${index}:${selection}`);
      if (!state && !options.trustedStructuredEvidence) {
        issues.push(`${label}: checkbox audit is missing ${selection}.`);
      }
      if (state === "unclear") issues.push(`${label}: ${selection} checkbox alignment is unclear.`);
    }
  });
  return { states, issues };
}

function checkboxSelectionPattern(selection: CoiCheckboxAudit[number]["selection"]) {
  const patterns: Record<CoiCheckboxAudit[number]["selection"], RegExp> = {
    "Any Auto": /\bANY AUTOS?\b/i,
    "Owned Auto": /(?<!NON[- ])\bOWNED AUTOS?(?: ONLY)?\b/i,
    "Scheduled Auto": /\bSCHEDULED AUTOS?\b/i,
    "Hired Auto": /\bHIRED AUTOS?(?: ONLY)?\b/i,
    "Non-Owned Auto": /\bNON[- ]OWNED AUTOS?(?: ONLY)?\b/i,
    "Claims-Made": /\bCLAIMS[- ]MADE\b/i,
    "Occurrence": /\bOCCUR(?:RENCE)?\b/i,
    "Umbrella": /\bUMBRELLA(?: LIAB(?:ILITY)?)?\b/i,
    "Excess Liability": /\bEXCESS(?: LIAB(?:ILITY)?)?\b/i,
    "Policy Aggregate": /\bPOLICY\b/i,
    "Project Aggregate": /\bPROJECT\b/i,
    "Location Aggregate": /\b(?:LOC|LOCATION)\b/i,
    "Per Statute": /\b(?:PER STATUTE|STATUTORY LIMITS?)\b/i,
    "Other": /\bOTHER\b/i,
    "Follow Form": /\bFOLLOW[- ]FORM\b/i,
    "Additional Insured": /\b(?:ADDL|ADDITIONAL) IN(?:SD|SURED)\b/i,
    "Waiver of Subrogation": /\b(?:SUBR WVD|WAIVER OF SUBROGATION)\b/i,
  };
  return patterns[selection];
}

function checkboxAuditHasExactAffirmativeColumnValue(
  selection: string,
  evidence: CoiCheckboxAudit[number]["evidence"],
) {
  const text = evidence.text;
  if (
    (selection !== "Additional Insured" &&
      selection !== "Waiver of Subrogation") ||
    checkboxEvidenceIsNegated(text)
  ) {
    return false;
  }
  if (
    evidence.mark === "Y" &&
    evidence.markRelationship === "same-column" &&
    evidence.optionLabel &&
    checkboxOptionLabelEquals(selection as CoiCheckboxAudit[number]["selection"], evidence.optionLabel) &&
    evidence.policyRow
  ) return true;
  const labels = [...text.matchAll(new RegExp(
    checkboxSelectionPattern(selection).source,
    "gi",
  ))].map((match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0]!.length,
  }));
  const values = [...text.matchAll(/\bY\b/gi)].map((match) => match.index ?? 0);
  return labels.some((label) => values.some((value) => {
    const start = Math.min(label.start, value);
    const end = Math.max(label.end, value + 1);
    const local = text.slice(Math.max(0, start - 20), Math.min(text.length, end + 20));
    return end - start <= 45 &&
      /\b(?:column|cell)\b/i.test(local) &&
      !/[;,]|\b(?:neighbor|other)\b/i.test(local);
  }));
}

function checkboxAuditHasAlignedCheckedEvidence(
  selection: CoiCheckboxAudit[number]["selection"],
  evidence: CoiCheckboxAudit[number]["evidence"],
) {
  const text = evidence.text;
  if (checkboxEvidenceIsNegated(text)) {
    return false;
  }
  const typedRelationship = Boolean(
    evidence.optionLabel || evidence.mark || evidence.markRelationship || evidence.policyRow,
  );
  const typedAligned = checkboxAuditHasTypedCheckedEvidence(selection, evidence);
  if (typedRelationship) return typedAligned;
  return checkboxLegacyAlignedMark(selection, text) ||
    checkboxAuditHasExactAffirmativeColumnValue(selection, evidence);
}

function checkboxAuditHasTypedCheckedEvidence(
  selection: CoiCheckboxAudit[number]["selection"],
  evidence: CoiCheckboxAudit[number]["evidence"],
) {
  if (checkboxEvidenceIsNegated(evidence.text)) return false;
  return Boolean(
    evidence.optionLabel &&
    evidence.policyRow &&
    checkboxOptionLabelEquals(selection, evidence.optionLabel) &&
    (
      ((evidence.mark === "X" || evidence.mark === "check") &&
        evidence.markRelationship === "aligned-option") ||
      (evidence.mark === "Y" && evidence.markRelationship === "same-column" &&
        (selection === "Additional Insured" || selection === "Waiver of Subrogation"))
    )
  );
}

function checkboxAuditNamesExactOption(
  selection: CoiCheckboxAudit[number]["selection"],
  evidence: CoiCheckboxAudit[number]["evidence"],
) {
  if (evidence.optionLabel || evidence.mark || evidence.markRelationship || evidence.policyRow) {
    return Boolean(evidence.optionLabel && checkboxOptionLabelEquals(selection, evidence.optionLabel));
  }
  return checkboxSelectionPattern(selection).test(evidence.text);
}

function checkboxOptionLabelEquals(
  selection: CoiCheckboxAudit[number]["selection"],
  value: string,
) {
  const option = normalize(value);
  const aliases: Record<CoiCheckboxAudit[number]["selection"], string[]> = {
    "Any Auto": ["anyauto", "anyautos"],
    "Owned Auto": ["ownedauto", "ownedautos", "ownedautosonly", "allownedautos"],
    "Scheduled Auto": ["scheduledauto", "scheduledautos"],
    "Hired Auto": ["hiredauto", "hiredautos", "hiredautosonly"],
    "Non-Owned Auto": ["nonownedauto", "nonownedautos", "nonownedautosonly"],
    "Claims-Made": ["claimsmade"],
    "Occurrence": ["occur", "occurrence"],
    "Umbrella": ["umbrella", "umbrellaliab", "umbrellaliability"],
    "Excess Liability": ["excess", "excessliab", "excessliability"],
    "Policy Aggregate": ["policy", "policyaggregate"],
    "Project Aggregate": ["proj", "project", "projectaggregate"],
    "Location Aggregate": ["loc", "location", "locationaggregate"],
    "Per Statute": ["perstatute", "statutorylimits"],
    "Other": ["other"],
    "Follow Form": ["followform"],
    "Additional Insured": ["addlinsd", "additionalinsured"],
    "Waiver of Subrogation": ["subrwvd", "waiverofsubrogation"],
  };
  return aliases[selection].includes(option);
}

/**
 * Older provider records have only an excerpt. Interpret its mark/label
 * relationship as tokens instead of enumerating AI sentence templates. Marks
 * must touch the option label, or the excerpt must explicitly say the two are
 * aligned in one short local relationship. A nearby different option therefore
 * cannot donate its mark.
 */
function checkboxLegacyAlignedMark(
  selection: CoiCheckboxAudit[number]["selection"],
  text: string,
) {
  const labels = [...text.matchAll(new RegExp(
    checkboxSelectionPattern(selection).source,
    "gi",
  ))].map((match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0]!.length,
  }));
  const marks = [...text.matchAll(/[☒✓✔]|\bX\b/gi)].map((match) => match.index ?? 0);
  if (!labels.length || !marks.length) return false;
  // Same rendered excerpt segment, without any intervening other option label.
  const pairs = labels.flatMap((label) => marks.map((mark) => ({
    distance: Math.min(Math.abs(mark - label.start), Math.abs(mark - label.end)),
    gap: text.slice(
      Math.min(mark, label.start),
      Math.max(mark, label.end),
    ),
  })));
  const nearest = Math.min(...pairs.map((pair) => pair.distance));
  // A semicolon/comma divides option excerpts. This blocks `ANY AUTO; X
  // OWNED AUTOS` from being mistaken for an Any Auto mark.
  const hasInterveningOption = (gap: string) => (
    Object.entries({
      "Any Auto": /\bANY AUTOS?\b/i,
      "Owned Auto": /(?<!NON[- ])\bOWNED AUTOS?(?: ONLY)?\b/i,
      "Scheduled Auto": /\bSCHEDULED AUTOS?\b/i,
      "Hired Auto": /\bHIRED AUTOS?(?: ONLY)?\b/i,
      "Non-Owned Auto": /\bNON[- ]OWNED AUTOS?(?: ONLY)?\b/i,
      "Claims-Made": /\bCLAIMS[- ]MADE\b/i,
      "Occurrence": /\bOCCUR(?:RENCE)?\b/i,
      "Umbrella": /\bUMBRELLA(?: LIAB(?:ILITY)?)?\b/i,
      "Excess Liability": /\bEXCESS(?: LIAB(?:ILITY)?)?\b/i,
      "Policy Aggregate": /\bPOLICY\b/i,
      "Project Aggregate": /\bPROJECT\b/i,
      "Location Aggregate": /\b(?:LOC|LOCATION)\b/i,
      "Per Statute": /\b(?:PER STATUTE|STATUTORY LIMITS?)\b/i,
      "Other": /\bOTHER\b/i,
      "Follow Form": /\bFOLLOW[- ]FORM\b/i,
      "Additional Insured": /\b(?:ADDL|ADDITIONAL) IN(?:SD|SURED)\b/i,
      "Waiver of Subrogation": /\b(?:SUBR WVD|WAIVER OF SUBROGATION)\b/i,
    } satisfies Record<CoiCheckboxAudit[number]["selection"], RegExp>)
      .some(([other, pattern]) => other !== selection && pattern.test(gap))
  );
  if (pairs.some((pair) =>
    pair.distance <= 3 && !/[;,]/.test(pair.gap) && !hasInterveningOption(pair.gap)
  )) return true;
  const relationship = /\b(?:aligned|beside|adjacent|next|at|contains?)\b/i.test(text);
  return relationship && pairs.some((pair) =>
    pair.distance === nearest &&
    pair.distance <= 45 &&
    !/[;,]|\b(?:neighbor|other)\b/i.test(pair.gap) &&
    !hasInterveningOption(pair.gap)
  );
}

function checkboxEvidenceIsNegated(text: string) {
  return /\b(?:unmarked|unchecked|blank|unclear|excluded|denied|unavailable)\b|\bnot\s+(?:checked|marked|selected|provided|included|applicable|covered)\b|\bno\s+(?:visible\s+)?(?:x|check(?:mark)?|mark|coverage)\b|\bwithout\s+(?:coverage|an?\s+endorsement)\b/i
    .test(text);
}

function removeAuditedNonSelectionAnnotations(
  extraction: CoiExtraction,
  audit: CoiCheckboxAudit,
): CoiExtraction {
  return {
    ...extraction,
    policies: extraction.policies.map((item, policyIndex) => {
      if (!item.formBasis) return item;
      const audited = audit.filter((entry) => entry.policyIndex === policyIndex);
      const formBasis = item.formBasis
        .split(";")
        .map((value) => value.trim())
        .filter((clause) => {
          const explicitlyNegative =
            /\b(?:blank|unmarked|not\s+(?:checked|marked|selected|applicable)|marked\s+N\/?A|N\/?A)\b/i.test(clause);
          if (!explicitlyNegative) return true;
          const matching = audited.filter((entry) =>
            checkboxSelectionPattern(entry.selection).test(clause)
          );
          const hasSelected = matching.some((entry) =>
            entry.state === "checked" || entry.state === "printed-applicable"
          );
          const hasUnselected = matching.some((entry) =>
            entry.state === "unmarked" || entry.state === "not-present"
          );
          return !hasUnselected || hasSelected;
        })
        .join("; ") || null;
      return { ...item, formBasis };
    }),
  };
}

export function markIncompleteCoiExtraction(
  extraction: CoiExtraction,
  checkboxAudit?: CoiCheckboxAudit,
  options: { trustedStructuredEvidence?: boolean; requireTypedVisualCheckedEvidence?: boolean } = {},
): CoiExtraction {
  if (extraction.documentType !== "coi") return extraction;
  const audited = checkboxAudit
    ? checkboxAuditStates(extraction, checkboxAudit, options)
    : null;
  const issues = [...extraction.uncertainFields, ...(audited?.issues ?? [])];
  if (!extraction.insuredLegalName) issues.push("Insured legal name is missing or unreadable.");
  if (!extraction.policies.length) issues.push("No readable insurance policies were extracted.");
  extraction.policies.forEach((item, index) => {
    const label = item.coverage ?? item.policyNumber ?? `Policy ${index + 1}`;
    const policyIdentifiers = (item.policyNumber ?? "")
      .split(";")
      .map((value) => value.trim())
      .filter(Boolean);
    if (policyIdentifiers.length > 1 && item.limits.length > 0) {
      issues.push(`${label}: multiple policy numbers share one limits block; allocation requires review.`);
    }
    const coverageKinds = [
      /general liability/i,
      /auto(?:mobile)? liability/i,
      /umbrella|excess liability/i,
      /workers.? compensation|employers.? liability/i,
      /\bcrime\b/i,
      /employment practices|\bepl\b/i,
    ].filter((pattern) => pattern.test(item.coverage ?? ""));
    if (coverageKinds.length > 1) {
      issues.push(`${label}: multiple coverage rows were incorrectly merged.`);
    }
    if (!item.coverage) issues.push(`${label}: coverage is missing or unreadable.`);
    if (!item.carrier) issues.push(`${label}: carrier mapping is missing or unreadable.`);
    if (!item.policyNumber) issues.push(`${label}: policy number is missing or unreadable.`);
    if (!item.effectiveDate) issues.push(`${label}: effective date is missing or unreadable.`);
    if (!item.expirationDate) issues.push(`${label}: expiration date is missing or unreadable.`);
    if (!item.limits.length) issues.push(`${label}: no readable coverage limits were extracted.`);
    const selectionEvidence = item.evidence.map((itemEvidence) => itemEvidence.text).join(" ");
    const requiredMarkedSelections: Array<[RegExp, RegExp, string, RegExp, RegExp?]> = [
      [/\bany auto\b/i, /(?:[X☒✓✔]\s+ANY AUTO\b|\bANY AUTO\s+[X☒✓✔])/i, "Any Auto", /\bANY AUTO\b/i],
      [/(?:^|[;,])\s*(?:all\s+)?owned autos?\b/i, /(?:[X☒✓✔]\s+(?:ALL\s+)?(?<!NON[- ])OWNED AUTOS?\b|(?<!NON[- ])\b(?:ALL\s+)?OWNED AUTOS?\s+[X☒✓✔])/i, "Owned Auto", /(?<!NON[- ])\b(?:ALL\s+)?OWNED AUTOS?\b/i],
      [/\bscheduled(?: autos?)?\b/i, /(?:[X☒✓✔]\s+SCHEDULED AUTOS?\b|\bSCHEDULED AUTOS?\s+[X☒✓✔])/i, "Scheduled Auto", /\bSCHEDULED AUTOS?\b/i],
      [/\bhired(?: autos?)?\b/i, /(?:[X☒✓✔]\s+HIRED AUTOS?(?: ONLY)?\b|\bHIRED AUTOS?(?: ONLY)?\s+[X☒✓✔])/i, "Hired Auto", /\bHIRED AUTOS?(?: ONLY)?\b/i],
      [/\bnon[- ]owned(?: autos?)?\b/i, /(?:[X☒✓✔]\s+NON[- ]OWNED AUTOS?(?: ONLY)?\b|\bNON[- ]OWNED AUTOS?(?: ONLY)?\s+[X☒✓✔])/i, "Non-Owned Auto", /\bNON[- ]OWNED AUTOS?(?: ONLY)?\b/i],
      [/\bclaims[- ]made\b/i, /(?:[X☒✓✔]\s+CLAIMS[- ]MADE\b|\bCLAIMS[- ]MADE\s+[X☒✓✔])/i, "Claims-Made", /\bCLAIMS[- ]MADE\b/i],
      [/\boccurr?ence\b|\boccur\b/i, /(?:[X☒✓✔]\s+(?:OCCUR|OCCURRENCE)\b|\b(?:OCCUR|OCCURRENCE)\s+[X☒✓✔])/i, "Occurrence", /\b(?:OCCUR|OCCURRENCE)\b/i],
      [/\bumbrella\b/i, /(?:[X☒✓✔]\s+UMBRELLA(?: LIAB(?:ILITY)?)?\b|\bUMBRELLA(?: LIAB(?:ILITY)?)?\s+[X☒✓✔])/i, "Umbrella", /\bUMBRELLA(?: LIAB(?:ILITY)?)?\b/i],
      [/\bexcess liab(?:ility)?\b/i, /(?:[X☒✓✔]\s+EXCESS(?: LIAB(?:ILITY)?)?\b|\bEXCESS(?: LIAB(?:ILITY)?)?\s+[X☒✓✔]|\bEXCESS LIABILITY\s*\(\s*FOLLOW[- ]FORM\s*\))/i, "Excess Liability", /\bEXCESS(?: LIAB(?:ILITY)?)?\b/i],
      [/\baggregate\b[^;]*\bpolicy\b|\bpolicy aggregate\b/i, /(?:[X☒✓✔]\s+POLICY\b|\bPOLICY\s+[X☒✓✔])/i, "Policy Aggregate", /\bPOLICY\b/i],
      [/\baggregate\b[^;]*\b(?:proj|project)\b|\b(?:proj|project)\b[^;]*\baggregate\b/i, /(?:[X☒✓✔]\s+(?:PROJ|PROJECT)\b|\b(?:PROJ|PROJECT)\s+[X☒✓✔])/i, "Project Aggregate", /\b(?:PROJ|PROJECT)\b/i],
      [/\baggregate\b[^;]*\b(?:loc|location)\b|\b(?:loc|location)\b[^;]*\baggregate\b/i, /(?:[X☒✓✔]\s+(?:LOC|LOCATION)\b|\b(?:LOC|LOCATION)\s+[X☒✓✔])/i, "Location Aggregate", /\b(?:LOC|LOCATION)\b/i],
      [/\b(?:per statute|statutory limits)\b/i, /(?:[X☒✓✔]\s+PER STATUTE\b|\bPER STATUTE\s+[X☒✓✔]|\bSTATUTORY LIMITS\b)/i, "Per Statute", /\b(?:PER STATUTE|STATUTORY LIMITS)\b/i],
      [/(?:^|[;,])\s*other(?:\s+(?:workers?|basis|coverage))?\b/i, /(?:[X☒✓✔]\s+OTHER\b|\bOTHER\s+[X☒✓✔])/i, "Other", /\bOTHER\b/i],
      [/\bfollow[- ]form\b/i, /(?:[X☒✓✔]\s+FOLLOW[- ]FORM\b|\bFOLLOW[- ]FORM\s+[X☒✓✔]|\bEXCESS LIABILITY\s*\(\s*FOLLOW[- ]FORM\s*\)|\b(?:COVERAGE\s+)?FOLLOWS? FORM\b.{0,100}\b(?:ENDORSEMENT|APPLIES|PROVIDED|INCLUDED)\b|\b(?:ENDORSEMENT|APPLIES|PROVIDED|INCLUDED)\b.{0,100}\b(?:COVERAGE\s+)?FOLLOWS? FORM\b)/i, "Follow Form", /\bFOLLOW[- ]FORM\b/i, /\b(?:NOT|NO|WITHOUT|EXCLUD(?:E|ED|ES|ING)|DOESN['’]?T|ISN['’]?T)\b.{0,50}\bFOLLOWS?[- ]FORM\b|\bFOLLOWS?[- ]FORM\b.{0,50}\b(?:NOT|NO|WITHOUT|EXCLUD(?:E|ED|ES|ING)|DOESN['’]?T|ISN['’]?T)\b/i],
      [/\badditional insured\b|\baddl insd\b/i, /(?:[X☒✓✔]\s+(?:ADDL INSD|ADDITIONAL INSURED)\b|\b(?:ADDL INSD|ADDITIONAL INSURED)\s+[X☒✓✔]|\bADDITIONAL INSURED\b.{0,100}\b(?:ENDORSEMENT|REQUIRED BY CONTRACT|IS INCLUDED)\b|\b(?:ENDORSEMENT|REQUIRED BY CONTRACT|IS INCLUDED)\b.{0,100}\bADDITIONAL INSURED\b)/i, "Additional Insured", /\b(?:ADDL INSD|ADDITIONAL INSURED)\b/i, /\b(?:NOT|NO|WITHOUT|EXCLUD(?:E|ED|ES|ING)|DOESN['’]?T|ISN['’]?T)\b.{0,50}\bADDITIONAL INSURED\b|\bADDITIONAL INSURED\b.{0,50}\b(?:NOT|NO|WITHOUT|EXCLUD(?:E|ED|ES|ING)|DOESN['’]?T|ISN['’]?T)\b/i],
      [/\bwaiver of subrogation\b|\bsubr wvd\b/i, /(?:[X☒✓✔]\s+(?:SUBR WVD|WAIVER OF SUBROGATION)\b|\b(?:SUBR WVD|WAIVER OF SUBROGATION)\s+[X☒✓✔]|\bWAIVER OF SUBROGATION\b.{0,100}\b(?:ENDORSEMENT|REQUIRED BY CONTRACT|IS INCLUDED)\b|\b(?:ENDORSEMENT|REQUIRED BY CONTRACT|IS INCLUDED)\b.{0,100}\bWAIVER OF SUBROGATION\b)/i, "Waiver of Subrogation", /\b(?:SUBR WVD|WAIVER OF SUBROGATION)\b/i, /\b(?:NOT|NO|WITHOUT|EXCLUD(?:E|ED|ES|ING)|DOESN['’]?T|ISN['’]?T)\b.{0,50}\bWAIVER OF SUBROGATION\b|\bWAIVER OF SUBROGATION\b.{0,50}\b(?:NOT|NO|WITHOUT|EXCLUD(?:E|ED|ES|ING)|DOESN['’]?T|ISN['’]?T)\b/i],
    ];
    for (const [basisPattern, evidencePattern, selection, checkedSelectionPattern, negatedEvidencePattern] of requiredMarkedSelections) {
      const explicitCheckedSelection = selectionEvidence
        .split(/(?<=[.!?])\s+/)
        .filter((segment) => /\bvisible checked selections?\s*:/i.test(segment))
        .some((segment) => checkedSelectionPattern.test(segment));
      const explicitMarkedSelection = new RegExp(
        String.raw`\bmarked(?:\s+checkbox)?\s*:?\s*${checkedSelectionPattern.source}`,
        "i",
      ).test(selectionEvidence);
      const explicitVisibleXSelection = new RegExp(
        String.raw`\bvisible\s+[X☒✓✔]\s+(?:(?:mark\s+)?aligned\s+with|beside|at)\s+${checkedSelectionPattern.source}`,
        "i",
      ).test(selectionEvidence);
      const explicitVisibleXList = selectionEvidence
        .split(/[;.]\s*/)
        .filter((segment) => /\bvisible\s+[X☒✓✔]\s+marks?(?:\s+for)?\s*:/i.test(segment))
        .some((segment) => checkedSelectionPattern.test(segment));
      const exactAffirmativeColumnValue = item.evidence.some((entry) =>
        checkboxAuditHasExactAffirmativeColumnValue(selection, entry as CoiCheckboxAudit[number]["evidence"])
      );
      const auditedState = audited?.states.get(`${index}:${selection}`);
      const auditSupportsSelection = auditedState === "checked" ||
        auditedState === "printed-applicable";
      const basisSelected = basisPattern.test(item.formBasis ?? "");
      const coverageRepresentsSelection =
        (selection === "Umbrella" && /\bumbrella\b/i.test(item.coverage ?? "")) ||
        (selection === "Excess Liability" && /\bexcess liability\b/i.test(item.coverage ?? ""));
      if (
        options.requireTypedVisualCheckedEvidence &&
        !audited &&
        basisSelected
      ) {
        issues.push(`${label}: visual checkbox audit is missing typed proof for selected ${selection}.`);
      }
      if (audited && auditSupportsSelection && !basisSelected && !coverageRepresentsSelection) {
        issues.push(`${label}: checkbox audit shows selected ${selection}, but form basis omits it.`);
      }
      if (
        basisSelected &&
        (
          (
            audited
          ? !auditSupportsSelection
              : (
                  !evidencePattern.test(selectionEvidence) &&
                  !explicitCheckedSelection &&
                  !explicitMarkedSelection &&
                  !explicitVisibleXSelection &&
                  !explicitVisibleXList &&
                  !exactAffirmativeColumnValue
                )
          ) ||
          negatedEvidencePattern?.test(selectionEvidence)
        )
      ) {
        issues.push(
          `${label}: ${selection} form basis lacks exact marked-box policy evidence.`,
        );
      }
    }
  });
  return {
    ...extraction,
    uncertainFields: [...new Set(issues)].slice(0, 30),
  };
}

function canonicalizePolicyFormBasis(
  coverage: string | null,
  formBasis: string | null,
): string | null {
  const values = formBasis
    ?.split(";")
    .map((value) => value.trim())
    .filter(Boolean) ?? [];
  if (
    /^excess liability$/i.test(coverage?.trim() ?? "") &&
    values.some((value) =>
      /^(?:excess liability\s*\(\s*)?follow[- ]form\s*\)?$/i.test(value)
    )
  ) {
    const remaining = values.filter((value) =>
      !/^excess liability$/i.test(value) &&
      !/^(?:excess liability\s*\(\s*)?follow[- ]form\s*\)?$/i.test(value)
    );
    return ["Excess Liability (follow form)", ...remaining].join("; ");
  }
  return values.join("; ") || null;
}

function separatePolicyNumberNarrative(extraction: CoiExtraction): CoiExtraction {
  return {
    ...extraction,
    certificateHolder:
      normalize(extraction.certificateHolder ?? "") === "forinformationalpurposesonly"
        ? null
        : extraction.certificateHolder,
    policies: extraction.policies.map((item) => {
      const cleanedFormBasis = canonicalizePolicyFormBasis(
        item.coverage,
        item.formBasis
        ?.split(";")
        .map((value) => value.trim())
        .filter((value) =>
          value &&
          !/\btotal\b.{0,40}\$\s*[\d,.]+\s*(?:m|million)?\s*(?:with|w\/?)\s*(?:umb|umbrella)\b/i.test(value)
        )
        .join("; ") || null,
      );
      const annotation = item.policyNumber?.match(
        /^(.*?)\s*\(([^)]*(?:\btotal\b|\$\s*[\d,.]+\s*[mk]?\b|\bw\/\s*(?:umb|umbrella)\b)[^)]*)\)\s*$/i,
      );
      if (!annotation?.[1] || !annotation[2]) {
        return { ...item, formBasis: cleanedFormBasis };
      }
      const narrative = normalize(annotation[2]);
      const formBasis = canonicalizePolicyFormBasis(
        item.coverage,
        cleanedFormBasis
        ?.split(";")
        .map((value) => value.trim())
        .filter((value) =>
          value &&
          normalize(value) !== narrative &&
          !(
            /\b(?:policy[- ]number cell|policy (?:annotation|notation))\b/i.test(value) &&
            /(?:\btotal\b|\$\s*[\d,.]+\s*[mk]?\b|\bw\/\s*(?:umb|umbrella)\b)/i.test(value)
          )
        )
        .join("; ") || null,
      );
      return {
        ...item,
        policyNumber: annotation[1].trim(),
        formBasis,
      };
    }),
  };
}

export function normalizePolicyRetentionTerms(
  extraction: CoiExtraction,
): CoiExtraction {
  return {
    ...extraction,
    policies: extraction.policies.map((item) => {
      const retention = item.limits.filter((limit) =>
        /\bretention\b/i.test(limit.type)
      );
      if (retention.length === 0) return item;
      let formBasis = item.formBasis;
      const policyEvidence = [...item.evidence];
      for (const term of retention) {
        const value = term.statedValue ??
          (term.amount === null
            ? null
            : `${term.currency === "USD" ? "$" : `${term.currency} `}${term.amount.toLocaleString("en-US")}`);
        if (!/\bretention\b/i.test(formBasis ?? "")) {
          formBasis = [formBasis, [term.type, value].filter(Boolean).join(" ")]
            .filter(Boolean)
            .join("; ");
        }
        if (!policyEvidence.some((entry) =>
          entry.page === term.evidence.page &&
          entry.text === term.evidence.text
        )) {
          policyEvidence.push(term.evidence);
        }
      }
      return {
        ...item,
        formBasis,
        limits: item.limits.filter((limit) =>
          !/\bretention\b/i.test(limit.type)
        ),
        evidence: policyEvidence.slice(0, 30),
      };
    }),
  };
}

export function parseCoiProviderResponse(
  response: {
    status?: string;
    incomplete_details?: { reason?: string } | null;
    output_text: string;
    usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number } | null;
  },
  settings = coiExtractionCostSettings(),
  expectedPageCount?: number,
  knownCertificateStartPages: readonly number[] = [],
): CoiExtractionResponse {
  const usage = response.usage;
  const ai = coiExtractionAiMetadata({
    inputTokens: usage?.input_tokens ?? -1,
    outputTokens: usage?.output_tokens ?? -1,
    totalTokens: usage?.total_tokens,
  }, settings);
  if (response.status !== "completed") {
    const reason = response.incomplete_details?.reason === "max_output_tokens"
      ? "COI extraction response truncated at 5000 output-token limit."
      : "COI extraction provider returned an incomplete response.";
    throw new CoiExtractionError(reason, true, undefined, ai);
  }
  try {
    const raw = JSON.parse(response.output_text);
    const visualDocument = CoiVisualDocumentSchema.safeParse(raw);
    if (visualDocument.success) {
      const certificates = visualDocument.data.certificates.map((certificate) => ({
        ...certificate,
        extraction: markIncompleteCoiExtraction(
          normalizePolicyRetentionTerms(
            separatePolicyNumberNarrative(certificate.extraction),
          ),
          certificate.checkboxAudit,
          { requireTypedVisualCheckedEvidence: true },
        ),
        method: "visual" as const,
      }));
      const inventoryIssues = validateCoiDocumentInventory(
        certificates,
        visualDocument.data.documentPages,
        expectedPageCount,
        knownCertificateStartPages,
      );
      const documentIssues = [...new Set([
        ...visualDocument.data.documentIssues,
        ...certificates.flatMap((certificate) => certificate.issues ?? []),
        ...inventoryIssues,
      ])].slice(0, 30);
      return {
        extraction: certificates[0]!.extraction,
        ai,
        checkboxAudit: certificates.length === 1 ? certificates[0]!.checkboxAudit : undefined,
        certificates,
        documentPages: visualDocument.data.documentPages,
        documentIssues,
        requiresDocumentReview: hasGroupedCoiCertificates(certificates) ||
          documentIssues.length > 0 ||
          hasDocumentAssociationIssue(visualDocument.data.documentPages, documentIssues),
      };
    }
    const parsed = CoiExtractionSchema.parse(raw);
    const legacyInventoryIssue = expectedPageCount && expectedPageCount > 1
      ? "Visual COI extraction returned no document inventory for a multi-page PDF; page associations require review."
      : null;
    return {
      extraction: markIncompleteCoiExtraction(
        normalizePolicyRetentionTerms(
          separatePolicyNumberNarrative(
            parsed,
          ),
        ),
      ),
      ai,
      ...(legacyInventoryIssue
        ? {
            documentIssues: [legacyInventoryIssue],
            requiresDocumentReview: true,
          }
        : {}),
    };
  } catch {
    throw new CoiExtractionError(
      "COI extraction provider returned invalid JSON or schema data.",
      true,
      undefined,
      ai,
    );
  }
}

export function parseCoiVerificationProviderResponse(
  response: {
    status?: string;
    incomplete_details?: { reason?: string } | null;
    output_text: string;
    usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number } | null;
  },
  settings = coiExtractionCostSettings(),
): CoiExtractionResponse {
  const usage = response.usage;
  const ai = coiExtractionAiMetadata({
    inputTokens: usage?.input_tokens ?? -1,
    outputTokens: usage?.output_tokens ?? -1,
    totalTokens: usage?.total_tokens,
  }, settings);
  if (response.status !== "completed") {
    const reason = response.incomplete_details?.reason === "max_output_tokens"
      ? "COI extraction verification response truncated at 8000 output-token limit."
      : "COI extraction verification provider returned an incomplete response.";
    throw new CoiExtractionError(reason, true, undefined, ai);
  }
  try {
    const raw = JSON.parse(response.output_text);
    const verified = CoiVerificationSchema.safeParse(raw);
    const legacy = verified.success
      ? { success: true as const, data: verified.data }
      : CoiLegacyVerificationSchema.safeParse(raw);
    if (!legacy.success) throw new Error("Invalid COI verification schema.");
    const extraction = removeAuditedNonSelectionAnnotations(
      normalizePolicyRetentionTerms(
        separatePolicyNumberNarrative(legacy.data.extraction),
      ),
      legacy.data.checkboxAudit,
    );
    return {
      extraction: markIncompleteCoiExtraction(extraction, legacy.data.checkboxAudit, {
        requireTypedVisualCheckedEvidence: true,
      }),
      ai,
      checkboxAudit: legacy.data.checkboxAudit,
      // A legacy response is intentionally retained for review, but its
      // missing observations must never be filled from the initial proposal.
      visualProofEstablished: verified.success,
    };
  } catch {
    throw new CoiExtractionError(
      "COI extraction verification provider returned invalid JSON or schema data.",
      true,
      undefined,
      ai,
    );
  }
}

export function parseCoiCheckboxAdjudicationProviderResponse(
  response: {
    status?: string;
    incomplete_details?: { reason?: string } | null;
    output_text: string;
    usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number } | null;
  },
  settings = coiExtractionCostSettings(),
) {
  const usage = response.usage;
  const ai = coiExtractionAiMetadata({
    inputTokens: usage?.input_tokens ?? -1,
    outputTokens: usage?.output_tokens ?? -1,
    totalTokens: usage?.total_tokens,
  }, settings);
  if (response.status !== "completed") {
    const reason = response.incomplete_details?.reason === "max_output_tokens"
      ? "COI checkbox adjudication response truncated at 5000 output-token limit."
      : "COI checkbox adjudication provider returned an incomplete response.";
    throw new CoiExtractionError(reason, true, undefined, ai);
  }
  try {
    return {
      checkboxAudit: CoiCheckboxAdjudicationSchema.parse(
        JSON.parse(response.output_text),
      ).checkboxAudit,
      ai,
    };
  } catch {
    throw new CoiExtractionError(
      "COI checkbox adjudication provider returned invalid JSON or schema data.",
      true,
      undefined,
      ai,
    );
  }
}

export function reconcileCoiCheckboxAudits(
  extraction: CoiExtraction,
  verificationAudit: CoiCheckboxAudit,
  adjudicationAudit: CoiCheckboxAudit,
  options: { requireTypedVisualCheckedEvidence?: boolean } = {},
) {
  const completedAdjudication = completeCoiCheckboxAdjudication(
    verificationAudit,
    adjudicationAudit,
  );
  const verification = checkboxAuditStates(extraction, verificationAudit, {
    requireTypedVisualCheckedEvidence: options.requireTypedVisualCheckedEvidence,
  });
  const adjudication = checkboxAuditStates(extraction, completedAdjudication, {
    requireTypedVisualCheckedEvidence: options.requireTypedVisualCheckedEvidence,
  });
  const adjudicatedExtraction = markIncompleteCoiExtraction(
    extraction,
    completedAdjudication,
    { requireTypedVisualCheckedEvidence: options.requireTypedVisualCheckedEvidence },
  );
  const issues = [
    ...adjudicatedExtraction.uncertainFields,
    ...verification.issues,
    ...adjudication.issues,
  ];
  extraction.policies.forEach((item, index) => {
    const label = item.coverage ?? item.policyNumber ?? `Policy ${index + 1}`;
    for (const selection of requiredCheckboxAuditSelections(item.coverage)) {
      const verifiedState = verification.states.get(`${index}:${selection}`);
      const adjudicatedState = adjudication.states.get(`${index}:${selection}`);
      if (
        verifiedState &&
        adjudicatedState &&
        !equivalentCheckboxAuditStates(verifiedState, adjudicatedState)
      ) {
        issues.push(
          `${label}: independent checkbox audits disagree for ${selection} (${verifiedState} versus ${adjudicatedState}).`,
        );
      }
    }
  });
  return {
    ...adjudicatedExtraction,
    uncertainFields: [...new Set(issues)].slice(0, 30),
  };
}

export function completeCoiCheckboxAdjudication(
  verificationAudit: CoiCheckboxAudit,
  adjudicationAudit: CoiCheckboxAudit,
) {
  const keys = new Set(adjudicationAudit.map((item) =>
    `${item.policyIndex}:${item.selection}`
  ));
  return [
    ...adjudicationAudit,
    ...verificationAudit.filter((item) =>
      (
        item.state === "not-present" ||
        (
          item.state === "unmarked" &&
          checkboxEvidenceExplicitlyUnmarked(item.evidence.text)
        )
      ) &&
      !keys.has(`${item.policyIndex}:${item.selection}`)
    ),
  ];
}

function equivalentCheckboxAuditStates(
  left: CoiCheckboxAudit[number]["state"],
  right: CoiCheckboxAudit[number]["state"],
) {
  if (left === right) return true;
  const negative = new Set<CoiCheckboxAudit[number]["state"]>([
    "unmarked",
    "not-present",
  ]);
  return negative.has(left) && negative.has(right);
}

function checkboxEvidenceExplicitlyUnmarked(text: string) {
  return /\b(?:unmarked|unchecked|blank)\b|\bnot\s+(?:checked|marked|selected)\b|\bno\s+(?:visible\s+)?(?:x|check(?:mark)?|mark)\b/i
    .test(text);
}

type StructuredCoiReaderResult = {
  certificates: Array<{
    id: string;
    pages: number[];
    extraction: CoiExtraction;
    checkboxAudit?: CoiCheckboxAudit;
    method: "acroform";
    issues: string[];
  }>;
  pages: CoiDocumentPage[];
  fields: unknown;
  needsVisualFallback: boolean;
  issues: string[];
};

function normalizedStructuredCertificates(
  structured: StructuredCoiReaderResult,
): CoiCertificateExtraction[] {
  return structured.certificates.map((certificate) => {
    const extraction = normalizePolicyRetentionTerms(
      separatePolicyNumberNarrative(CoiExtractionSchema.parse(certificate.extraction)),
    );
    const checkboxAudit = certificate.checkboxAudit
      ? z.array(checkboxAuditItem).max(400).parse(certificate.checkboxAudit)
      : undefined;
    const withStructuredSelections = checkboxAudit
      ? {
          ...extraction,
          policies: extraction.policies.map((policy, policyIndex) => {
            const selections = checkboxAudit
              .filter((item) => item.policyIndex === policyIndex &&
                (item.state === "checked" || item.state === "printed-applicable"))
              .map((item) => item.selection);
            if (!selections.length) return policy;
            const existing = policy.formBasis
              ? policy.formBasis.split(";").map((item) => item.trim()).filter(Boolean)
              : [];
            return {
              ...policy,
              formBasis: [...new Set([...existing, ...selections])].join("; "),
            };
          }),
        }
      : extraction;
    return {
      id: certificate.id,
      pages: certificate.pages,
      extraction: markIncompleteCoiExtraction(withStructuredSelections, checkboxAudit, {
        // This sidecar comes only from the server-side AcroForm reader. It is
        // not accepted from the review API and therefore cannot be forged by
        // a client as proof of a checked value.
        trustedStructuredEvidence: true,
      }),
      checkboxAudit,
      method: certificate.method,
      issues: certificate.issues,
    };
  });
}

function extractionReadingConflicts(
  left: CoiExtraction,
  right: CoiExtraction,
  leftAudit?: CoiCheckboxAudit,
  rightAudit?: CoiCheckboxAudit,
) {
  const conflicts: string[] = [];
  const shown = (value: unknown) => JSON.stringify(value ?? null).slice(0, 180);
  const scalarFields: Array<keyof CoiExtraction> = [
    "insuredLegalName", "insuredAddress", "certificateHolder", "issueDate",
  ];
  for (const field of scalarFields) {
    if (left[field] !== right[field]) {
      conflicts.push(`${String(field)} (${shown(left[field])} versus ${shown(right[field])})`);
    }
  }
  if (left.policies.length !== right.policies.length) {
    conflicts.push(`policy row count (${left.policies.length} versus ${right.policies.length})`);
  }
  if (!isDeepStrictEqual(left.insurers.map(normalize), right.insurers.map(normalize))) {
    conflicts.push(`insurer roster (${shown(left.insurers)} versus ${shown(right.insurers)})`);
  }
  const policyFields = ["coverage", "carrier", "carrierIdentifier", "policyNumber", "effectiveDate", "expirationDate", "formBasis"] as const;
  for (let index = 0; index < Math.min(left.policies.length, right.policies.length); index += 1) {
    for (const field of policyFields) {
      if (left.policies[index]![field] !== right.policies[index]![field]) {
        conflicts.push(
          `policy ${index + 1} ${field} (${shown(left.policies[index]![field])} versus ${shown(right.policies[index]![field])})`,
        );
      }
    }
    const leftLimits = left.policies[index]!.limits.map((limit) => ({
      type: normalize(limit.type),
      amount: limit.amount,
      statedValue: normalize(limit.statedValue ?? ""),
      currency: normalize(limit.currency ?? ""),
    }));
    const rightLimits = right.policies[index]!.limits.map((limit) => ({
      type: normalize(limit.type),
      amount: limit.amount,
      statedValue: normalize(limit.statedValue ?? ""),
      currency: normalize(limit.currency ?? ""),
    }));
    if (!isDeepStrictEqual(leftLimits, rightLimits)) {
      conflicts.push(`policy ${index + 1} limits (${shown(leftLimits)} versus ${shown(rightLimits)})`);
    }
  }
  const auditStateMap = (audit: CoiCheckboxAudit | undefined) => new Map(
    (audit ?? []).map((item) => [`${item.policyIndex}:${item.selection}`, item.state]),
  );
  const leftStates = auditStateMap(leftAudit);
  const rightStates = auditStateMap(rightAudit);
  for (const key of new Set([...leftStates.keys(), ...rightStates.keys()])) {
    const leftState = leftStates.get(key);
    const rightState = rightStates.get(key);
    if (
      leftState !== rightState &&
      !(leftState && rightState && equivalentCheckboxAuditStates(leftState, rightState))
    ) conflicts.push(`checkbox ${key} (${leftState ?? "missing"} versus ${rightState ?? "missing"})`);
  }
  return [...new Set(conflicts)].slice(0, 8);
}

/**
 * Visual page ownership is authoritative for the rendered document inventory,
 * while a structured reading is independently retained on the same certificate
 * start and a compatible continuation page group. Never select based on
 * certificate-array length or overwrite a different reader's values.
 */
function mergeStructuredAndVisualCertificates(
  structured: CoiCertificateExtraction[],
  visual: CoiCertificateExtraction[],
) {
  const usedStructured = new Set<number>();
  const certificates = visual.map((visualCertificate) => {
    const matching = structured
      .map((candidate, index) => ({ candidate, index }))
      .filter(({ candidate, index }) =>
        !usedStructured.has(index) &&
        (
          samePageGroup(candidate.pages, visualCertificate.pages) ||
          (
            candidate.pages[0] === visualCertificate.pages[0] &&
            (candidate.pages.every((page) => visualCertificate.pages.includes(page)) ||
              visualCertificate.pages.every((page) => candidate.pages.includes(page)))
          )
        )
      );
    const matchIndex = matching.length === 1 ? matching[0]!.index : -1;
    const readings = [{
      method: "visual" as "acroform" | "visual",
      pages: visualCertificate.pages,
      extraction: visualCertificate.extraction,
      checkboxAudit: visualCertificate.checkboxAudit,
      issues: visualCertificate.issues,
    }];
    let issues = [...(visualCertificate.issues ?? [])];
    if (matchIndex >= 0) {
      const structuredCertificate = structured[matchIndex]!;
      usedStructured.add(matchIndex);
      readings.push({
        method: "acroform",
        pages: structuredCertificate.pages,
        extraction: structuredCertificate.extraction,
        checkboxAudit: structuredCertificate.checkboxAudit,
        issues: structuredCertificate.issues,
      });
      const conflicts = extractionReadingConflicts(
        visualCertificate.extraction,
        structuredCertificate.extraction,
        visualCertificate.checkboxAudit,
        structuredCertificate.checkboxAudit,
      );
      if (conflicts.length) {
        issues.push(
          `Structured and visual readings conflict for certificate ${visualCertificate.id}: ${conflicts.join(", ")}. Both readings require review.`,
        );
      }
    }
    return {
      ...visualCertificate,
      sourceReadings: readings,
      issues: [...new Set(issues)].slice(0, 30),
    };
  });
  // A structured certificate which rendering did not associate is not dropped.
  // It intentionally makes the final inventory incomplete and therefore review.
  structured.forEach((certificate, index) => {
    if (usedStructured.has(index)) return;
    certificates.push({
      ...certificate,
      sourceReadings: [{
        method: "acroform",
        pages: certificate.pages,
        extraction: certificate.extraction,
        checkboxAudit: certificate.checkboxAudit,
        issues: certificate.issues,
      }],
      issues: [...new Set([
        ...(certificate.issues ?? []),
        "Structured certificate page group was not associated by the visual inventory.",
      ])].slice(0, 30),
    });
  });
  return certificates;
}

async function readStructuredCoi(bytes: Buffer): Promise<{
  document: StructuredCoiReaderResult | null;
  fallbackReason?: string;
}> {
  try {
    // The reader is intentionally best-effort. Scanned, flattened, malformed,
    // and unfamiliar PDFs continue through the existing renderer/model path.
    if (coiExtractionDependencies.readStructuredCoi) {
      return { document: await coiExtractionDependencies.readStructuredCoi(bytes) };
    }
    const { readStructuredCoiPdf } = await import("./coi-pdf-structured-reader");
    return {
      document: await readStructuredCoiPdf(bytes) as StructuredCoiReaderResult,
    };
  } catch (error) {
    // A direct-reader failure must not erase the reason it was unavailable,
    // while still allowing the established visual reader to handle flattened
    // or unsupported forms.
    return {
      document: null,
      fallbackReason: error instanceof Error
        ? error.message.slice(0, 300)
        : "Structured PDF inspection was unavailable.",
    };
  }
}

/**
 * Reads AcroForm values before rendering. A complete recognizable form avoids
 * a model request; all other PDFs retain the established visual path.
 */
export async function extractCoi(bytes: Buffer): Promise<CoiExtractionResponse> {
  if (bytes.byteLength > MAX_BYTES) {
    throw new Error("COI PDF exceeds the 15 MiB extraction limit.");
  }
  const pages = pageCount(bytes);
  if (pages > MAX_PAGES) throw new Error("COI PDF exceeds the 25 page extraction limit.");
  const structuredAttempt = await readStructuredCoi(bytes);
  const structured = structuredAttempt.document;
  if (structured?.certificates.length && !structured.needsVisualFallback) {
    const certificates = normalizedStructuredCertificates(structured);
    const extraction = certificates[0]!.extraction;
    const documentIssues = [...new Set([
      ...structured.issues,
      ...certificates.flatMap((certificate) => certificate.issues ?? []),
      ...validateCoiDocumentInventory(certificates, structured.pages, pages),
    ])].slice(0, 30);
    return {
      extraction,
      ai: coiExtractionAiMetadata({ inputTokens: 0, outputTokens: 0 }),
      checkboxAudit: certificates.length === 1 ? certificates[0]!.checkboxAudit : undefined,
      certificates,
      documentPages: structured.pages,
      readingProvenance: {
        reader: "acroform",
        fields: structured.fields,
      },
      documentIssues,
      // The current persistence model is deliberately single-certificate.
      // Keep every result in a review rather than silently saving extraction[0].
      requiresDocumentReview: hasGroupedCoiCertificates(certificates) ||
        documentIssues.length > 0 ||
        hasDocumentAssociationIssue(structured.pages, documentIssues) ||
        hasUnresolvedStructuredSourceConflict(documentIssues),
    };
  }
  const visual = await extractVisualCoi(
    bytes,
    structured?.pages
      .filter((page) => page.kind === "certificate")
      .map((page) => page.page) ?? [],
  );
  if (!structured?.certificates.length) {
    const readerProvenance = structured
      ? {
          reader: "acroform+visual",
          fields: structured.fields,
          structuredReaderIssues: structured.issues,
        }
      : {
          reader: "visual-fallback",
          structuredReaderReason: structuredAttempt.fallbackReason,
        };
    return {
      ...visual,
      readingProvenance: readerProvenance,
      // The final visual inventory decides whether an initially unknown or
      // unsupported page has a resolved association. Reader diagnostics stay
      // visible in provenance but do not automatically create a review.
      requiresDocumentReview: visual.requiresDocumentReview === true ||
        (visual.documentIssues?.length ?? 0) > 0 ||
        hasGroupedCoiCertificates(visual.certificates ?? []) ||
        hasDocumentAssociationIssue(
          visual.documentPages ?? [],
          visual.documentIssues ?? [],
        ) ||
        Boolean(structured && hasUnresolvedStructuredSourceConflict(structured.issues)),
    };
  }

  // A recognizable document can still need visual reading for flattened or
  // unresolved values. Prefer the visual document inventory when it found
  // more certificates (for example, a fillable certificate plus a flattened
  // one); otherwise retain the structured group and replace its one result.
  const structuredCertificates = normalizedStructuredCertificates(structured);
  const certificates = mergeStructuredAndVisualCertificates(
    structuredCertificates,
    visual.certificates ?? [{
      id: "visual-uninventoried",
      pages: [],
      extraction: visual.extraction,
      checkboxAudit: visual.checkboxAudit,
      method: "visual" as const,
      issues: visual.documentIssues ?? [],
    }],
  );
  const finalPages = visual.documentPages ?? structured.pages;
  const documentIssues = [...new Set([
    ...(visual.documentIssues ?? []),
    ...certificates.flatMap((certificate) => certificate.issues ?? []),
    ...structured.issues.filter((issue) => hasUnresolvedStructuredSourceConflict([issue])),
    ...validateCoiDocumentInventory(
      certificates, finalPages, pages,
      structured.pages.filter((page) => page.kind === "certificate").map((page) => page.page),
    ),
  ])].slice(0, 30);
  return {
    ...visual,
    certificates,
    documentPages: finalPages,
    readingProvenance: { reader: "acroform+visual", fields: structured.fields },
    documentIssues,
    requiresDocumentReview: visual.requiresDocumentReview === true ||
      documentIssues.length > 0 ||
      hasGroupedCoiCertificates(certificates) ||
      hasDocumentAssociationIssue(
        visual.documentPages ?? structured.pages,
        visual.documentIssues ?? [],
      ) ||
      hasUnresolvedStructuredSourceConflict(structured.issues),
  };
}

function retainVisualDocumentMetadata(
  result: CoiExtractionResponse,
  initial: CoiExtractionResponse,
  expectedPageCount: number,
): CoiExtractionResponse {
  if (!initial.certificates?.length) return result;
  // A missing observation is a review blocker when the application still
  // needs to map a blank INSR LTR. Explicit source carrier values do not need
  // an inference proof, so preserve legacy verified readings for them.
  const needsCarrierInference = result.extraction.policies.some((item) => item.carrier === null);
  const visualProofIssues = needsCarrierInference
    ? [
        ...(result.visualProofEstablished !== false
          ? []
          : ["Visual verification did not independently return the required insurer roster and INSR LTR observations."]),
        ...result.extraction.policies.flatMap((item, index) =>
          item.insurerLetterObservation
            ? []
            : [`Visual verification did not independently establish the INSR LTR observation for policy ${index + 1}.`]
        ),
        ...(!result.extraction.insurerRosterObservation
          ? ["Visual verification did not independently establish the insurer roster observation."]
          : []),
      ]
    : [];
  const extraction = visualProofIssues.length
    ? {
        ...result.extraction,
        uncertainFields: [...new Set([
          ...result.extraction.uncertainFields,
          ...visualProofIssues,
        ])].slice(0, 30),
      }
    : result.extraction;
  const certificates = initial.certificates.map((certificate, index) => index === 0
    ? {
        ...certificate,
        extraction,
        checkboxAudit: result.checkboxAudit,
        issues: [...new Set([
          ...(certificate.issues ?? []),
          ...extraction.uncertainFields,
        ])].slice(0, 30),
      }
    : certificate);
  const inventoryIssues = validateCoiDocumentInventory(
    certificates,
    initial.documentPages ?? [],
    expectedPageCount,
  );
  return {
    ...result,
    extraction,
    certificates,
    documentPages: initial.documentPages,
    documentIssues: [...new Set([
      ...(initial.documentIssues ?? []),
      ...visualProofIssues,
      ...inventoryIssues,
    ])].slice(0, 30),
    requiresDocumentReview: initial.requiresDocumentReview === true ||
      visualProofIssues.length > 0 ||
      inventoryIssues.length > 0,
  };
}

async function extractVisualCoi(
  bytes: Buffer,
  knownCertificateStartPages: readonly number[] = [],
): Promise<CoiExtractionResponse> {
  // Validate server-only pricing configuration before any external request.
  const settings = coiExtractionCostSettings();
  if (bytes.byteLength > MAX_BYTES) throw new Error("COI PDF exceeds the 15 MiB extraction limit.");
  const pages = pageCount(bytes);
  if (pages > MAX_PAGES) throw new Error("COI PDF exceeds the 25 page extraction limit.");
  const renderedPages = await renderPdfPages(bytes, pages);
  const openai = coiExtractionDependencies.openaiClient ??
    (await import("@workspace/integrations-openai-ai-server")).openai;
  const requestFormat = {
    verbosity: "low" as const,
    format: {
      type: "json_schema" as const,
      name: "coi_extraction",
      strict: true,
      schema: z.toJSONSchema(CoiVisualReadingSchema),
    },
  };
  const verificationRequestFormat = {
    verbosity: "low" as const,
    format: {
      type: "json_schema" as const,
      name: "coi_verified_extraction",
      strict: true,
      schema: z.toJSONSchema(CoiVerificationSchema),
    },
  };
  const adjudicationRequestFormat = {
    verbosity: "low" as const,
    format: {
      type: "json_schema" as const,
      name: "coi_checkbox_adjudication",
      strict: true,
      schema: z.toJSONSchema(CoiCheckboxAdjudicationSchema),
    },
  };
  const response = await openai.responses.create({
    model: MODEL, store: false, max_output_tokens: 5000,
    reasoning: { effort: "low" },
    input: [{ role: "user", content: [
      {
        type: "input_text",
        text: `${COI_EXTRACTION_PROMPT}\n\nThe following bounded high-resolution images are the original PDF pages in order.`,
      },
      ...renderedPages.map((imageUrl) => ({
        type: "input_image" as const,
        image_url: imageUrl,
        detail: "low" as const,
      })),
    ] }],
    text: requestFormat,
  } as never);
  const initial = parseCoiProviderResponse(
    response as Parameters<typeof parseCoiProviderResponse>[0],
    settings,
    pages,
    knownCertificateStartPages,
  );
  let accumulatedAi = initial.ai;
  // Grouped visual results are deliberately retained as a document review.
  // A single-record persistence path must never select extraction[0] from a
  // PDF that visibly contains another certificate.
  if (initial.requiresDocumentReview || hasGroupedCoiCertificates(initial.certificates ?? [])) {
    return initial;
  }
  try {
    const verification = await openai.responses.create({
      model: MODEL, store: false, max_output_tokens: 8000,
      reasoning: { effort: "low" },
      input: [{ role: "user", content: [
        {
          type: "input_text",
          text: `${COI_VERIFICATION_PROMPT}\n\nThe following high-resolution images are the original PDF pages in order.\n\nProposed extraction:\n${JSON.stringify(initial.extraction)}`,
        },
        ...renderedPages.map((imageUrl) => ({
          type: "input_image" as const,
          image_url: imageUrl,
          detail: "high" as const,
        })),
      ] }],
      text: verificationRequestFormat,
    } as never);
    const corrected = parseCoiVerificationProviderResponse(
      verification as Parameters<typeof parseCoiVerificationProviderResponse>[0],
      settings,
    );
    accumulatedAi = combineAiMetadata(accumulatedAi, corrected.ai);
    const nonCarrierVerificationIssues = corrected.extraction.uncertainFields.filter((issue) =>
      !/: carrier mapping is missing or unreadable\.$/i.test(issue)
    );
    if (
      corrected.extraction.documentType !== "coi" ||
      nonCarrierVerificationIssues.length > 0 ||
      !corrected.checkboxAudit
    ) {
      return retainVisualDocumentMetadata({
        extraction: corrected.extraction,
        ai: accumulatedAi,
        checkboxAudit: corrected.checkboxAudit,
        visualProofEstablished: corrected.visualProofEstablished,
      }, initial, pages);
    }
    const policies = corrected.extraction.policies.map((item, policyIndex) => ({
      policyIndex,
      coverage: item.coverage,
      carrier: item.carrier,
      policyNumber: item.policyNumber,
    }));
    const adjudicationResponse = await openai.responses.create({
      model: MODEL, store: false, max_output_tokens: 5000,
      reasoning: { effort: "low" },
      input: [{ role: "user", content: [
        {
          type: "input_text",
          text: `${COI_CHECKBOX_ADJUDICATION_PROMPT}\n\nPolicy index map:\n${JSON.stringify(policies)}\n\nThe following high-resolution images are the original PDF pages in order.`,
        },
        ...renderedPages.map((imageUrl) => ({
          type: "input_image" as const,
          image_url: imageUrl,
          detail: "high" as const,
        })),
      ] }],
      text: adjudicationRequestFormat,
    } as never);
    const adjudicated = parseCoiCheckboxAdjudicationProviderResponse(
      adjudicationResponse as Parameters<typeof parseCoiCheckboxAdjudicationProviderResponse>[0],
      settings,
    );
    accumulatedAi = combineAiMetadata(accumulatedAi, adjudicated.ai);
    const completedAdjudication = completeCoiCheckboxAdjudication(
      corrected.checkboxAudit,
      adjudicated.checkboxAudit,
    );
    return retainVisualDocumentMetadata({
      extraction: reconcileCoiCheckboxAudits(
        corrected.extraction,
        corrected.checkboxAudit,
        completedAdjudication,
        { requireTypedVisualCheckedEvidence: true },
      ),
      ai: accumulatedAi,
      checkboxAudit: completedAdjudication,
      verificationCheckboxAudit: corrected.checkboxAudit,
      visualProofEstablished: corrected.visualProofEstablished,
    }, initial, pages);
  } catch (error) {
    if (error instanceof CoiPdfRendererUnavailableError) {
      throw error;
    }
    if (error instanceof CoiExtractionError) {
      throw new CoiExtractionError(
        error.message,
        error.retryable,
        error.sourceFileId,
        error.ai ? combineAiMetadata(accumulatedAi, error.ai) : accumulatedAi,
      );
    }
    throw new CoiExtractionError(
      "COI extraction verification or checkbox adjudication request failed.",
      true,
      undefined,
      accumulatedAi,
    );
  }
}

export async function enqueueCoiExtraction(source: {
  id: string; deliveryId: string; sha256: string; storageGeneration: string;
  originalFilename?: string; contentType?: string;
}, executor: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] = db) {
  if (source.originalFilename && source.contentType &&
    !pdfSource({ originalFilename: source.originalFilename, contentType: source.contentType })) return null;
  return enqueueJob({
    jobType: COI_EXTRACTION_JOB_TYPE,
    idempotencyKey: `${source.id}:${source.sha256}:${source.storageGeneration}:${COI_EXTRACTION_SCHEMA_VERSION}`,
    relatedRecordType: "delivery_source_file", relatedRecordId: source.id,
    payload: { sourceFileId: source.id, expectedSha256: source.sha256, expectedGeneration: source.storageGeneration, schemaVersion: COI_EXTRACTION_SCHEMA_VERSION },
    maxAttempts: 3,
  }, executor);
}

export async function deliveryCandidates(deliveryId: string, executor: Pick<typeof db, "select"> = db): Promise<CoiExtractionCandidate[]> {
  const [scope] = await executor.select({
    requestStage: recordsRequestsTable.stage,
    originatingStageOneRequestId: recordsRequestsTable.originatingStageOneRequestId,
  }).from(deliveriesTable)
    .innerJoin(recordsRequestsTable, eq(recordsRequestsTable.id, deliveriesTable.recordsRequestId))
    .where(eq(deliveriesTable.id, deliveryId))
    .limit(1);
  if (
    !scope ||
    scope.requestStage !== "Stage 2" ||
    !scope.originatingStageOneRequestId
  ) return [];
  const [originatingRequest] = await executor.select({
    id: recordsRequestsTable.id,
    stage: recordsRequestsTable.stage,
  }).from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, scope.originatingStageOneRequestId))
    .limit(1);
  if (!originatingRequest || originatingRequest.stage !== "Stage 1") return [];
  const eligibleRequestId = originatingRequest.id;
  const rows = await executor.select({
    returnedBusinessRecordId: returnedBusinessRecordsTable.id, companyId: returnedBusinessRecordsTable.companyId,
    businessName: returnedBusinessRecordsTable.businessName, legalName: companiesTable.legalName, dbaName: companiesTable.dbaName,
  }).from(returnedBusinessRecordsTable)
    .innerJoin(companiesTable, eq(returnedBusinessRecordsTable.companyId, companiesTable.id))
    .where(and(
      eq(returnedBusinessRecordsTable.recordsRequestId, eligibleRequestId),
      isNull(returnedBusinessRecordsTable.excludedAt),
    ));
  return rows.filter((row): row is typeof row & { companyId: string } => row.companyId !== null);
}

/**
 * Stage 2 continues to include every accepted vendor. An incoming COI can
 * proceed whenever at least one resolved Vendor is a candidate. It defers
 * only when identity work leaves the delivery with no possible Vendor at all,
 * avoiding AI work that cannot be associated while not stranding clear COIs.
 */
export async function unresolvedBusinessRecordsForDelivery(
  deliveryId: string,
  executor: Pick<typeof db, "select"> = db,
) {
  const [scope] = await executor.select({
    requestStage: recordsRequestsTable.stage,
    originatingStageOneRequestId: recordsRequestsTable.originatingStageOneRequestId,
  }).from(deliveriesTable)
    .innerJoin(recordsRequestsTable, eq(recordsRequestsTable.id, deliveriesTable.recordsRequestId))
    .where(eq(deliveriesTable.id, deliveryId))
    .limit(1);
  if (
    !scope ||
    scope.requestStage !== "Stage 2" ||
    !scope.originatingStageOneRequestId
  ) return { recordsRequestId: null, count: 0 };
  const [unresolved] = await executor.select({
    count: sql<number>`count(*)::int`,
  }).from(returnedBusinessRecordsTable).where(and(
    eq(returnedBusinessRecordsTable.recordsRequestId, scope.originatingStageOneRequestId),
    isNull(returnedBusinessRecordsTable.companyId),
    isNull(returnedBusinessRecordsTable.excludedAt),
  ));
  return {
    recordsRequestId: scope.originatingStageOneRequestId,
    count: unresolved?.count ?? 0,
  };
}

/**
 * An extraction review preserves its AI proposal. After an operator resolves
 * a Vendor identity, refresh only its selectable candidates from the durable
 * source relationships; do not render or call AI again.
 */
export async function refreshCoiExtractionReviewCandidatesForRequest(
  originatingStageOneRequestId: string,
) {
  return db.transaction(async (tx) => {
    if (!(await lockExistingRequestLifecycle(tx, originatingStageOneRequestId))) return 0;
    const reviews = await tx.select({
      id: reviewItemsTable.id,
      proposedData: reviewItemsTable.proposedData,
      sourceFileId: deliverySourceFilesTable.id,
      deliveryId: deliverySourceFilesTable.deliveryId,
      sourceSha256: deliverySourceFilesTable.sha256,
      sourceStorageGeneration: deliverySourceFilesTable.storageGeneration,
    }).from(reviewItemsTable)
      .innerJoin(
        deliverySourceFilesTable,
        eq(reviewItemsTable.relatedRecordId, deliverySourceFilesTable.id),
      )
      .innerJoin(
        deliveriesTable,
        eq(deliverySourceFilesTable.deliveryId, deliveriesTable.id),
      )
      .innerJoin(
        recordsRequestsTable,
        eq(deliveriesTable.recordsRequestId, recordsRequestsTable.id),
      )
      .where(and(
        eq(reviewItemsTable.reviewType, COI_EXTRACTION_REVIEW_TYPE),
        eq(reviewItemsTable.status, "Open"),
        eq(recordsRequestsTable.originatingStageOneRequestId, originatingStageOneRequestId),
      ))
      .for("update", { of: reviewItemsTable });
    let refreshed = 0;
    for (const item of reviews) {
      const proposal = CoiExtractionReviewProposalSchema.safeParse(item.proposedData);
      if (!proposal.success) continue;
      const candidates = await deliveryCandidates(proposal.data.deliveryId, tx);
      const sourceStillMatches = (
        proposal.data.sourceFileId === item.sourceFileId &&
        proposal.data.deliveryId === item.deliveryId &&
        proposal.data.sourceSha256 === item.sourceSha256 &&
        proposal.data.sourceStorageGeneration === item.sourceStorageGeneration
      );
      const {
        extraction,
        insurerResolution,
        auditIssues,
        documentIssues,
        requiresDocumentReview,
      } = resolveStoredCoiReview(proposal.data);
      const businessDecision = await matchCoiBusiness(extraction, candidates, tx);
      const match = businessDecision.kind === "matched" ? businessDecision.match : null;
      const matchingIssue = businessDecision.kind === "matched" ? undefined : businessDecision.reason;
      const proposedData = {
        ...proposal.data,
        candidates,
        resolvedExtraction: extraction,
        carrierAssociations: insurerResolution.associations,
        businessMatch: match ?? undefined,
        remainingMatchingIssues: matchingIssue ? [matchingIssue] : undefined,
        documentIssues,
        requiresDocumentReview,
      };
      const [confirmedInsurance] = match
        ? await tx.select({
          agencyName: commercialRiskProfileInsuranceInformationTable.incumbentAgency,
          agencyAddress: commercialRiskProfileInsuranceInformationTable.incumbentAgencyAddress,
          producerName: commercialRiskProfileInsuranceInformationTable.incumbentProducer,
        }).from(commercialRiskProfilesTable)
          .innerJoin(
            commercialRiskProfileInsuranceInformationTable,
            eq(commercialRiskProfileInsuranceInformationTable.profileId, commercialRiskProfilesTable.id),
          )
          .where(eq(commercialRiskProfilesTable.companyId, match.companyId))
          .limit(1)
        : [];
      const conflicts = confirmedInsurance && (
        conflictsWithConfirmed(confirmedInsurance.agencyName, extraction.agencyName) ||
        conflictsWithConfirmed(confirmedInsurance.agencyAddress, extraction.agencyAddress) ||
        conflictsWithConfirmed(confirmedInsurance.producerName, extraction.producerName)
      );
      if (
        sourceStillMatches &&
        match &&
        extraction.documentType === "coi" &&
        extraction.uncertainFields.length === 0 &&
        auditIssues.length === 0 &&
        !requiresDocumentReview &&
        !hasGroupedCoiCertificates(proposal.data.certificates ?? []) &&
        !conflicts
      ) {
        await persistCoiExtraction(
          proposal.data.sourceFileId,
          extraction,
          { recordId: match.returnedBusinessRecordId, companyId: match.companyId, method: match.method },
          tx,
          insurerResolution.associations,
        );
        await tx.update(reviewItemsTable).set({
          status: "Resolved",
          proposedData: {
            ...proposedData,
            approvedExtraction: extraction,
            resolvedUncertainties: [],
          },
          resolutionNotes: "Vendor identity was resolved; saved the validated extraction without re-rendering or another AI request.",
          resolvedAt: new Date(),
          updatedAt: new Date(),
        }).where(eq(reviewItemsTable.id, item.id));
        refreshed += 1;
        continue;
      }
      await tx.update(reviewItemsTable).set({
        proposedData,
        updatedAt: new Date(),
      }).where(eq(reviewItemsTable.id, item.id));
      refreshed += 1;
    }
    return refreshed;
  });
}

/**
 * Stored-review-only recovery. Deliberately reads no source bytes and invokes
 * none of the extraction dependencies: its inputs are the proposal, its
 * stored audit evidence, and the current Stage 1-scoped candidate rows.
 */
export async function recheckCoiExtractionReview(reviewId: string) {
  return db.transaction(async (tx) => {
    const [item] = await tx.select({
      id: reviewItemsTable.id,
      status: reviewItemsTable.status,
      reviewType: reviewItemsTable.reviewType,
      proposedData: reviewItemsTable.proposedData,
      sourceFileId: deliverySourceFilesTable.id,
      deliveryId: deliverySourceFilesTable.deliveryId,
      sourceSha256: deliverySourceFilesTable.sha256,
      sourceStorageGeneration: deliverySourceFilesTable.storageGeneration,
      requestStage: recordsRequestsTable.stage,
      originatingStageOneRequestId: recordsRequestsTable.originatingStageOneRequestId,
    }).from(reviewItemsTable)
      .innerJoin(deliverySourceFilesTable, eq(reviewItemsTable.relatedRecordId, deliverySourceFilesTable.id))
      .innerJoin(deliveriesTable, eq(deliverySourceFilesTable.deliveryId, deliveriesTable.id))
      .innerJoin(recordsRequestsTable, eq(deliveriesTable.recordsRequestId, recordsRequestsTable.id))
      .where(eq(reviewItemsTable.id, reviewId))
      .for("update", { of: reviewItemsTable });
    if (!item) throw new CoiExtractionReviewError("COI extraction review or its saved source was not found.");
    if (item.reviewType !== COI_EXTRACTION_REVIEW_TYPE || item.status !== "Open") {
      throw new CoiExtractionReviewError("Only an open COI extraction review can be rechecked.");
    }
    if (item.requestStage !== "Stage 2" || !item.originatingStageOneRequestId) {
      throw new CoiExtractionReviewError("Saved COI review is no longer connected to an originating Stage 1 request.");
    }
    const proposal = CoiExtractionReviewProposalSchema.safeParse(item.proposedData);
    if (!proposal.success) throw new CoiExtractionReviewError("Saved COI review does not contain a valid stored extraction.");
    const sourceMatches = proposal.data.sourceFileId === item.sourceFileId &&
      proposal.data.deliveryId === item.deliveryId &&
      proposal.data.sourceSha256 === item.sourceSha256 &&
      proposal.data.sourceStorageGeneration === item.sourceStorageGeneration;
    if (!sourceMatches) throw new CoiExtractionReviewError("Saved COI review no longer matches its durable source relationship.");
    const {
      extraction,
      insurerResolution,
      auditIssues,
      documentIssues,
      requiresDocumentReview,
    } = resolveStoredCoiReview(proposal.data);
    const candidates = await deliveryCandidates(item.deliveryId, tx);
    const decision = await matchCoiBusiness(extraction, candidates, tx);
    const match = decision.kind === "matched" ? decision.match : null;
    const matchingIssue = decision.kind === "matched" ? undefined : decision.reason;
    const proposedData = {
      ...proposal.data,
      candidates,
      resolvedExtraction: extraction,
      carrierAssociations: insurerResolution.associations,
      businessMatch: match ?? undefined,
      remainingMatchingIssues: matchingIssue ? [matchingIssue] : undefined,
      documentIssues,
      requiresDocumentReview,
    };
    const [confirmedInsurance] = match
      ? await tx.select({
        agencyName: commercialRiskProfileInsuranceInformationTable.incumbentAgency,
        agencyAddress: commercialRiskProfileInsuranceInformationTable.incumbentAgencyAddress,
        producerName: commercialRiskProfileInsuranceInformationTable.incumbentProducer,
      }).from(commercialRiskProfilesTable)
        .innerJoin(commercialRiskProfileInsuranceInformationTable,
          eq(commercialRiskProfileInsuranceInformationTable.profileId, commercialRiskProfilesTable.id))
        .where(eq(commercialRiskProfilesTable.companyId, match.companyId)).limit(1)
      : [];
    const conflicts = confirmedInsurance && (
      conflictsWithConfirmed(confirmedInsurance.agencyName, extraction.agencyName) ||
      conflictsWithConfirmed(confirmedInsurance.agencyAddress, extraction.agencyAddress) ||
      conflictsWithConfirmed(confirmedInsurance.producerName, extraction.producerName)
    );
    if (
      match &&
      extraction.documentType === "coi" &&
      extraction.uncertainFields.length === 0 &&
      auditIssues.length === 0 &&
      !requiresDocumentReview &&
      !proposal.data.requiresDocumentReview &&
      !hasGroupedCoiCertificates(proposal.data.certificates ?? []) &&
      !conflicts
    ) {
      await persistCoiExtraction(
        item.sourceFileId,
        extraction,
        { recordId: match.returnedBusinessRecordId, companyId: match.companyId, method: match.method },
        tx,
        insurerResolution.associations,
      );
      await tx.update(reviewItemsTable).set({
        status: "Resolved",
        proposedData: { ...proposedData, approvedExtraction: extraction, resolvedUncertainties: [] },
        resolutionNotes: "Rechecked only saved extraction and source relationships; saved the validated result without rendering or AI.",
        resolvedAt: new Date(),
        updatedAt: new Date(),
      }).where(eq(reviewItemsTable.id, item.id));
    } else {
      const remaining = [
        ...extraction.uncertainFields,
        ...(matchingIssue ? [matchingIssue] : []),
        ...(documentIssues.length ? [`Stored document review remains: ${documentIssues.join(" ")}`] : []),
        ...(requiresDocumentReview && !documentIssues.length
          ? ["Stored document inventory still requires review."]
          : []),
        ...(conflicts ? ["COI conflicts with confirmed insurance agency or producer information."] : []),
      ];
      await tx.update(reviewItemsTable).set({
        proposedData,
        resolutionNotes: `Recheck used saved data only. Remaining: ${remaining.join(" ")}`.slice(0, 2000),
        updatedAt: new Date(),
      }).where(eq(reviewItemsTable.id, item.id));
    }
    const [result] = await tx.select().from(reviewItemsTable).where(eq(reviewItemsTable.id, item.id)).limit(1);
    return result!;
  });
}

async function review(
  job: ProcessingJob,
  source: Pick<DeliverySourceFile, "id" | "deliveryId" | "sha256" | "storageGeneration">,
  summary: string,
  extraction: CoiExtraction,
  checkboxAudit: CoiCheckboxAudit | undefined,
  verificationCheckboxAudit: CoiCheckboxAudit | undefined,
  candidates: CoiExtractionCandidate[],
  document?: Pick<CoiExtractionResponse,
    "certificates" | "documentPages" | "readingProvenance" | "documentIssues" | "requiresDocumentReview"
  >,
) {
  await coiExtractionDependencies.beforeReviewInsert?.();
  const bound = bindCoiPolicySourceRows(extraction);
  const insurerResolution = resolveCoiInsurerAssociations(bound.extraction);
  const created = await createReviewItem({
    reviewType: COI_EXTRACTION_REVIEW_TYPE,
    idempotencyKey: `${source.id}:${source.sha256}:${source.storageGeneration}:${COI_EXTRACTION_SCHEMA_VERSION}`,
    processingJobId: job.id, relatedRecordType: "delivery_source_file", relatedRecordId: source.id,
    summary,
    proposedData: {
      matchingSchemaVersion: COI_MATCHING_REVIEW_SCHEMA_VERSION,
      sourceFileId: source.id,
      deliveryId: source.deliveryId,
      sourceSha256: source.sha256,
      sourceStorageGeneration: source.storageGeneration,
      extraction: bound.extraction,
      resolvedExtraction: insurerResolution.extraction,
      carrierAssociations: insurerResolution.associations,
      checkboxAudit,
      verificationCheckboxAudit,
      certificates: document?.certificates,
      documentPages: document?.documentPages,
      readingProvenance: document?.readingProvenance,
      documentIssues: document?.documentIssues,
      requiresDocumentReview: document?.requiresDocumentReview,
      policySourceRows: bound.rows,
      candidates,
    },
  });
  const [scope] = await db.select({
    originatingStageOneRequestId: recordsRequestsTable.originatingStageOneRequestId,
    stage: recordsRequestsTable.stage,
  }).from(deliveriesTable)
    .innerJoin(recordsRequestsTable, eq(recordsRequestsTable.id, deliveriesTable.recordsRequestId))
    .where(eq(deliveriesTable.id, source.deliveryId))
    .limit(1);
  if (!scope?.originatingStageOneRequestId || scope.stage !== "Stage 2") {
    return { resolved: false };
  }
  // Resolution can win the race between candidate calculation and durable
  // review creation. Reconcile after the insert so the second writer always
  // gets a chance to persist a now-clear saved extraction.
  await refreshCoiExtractionReviewCandidatesForRequest(scope.originatingStageOneRequestId);
  const [reconciled] = await db.select({ status: reviewItemsTable.status })
    .from(reviewItemsTable)
    .where(eq(reviewItemsTable.id, created.id))
    .limit(1);
  return { resolved: reconciled?.status === "Resolved" };
}

const MAX_ACCOUNTED_ATTEMPTS = 10;

export function coiAiAccounting(payload: Record<string, unknown>): CoiAiAccounting {
  const raw = payload.coiAiAccounting;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { actualCostUsd: 0, attempts: [], reservation: null };
  }
  const value = raw as Partial<CoiAiAccounting>;
  return {
    actualCostUsd: typeof value.actualCostUsd === "number" &&
      Number.isFinite(value.actualCostUsd) && value.actualCostUsd >= 0
      ? value.actualCostUsd
      : 0,
    attempts: Array.isArray(value.attempts)
      ? value.attempts.slice(-MAX_ACCOUNTED_ATTEMPTS) as CoiAiAttemptSummary[]
      : [],
    reservation: value.reservation && typeof value.reservation === "object"
      ? value.reservation
      : null,
  };
}

export function withCoiAiReservation<T extends Record<string, unknown>>(
  payload: T,
  attempt: number,
  usd: number,
  startedAt: string,
) {
  const accounting = coiAiAccounting(payload);
  return {
    ...payload,
    coiAiAccounting: {
      ...accounting,
      reservation: { attempt, usd, startedAt },
    } satisfies CoiAiAccounting,
  };
}

export function withCoiAiAttempt<T extends Record<string, unknown>>(
  payload: T,
  attempt: number,
  outcome: "success" | "error",
  ai?: CoiExtractionAiMetadata,
  reason?: string,
  recordedAt = new Date().toISOString(),
) {
  const accounting = coiAiAccounting(payload);
  const attempts = ai
    ? [...accounting.attempts, {
        ...ai,
        attempt,
        outcome,
        recordedAt,
        ...(reason ? { reason: reason.slice(0, 200) } : {}),
      }].slice(-MAX_ACCOUNTED_ATTEMPTS)
    : accounting.attempts;
  return {
    ...payload,
    coiAiAccounting: {
      actualCostUsd: accounting.actualCostUsd + (ai?.estimatedCostUsd ?? 0),
      attempts,
      reservation: null,
    } satisfies CoiAiAccounting,
  };
}

export function aggregateCoiAiAttempts(
  attempts: CoiAiAttemptSummary[],
  fallback: CoiExtractionAiMetadata,
): CoiExtractionAiMetadata {
  if (!attempts.length) return fallback;
  return {
    ...fallback,
    inputTokens: attempts.reduce((sum, item) => sum + item.inputTokens, 0),
    outputTokens: attempts.reduce((sum, item) => sum + item.outputTokens, 0),
    totalTokens: attempts.reduce((sum, item) => sum + item.totalTokens, 0),
    estimatedCostUsd: attempts.reduce((sum, item) => sum + item.estimatedCostUsd, 0),
  };
}

async function extractWithoutDailyCap(job: ProcessingJob, bytes: Buffer) {
  const client = await pool.connect();
  let payload: Record<string, unknown> = {
    ...job.payload,
    coiAiAccounting: {
      ...coiAiAccounting(job.payload),
      reservation: null,
    } satisfies CoiAiAccounting,
  };
  try {
    // Clear any legacy reservation before the uncapped attempt and persist
    // actual usage as each attempt completes.
    await client.query(
      "update processing_jobs set payload = $1::jsonb where id = $2 and status = 'Running'",
      [JSON.stringify(payload), job.id],
    );
    let extracted: CoiExtractionResponse;
    try {
      extracted = await coiExtractionDependencies.extract(bytes);
    } catch (error) {
      const ai = error instanceof CoiExtractionError ? error.ai : undefined;
      payload = withCoiAiAttempt(
        payload,
        job.attemptCount,
        "error",
        ai,
        error instanceof Error ? error.message : "Provider call failed.",
      );
      await client.query(
        "update processing_jobs set payload = $1::jsonb where id = $2 and status = 'Running'",
        [JSON.stringify(payload), job.id],
      );
      throw error;
    }
    payload = withCoiAiAttempt(payload, job.attemptCount, "success", extracted.ai);
    if (extracted.checkboxAudit) {
      payload = { ...payload, coiCheckboxAudit: extracted.checkboxAudit };
    }
    if (extracted.verificationCheckboxAudit) {
      payload = {
        ...payload,
        coiCheckboxVerificationAudit: extracted.verificationCheckboxAudit,
      };
    }
    const accounting = coiAiAccounting(payload);
    await client.query(
      "update processing_jobs set payload = $1::jsonb where id = $2 and status = 'Running'",
      [JSON.stringify(payload), job.id],
    );
    return {
      ...extracted,
      ai: aggregateCoiAiAttempts(accounting.attempts, extracted.ai),
      aiAttempts: accounting.attempts,
    };
  } finally {
    client.release();
  }
}

export async function processCoiExtractionJob(job: ProcessingJob) {
  const sourceFileId = job.relatedRecordId ?? job.payload.sourceFileId;
  if (typeof sourceFileId !== "string") throw new CoiExtractionError("COI extraction job lacks source-file ID.", false);
  const verified = await coiExtractionDependencies.readSourceFile(sourceFileId);
  if (!verified) throw new CoiExtractionError("COI source file was not found.", false, sourceFileId);
  if (
    job.payload.expectedSha256 !== verified.sourceFile.sha256 ||
    job.payload.expectedGeneration !== verified.sourceFile.storageGeneration ||
    job.payload.schemaVersion !== COI_EXTRACTION_SCHEMA_VERSION
  ) {
    throw new CoiExtractionError("COI extraction job no longer matches its verified source.", false, sourceFileId);
  }
  if (!pdfSource(verified.sourceFile)) return { skipped: true, reason: "not-pdf" };
  if (verified.bytes.byteLength > MAX_BYTES) throw new CoiExtractionError("COI PDF exceeds the 15 MiB extraction limit.", false, sourceFileId);
  const unresolved = await unresolvedBusinessRecordsForDelivery(
    verified.sourceFile.deliveryId,
  );
  const candidatesBeforeExtraction = await deliveryCandidates(verified.sourceFile.deliveryId);
  if (
    unresolved.recordsRequestId &&
    unresolved.count > 0 &&
    candidatesBeforeExtraction.length === 0
  ) {
    throw new CoiBusinessResolutionPendingError(
      unresolved.recordsRequestId,
      unresolved.count,
    );
  }
  let extracted: CoiExtractionResponse;
  try {
    extracted = await coiExtractionDependencies.reserveAndExtract(job, verified.bytes);
  } catch (error) {
    if (error instanceof CoiPdfRendererUnavailableError) {
      throw error;
    }
    if (error instanceof CoiExtractionError) {
      throw new CoiExtractionError(
        error.message,
        error.retryable,
        error.sourceFileId ?? sourceFileId,
        error.ai,
      );
    }
    const message = error instanceof Error ? error.message : "COI extraction failed.";
    const permanent = error instanceof z.ZodError || /page count|15 MiB|25 page/i.test(message);
    throw new CoiExtractionError(message, !permanent, sourceFileId);
  }
  const {
    extraction,
    ai,
    aiAttempts = [],
    checkboxAudit,
    verificationCheckboxAudit,
    certificates,
    documentPages,
    readingProvenance,
    documentIssues,
    requiresDocumentReview,
  } = extracted;
  const nonCoiHidesCertificate = extraction.documentType === "other" &&
    (certificates ?? []).some((certificate) =>
      certificate.extraction.documentType === "coi" ||
      certificate.sourceReadings?.some((reading) => reading.extraction.documentType === "coi")
    );
  // Extraction adapters used by older jobs may not return inventory metadata.
  // When they do, re-check it against the verified source bytes at this final
  // persistence boundary so a stale false review flag cannot bypass a bad
  // one-certificate inventory.
  const finalInventoryIssues = documentPages?.length
    ? validateCoiDocumentInventory(
        certificates ?? [],
        documentPages,
        pageCount(verified.bytes),
      )
    : [];
  const storedAuditSources = storedCoiAuditSources(extracted);
  const finalAuditIssues = storedCoiAuditIssues(extraction, storedAuditSources);
  const finalDocumentIssues = [...new Set([
    ...(documentIssues ?? []),
    ...finalInventoryIssues,
    ...finalAuditIssues,
    ...(nonCoiHidesCertificate
      ? ["Top-level non-COI classification conflicts with a retained certificate reading."]
      : []),
  ])].slice(0, 30);
  const aiResult = {
    ai,
    aiAttempts,
    checkboxAudit,
    verificationCheckboxAudit,
    certificates,
    documentPages,
    readingProvenance,
    documentIssues: finalDocumentIssues.length ? finalDocumentIssues : documentIssues,
    requiresDocumentReview: Boolean(requiresDocumentReview) ||
      nonCoiHidesCertificate ||
      finalInventoryIssues.length > 0 ||
      finalAuditIssues.length > 0,
  };
  const candidates = await deliveryCandidates(verified.sourceFile.deliveryId);
  const insurerResolution = resolveCoiInsurerAssociations(extraction);
  const completionSource = storedAuditSources.find((source) => !source.trustedStructuredEvidence) ??
    storedAuditSources[0];
  const resolvedExtraction = markIncompleteCoiExtraction(
    insurerResolution.extraction,
    completionSource?.audit,
    {
      trustedStructuredEvidence: completionSource?.trustedStructuredEvidence,
      requireTypedVisualCheckedEvidence: completionSource
        ? !completionSource.trustedStructuredEvidence
        : false,
    },
  );
  if (aiResult.requiresDocumentReview || hasGroupedCoiCertificates(certificates ?? [])) {
    await review(
      job,
      verified.sourceFile,
      groupReviewSummary(certificates ?? []),
      extraction,
      checkboxAudit,
      verificationCheckboxAudit,
      candidates,
      aiResult,
    );
    return { reviewRequired: true, ...aiResult };
  }
  // Do not let a cover page / first "other" reading hide a later COI or an
  // unresolved page association. Those cases have already been sent to the
  // document review branch above.
  if (resolvedExtraction.documentType === "other") return { skipped: true, reason: "other", ...aiResult };
  if (!resolvedExtraction.insuredLegalName || resolvedExtraction.uncertainFields.length) {
    await review(job, verified.sourceFile, "COI extraction needs review: insured identity or fields are uncertain.", extraction, checkboxAudit, verificationCheckboxAudit, candidates, aiResult);
    return { reviewRequired: true, ...aiResult };
  }
  const businessDecision = await matchCoiBusiness(resolvedExtraction, candidates);
  if (businessDecision.kind !== "matched") {
    const reconciled = await review(job, verified.sourceFile, businessDecision.reason, extraction, checkboxAudit, verificationCheckboxAudit, candidates, aiResult);
    return { reviewRequired: !reconciled.resolved, persisted: reconciled.resolved, ...aiResult };
  }
  const match = businessDecision.match;
  const [confirmedInsurance] = await db.select({
    agencyName: commercialRiskProfileInsuranceInformationTable.incumbentAgency,
    agencyAddress: commercialRiskProfileInsuranceInformationTable.incumbentAgencyAddress,
    producerName: commercialRiskProfileInsuranceInformationTable.incumbentProducer,
  }).from(commercialRiskProfilesTable)
    .innerJoin(
      commercialRiskProfileInsuranceInformationTable,
      eq(commercialRiskProfileInsuranceInformationTable.profileId, commercialRiskProfilesTable.id),
    )
    .where(eq(commercialRiskProfilesTable.companyId, match.companyId))
    .limit(1);
  if (
    confirmedInsurance && (
        conflictsWithConfirmed(confirmedInsurance.agencyName, resolvedExtraction.agencyName) ||
        conflictsWithConfirmed(confirmedInsurance.agencyAddress, resolvedExtraction.agencyAddress) ||
        conflictsWithConfirmed(confirmedInsurance.producerName, resolvedExtraction.producerName)
    )
  ) {
    await review(
      job,
      verified.sourceFile,
      "COI extraction conflicts with confirmed insurance agency or producer information.",
      extraction,
      checkboxAudit,
      verificationCheckboxAudit,
      candidates,
      aiResult,
    );
    return { reviewRequired: true, ...aiResult };
  }
  const insuredName = resolvedExtraction.insuredLegalName;
  if (!insuredName) throw new Error("COI insured name disappeared before persistence.");
  return db.transaction(async (tx) => {
    return {
      ...await persistCoiExtraction(
        sourceFileId,
        resolvedExtraction,
        { recordId: match.returnedBusinessRecordId, companyId: match.companyId, method: match.method },
        tx,
        insurerResolution.associations,
      ),
      ...aiResult,
    };
  });
}

export async function persistCoiExtraction(
  sourceFileId: string,
  extraction: CoiExtraction,
  match: { recordId: string; companyId: string; method?: CoiBusinessMatch["method"] },
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  carrierAssociations: readonly CoiCarrierAssociation[] = [],
) {
    const insuredName = extraction.insuredLegalName;
    if (!insuredName) throw new CoiExtractionReviewError("COI extraction has no insured legal name.");
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${sourceFileId}, 818202511))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${match.companyId}, 818202512))`);
    const [already] = await tx.select({ id: coiRecordsTable.id }).from(coiRecordsTable)
      .where(eq(coiRecordsTable.sourceFileId, sourceFileId)).limit(1);
    if (already) return { persisted: true, idempotent: true };
    const [existingProfile] = await tx.select().from(commercialRiskProfilesTable).where(eq(commercialRiskProfilesTable.companyId, match.companyId)).limit(1);
    const profileId = existingProfile?.id ?? id("CRP");
    if (!existingProfile) await tx.insert(commercialRiskProfilesTable).values({ id: profileId, companyId: match.companyId, schemaVersion: COI_EXTRACTION_SCHEMA_VERSION });
    const [insurance] = await tx.select().from(commercialRiskProfileInsuranceInformationTable).where(eq(commercialRiskProfileInsuranceInformationTable.profileId, profileId)).limit(1);
    const insuranceId = insurance?.id ?? id("INS");
    if (!insurance) {
      await tx.insert(commercialRiskProfileInsuranceInformationTable).values({
        id: insuranceId,
        profileId,
        incumbentAgency: extraction.agencyName,
        incumbentAgencyAddress: extraction.agencyAddress,
        incumbentProducer: extraction.producerName,
      });
    } else {
      await tx.update(commercialRiskProfileInsuranceInformationTable).set({
        incumbentAgency: insurance.incumbentAgency ?? extraction.agencyName,
        incumbentAgencyAddress: insurance.incumbentAgencyAddress ?? extraction.agencyAddress,
        incumbentProducer: insurance.incumbentProducer ?? extraction.producerName,
      }).where(eq(commercialRiskProfileInsuranceInformationTable.id, insuranceId));
    }
    const namedInsureds = await tx.select({ named: commercialRiskProfileInsuranceNamedInsuredsTable.namedInsuredAsShown })
      .from(commercialRiskProfileInsuranceNamedInsuredsTable)
      .where(eq(commercialRiskProfileInsuranceNamedInsuredsTable.insuranceInformationId, insuranceId));
    const knownInsuredNames = new Set(namedInsureds.map((item) => normalize(item.named)));
    for (const name of [insuredName, ...extraction.insuredDbas]) {
      const normalizedName = normalize(name);
      if (knownInsuredNames.has(normalizedName)) continue;
      await tx.insert(commercialRiskProfileInsuranceNamedInsuredsTable).values({
        id: id("NIN"),
        insuranceInformationId: insuranceId,
        namedInsuredAsShown: name,
      });
      knownInsuredNames.add(normalizedName);
    }
    const coiId = id("COI");
    await tx.insert(coiRecordsTable).values({
      id: coiId,
      returnedBusinessRecordId: match.recordId,
      sourceFileId,
      insuredName,
      certificateHolder: extraction.certificateHolder,
      certificateIssueDate: extraction.issueDate,
      businessMatchMethod: match.method ?? null,
      sourceLocation: sourceLocation(extraction.evidence),
      notes: extraction.insuredAddress
        ? `Insured address as shown: ${extraction.insuredAddress}`.slice(0, 4000)
        : null,
    });
    await tx.insert(commercialRiskProfileCoiRecordsTable).values({ profileId, coiRecordId: coiId }).onConflictDoNothing();
    await tx.insert(commercialRiskProfileReturnedBusinessRecordsTable).values({ profileId, returnedBusinessRecordId: match.recordId }).onConflictDoNothing();
    for (const [policyIndex, row] of extraction.policies.entries()) {
      if (!row.coverage || !row.carrier) continue;
      const candidates = await tx.select().from(commercialRiskProfilePolicyRecordsTable)
        .where(eq(commercialRiskProfilePolicyRecordsTable.insuranceInformationId, insuranceId));
      const same = candidates.find((candidate) =>
        normalize(candidate.coverage) === normalize(row.coverage!) &&
        normalize(candidate.carrier) === normalize(row.carrier!) &&
        normalize(candidate.policyNumber ?? "") === normalize(row.policyNumber ?? "") &&
        (candidate.effectiveDate ?? null) === row.effectiveDate &&
        (candidate.expirationDate ?? null) === row.expirationDate,
      );
      const policyId = same?.id ?? id("POL");
      if (!same) await tx.insert(commercialRiskProfilePolicyRecordsTable).values({ id: policyId, insuranceInformationId: insuranceId, coverage: row.coverage, carrier: row.carrier, carrierIdentifier: row.carrierIdentifier, policyNumber: row.policyNumber, effectiveDate: row.effectiveDate, expirationDate: row.expirationDate, policyFormBasis: row.formBasis });
      await tx.insert(commercialRiskProfilePolicyCoiRecordsTable).values({ policyRecordId: policyId, coiRecordId: coiId }).onConflictDoNothing();
      const existingLimits = await tx.select().from(commercialRiskProfilePolicyLimitRecordsTable)
        .where(eq(commercialRiskProfilePolicyLimitRecordsTable.policyRecordId, policyId));
      for (const item of row.limits) {
        if (!existingLimits.some((existing) => normalize(existing.limitType) === normalize(item.type) &&
          existing.limitAmount === item.amount &&
          normalize(existing.statedLimitValue ?? "") === normalize(item.statedValue ?? "") &&
          normalize(existing.currency ?? "") === normalize(item.currency ?? ""))) {
          await tx.insert(commercialRiskProfilePolicyLimitRecordsTable).values({ id: id("LIMIT"), policyRecordId: policyId, limitType: item.type, limitAmount: item.amount, statedLimitValue: item.statedValue, currency: item.currency });
        }
      }
      for (const [field, value] of [["Coverage", row.coverage], ["Carrier", row.carrier], ["Carrier Identifier", row.carrierIdentifier], ["Policy Number", row.policyNumber], ["Effective Date", row.effectiveDate], ["X-Date", row.expirationDate], ["Policy Form / Basis", row.formBasis]] as const) if (value) {
        const [existingRef] = await tx.select({ id: commercialRiskProfilePolicySourceReferencesTable.id })
          .from(commercialRiskProfilePolicySourceReferencesTable)
          .where(and(eq(commercialRiskProfilePolicySourceReferencesTable.policyRecordId, policyId), eq(commercialRiskProfilePolicySourceReferencesTable.sourceFileId, sourceFileId), eq(commercialRiskProfilePolicySourceReferencesTable.mappedProfileField, field))).limit(1);
        const refId = existingRef?.id ?? id("PSR");
        const association = (field === "Carrier" || field === "Carrier Identifier")
          ? carrierAssociations.find((item) => item.policyIndex === policyIndex)
          : undefined;
        if (!existingRef) await tx.insert(commercialRiskProfilePolicySourceReferencesTable).values({
          id: refId, policyRecordId: policyId, sourceFileId, relatedRecordId: policyId,
          mappedProfileField: field,
          // Never record inferred carrier values (including NAIC) as though
          // either value were printed in the policy row. The durable
          // supporting roster is explicit metadata.
          originalValue: association ? "Blank insurer letter (inferred from sole insurer roster)" : value,
          normalizedValue: value,
          resolutionData: association ?? null,
          reviewStatus: "Extracted",
        });
        const existingLocations = await tx.select({ value: commercialRiskProfilePolicySourceReferenceLocationsTable.value })
          .from(commercialRiskProfilePolicySourceReferenceLocationsTable).where(eq(commercialRiskProfilePolicySourceReferenceLocationsTable.sourceReferenceId, refId));
        for (const item of row.evidence) {
          const location = `page ${item.page}: ${item.text}`;
          if (!existingLocations.some((existing) => existing.value === location)) await tx.insert(commercialRiskProfilePolicySourceReferenceLocationsTable).values({ id: id("PSL"), sourceReferenceId: refId, value: location });
        }
        if (association) {
          const location = `page ${association.roster.evidence.page}: ${association.roster.evidence.text}`;
          if (!existingLocations.some((existing) => existing.value === location)) {
            await tx.insert(commercialRiskProfilePolicySourceReferenceLocationsTable).values({
              id: id("PSL"), sourceReferenceId: refId, value: location,
            });
          }
        }
      }
    }
    return { persisted: true, profileId, coiId };
}

export type CoiExtractionApproval = {
  returnedBusinessRecordId: string;
  correctedExtraction: CoiExtraction;
  resolvedUncertainties: string[];
  notes?: string | null;
};

type CoiPolicySourceRow = {
  token: string;
  index: number;
  coverage: string | null;
  evidencePages: number[];
  sourceEvidence: Array<{ page: number; text: string }>;
  sourceEvidenceFingerprint: string;
};

function policySourceEvidence(policy: CoiExtraction["policies"][number]) {
  return [
    ...policy.evidence,
    ...policy.limits.map((limit) => limit.evidence),
  ].map((item) => ({ page: item.page, text: item.text }));
}

function policySourceEvidenceFingerprint(
  sourceEvidence: Array<{ page: number; text: string }>,
) {
  return createHash("sha256")
    .update(JSON.stringify([...sourceEvidence].sort((left, right) =>
      left.page - right.page || left.text.localeCompare(right.text)
    )))
    .digest("hex");
}

function bindCoiPolicySourceRows(extraction: CoiExtraction): {
  extraction: CoiExtraction;
  rows: CoiPolicySourceRow[];
} {
  const rows = extraction.policies.map((item, index) => {
    const sourceEvidence = policySourceEvidence(item);
    return {
      token: randomUUID(),
      index,
      coverage: item.coverage,
      evidencePages: [...new Set(sourceEvidence.map((evidence) => evidence.page))],
      sourceEvidence,
      sourceEvidenceFingerprint: policySourceEvidenceFingerprint(sourceEvidence),
    };
  });
  return {
    extraction: {
      ...extraction,
      policies: extraction.policies.map((item, index) => ({
        ...item,
        sourceRowToken: rows[index]!.token,
      })),
    },
    rows,
  };
}

export function assertCoiAuditPolicyBindings(
  original: CoiExtraction,
  corrected: CoiExtraction,
  sourceAudit: CoiCheckboxAudit | undefined,
  sourceRows?: readonly CoiPolicySourceRow[],
) {
  const auditedIndexes = sourceAudit?.length
    ? [...new Set(sourceAudit.map((item) => item.policyIndex))]
    : [];
  const expectedRows = sourceRows ?? original.policies.map((item, index) => {
    const sourceEvidence = policySourceEvidence(item);
    return {
      token: item.sourceRowToken ?? "",
      index,
      coverage: item.coverage,
      evidencePages: [...new Set(sourceEvidence.map((evidence) => evidence.page))],
      sourceEvidence,
      sourceEvidenceFingerprint: policySourceEvidenceFingerprint(sourceEvidence),
    };
  });
  const tokenBoundRows = expectedRows.some((row) => Boolean(row.token));
  if (expectedRows.length !== corrected.policies.length) {
    throw new CoiExtractionReviewError(
      "Corrected policy rows no longer match the server-held source-row inventory.",
    );
  }
  for (const row of expectedRows) {
    const index = row.index;
    const before = original.policies[index];
    const after = corrected.policies[index];
    if (
      !before ||
      !after ||
      // The opaque token binds the client row to this server-held source row.
      // Policy numbers are deliberately excluded: correcting a misread number
      // is legitimate, while moving/removing/relabeling a row is not.
      (tokenBoundRows && (!row.token || after.sourceRowToken !== row.token)) ||
      normalize(row.coverage ?? "") !== normalize(after.coverage ?? "")
    ) {
      throw new CoiExtractionReviewError(
        "Corrected policy order or coverage no longer matches the server-held source row.",
      );
    }
    if (!auditedIndexes.includes(index)) continue;
    const auditPages = new Set((sourceAudit ?? [])
      .filter((item) => item.policyIndex === index)
      .map((item) => item.evidence.page));
    const permittedPages = new Set([...row.evidencePages, ...auditPages]);
    if (
      permittedPages.size &&
      !after.evidence.some((item) => permittedPages.has(item.page))
    ) {
      throw new CoiExtractionReviewError(
        "Corrected policy evidence no longer identifies the page used by the server-verified checkbox audit.",
      );
    }
  }
  for (const row of expectedRows) {
    const correctedEvidence = policySourceEvidence(corrected.policies[row.index]!);
    const expectedFingerprint = policySourceEvidenceFingerprint(row.sourceEvidence);
    if (row.sourceEvidenceFingerprint !== expectedFingerprint) {
      throw new CoiExtractionReviewError("Server-held policy source-row fingerprint is invalid.");
    }
    if (correctedEvidence.some((evidence) => !row.evidencePages.includes(evidence.page))) {
      throw new CoiExtractionReviewError(
        "Corrected policy evidence moves outside the server-held source-row pages.",
      );
    }
    if (!row.sourceEvidence.every((evidence) =>
      correctedEvidence.some((candidate) =>
        candidate.page === evidence.page && candidate.text === evidence.text
      )
    )) {
      throw new CoiExtractionReviewError(
        "Corrected policy evidence no longer retains the server-held source-row fingerprint.",
      );
    }
  }
}

export function validateCorrectedCoiExtraction(
  original: CoiExtraction,
  corrected: CoiExtraction,
  resolvedUncertainties: string[],
  sourceAudit?: CoiCheckboxAudit,
  options: { trustedStructuredEvidence?: boolean; requireTypedVisualCheckedEvidence?: boolean } = {},
  sourceRows?: readonly CoiPolicySourceRow[],
) {
  const expected = [...new Set(original.uncertainFields)];
  const resolved = [...new Set(resolvedUncertainties)];
  if (
    resolved.length !== expected.length ||
    !expected.every((issue) => resolved.includes(issue))
  ) {
    throw new CoiExtractionReviewError(
      "Every original uncertainty must be explicitly reviewed before approval.",
    );
  }
  const parsed = CoiExtractionSchema.parse(corrected);
  assertCoiAuditPolicyBindings(original, parsed, sourceAudit, sourceRows);
  const normalized = normalizePolicyRetentionTerms(
    separatePolicyNumberNarrative({
      ...parsed,
      // Review payload uncertainty text is never source evidence. Recalculate
      // deterministic completeness from the corrected values and the
      // server-stored audit so resolved warnings cannot remain stale.
      uncertainFields: [],
    }),
  );
  const complete = markIncompleteCoiExtraction(normalized, sourceAudit, options);
  if (complete.documentType !== "coi" || complete.uncertainFields.length) {
    throw new CoiExtractionReviewError(
      `Corrected COI still has unresolved material uncertainty: ${complete.uncertainFields.join(" ")}`,
    );
  }
  return complete;
}

export type StoredCoiAuditSource = {
  label: string;
  audit: CoiCheckboxAudit;
  trustedStructuredEvidence: boolean;
};

function storedCoiAuditSources(
  proposal: Pick<z.infer<typeof CoiExtractionReviewProposalSchema>,
    "checkboxAudit" | "verificationCheckboxAudit" | "certificates">,
): StoredCoiAuditSource[] {
  const sources: StoredCoiAuditSource[] = [];
  const primaryCertificate = proposal.certificates?.length === 1
    ? proposal.certificates[0]
    : null;
  if (proposal.checkboxAudit?.length) {
    sources.push({
      label: "primary extraction audit",
      audit: proposal.checkboxAudit,
      trustedStructuredEvidence: primaryCertificate?.method === "acroform",
    });
  }
  if (proposal.verificationCheckboxAudit?.length) {
    sources.push({
      label: "visual verification audit",
      audit: proposal.verificationCheckboxAudit,
      trustedStructuredEvidence: false,
    });
  }
  for (const certificate of proposal.certificates ?? []) {
    const readings = [
      ...(certificate.checkboxAudit
        ? [{
            method: certificate.method,
            checkboxAudit: certificate.checkboxAudit,
          }]
        : []),
      ...(certificate.sourceReadings ?? []),
    ];
    readings.forEach((reading, index) => {
      if (!reading.checkboxAudit?.length) return;
      sources.push({
        label: `${certificate.id} ${reading.method} audit ${index + 1}`,
        audit: reading.checkboxAudit,
        trustedStructuredEvidence: reading.method === "acroform",
      });
    });
  }
  return sources;
}

/**
 * Every audit is independently evaluated with its own trust boundary. This is
 * deliberately separate from the approval body: an acknowledgement cannot
 * discard a visual audit or let AcroForm trust bless visual prose.
 */
export function storedCoiAuditIssues(
  extraction: CoiExtraction,
  sources: readonly StoredCoiAuditSource[],
) {
  const evaluated = sources.map((source) => ({
    source,
    result: checkboxAuditStates(extraction, source.audit, {
      trustedStructuredEvidence: source.trustedStructuredEvidence,
      requireTypedVisualCheckedEvidence: !source.trustedStructuredEvidence,
    }),
  }));
  const issues = evaluated.flatMap(({ source, result }) =>
    result.issues.map((issue) => `${source.label}: ${issue}`)
  );
  for (let left = 0; left < evaluated.length; left += 1) {
    for (let right = left + 1; right < evaluated.length; right += 1) {
      const leftStates = evaluated[left]!.result.states;
      const rightStates = evaluated[right]!.result.states;
      for (const key of new Set([...leftStates.keys(), ...rightStates.keys()])) {
        const first = leftStates.get(key);
        const second = rightStates.get(key);
        if (
          first !== second &&
          !(first && second && equivalentCheckboxAuditStates(first, second))
        ) {
          issues.push(
            `${evaluated[left]!.source.label} and ${evaluated[right]!.source.label} disagree for checkbox ${key} (${first ?? "missing"} versus ${second ?? "missing"}).`,
          );
        }
      }
    }
  }
  return [...new Set(issues)];
}

function storedCoiDocumentIssues(
  proposal: Pick<z.infer<typeof CoiExtractionReviewProposalSchema>,
    "documentIssues" | "certificates" | "documentPages">,
) {
  const certificates = proposal.certificates ?? [];
  const pages = proposal.documentPages ?? [];
  const inventoryIssues = certificates.length && pages.length
    ? validateCoiDocumentInventory(certificates, pages)
    : certificates.length
      ? ["Stored COI certificate results have no document page inventory."]
      : [];
  const readingIssues = certificates.flatMap((certificate) => [
    ...(certificate.issues ?? []),
    ...(certificate.sourceReadings ?? []).flatMap((reading) => reading.issues ?? []),
  ]);
  const retainedIssues = [
    ...(proposal.documentIssues ?? []),
    ...readingIssues,
    ...inventoryIssues,
  ];
  const associationIssues = hasDocumentAssociationIssue(pages, retainedIssues)
    ? ["Stored COI document page association remains unresolved."]
    : [];
  return [...new Set([
    ...retainedIssues,
    ...associationIssues,
  ])].slice(0, 30);
}

/**
 * Shared, source-free preparation for identity-refresh and the operator's
 * recheck. Raw extraction stays immutable; any carrier association and audit
 * state is represented by a derived extraction in the proposal. Completeness
 * is recalculated from the stored values rather than trusting warning text
 * which may have been cleared by an older recovery attempt.
 */
function resolveStoredCoiReview(
  proposal: z.infer<typeof CoiExtractionReviewProposalSchema>,
) {
  const raw = proposal.extraction;
  const insurerResolution = resolveCoiInsurerAssociations(raw);
  const auditSources = storedCoiAuditSources(proposal);
  // Do not allow a legacy/stale proposal which cleared its uncertainty text to
  // persist while silently dropping a carrier-less policy in persistence.
  // The resolver is the only permitted way to turn a source blank into a
  // carrier; anything still blank must remain a review.
  const missingInsurerEvidence = insurerResolution.extraction.policies.some(
    (policy) => policy.carrier === null,
  );
  const auditIssues = storedCoiAuditIssues(
    insurerResolution.extraction,
    auditSources,
  );
  const completionSource = auditSources.find((source) => !source.trustedStructuredEvidence) ??
    auditSources[0];
  const extraction = markIncompleteCoiExtraction({
    ...insurerResolution.extraction,
    // The resolver already removes only a carrier warning it independently
    // proved. Re-seed its remaining warnings while rebuilding all
    // value-derived completeness warnings below.
    uncertainFields: insurerResolution.extraction.uncertainFields,
  }, completionSource?.audit, {
    trustedStructuredEvidence: completionSource?.trustedStructuredEvidence,
    requireTypedVisualCheckedEvidence: completionSource
      ? !completionSource.trustedStructuredEvidence
      : false,
  });
  const resolvedExtraction = {
    ...extraction,
    uncertainFields: [...new Set([
      ...extraction.uncertainFields,
      ...auditIssues,
      ...(missingInsurerEvidence
        ? ["Stored extraction lacks insurer-letter and roster evidence sufficient to recheck a missing carrier."]
        : []),
      ...(proposal.matchingSchemaVersion !== COI_MATCHING_REVIEW_SCHEMA_VERSION
        ? ["Stored extraction predates the current insurer/matching proof schema and remains actionable review."]
        : []),
    ])].slice(0, 30),
  };
  const documentIssues = storedCoiDocumentIssues(proposal);
  const requiresDocumentReview = proposal.requiresDocumentReview === true ||
    hasGroupedCoiCertificates(proposal.certificates ?? []) ||
    documentIssues.length > 0 ||
    hasDocumentAssociationIssue(proposal.documentPages ?? [], documentIssues);
  return {
    extraction: resolvedExtraction,
    insurerResolution,
    auditIssues,
    documentIssues,
    requiresDocumentReview,
  };
}

function retainedCarrierAssociationsForCorrection(
  raw: CoiExtraction,
  corrected: CoiExtraction,
) {
  return resolveCoiInsurerAssociations(raw).associations.flatMap((association) => {
    const sourcePolicy = raw.policies[association.policyIndex];
    const correctedIndex = sourcePolicy?.sourceRowToken
      ? corrected.policies.findIndex((policy) => policy.sourceRowToken === sourcePolicy.sourceRowToken)
      : association.policyIndex;
    const correctedPolicy = corrected.policies[correctedIndex];
    if (
      correctedIndex < 0 ||
      !correctedPolicy ||
      correctedPolicy.carrier !== association.roster.carrier ||
      correctedPolicy.carrierIdentifier !== association.roster.naic
    ) return [];
    return [{ ...association, policyIndex: correctedIndex }];
  });
}

export async function approveCoiExtractionReview(
  reviewId: string,
  approval: CoiExtractionApproval,
) {
  return db.transaction(async (tx) => {
    const [item] = await tx.select().from(reviewItemsTable).where(eq(reviewItemsTable.id, reviewId)).for("update");
    if (!item) throw new CoiExtractionReviewError("Review item not found.", 404);
    if (item.reviewType !== COI_EXTRACTION_REVIEW_TYPE) throw new CoiExtractionReviewError("Review item is not a COI extraction review.");
    const proposal = CoiExtractionReviewProposalSchema.safeParse(item.proposedData);
    if (!proposal.success) throw new CoiExtractionReviewError("COI extraction proposal is invalid.");
    if (
      proposal.data.requiresDocumentReview ||
      hasGroupedCoiCertificates(proposal.data.certificates ?? [])
    ) {
      throw new CoiExtractionReviewError(
        "This source contains grouped certificate results or unresolved document/audit conflicts and cannot be saved through the single-certificate approval path.",
      );
    }
    // Every persisted audit remains active. Each source reading keeps its own
    // trust level: AcroForm sidecars are trusted structured evidence, whereas
    // visual model audits must meet typed checked-mark proof.
    const auditSources = storedCoiAuditSources(proposal.data);
    const sourceAudit = auditSources.flatMap((source) => source.audit);
    const completionSource = auditSources.find((source) => !source.trustedStructuredEvidence) ??
      auditSources[0];
    const parsedApproval = CoiExtractionSchema.parse(approval.correctedExtraction);
    assertCoiAuditPolicyBindings(
      proposal.data.extraction,
      parsedApproval,
      sourceAudit.length ? sourceAudit : undefined,
      proposal.data.policySourceRows,
    );
    const corrected = validateCorrectedCoiExtraction(
      proposal.data.extraction,
      approval.correctedExtraction,
      approval.resolvedUncertainties,
      completionSource?.audit,
      {
        trustedStructuredEvidence: completionSource?.trustedStructuredEvidence,
        requireTypedVisualCheckedEvidence: completionSource
          ? !completionSource.trustedStructuredEvidence
          : false,
      },
      proposal.data.policySourceRows,
    );
    const auditIssues = storedCoiAuditIssues(corrected, auditSources);
    if (auditIssues.length) {
      throw new CoiExtractionReviewError(
        `Server-stored COI audits remain unresolved: ${auditIssues.join(" ")}`,
      );
    }
    const retainedCarrierAssociations = retainedCarrierAssociationsForCorrection(
      proposal.data.extraction,
      corrected,
    );
    const verified = await coiExtractionDependencies.readSourceFile(proposal.data.sourceFileId);
    if (!verified) throw new CoiExtractionReviewError("COI source file not found.", 404);
    if (
      proposal.data.sourceFileId !== verified.sourceFile.id ||
      proposal.data.deliveryId !== verified.sourceFile.deliveryId ||
      proposal.data.sourceSha256 !== verified.sourceFile.sha256 ||
      proposal.data.sourceStorageGeneration !== verified.sourceFile.storageGeneration
    ) {
      throw new CoiExtractionReviewError(
        "The source file changed after extraction. Run a new extraction before approving it.",
      );
    }
    if (item.status === "Approved") {
      const [persisted] = await tx.select({ returnedBusinessRecordId: coiRecordsTable.returnedBusinessRecordId })
        .from(coiRecordsTable).where(eq(coiRecordsTable.sourceFileId, proposal.data.sourceFileId)).limit(1);
      if (persisted?.returnedBusinessRecordId !== approval.returnedBusinessRecordId) {
        throw new CoiExtractionReviewError("COI extraction was already approved for a different returned business.");
      }
      const priorResolutions = [...new Set(proposal.data.resolvedUncertainties ?? [])].sort();
      const replayResolutions = [...new Set(approval.resolvedUncertainties)].sort();
      if (
        !proposal.data.approvedExtraction ||
        !isDeepStrictEqual(proposal.data.approvedExtraction, corrected) ||
        !isDeepStrictEqual(priorResolutions, replayResolutions) ||
        item.resolutionNotes !== (approval.notes ?? null)
      ) {
        throw new CoiExtractionReviewError(
          "COI extraction was already approved with a different corrected payload.",
        );
      }
      return item;
    }
    if (item.status !== "Open") throw new CoiExtractionReviewError("Review item is not open.");
    const candidates = await deliveryCandidates(verified.sourceFile.deliveryId, tx);
    const selected = candidates.find((candidate) => candidate.returnedBusinessRecordId === approval.returnedBusinessRecordId);
    if (!selected) throw new CoiExtractionReviewError("Selected returned business is not eligible for this delivery.");
    await persistCoiExtraction(
      proposal.data.sourceFileId,
      corrected,
      { recordId: selected.returnedBusinessRecordId, companyId: selected.companyId },
      tx,
      retainedCarrierAssociations,
    );
    const [updated] = await tx.update(reviewItemsTable).set({
      status: "Approved",
      proposedData: {
        ...proposal.data,
        approvedExtraction: corrected,
        resolvedUncertainties: approval.resolvedUncertainties,
        carrierAssociations: retainedCarrierAssociations,
      },
      resolutionNotes: approval.notes ?? null,
      resolvedAt: new Date(),
    }).where(eq(reviewItemsTable.id, item.id)).returning();
    return updated!;
  });
}

export async function rejectCoiExtractionReview(reviewId: string, notes: string | null | undefined) {
  return db.transaction(async (tx) => {
    const [item] = await tx.select().from(reviewItemsTable).where(eq(reviewItemsTable.id, reviewId)).for("update");
    if (!item) throw new CoiExtractionReviewError("Review item not found.", 404);
    if (item.reviewType !== COI_EXTRACTION_REVIEW_TYPE) throw new CoiExtractionReviewError("Review item is not a COI extraction review.");
    if (item.status === "Rejected") return item;
    if (item.status !== "Open") throw new CoiExtractionReviewError("Review item is not open.");
    const [updated] = await tx.update(reviewItemsTable).set({ status: "Rejected", resolutionNotes: notes ?? null, resolvedAt: new Date() }).where(eq(reviewItemsTable.id, item.id)).returning();
    return updated!;
  });
}

/** Contains no source bytes or model response; safe for terminal worker failures. */
export async function createCoiExtractionFailureReview(job: ProcessingJob, error: CoiExtractionError) {
  if (!error.sourceFileId) return;
  await createReviewItem({
    reviewType: COI_EXTRACTION_REVIEW_TYPE,
    idempotencyKey: `${error.sourceFileId}:${COI_EXTRACTION_SCHEMA_VERSION}`,
    processingJobId: job.id,
    relatedRecordType: "delivery_source_file",
    relatedRecordId: error.sourceFileId,
    summary: `COI extraction needs review: ${error.message}`,
    proposedData: { sourceFileId: error.sourceFileId, error: error.message },
  });
}