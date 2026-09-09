import assert from "node:assert/strict";
import test from "node:test";
import {
  COI_EXTRACTION_PROMPT,
  CoiExtractionError,
  CoiExtractionSchema,
  aggregateCoiAiAttempts,
  coiAiAccounting,
  coiExtractionAiMetadata,
  markIncompleteCoiExtraction,
  maximumCoiExtractionEstimatedCost,
  parseCoiProviderResponse,
  remainingCoiDailyBudget,
  validateCorrectedCoiExtraction,
  withCoiAiAttempt,
  withCoiAiReservation,
} from "./coi-extraction";

const base = {
  documentType: "coi" as const,
  insuredLegalName: "TEST INSURED",
  insuredDbas: [],
  insuredAddress: null,
  certificateHolder: "TEST HOLDER (not the insured)",
  agencyName: null,
  agencyAddress: null,
  producerName: null,
  issueDate: null,
  insurers: [],
  policies: [],
  uncertainFields: [],
  evidence: [{ page: 1, text: "INSURED: TEST INSURED" }],
};

test("COI schema keeps holder separate and allows explicitly missing fields", () => {
  const result = CoiExtractionSchema.parse(base);
  assert.equal(result.insuredLegalName, "TEST INSURED");
  assert.equal(result.certificateHolder, "TEST HOLDER (not the insured)");
  assert.equal(result.issueDate, null);
  assert.equal(result.insuredAddress, null);
});

test("COI schema rejects malformed years before persistence", () => {
  assert.equal(
    CoiExtractionSchema.safeParse({ ...base, issueDate: "0820-12-08" }).success,
    false,
  );
});

test("COI completeness flags fields that persistence would otherwise skip", () => {
  const extraction = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "TEST COVERAGE",
      carrier: null,
      carrierIdentifier: null,
      policyNumber: "TEST-POLICY",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: null,
      limits: [],
      evidence: [{ page: 1, text: "TEST COVERAGE" }],
    }],
  });
  const completed = markIncompleteCoiExtraction(extraction);
  assert.match(completed.uncertainFields.join(" "), /carrier mapping/i);
  assert.match(completed.uncertainFields.join(" "), /coverage limits/i);
});

test("COI completeness blocks a merged multi-coverage policy row", () => {
  const extraction = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "Commercial General Liability; Automobile Liability; Workers Compensation",
      carrier: "TEST CARRIER",
      carrierIdentifier: null,
      policyNumber: "TEST-PACKAGE",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: null,
      limits: [{
        type: "Each occurrence",
        amount: 1,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "Each occurrence 1" },
      }],
      evidence: [{ page: 1, text: "TEST PACKAGE" }],
    }],
  });
  assert.match(
    markIncompleteCoiExtraction(extraction).uncertainFields.join(" "),
    /multiple coverage rows were incorrectly merged/i,
  );
});

test("COI completeness blocks unsupported checkbox-based form selections", () => {
  const extraction = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "Automobile Liability",
      carrier: "TEST CARRIER",
      carrierIdentifier: null,
      policyNumber: "TEST-AUTO",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: [
        "Any Auto",
        "Owned Autos",
        "Scheduled Autos",
        "Hired Autos Only",
        "Non-Owned Autos Only",
        "Claims-Made",
        "Occurrence",
        "Umbrella Liability",
        "Excess Liability",
        "aggregate applies per Policy",
        "aggregate applies per Project",
        "aggregate applies per Location",
        "Per Statute",
        "Other",
        "Follow Form",
        "Additional Insured",
        "Waiver of Subrogation",
      ].join("; "),
      limits: [{
        type: "Combined single limit",
        amount: 1,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "Combined single limit 1" },
      }],
      evidence: [{ page: 1, text: "AUTOMOBILE LIABILITY" }],
    }],
  });
  const issues = markIncompleteCoiExtraction(extraction).uncertainFields.join(" ");
  for (const selection of [
    "Any Auto", "Owned Auto", "Scheduled Auto", "Hired Auto", "Non-Owned Auto",
    "Claims-Made", "Occurrence", "Umbrella", "Excess Liability",
    "Policy Aggregate", "Project Aggregate", "Location Aggregate",
    "Per Statute", "Other", "Follow Form", "Additional Insured",
    "Waiver of Subrogation",
  ]) {
    assert.match(issues, new RegExp(`${selection} form basis lacks exact marked-box`, "i"));
  }
});

test("COI completeness accepts aligned marks and explicit endorsement evidence", () => {
  const policy = {
    coverage: "TEST COVERAGE",
    carrier: "TEST CARRIER",
    carrierIdentifier: null,
    policyNumber: "TEST-POLICY",
    effectiveDate: "2026-01-01",
    expirationDate: "2027-01-01",
    formBasis: [
      "Any Auto", "Owned Autos", "Scheduled Autos", "Hired Autos Only",
      "Non-Owned Autos Only", "Claims-Made", "Occurrence", "Umbrella Liability",
      "Excess Liability", "aggregate applies per Policy",
      "aggregate applies per Project", "aggregate applies per Location",
      "Per Statute", "Other", "Follow Form", "Additional Insured",
      "Waiver of Subrogation",
    ].join("; "),
    limits: [{
      type: "Each occurrence",
      amount: 1,
      statedValue: null,
      currency: "USD",
      evidence: { page: 1, text: "Each occurrence 1" },
    }],
    evidence: [
      { page: 1, text: "☒ ANY AUTO" },
      { page: 1, text: "OWNED AUTOS X" },
      { page: 1, text: "✓ SCHEDULED AUTOS" },
      { page: 1, text: "HIRED AUTOS ONLY ✔" },
      { page: 1, text: "X NON-OWNED AUTOS ONLY" },
      { page: 1, text: "CLAIMS-MADE ☒" },
      { page: 1, text: "OCCUR X" },
      { page: 1, text: "UMBRELLA LIAB X" },
      { page: 1, text: "X EXCESS LIAB" },
      { page: 1, text: "POLICY X" },
      { page: 1, text: "X PROJ" },
      { page: 1, text: "LOC X" },
      { page: 1, text: "X PER STATUTE" },
      { page: 1, text: "OTHER X" },
      { page: 2, text: "Excess coverage follows form as provided by endorsement." },
      { page: 2, text: "Additional Insured is included as required by contract pursuant to endorsement." },
      { page: 2, text: "Waiver of Subrogation is included as required by contract pursuant to endorsement." },
    ],
  };
  const extraction = CoiExtractionSchema.parse({
    ...base,
    policies: [policy],
  });
  assert.doesNotMatch(
    markIncompleteCoiExtraction(extraction).uncertainFields.join(" "),
    /form basis lacks exact marked-box/i,
  );
});

test("COI completeness rejects negated endorsement evidence", () => {
  const extraction = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "TEST COVERAGE",
      carrier: "TEST CARRIER",
      carrierIdentifier: null,
      policyNumber: "TEST-POLICY",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: "Follow Form; Additional Insured; Waiver of Subrogation",
      limits: [{
        type: "Each occurrence",
        amount: 1,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "Each occurrence 1" },
      }],
      evidence: [
        { page: 2, text: "Coverage follows form but is not provided." },
        { page: 2, text: "Additional Insured is not included by endorsement." },
        { page: 2, text: "Waiver of Subrogation is excluded by endorsement." },
      ],
    }],
  });
  const issues = markIncompleteCoiExtraction(extraction).uncertainFields.join(" ");
  assert.match(issues, /Follow Form form basis lacks exact marked-box/i);
  assert.match(issues, /Additional Insured form basis lacks exact marked-box/i);
  assert.match(issues, /Waiver of Subrogation form basis lacks exact marked-box/i);
});

test("multi-page COIs require page-specific evidence instead of blanket uncertainty", () => {
  assert.match(COI_EXTRACTION_PROMPT, /inspect every page in order/i);
  assert.doesNotMatch(COI_EXTRACTION_PROMPT, /multi-page COIs require review/i);
});

test("COI schema rejects guessed/structurally-invalid limit values", () => {
  const withBoth = {
    ...base,
    policies: [{
      coverage: "TEST COVERAGE", carrier: "TEST CARRIER", carrierIdentifier: null,
      policyNumber: null, effectiveDate: null, expirationDate: null, formBasis: null,
      evidence: [{ page: 1, text: "coverage row" }],
      limits: [{ type: "Each occurrence", amount: 10, statedValue: "10", currency: "USD", evidence: { page: 1, text: "limit" } }],
    }],
  };
  assert.equal(CoiExtractionSchema.safeParse(withBoth).success, false);
  const numericWithoutCurrency = {
    ...base,
    policies: [{
      ...withBoth.policies[0]!,
      limits: [{ type: "Each occurrence", amount: 10, statedValue: null, currency: null, evidence: { page: 1, text: "limit" } }],
    }],
  };
  assert.equal(CoiExtractionSchema.safeParse(numericWithoutCurrency).success, false);
});

test("COI usage metadata uses explicit estimated input/output pricing", () => {
  const ai = coiExtractionAiMetadata(
    { inputTokens: 2_000_000, outputTokens: 500_000, totalTokens: 2_500_000 },
    {
      inputUsdPerMillionTokens: 0.25,
      outputUsdPerMillionTokens: 2,
      dailyCapUsd: 5,
    },
  );
  assert.deepEqual(ai, {
    provider: "openai",
    model: "gpt-5-mini",
    inputTokens: 2_000_000,
    outputTokens: 500_000,
    totalTokens: 2_500_000,
    estimatedCostUsd: 1.5,
    pricingEstimate: {
      inputUsdPerMillionTokens: 0.25,
      outputUsdPerMillionTokens: 2,
      estimated: true,
    },
  });
});

test("COI usage metadata rejects malformed response token counts", () => {
  assert.throws(
    () => coiExtractionAiMetadata(
      { inputTokens: 2, outputTokens: 3, totalTokens: 4 },
      { inputUsdPerMillionTokens: 0.25, outputUsdPerMillionTokens: 2, dailyCapUsd: 5 },
    ),
    /usage is invalid/i,
  );
});

test("COI prompt requires policy-specific uncertainty for omitted limits", () => {
  assert.match(COI_EXTRACTION_PROMPT, /policy-specific uncertainFields entry/i);
  assert.match(COI_EXTRACTION_PROMPT, /blank bodily-injury or property-damage cells/i);
});

test("corrected approval requires explicit resolution and remains complete", () => {
  const original = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "TEST COVERAGE",
      carrier: null,
      carrierIdentifier: null,
      policyNumber: "TEST-POLICY",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: null,
      limits: [{
        type: "Each occurrence",
        amount: 1,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "Each occurrence 1" },
      }],
      evidence: [{ page: 1, text: "TEST COVERAGE" }],
    }],
    uncertainFields: ["TEST carrier must be corrected"],
  });
  const corrected = CoiExtractionSchema.parse({
    ...original,
    policies: [{ ...original.policies[0]!, carrier: "TEST CARRIER" }],
    uncertainFields: [],
  });
  assert.throws(
    () => validateCorrectedCoiExtraction(original, corrected, []),
    /explicitly reviewed/i,
  );
  assert.equal(
    validateCorrectedCoiExtraction(
      original,
      corrected,
      original.uncertainFields,
    ).policies[0]!.carrier,
    "TEST CARRIER",
  );
});

test("corrected approval cannot clear completeness errors without correcting them", () => {
  const original = CoiExtractionSchema.parse({
    ...base,
    uncertainFields: ["TEST policies must be corrected"],
  });
  assert.throws(
    () => validateCorrectedCoiExtraction(
      original,
      { ...original, uncertainFields: [] },
      original.uncertainFields,
    ),
    /still has unresolved material uncertainty/i,
  );
});

test("truncated provider response is retryable and retains usage", () => {
  assert.throws(
    () => parseCoiProviderResponse({
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      output_text: "",
      usage: { input_tokens: 100, output_tokens: 5000, total_tokens: 5100 },
    }, {
      inputUsdPerMillionTokens: 0.25,
      outputUsdPerMillionTokens: 2,
      dailyCapUsd: 5,
    }),
    (error) => {
      assert.ok(error instanceof CoiExtractionError);
      assert.equal(error.retryable, true);
      assert.match(error.message, /truncated at 5000 output-token limit/i);
      assert.equal(error.ai?.totalTokens, 5100);
      assert.equal(error.ai?.estimatedCostUsd, 0.010025);
      return true;
    },
  );
});

test("accounting includes failed usage in successful aggregate and clears reservation", () => {
  const pricing = {
    inputUsdPerMillionTokens: 0.25,
    outputUsdPerMillionTokens: 2,
    dailyCapUsd: 5,
  };
  const failed = coiExtractionAiMetadata(
    { inputTokens: 100, outputTokens: 5000 },
    pricing,
  );
  const succeeded = coiExtractionAiMetadata(
    { inputTokens: 200, outputTokens: 100 },
    pricing,
  );
  const original = { sourceFileId: "TEST-SOURCE", unrelated: "preserved" };
  const reserved = withCoiAiReservation(original, 1, 5, "2026-01-01T00:00:00.000Z");
  const afterFailure = withCoiAiAttempt(reserved, 1, "error", failed, "truncated");
  assert.equal(coiAiAccounting(afterFailure).reservation, null);
  const transportReserved = withCoiAiReservation(afterFailure, 2, 4.98, "2026-01-01T00:00:30.000Z");
  const afterTransportError = withCoiAiAttempt(transportReserved, 2, "error");
  assert.equal(coiAiAccounting(afterTransportError).reservation, null);
  assert.equal(coiAiAccounting(afterTransportError).actualCostUsd, failed.estimatedCostUsd);
  const retried = withCoiAiReservation(afterTransportError, 3, 4.98, "2026-01-01T00:01:00.000Z");
  assert.equal(coiAiAccounting(retried).reservation?.attempt, 3, "stale reservation is replaced");
  const completed = withCoiAiAttempt(retried, 3, "success", succeeded);
  const accounting = coiAiAccounting(completed);
  assert.equal(accounting.reservation, null);
  assert.equal(accounting.attempts.length, 2);
  assert.equal(completed.unrelated, "preserved");
  const aggregate = aggregateCoiAiAttempts(accounting.attempts, succeeded);
  assert.deepEqual(
    { input: aggregate.inputTokens, output: aggregate.outputTokens, total: aggregate.totalTokens },
    { input: 300, output: 5100, total: 5400 },
  );
  assert.equal(aggregate.estimatedCostUsd, failed.estimatedCostUsd + succeeded.estimatedCostUsd);
});

test("daily cap decision blocks calls at or above cap", () => {
  let modelCalls = 0;
  const callWhenAllowed = (spent: number) => {
    if (remainingCoiDailyBudget(spent, 5) > 0) modelCalls += 1;
  };
  callWhenAllowed(4.99);
  callWhenAllowed(5);
  callWhenAllowed(6);
  assert.equal(modelCalls, 1, "at/above-cap paths do not invoke the model");
});

test("two-pass extraction requires a conservative maximum reservation", () => {
  assert.equal(
    maximumCoiExtractionEstimatedCost({
      inputUsdPerMillionTokens: 0.25,
      outputUsdPerMillionTokens: 2,
      dailyCapUsd: 5,
    }),
    0.22,
  );
  assert.ok(
    remainingCoiDailyBudget(4.79, 5) <
      maximumCoiExtractionEstimatedCost({
        inputUsdPerMillionTokens: 0.25,
        outputUsdPerMillionTokens: 2,
        dailyCapUsd: 5,
      }),
  );
});