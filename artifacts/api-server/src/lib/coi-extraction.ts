import { randomUUID } from "node:crypto";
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
  deliverySourceFilesTable, recordsRequestsTable, returnedBusinessRecordsTable, type ProcessingJob,
  reviewItemsTable,
} from "@workspace/db";
import { enqueueJob } from "../jobs/queue";
import { createReviewItem } from "./review-items";
import { readVerifiedSourceFile } from "./source-files";

export const COI_EXTRACTION_JOB_TYPE = "coi-extraction";
export const COI_EXTRACTION_REVIEW_TYPE = "coi-extraction";
export const COI_EXTRACTION_SCHEMA_VERSION = "1";
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_PAGES = 25;
const MODEL = "gpt-5-mini";
const DEFAULT_INPUT_USD_PER_MILLION = 0.25;
const DEFAULT_OUTPUT_USD_PER_MILLION = 2;
const DEFAULT_DAILY_CAP_USD = 5;
const MAX_TWO_PASS_INPUT_TOKENS = 800_000;
const MAX_TWO_PASS_OUTPUT_TOKENS = 10_000;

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
  limits: z.array(limit).max(24), evidence: z.array(evidence).max(6),
}).strict();
export const CoiExtractionSchema = z.object({
  documentType: z.enum(["coi", "other"]),
  insuredLegalName: nullableText, insuredDbas: z.array(z.string().trim().min(1)).max(20),
  insuredAddress: nullableText, certificateHolder: nullableText,
  agencyName: nullableText, agencyAddress: nullableText, producerName: nullableText,
  issueDate: isoTwentyFirstCenturyDate.nullable(), insurers: z.array(z.string().trim().min(1)).max(20),
  policies: z.array(policy).max(40), uncertainFields: z.array(z.string().trim().min(1)).max(30),
  evidence: z.array(evidence).max(8),
}).strict();
export type CoiExtraction = z.infer<typeof CoiExtractionSchema>;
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
  extraction: CoiExtractionSchema,
  candidates: z.array(CoiExtractionCandidateSchema),
}).strict();
export type CoiExtractionCandidate = z.infer<typeof CoiExtractionCandidateSchema>;

export class CoiExtractionReviewError extends Error {
  constructor(message: string, readonly status: 404 | 409 = 409) {
    super(message);
    this.name = "CoiExtractionReviewError";
  }
}

export const coiExtractionDependencies = {
  readSourceFile: readVerifiedSourceFile,
  extract: extractCoi,
  // Kept injectable so focused tests can exercise cap decisions without a DB
  // connection or an OpenAI request.
  reserveAndExtract: extractWithinDailyCap,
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
    dailyCapUsd: positiveNumberEnv("COI_EXTRACTION_DAILY_CAP_USD", DEFAULT_DAILY_CAP_USD),
  };
}

export function maximumCoiExtractionEstimatedCost(
  settings = coiExtractionCostSettings(),
) {
  return (
    MAX_TWO_PASS_INPUT_TOKENS * settings.inputUsdPerMillionTokens +
    MAX_TWO_PASS_OUTPUT_TOKENS * settings.outputUsdPerMillionTokens
  ) / 1_000_000;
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
      dailyCapUsd: coiExtractionCostSettings().dailyCapUsd,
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
  "Extract this entire PDF certificate of insurance concisely.",
  "Return only supported schema fields and never infer from filenames or folders.",
  "The certificate holder is not the insured; include each visible full address with the correct party.",
  "Map each policy's INSR LTR to the insurer roster and populate that carrier and NAIC identifier whenever the letter is readable.",
  "Process all certificate, remarks, schedule, and endorsement pages.",
  "Return one policy item per distinct coverage row found on any page, even when several coverages share one package policy number.",
  "Never merge General Liability, Auto, Umbrella/Excess, Workers Compensation, Crime, or EPL into one item.",
  "Deduplicate only repeated references to the same coverage and policy.",
  "Keep each policy's carrier, number, coverage, effective date, expiration date, and limits together.",
  "Populate formBasis from checked or printed claims-made, occurrence, follow-form, jurisdiction, and OTHER basis labels for the corresponding policy.",
  "Use formBasis for policy basis, jurisdiction, or OTHER text such as Ohio Stop Gap; those values are not limits.",
  "Convert printed MM/DD/YYYY or MM/DD/YY dates to YYYY-MM-DD with a four-digit 20xx year; never swap date components or emit another century.",
  "Extract only nonblank values from an actual LIMITS column or clearly labeled limit schedule.",
  "Policy-number annotations such as total coverage with umbrella are not separate limits.",
  "Never copy a combined single limit into blank bodily-injury or property-damage cells.",
  "If any relevant limit, carrier mapping, policy number, date, endorsement linkage, or conflicting source value is unreadable, missing, or uncertain, add a concise policy-specific uncertainFields entry.",
  "Missing scalar values must be null. Return each explicitly labeled DBA as one array item without the DBA label, but do not split identifiers that are part of one DBA name.",
  "Evidence text must be a short exact label/value excerpt, not a sentence.",
].join(" ");

const COI_VERIFICATION_PROMPT = [
  "Audit the proposed extraction against every page of the attached original PDF and return a corrected final extraction.",
  "Remove every value not directly supported by the document, including fabricated policies, insurers, dates, checked options, and values copied into blank cells.",
  "Restore any readable carrier-letter mapping, policy row, date, actual limit, full party address, and distinct coverage omitted from the proposal.",
  "A signature date is not a certificate issue date unless the form labels it as the issue date.",
  "Blank rows are not policies and blank limit cells are not uncertain values.",
  "For schedule or endorsement policies that refer back to certificate limits, preserve the distinct policy and add a concise uncertainty if exact limit allocation is not directly established.",
  "If any material source conflict or unreadable association remains, describe it specifically in uncertainFields so the result cannot auto-persist.",
  "Do not invent uncertainty for clearly printed fields.",
].join(" ");

export function markIncompleteCoiExtraction(extraction: CoiExtraction): CoiExtraction {
  if (extraction.documentType !== "coi") return extraction;
  const issues = [...extraction.uncertainFields];
  if (!extraction.insuredLegalName) issues.push("Insured legal name is missing or unreadable.");
  if (!extraction.policies.length) issues.push("No readable insurance policies were extracted.");
  extraction.policies.forEach((item, index) => {
    const label = item.coverage ?? item.policyNumber ?? `Policy ${index + 1}`;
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
  });
  return {
    ...extraction,
    uncertainFields: [...new Set(issues)].slice(0, 30),
  };
}

export function requireMultiPageCoiReview(
  extraction: CoiExtraction,
  pages: number,
): CoiExtraction {
  if (pages <= 1) return extraction;
  const reason =
    "source.pages: Multi-page COIs require review for endorsements, duplicate forms, and additional coverages.";
  return {
    ...extraction,
    uncertainFields: extraction.uncertainFields.includes(reason)
      ? extraction.uncertainFields
      : [...extraction.uncertainFields, reason].slice(0, 30),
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
    return {
      extraction: markIncompleteCoiExtraction(
        CoiExtractionSchema.parse(JSON.parse(response.output_text)),
      ),
      ai,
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

export async function extractCoi(bytes: Buffer): Promise<CoiExtractionResponse> {
  // Validate server-only pricing configuration before any external request.
  const settings = coiExtractionCostSettings();
  if (bytes.byteLength > MAX_BYTES) throw new Error("COI PDF exceeds the 15 MiB extraction limit.");
  const pages = pageCount(bytes);
  if (pages > MAX_PAGES) throw new Error("COI PDF exceeds the 25 page extraction limit.");
  const { openai } = await import("@workspace/integrations-openai-ai-server");
  const requestFormat = {
    verbosity: "low" as const,
    format: {
      type: "json_schema" as const,
      name: "coi_extraction",
      strict: true,
      schema: z.toJSONSchema(CoiExtractionSchema),
    },
  };
  const response = await openai.responses.create({
    model: MODEL, store: false, max_output_tokens: 5000,
    reasoning: { effort: "low" },
    input: [{ role: "user", content: [
      { type: "input_text", text: COI_EXTRACTION_PROMPT },
      { type: "input_file", filename: "source.pdf", file_data: `data:application/pdf;base64,${bytes.toString("base64")}` },
    ] }],
    text: requestFormat,
  } as never);
  const initial = parseCoiProviderResponse(response, settings);
  try {
    const verification = await openai.responses.create({
      model: MODEL, store: false, max_output_tokens: 5000,
      reasoning: { effort: "low" },
      input: [{ role: "user", content: [
        {
          type: "input_text",
          text: `${COI_VERIFICATION_PROMPT}\n\nProposed extraction:\n${JSON.stringify(initial.extraction)}`,
        },
        { type: "input_file", filename: "source.pdf", file_data: `data:application/pdf;base64,${bytes.toString("base64")}` },
      ] }],
      text: requestFormat,
    } as never);
    const corrected = parseCoiProviderResponse(verification, settings);
    return {
      extraction: requireMultiPageCoiReview(corrected.extraction, pages),
      ai: combineAiMetadata(initial.ai, corrected.ai),
    };
  } catch (error) {
    if (error instanceof CoiExtractionError) {
      throw new CoiExtractionError(
        error.message,
        error.retryable,
        error.sourceFileId,
        error.ai ? combineAiMetadata(initial.ai, error.ai) : initial.ai,
      );
    }
    throw new CoiExtractionError(
      "COI extraction verification request failed.",
      true,
      undefined,
      initial.ai,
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
    idempotencyKey: `${source.id}:${source.sha256}:${COI_EXTRACTION_SCHEMA_VERSION}`,
    relatedRecordType: "delivery_source_file", relatedRecordId: source.id,
    payload: { sourceFileId: source.id, expectedSha256: source.sha256, expectedGeneration: source.storageGeneration, schemaVersion: COI_EXTRACTION_SCHEMA_VERSION },
    maxAttempts: 3,
  }, executor);
}

export async function deliveryCandidates(deliveryId: string, executor: Pick<typeof db, "select"> = db): Promise<CoiExtractionCandidate[]> {
  const [scope] = await executor.select({
    requestId: deliveriesTable.recordsRequestId,
    originatingStageOneRequestId: recordsRequestsTable.originatingStageOneRequestId,
  }).from(deliveriesTable)
    .innerJoin(recordsRequestsTable, eq(recordsRequestsTable.id, deliveriesTable.recordsRequestId))
    .where(eq(deliveriesTable.id, deliveryId))
    .limit(1);
  if (!scope) return [];
  const eligibleRequestId = scope.originatingStageOneRequestId ?? scope.requestId;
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

async function review(job: ProcessingJob, sourceFileId: string, summary: string, extraction: CoiExtraction, candidates: CoiExtractionCandidate[]) {
  await createReviewItem({
    reviewType: COI_EXTRACTION_REVIEW_TYPE, idempotencyKey: `${sourceFileId}:${COI_EXTRACTION_SCHEMA_VERSION}`,
    processingJobId: job.id, relatedRecordType: "delivery_source_file", relatedRecordId: sourceFileId,
    summary, proposedData: { sourceFileId, extraction, candidates },
  });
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

export function remainingCoiDailyBudget(spentUsd: number, dailyCapUsd: number) {
  if (!Number.isFinite(spentUsd) || spentUsd < 0 ||
      !Number.isFinite(dailyCapUsd) || dailyCapUsd <= 0) {
    throw new CoiExtractionError("COI extraction spend accounting is invalid.", false);
  }
  return Math.max(0, dailyCapUsd - spentUsd);
}

async function extractWithinDailyCap(job: ProcessingJob, bytes: Buffer) {
  const settings = coiExtractionCostSettings();
  const client = await pool.connect();
  let payload: Record<string, unknown> = {
    ...job.payload,
    coiAiAccounting: {
      ...coiAiAccounting(job.payload),
      reservation: null,
    } satisfies CoiAiAccounting,
  };
  try {
    // This session lock serializes check/reserve/extract.  A running job's
    // reservation is included below, so another worker cannot spend the same
    // remaining budget during the small interval before job completion.
    await client.query("select pg_advisory_lock(818202513)");
    // A reservation from an expired/interrupted attempt is never carried into
    // a new attempt. Clear it before computing current live spend.
    await client.query(
      "update processing_jobs set payload = $1::jsonb where id = $2 and status = 'Running'",
      [JSON.stringify(payload), job.id],
    );
    const spent = await client.query<{ spent: string }>(`
      select (
        coalesce((
          select sum((attempt ->> 'estimatedCostUsd')::numeric)
          from processing_jobs as attempted_job
          cross join lateral jsonb_array_elements(
            coalesce(attempted_job.payload #> '{coiAiAccounting,attempts}', '[]'::jsonb)
          ) as attempt
          where attempted_job.job_type = $1
            and (attempt ->> 'recordedAt')::timestamptz >=
              date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
        ), 0) +
        coalesce((
          select sum((reserved_job.payload #>> '{coiAiAccounting,reservation,usd}')::numeric)
          from processing_jobs as reserved_job
          where reserved_job.job_type = $1
            and reserved_job.status = 'Running'
            and reserved_job.claim_expires_at > now()
            and (reserved_job.payload #>> '{coiAiAccounting,reservation,startedAt}')::timestamptz >=
              date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
        ), 0)
      )::text as spent
    `, [COI_EXTRACTION_JOB_TYPE]);
    const spentUsd = Number(spent.rows[0]?.spent ?? "0");
    if (!Number.isFinite(spentUsd)) {
      throw new CoiExtractionError("COI extraction spend accounting is invalid.", false);
    }
    const remainingUsd = remainingCoiDailyBudget(spentUsd, settings.dailyCapUsd);
    const maximumEstimatedCostUsd = maximumCoiExtractionEstimatedCost(settings);
    if (remainingUsd < maximumEstimatedCostUsd) return null;

    // Reserve a conservative upper estimate for both bounded model calls, then
    // replace it with actual usage before unlocking.
    payload = withCoiAiReservation(
      payload,
      job.attemptCount,
      maximumEstimatedCostUsd,
      new Date().toISOString(),
    );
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
    await client.query("select pg_advisory_unlock(818202513)").catch(() => undefined);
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
  let extracted: CoiExtractionResponse | null;
  try {
    extracted = await coiExtractionDependencies.reserveAndExtract(job, verified.bytes);
  } catch (error) {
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
  if (!extracted) {
    await createReviewItem({
      reviewType: COI_EXTRACTION_REVIEW_TYPE,
      idempotencyKey: `${sourceFileId}:${COI_EXTRACTION_SCHEMA_VERSION}`,
      processingJobId: job.id,
      relatedRecordType: "delivery_source_file",
      relatedRecordId: sourceFileId,
      summary: "COI extraction needs review: daily AI spending cap reached.",
      proposedData: { sourceFileId, reason: "daily-spending-cap" },
    });
    return { reviewRequired: true, reason: "daily-spending-cap" };
  }
  const { extraction, ai, aiAttempts = [] } = extracted;
  const aiResult = { ai, aiAttempts };
  if (extraction.documentType === "other") return { skipped: true, reason: "other", ...aiResult };
  const candidates = await deliveryCandidates(verified.sourceFile.deliveryId);
  if (!extraction.insuredLegalName || extraction.uncertainFields.length) {
    await review(job, sourceFileId, "COI extraction needs review: insured identity or fields are uncertain.", extraction, candidates);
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
    await review(job, sourceFileId, matches.length ? "COI extraction matches multiple returned businesses." : "COI extraction does not match a returned business.", extraction, candidates);
    return { reviewRequired: true, ...aiResult };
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
      sourceFileId,
      "COI extraction conflicts with confirmed insurance agency or producer information.",
      extraction,
      candidates,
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
    if (!namedInsureds.some((item) => normalize(item.named) === normalize(insuredName))) {
      await tx.insert(commercialRiskProfileInsuranceNamedInsuredsTable).values({ id: id("NIN"), insuranceInformationId: insuranceId, namedInsuredAsShown: insuredName });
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

export async function approveCoiExtractionReview(reviewId: string, returnedBusinessRecordId: string, notes: string | null | undefined) {
  return db.transaction(async (tx) => {
    const [item] = await tx.select().from(reviewItemsTable).where(eq(reviewItemsTable.id, reviewId)).for("update");
    if (!item) throw new CoiExtractionReviewError("Review item not found.", 404);
    if (item.reviewType !== COI_EXTRACTION_REVIEW_TYPE) throw new CoiExtractionReviewError("Review item is not a COI extraction review.");
    const proposal = CoiExtractionReviewProposalSchema.safeParse(item.proposedData);
    if (!proposal.success) throw new CoiExtractionReviewError("COI extraction proposal is invalid.");
    if (proposal.data.extraction.uncertainFields.length) {
      throw new CoiExtractionReviewError(
        "COI extraction has unresolved field uncertainty and cannot be approved unchanged. Reject it instead.",
      );
    }
    if (item.status === "Approved") {
      const [persisted] = await tx.select({ returnedBusinessRecordId: coiRecordsTable.returnedBusinessRecordId })
        .from(coiRecordsTable).where(eq(coiRecordsTable.sourceFileId, proposal.data.sourceFileId)).limit(1);
      if (persisted?.returnedBusinessRecordId === returnedBusinessRecordId) return item;
      throw new CoiExtractionReviewError("COI extraction was already approved for a different returned business.");
    }
    if (item.status !== "Open") throw new CoiExtractionReviewError("Review item is not open.");
    const verified = await coiExtractionDependencies.readSourceFile(proposal.data.sourceFileId);
    if (!verified) throw new CoiExtractionReviewError("COI source file not found.", 404);
    if (proposal.data.sourceFileId !== verified.sourceFile.id) throw new CoiExtractionReviewError("COI source identity changed.");
    const candidates = await deliveryCandidates(verified.sourceFile.deliveryId, tx);
    const selected = candidates.find((candidate) => candidate.returnedBusinessRecordId === returnedBusinessRecordId);
    if (!selected) throw new CoiExtractionReviewError("Selected returned business is not eligible for this delivery.");
    await persistCoiExtraction(proposal.data.sourceFileId, proposal.data.extraction, { recordId: selected.returnedBusinessRecordId, companyId: selected.companyId }, tx);
    const [updated] = await tx.update(reviewItemsTable).set({ status: "Approved", resolutionNotes: notes ?? null, resolvedAt: new Date() }).where(eq(reviewItemsTable.id, item.id)).returning();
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