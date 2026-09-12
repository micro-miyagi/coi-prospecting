import { randomUUID } from "node:crypto";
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
  companiesTable, companyAlternateNamesTable, db, deliveriesTable, pool,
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
  type CoiDocumentPage,
} from "./coi-extraction-grouping";
import { lockExistingRequestLifecycle } from "./request-lifecycle-lock";
import { readVerifiedSourceFile } from "./source-files";

export { addRenderedPageBytes } from "./coi-pdf-renderer";

export const COI_EXTRACTION_JOB_TYPE = "coi-extraction";
export const COI_EXTRACTION_REVIEW_TYPE = "coi-extraction";
export const COI_EXTRACTION_SCHEMA_VERSION = "5";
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
  policyNumber: nullableText, effectiveDate: isoTwentyFirstCenturyDate.nullable(),
  expirationDate: isoTwentyFirstCenturyDate.nullable(), formBasis: nullableText,
  limits: z.array(limit).max(40), evidence: z.array(evidence).max(20),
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
  evidence,
}).strict();
export const CoiExtractionSchema = z.object({
  documentType: z.enum(["coi", "other"]),
  insuredLegalName: nullableText, insuredDbas: z.array(z.string().trim().min(1)).max(20),
  insuredAddress: nullableText, certificateHolder: nullableText,
  agencyName: nullableText, agencyAddress: nullableText, producerName: nullableText,
  issueDate: isoTwentyFirstCenturyDate.nullable(), insurers: z.array(z.string().trim().min(1)).max(20),
  policies: z.array(policy).max(40), uncertainFields: z.array(z.string().trim().min(1)).max(30),
  evidence: z.array(evidence).max(30),
}).strict();
export const CoiVerificationSchema = z.object({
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
  sourceFileId: z.string().min(1),
  deliveryId: z.string().min(1),
  sourceSha256: z.string().min(1),
  sourceStorageGeneration: z.string().min(1),
  extraction: CoiExtractionSchema,
  checkboxAudit: z.array(checkboxAuditItem).max(400).optional(),
  verificationCheckboxAudit: z.array(checkboxAuditItem).max(400).optional(),
  certificates: z.array(coiCertificateResult).max(MAX_PAGES).optional(),
  documentPages: z.array(coiDocumentPage).max(MAX_PAGES).optional(),
  readingProvenance: z.unknown().optional(),
  documentIssues: z.array(z.string().trim().min(1)).max(30).optional(),
  requiresDocumentReview: z.boolean().optional(),
  candidates: z.array(CoiExtractionCandidateSchema),
  approvedExtraction: CoiExtractionSchema.optional(),
  resolvedUncertainties: z.array(z.string().trim().min(1)).optional(),
}).strict();
export type CoiExtractionCandidate = z.infer<typeof CoiExtractionCandidateSchema>;
const CoiVisualDocumentSchema = z.object({
  certificates: z.array(coiCertificateResult.extend({
    method: z.literal("visual").optional(),
  })).min(1).max(MAX_PAGES),
  documentPages: z.array(coiDocumentPage).min(1).max(MAX_PAGES),
  documentIssues: z.array(z.string().trim().min(1)).max(30),
}).strict();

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
    const evidence = [
      ...certificate.extraction.evidence,
      ...certificate.extraction.policies.flatMap((policy) => [
        ...policy.evidence,
        ...policy.limits.map((limit) => limit.evidence),
      ]),
      ...(certificate.checkboxAudit ?? []).map((item) => item.evidence),
    ];
    for (const item of evidence) {
      if (!certificatePages.has(item.page)) {
        issues.push(`Certificate ${certificate.id} has evidence on page ${item.page}, outside its page group.`);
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
  "Each checkboxAudit evidence excerpt must identify the exact page, option label, and visible state; do not infer checked state from formBasis or the proposed extraction.",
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
  "Checked evidence must use an exact form such as X LABEL, LABEL X, visible X aligned with LABEL, X is visibly aligned with LABEL, or ADDL INSD column visibly shows Y.",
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
  options: { trustedStructuredEvidence?: boolean } = {},
) {
  const states = new Map<string, CoiCheckboxAudit[number]["state"]>();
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
      !checkboxSelectionPattern(item.selection).test(item.evidence.text)) {
      issues.push(`${policy.coverage ?? `Policy ${item.policyIndex + 1}`}: checkbox audit evidence does not identify ${item.selection}.`);
    }
    if (
      item.state === "checked" &&
      !options.trustedStructuredEvidence &&
      !checkboxAuditHasAlignedCheckedEvidence(item.selection, item.evidence.text)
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
  text: string,
) {
  if (
    (selection !== "Additional Insured" &&
      selection !== "Waiver of Subrogation") ||
    checkboxEvidenceIsNegated(text)
  ) {
    return false;
  }
  const label = checkboxSelectionPattern(selection).source;
  const affirmativeColumnValue = new RegExp(
    String.raw`${label}\s+(?:column|cell)\s+visibly\s+(?:shows|contains)\s+\bY\b`,
    "i",
  );
  const affirmativeValueInColumn = new RegExp(
    String.raw`\b(?:printed|visible)\s+Y\s+(?:in|under)\s+(?:the\s+)?${label}\s+(?:column|cell)\b`,
    "i",
  );
  return affirmativeColumnValue.test(text) ||
    affirmativeValueInColumn.test(text);
}

function checkboxAuditHasAlignedCheckedEvidence(
  selection: CoiCheckboxAudit[number]["selection"],
  text: string,
) {
  if (checkboxEvidenceIsNegated(text)) {
    return false;
  }
  const label = checkboxSelectionPattern(selection).source;
  const mark = String.raw`(?:[☒✓✔]|\bX\b)`;
  const adjacent = new RegExp(
    String.raw`(?:${mark}\s*[:=-]?\s*${label}|${label}\s*[:=-]?\s*${mark})`,
    "i",
  );
  const explicitlyAligned = new RegExp(
    String.raw`\b(?:visible\s+${mark}(?:\s+is)?|${mark}\s+is\s+visibly)\s+(?:(?:mark\s+)?aligned\s+with|beside|at)\s+${label}`,
    "i",
  );
  const labelFirstAligned = new RegExp(
    String.raw`${label}\s+has\s+a\s+visibly\s+aligned\s+${mark}(?:\s+mark)?\b`,
    "i",
  );
  return adjacent.test(text) ||
    explicitlyAligned.test(text) ||
    labelFirstAligned.test(text) ||
    checkboxAuditHasExactAffirmativeColumnValue(selection, text);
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
  options: { trustedStructuredEvidence?: boolean } = {},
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
        checkboxAuditHasExactAffirmativeColumnValue(selection, entry.text)
      );
      const auditedState = audited?.states.get(`${index}:${selection}`);
      const auditSupportsSelection = auditedState === "checked" ||
        auditedState === "printed-applicable";
      const basisSelected = basisPattern.test(item.formBasis ?? "");
      const coverageRepresentsSelection =
        (selection === "Umbrella" && /\bumbrella\b/i.test(item.coverage ?? "")) ||
        (selection === "Excess Liability" && /\bexcess liability\b/i.test(item.coverage ?? ""));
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
    const verified = CoiVerificationSchema.parse(JSON.parse(response.output_text));
    const extraction = removeAuditedNonSelectionAnnotations(
      normalizePolicyRetentionTerms(
        separatePolicyNumberNarrative(verified.extraction),
      ),
      verified.checkboxAudit,
    );
    return {
      extraction: markIncompleteCoiExtraction(extraction, verified.checkboxAudit),
      ai,
      checkboxAudit: verified.checkboxAudit,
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
) {
  const completedAdjudication = completeCoiCheckboxAdjudication(
    verificationAudit,
    adjudicationAudit,
  );
  const verification = checkboxAuditStates(extraction, verificationAudit);
  const adjudication = checkboxAuditStates(extraction, completedAdjudication);
  const adjudicatedExtraction = markIncompleteCoiExtraction(
    extraction,
    completedAdjudication,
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

async function readStructuredCoi(bytes: Buffer): Promise<{
  document: StructuredCoiReaderResult | null;
  fallbackReason?: string;
}> {
  try {
    // The reader is intentionally best-effort. Scanned, flattened, malformed,
    // and unfamiliar PDFs continue through the existing renderer/model path.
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
  const certificates = (visual.certificates?.length ?? 0) >= structuredCertificates.length
    ? visual.certificates!
    : structuredCertificates;
  if (
    certificates === structuredCertificates &&
    structuredCertificates.length === 1
  ) {
    certificates[0] = {
      ...certificates[0]!,
      extraction: visual.extraction,
      checkboxAudit: visual.checkboxAudit,
      method: "visual",
      issues: [...new Set([
        ...(certificates[0]!.issues ?? []),
        ...visual.extraction.uncertainFields,
      ])].slice(0, 30),
    };
  }
  const finalPages = visual.documentPages ?? structured.pages;
  const documentIssues = [...new Set([
    ...(visual.documentIssues ?? []),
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
): CoiExtractionResponse {
  if (!initial.certificates?.length) return result;
  return {
    ...result,
    certificates: initial.certificates.map((certificate, index) => index === 0
      ? {
          ...certificate,
          extraction: result.extraction,
          checkboxAudit: result.checkboxAudit,
          issues: [...new Set([
            ...(certificate.issues ?? []),
            ...result.extraction.uncertainFields,
          ])].slice(0, 30),
        }
      : certificate),
    documentPages: initial.documentPages,
    documentIssues: initial.documentIssues,
    requiresDocumentReview: initial.requiresDocumentReview,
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
      schema: z.toJSONSchema(CoiVisualDocumentSchema),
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
    if (
      corrected.extraction.documentType !== "coi" ||
      corrected.extraction.uncertainFields.length > 0 ||
      !corrected.checkboxAudit
    ) {
      return retainVisualDocumentMetadata({
        extraction: corrected.extraction,
        ai: accumulatedAi,
        checkboxAudit: corrected.checkboxAudit,
      }, initial);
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
      ),
      ai: accumulatedAi,
      checkboxAudit: completedAdjudication,
      verificationCheckboxAudit: corrected.checkboxAudit,
    }, initial);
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
      const proposedData = {
        ...proposal.data,
        candidates,
      };
      const sourceStillMatches = (
        proposal.data.sourceFileId === item.sourceFileId &&
        proposal.data.deliveryId === item.deliveryId &&
        proposal.data.sourceSha256 === item.sourceSha256 &&
        proposal.data.sourceStorageGeneration === item.sourceStorageGeneration
      );
      const extraction = proposal.data.extraction;
      const companyIds = candidates.map((candidate) => candidate.companyId);
      const aliases = companyIds.length
        ? await tx.select({
          companyId: companyAlternateNamesTable.companyId,
          name: companyAlternateNamesTable.name,
        }).from(companyAlternateNamesTable)
          .where(inArray(companyAlternateNamesTable.companyId, companyIds))
        : [];
      const names = extraction.insuredLegalName
        ? new Set([extraction.insuredLegalName, ...extraction.insuredDbas].map(normalize))
        : new Set<string>();
      const matches = candidates.filter((candidate) => [
        candidate.businessName,
        candidate.legalName,
        candidate.dbaName,
        ...aliases.filter((alias) => alias.companyId === candidate.companyId).map((alias) => alias.name),
      ].filter(Boolean).some((name) => names.has(normalize(name!))));
      const match = matches.length === 1 ? matches[0]! : null;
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
        !proposal.data.requiresDocumentReview &&
        !hasGroupedCoiCertificates(proposal.data.certificates ?? []) &&
        !conflicts
      ) {
        await persistCoiExtraction(
          proposal.data.sourceFileId,
          extraction,
          { recordId: match.returnedBusinessRecordId, companyId: match.companyId },
          tx,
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
  const created = await createReviewItem({
    reviewType: COI_EXTRACTION_REVIEW_TYPE,
    idempotencyKey: `${source.id}:${source.sha256}:${source.storageGeneration}:${COI_EXTRACTION_SCHEMA_VERSION}`,
    processingJobId: job.id, relatedRecordType: "delivery_source_file", relatedRecordId: source.id,
    summary,
    proposedData: {
      sourceFileId: source.id,
      deliveryId: source.deliveryId,
      sourceSha256: source.sha256,
      sourceStorageGeneration: source.storageGeneration,
      extraction,
      checkboxAudit,
      verificationCheckboxAudit,
      certificates: document?.certificates,
      documentPages: document?.documentPages,
      readingProvenance: document?.readingProvenance,
      documentIssues: document?.documentIssues,
      requiresDocumentReview: document?.requiresDocumentReview,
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
  const aiResult = {
    ai,
    aiAttempts,
    checkboxAudit,
    verificationCheckboxAudit,
    certificates,
    documentPages,
    readingProvenance,
    documentIssues,
    requiresDocumentReview,
  };
  if (extraction.documentType === "other") return { skipped: true, reason: "other", ...aiResult };
  const candidates = await deliveryCandidates(verified.sourceFile.deliveryId);
  if (requiresDocumentReview || hasGroupedCoiCertificates(certificates ?? [])) {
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
  if (!extraction.insuredLegalName || extraction.uncertainFields.length) {
    await review(job, verified.sourceFile, "COI extraction needs review: insured identity or fields are uncertain.", extraction, checkboxAudit, verificationCheckboxAudit, candidates, aiResult);
    return { reviewRequired: true, ...aiResult };
  }
  const companyIds = candidates.map((candidate) => candidate.companyId);
  const aliases = companyIds.length
    ? await db.select({ companyId: companyAlternateNamesTable.companyId, name: companyAlternateNamesTable.name })
      .from(companyAlternateNamesTable).where(inArray(companyAlternateNamesTable.companyId, companyIds))
    : [];
  const names = new Set([extraction.insuredLegalName, ...extraction.insuredDbas].map(normalize));
  const matches = candidates.filter((candidate) => [
    candidate.businessName, candidate.legalName, candidate.dbaName,
    ...aliases.filter((alias) => alias.companyId === candidate.companyId).map((alias) => alias.name),
  ].filter(Boolean).some((name) => names.has(normalize(name!))));
  if (matches.length !== 1) {
    const reconciled = await review(job, verified.sourceFile, matches.length ? "COI extraction matches multiple returned businesses." : "COI extraction does not match a returned business.", extraction, checkboxAudit, verificationCheckboxAudit, candidates, aiResult);
    return { reviewRequired: !reconciled.resolved, persisted: reconciled.resolved, ...aiResult };
  }
  const match = matches[0]!;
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
      conflictsWithConfirmed(confirmedInsurance.agencyName, extraction.agencyName) ||
      conflictsWithConfirmed(confirmedInsurance.agencyAddress, extraction.agencyAddress) ||
      conflictsWithConfirmed(confirmedInsurance.producerName, extraction.producerName)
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
  const insuredName = extraction.insuredLegalName;
  if (!insuredName) throw new Error("COI insured name disappeared before persistence.");
  return db.transaction(async (tx) => {
    return {
      ...await persistCoiExtraction(sourceFileId, extraction, { recordId: match.returnedBusinessRecordId, companyId: match.companyId }, tx),
      ...aiResult,
    };
  });
}

export async function persistCoiExtraction(
  sourceFileId: string,
  extraction: CoiExtraction,
  match: { recordId: string; companyId: string },
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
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
      sourceLocation: sourceLocation(extraction.evidence),
      notes: extraction.insuredAddress
        ? `Insured address as shown: ${extraction.insuredAddress}`.slice(0, 4000)
        : null,
    });
    await tx.insert(commercialRiskProfileCoiRecordsTable).values({ profileId, coiRecordId: coiId }).onConflictDoNothing();
    await tx.insert(commercialRiskProfileReturnedBusinessRecordsTable).values({ profileId, returnedBusinessRecordId: match.recordId }).onConflictDoNothing();
    for (const row of extraction.policies) {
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
        if (!existingRef) await tx.insert(commercialRiskProfilePolicySourceReferencesTable).values({ id: refId, policyRecordId: policyId, sourceFileId, relatedRecordId: policyId, mappedProfileField: field, originalValue: value, normalizedValue: value, reviewStatus: "Extracted" });
        const existingLocations = await tx.select({ value: commercialRiskProfilePolicySourceReferenceLocationsTable.value })
          .from(commercialRiskProfilePolicySourceReferenceLocationsTable).where(eq(commercialRiskProfilePolicySourceReferenceLocationsTable.sourceReferenceId, refId));
        for (const item of row.evidence) {
          const location = `page ${item.page}: ${item.text}`;
          if (!existingLocations.some((existing) => existing.value === location)) await tx.insert(commercialRiskProfilePolicySourceReferenceLocationsTable).values({ id: id("PSL"), sourceReferenceId: refId, value: location });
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

export function assertCoiAuditPolicyBindings(
  original: CoiExtraction,
  corrected: CoiExtraction,
  sourceAudit: CoiCheckboxAudit | undefined,
) {
  if (!sourceAudit?.length) return;
  const auditedIndexes = [...new Set(sourceAudit.map((item) => item.policyIndex))];
  for (const index of auditedIndexes) {
    const before = original.policies[index];
    const after = corrected.policies[index];
    if (
      !before ||
      !after ||
      normalize(before.coverage ?? "") !== normalize(after.coverage ?? "") ||
      normalize(before.policyNumber ?? "") !== normalize(after.policyNumber ?? "")
    ) {
      throw new CoiExtractionReviewError(
        "Corrected policy order or coverage no longer matches the server-verified checkbox audit. Supply a fresh explicit review instead of reusing that audit.",
      );
    }
    const auditPages = new Set(sourceAudit
      .filter((item) => item.policyIndex === index)
      .map((item) => item.evidence.page));
    if (!after.evidence.some((item) => auditPages.has(item.page))) {
      throw new CoiExtractionReviewError(
        "Corrected policy evidence no longer identifies the page used by the server-verified checkbox audit.",
      );
    }
  }
}

export function validateCorrectedCoiExtraction(
  original: CoiExtraction,
  corrected: CoiExtraction,
  resolvedUncertainties: string[],
  sourceAudit?: CoiCheckboxAudit,
  options: { trustedStructuredEvidence?: boolean } = {},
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
  assertCoiAuditPolicyBindings(original, parsed, sourceAudit);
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
        "This source contains grouped certificate results and cannot be saved through the single-certificate approval path.",
      );
    }
    const structuredCertificate = proposal.data.certificates?.length === 1 &&
      proposal.data.certificates[0]!.method === "acroform"
      ? proposal.data.certificates[0]!
      : null;
    // The review body cannot provide an audit or provenance. Only this
    // server-stored AcroForm sidecar receives the structured-evidence path.
    const sourceAudit = structuredCertificate?.checkboxAudit ?? proposal.data.checkboxAudit;
    const corrected = validateCorrectedCoiExtraction(
      proposal.data.extraction,
      approval.correctedExtraction,
      approval.resolvedUncertainties,
      sourceAudit,
      { trustedStructuredEvidence: Boolean(structuredCertificate) },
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
    );
    const [updated] = await tx.update(reviewItemsTable).set({
      status: "Approved",
      proposedData: {
        ...proposal.data,
        approvedExtraction: corrected,
        resolvedUncertainties: approval.resolvedUncertainties,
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