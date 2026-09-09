import assert from "node:assert/strict";
import test from "node:test";
import {
  PolicyCoverage,
  updateCommercialRiskProfilePolicyLimitRecordPathLimitRecordIdRegExp,
  updateCommercialRiskProfilePolicyRecordPathPolicyRecordIdRegExp,
} from "@workspace/api-zod";
import {
  addRenderedPageBytes,
  COI_EXTRACTION_PROMPT,
  CoiExtractionError,
  CoiExtractionSchema,
  aggregateCoiAiAttempts,
  coiAiAccounting,
  coiExtractionAiMetadata,
  completeCoiCheckboxAdjudication,
  markIncompleteCoiExtraction,
  normalizePolicyRetentionTerms,
  parseCoiProviderResponse,
  parseCoiVerificationProviderResponse,
  reconcileCoiCheckboxAudits,
  validateCorrectedCoiExtraction,
  withCoiAiAttempt,
  withCoiAiReservation,
} from "./coi-extraction";

test("Risk Profile contracts accept Stage 2 permanent IDs and coverage labels", () => {
  const policyUuid = "POL-4F5EAD84-7B7C-4308-AF8E-24F193B7967E";
  const limitUuid = "LIMIT-AAE97FB1-F384-48D8-AD4E-2728158066CB";

  assert.match("POL-123456", updateCommercialRiskProfilePolicyRecordPathPolicyRecordIdRegExp);
  assert.match(policyUuid, updateCommercialRiskProfilePolicyRecordPathPolicyRecordIdRegExp);
  assert.doesNotMatch(
    "POL-4f5ead84-7b7c-4308-af8e-24f193b7967e",
    updateCommercialRiskProfilePolicyRecordPathPolicyRecordIdRegExp,
  );
  assert.match(
    "LIMIT-123456",
    updateCommercialRiskProfilePolicyLimitRecordPathLimitRecordIdRegExp,
  );
  assert.match(limitUuid, updateCommercialRiskProfilePolicyLimitRecordPathLimitRecordIdRegExp);
  assert.doesNotMatch(
    "LIMIT-not-a-permanent-id",
    updateCommercialRiskProfilePolicyLimitRecordPathLimitRecordIdRegExp,
  );

  const supportedCoverage = new Set<string>(Object.values(PolicyCoverage));
  for (const coverage of [
    "Commercial General Liability",
    "Automobile Liability",
    "Umbrella Liability",
    "Excess Liability",
    "Workers Compensation and Employers' Liability",
    "Crime",
    "Employment Practices Liability",
  ]) {
    assert.ok(supportedCoverage.has(coverage), `${coverage} must remain API-compatible`);
  }
});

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

test("retention stays a policy term instead of becoming a coverage limit", () => {
  const extraction = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "Umbrella Liability",
      carrier: "TEST CARRIER",
      carrierIdentifier: null,
      policyNumber: "TEST-UMBRELLA",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: "Umbrella Liability; Occurrence",
      limits: [
        {
          type: "Each occurrence",
          amount: 3_000_000,
          statedValue: null,
          currency: "USD",
          evidence: { page: 1, text: "EACH OCCURRENCE $3,000,000" },
        },
        {
          type: "RETENTION",
          amount: 0,
          statedValue: null,
          currency: "USD",
          evidence: { page: 1, text: "X RETENTION $0" },
        },
      ],
      evidence: [{ page: 1, text: "UMBRELLA LIAB X OCCUR" }],
    }],
  });
  const normalized = normalizePolicyRetentionTerms(extraction);
  assert.deepEqual(
    normalized.policies[0]!.limits.map((limit) => limit.type),
    ["Each occurrence"],
  );
  assert.match(normalized.policies[0]!.formBasis ?? "", /RETENTION \$0/i);
  assert.ok(
    normalized.policies[0]!.evidence.some((entry) =>
      entry.text === "X RETENTION $0"
    ),
  );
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
      { page: 2, text: "Excess Liability (follow form)" },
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

test("COI completeness accepts policy-scoped explicit checked-selection evidence", () => {
  const checkedSelections = markIncompleteCoiExtraction(CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "Automobile Liability",
      carrier: "TEST CARRIER",
      carrierIdentifier: null,
      policyNumber: "TEST-POLICY",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: "Scheduled Autos; Hired Autos Only; Non-Owned Autos Only",
      limits: [{
        type: "Combined Single Limit",
        amount: 1_000_000,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "COMBINED SINGLE LIMIT $ 1,000,000" },
      }],
      evidence: [{
        page: 1,
        text: "Visible checked selections: SCHEDULED AUTOS; HIRED AUTOS ONLY; NON-OWNED AUTOS ONLY.",
      }],
    }],
  }));
  assert.deepEqual(checkedSelections.uncertainFields, []);

  const markedCheckboxes = markIncompleteCoiExtraction(CoiExtractionSchema.parse({
    ...checkedSelections,
    policies: [{
      ...checkedSelections.policies[0]!,
      evidence: [{
        page: 1,
        text: "Marked checkbox: SCHEDULED AUTOS; marked checkbox: HIRED AUTOS ONLY; marked checkbox: NON-OWNED AUTOS ONLY.",
      }],
    }],
  }));
  assert.deepEqual(markedCheckboxes.uncertainFields, []);

  const visiblyAlignedCheckboxes = markIncompleteCoiExtraction(CoiExtractionSchema.parse({
    ...checkedSelections,
    policies: [{
      ...checkedSelections.policies[0]!,
      evidence: [{
        page: 1,
        text: "Visible X marks: SCHEDULED AUTOS, HIRED AUTOS ONLY, and NON-OWNED AUTOS ONLY; ANY AUTO and OWNED AUTOS ONLY are unmarked.",
      }],
    }],
  }));
  assert.deepEqual(visiblyAlignedCheckboxes.uncertainFields, []);

  const unsupportedAnyAuto = markIncompleteCoiExtraction(CoiExtractionSchema.parse({
    ...visiblyAlignedCheckboxes,
    policies: [{
      ...visiblyAlignedCheckboxes.policies[0]!,
      formBasis: `${visiblyAlignedCheckboxes.policies[0]!.formBasis}; Any Auto`,
    }],
  }));
  assert.match(unsupportedAnyAuto.uncertainFields.join(" "), /Any Auto form basis lacks exact marked-box/i);

  const sharedLimits = markIncompleteCoiExtraction(CoiExtractionSchema.parse({
    ...checkedSelections,
    policies: [{
      ...checkedSelections.policies[0]!,
      policyNumber: "AUTO-1; AUTO-2",
    }],
  }));
  assert.match(sharedLimits.uncertainFields.join(" "), /multiple policy numbers share one limits block/i);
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
    },
  );
  assert.deepEqual(ai, {
    provider: "openai",
    model: "gpt-5.6-sol",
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
      { inputUsdPerMillionTokens: 0.25, outputUsdPerMillionTokens: 2 },
    ),
    /usage is invalid/i,
  );
});

test("provider parsing separates total-coverage commentary from policy fields", () => {
  const parsed = parseCoiProviderResponse({
    status: "completed",
    output_text: JSON.stringify({
      ...base,
      policies: [{
        coverage: "Excess Liability",
        carrier: "TEST CARRIER",
        carrierIdentifier: null,
        policyNumber: "EX-12345 (total $5M w/Umb)",
        effectiveDate: "2026-01-01",
        expirationDate: "2027-01-01",
        formBasis: "Follow form; policy annotation: total $5M w/Umb; total $5M with Umbrella",
        limits: [{
          type: "Each Occurrence",
          amount: 2_000_000,
          statedValue: null,
          currency: "USD",
          evidence: { page: 1, text: "Each Occurrence $2,000,000" },
        }],
        evidence: [{ page: 1, text: "Excess Liability (follow form) | EX-12345 (total $5M w/Umb)" }],
      }],
    }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  });
  assert.equal(parsed.extraction.policies[0]!.policyNumber, "EX-12345");
  assert.equal(
    parsed.extraction.policies[0]!.formBasis,
    "Excess Liability (follow form)",
  );
  assert.deepEqual(parsed.extraction.uncertainFields, []);
});

test("provider parsing does not persist informational-purpose text as a holder", () => {
  const parsed = parseCoiProviderResponse({
    status: "completed",
    output_text: JSON.stringify({
      ...base,
      certificateHolder: "FOR INFORMATIONAL PURPOSES ONLY",
    }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  });
  assert.equal(parsed.extraction.certificateHolder, null);
});

test("standalone Excess follow-form basis preserves the exact printed phrase", () => {
  const parsed = parseCoiProviderResponse({
    status: "completed",
    output_text: JSON.stringify({
      ...base,
      policies: [{
        coverage: "Excess Liability",
        carrier: "TEST CARRIER",
        carrierIdentifier: "12345",
        policyNumber: "EX-123",
        effectiveDate: "2026-01-01",
        expirationDate: "2027-01-01",
        formBasis: "Follow form",
        limits: [{
          type: "Each Occurrence",
          amount: 2_000_000,
          statedValue: null,
          currency: "USD",
          evidence: {
            page: 1,
            text: "Excess Liability / Each $2,000,000",
          },
        }],
        evidence: [{
          page: 1,
          text: "Excess Liability (follow form)",
        }],
      }],
    }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  });
  assert.equal(
    parsed.extraction.policies[0]?.formBasis,
    "Excess Liability (follow form)",
  );
});

test("structured checkbox audit cross-checks selected and unmarked form basis", () => {
  const extraction = {
    ...base,
    policies: [{
      coverage: "Automobile Liability",
      carrier: "TEST CARRIER",
      carrierIdentifier: null,
      policyNumber: "AUTO-123",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: "Scheduled Autos; Hired Autos Only; Non-Owned Autos Only",
      limits: [{
        type: "Combined Single Limit",
        amount: 1_000_000,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "COMBINED SINGLE LIMIT $1,000,000" },
      }],
      evidence: [{ page: 1, text: "AUTOMOBILE LIABILITY AUTO-123" }],
    }],
  };
  const checkboxAudit = [
    ["Any Auto", "unmarked"],
    ["Owned Auto", "unmarked"],
    ["Scheduled Auto", "checked"],
    ["Hired Auto", "checked"],
    ["Non-Owned Auto", "checked"],
    ["Additional Insured", "unmarked"],
    ["Waiver of Subrogation", "unmarked"],
  ].map(([selection, state]) => ({
    policyIndex: 0,
    selection,
    state,
    evidence: { page: 1, text: `${selection}: ${state === "checked" ? "X checked" : state}` },
  }));
  const providerResponse = (formBasis: string) => ({
    status: "completed",
    output_text: JSON.stringify({
      extraction: {
        ...extraction,
        policies: [{ ...extraction.policies[0]!, formBasis }],
      },
      checkboxAudit,
    }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  });
  const verified = parseCoiVerificationProviderResponse(
    providerResponse(extraction.policies[0]!.formBasis),
  );
  assert.deepEqual(verified.extraction.uncertainFields, []);
  assert.equal(verified.checkboxAudit?.length, checkboxAudit.length);
  const explicitlyAlignedAudit = checkboxAudit.map((item) => (
    item.state === "checked"
      ? {
          ...item,
          evidence: {
            page: 1,
            text: `Visible X aligned with ${item.selection}.`,
          },
        }
      : item
  ));
  assert.deepEqual(
    parseCoiVerificationProviderResponse({
      ...providerResponse(extraction.policies[0]!.formBasis),
      output_text: JSON.stringify({
        extraction,
        checkboxAudit: explicitlyAlignedAudit,
      }),
    }).extraction.uncertainFields,
    [],
  );
  const xIsVisiblyAlignedAudit = checkboxAudit.map((item) => (
    item.state === "checked"
      ? {
          ...item,
          evidence: {
            page: 1,
            text: `X is visibly aligned with ${item.selection}.`,
          },
        }
      : item
  ));
  const xIsVisiblyAligned = parseCoiVerificationProviderResponse({
    ...providerResponse(extraction.policies[0]!.formBasis),
    output_text: JSON.stringify({
      extraction,
      checkboxAudit: xIsVisiblyAlignedAudit,
    }),
  });
  assert.deepEqual(xIsVisiblyAligned.extraction.uncertainFields, []);
  const labelFirstAlignedAudit = checkboxAudit.map((item) => (
    item.state === "checked"
      ? {
          ...item,
          evidence: {
            page: 1,
            text: `${item.selection} has a visibly aligned X mark.`,
          },
        }
      : item
  ));
  assert.deepEqual(
    parseCoiVerificationProviderResponse({
      ...providerResponse(extraction.policies[0]!.formBasis),
      output_text: JSON.stringify({
        extraction,
        checkboxAudit: labelFirstAlignedAudit,
      }),
    }).extraction.uncertainFields,
    [],
  );
  const disagreeingAudit = xIsVisiblyAligned.checkboxAudit!.map((item) => (
    item.selection === "Owned Auto"
      ? {
          ...item,
          state: "checked" as const,
          evidence: {
            page: 1,
            text: "X is visibly aligned with Owned Auto.",
          },
        }
      : item
  ));
  assert.match(
    reconcileCoiCheckboxAudits(
      xIsVisiblyAligned.extraction,
      xIsVisiblyAligned.checkboxAudit!,
      disagreeingAudit,
    ).uncertainFields.join(" "),
    /independent checkbox audits disagree for Owned Auto/i,
  );
  const negativeEquivalentAudit = xIsVisiblyAligned.checkboxAudit!.map((item) => (
    item.selection === "Owned Auto"
      ? {
          ...item,
          state: "not-present" as const,
          evidence: {
            page: 1,
            text: "OWNED AUTOS ONLY option is not present.",
          },
        }
      : item
  ));
  assert.doesNotMatch(
    reconcileCoiCheckboxAudits(
      xIsVisiblyAligned.extraction,
      xIsVisiblyAligned.checkboxAudit!,
      negativeEquivalentAudit,
    ).uncertainFields.join(" "),
    /independent checkbox audits disagree for Owned Auto/i,
  );
  const omittedOwnedAudit = xIsVisiblyAligned.checkboxAudit!.filter(
    (item) => item.selection !== "Owned Auto",
  );
  assert.equal(
    completeCoiCheckboxAdjudication(
      xIsVisiblyAligned.checkboxAudit!,
      omittedOwnedAudit,
    ).find((item) => item.selection === "Owned Auto")?.state,
    "unmarked",
  );
  const unsupportedNegativeEvidence = xIsVisiblyAligned.checkboxAudit!.map(
    (item) => (
      item.selection === "Owned Auto"
        ? {
            ...item,
            evidence: { page: 1, text: "Owned Auto option." },
          }
        : item
    ),
  );
  assert.equal(
    completeCoiCheckboxAdjudication(
      unsupportedNegativeEvidence,
      omittedOwnedAudit,
    ).some((item) => item.selection === "Owned Auto"),
    false,
  );
  const ambiguousNegativeEvidence = xIsVisiblyAligned.checkboxAudit!.map(
    (item) => (
      item.selection === "Owned Auto"
        ? {
            ...item,
            evidence: {
              page: 1,
              text: "Owned Auto checkbox alignment is unclear.",
            },
          }
        : item
    ),
  );
  assert.equal(
    completeCoiCheckboxAdjudication(
      ambiguousNegativeEvidence,
      omittedOwnedAudit,
    ).some((item) => item.selection === "Owned Auto"),
    false,
  );
  assert.match(
    parseCoiVerificationProviderResponse(
      providerResponse(`${extraction.policies[0]!.formBasis}; Any Auto`),
    ).extraction.uncertainFields.join(" "),
    /Any Auto form basis lacks exact marked-box/i,
  );
  const cleaned = parseCoiVerificationProviderResponse(
    providerResponse(`${extraction.policies[0]!.formBasis}; Any Auto blank`),
  ).extraction;
  assert.equal(cleaned.policies[0]!.formBasis, extraction.policies[0]!.formBasis);
  assert.deepEqual(cleaned.uncertainFields, []);

  const unsafePrintedAudit = checkboxAudit.map((item) => (
    item.selection === "Any Auto"
      ? { ...item, state: "printed-applicable", evidence: { page: 1, text: "ANY AUTO printed on the form" } }
      : item
  ));
  assert.match(
    parseCoiVerificationProviderResponse({
      status: "completed",
      output_text: JSON.stringify({
        extraction: {
          ...extraction,
          policies: [{
            ...extraction.policies[0]!,
            formBasis: `${extraction.policies[0]!.formBasis}; Any Auto`,
          }],
        },
        checkboxAudit: unsafePrintedAudit,
      }),
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    }).extraction.uncertainFields.join(" "),
    /printed wording cannot establish Any Auto/i,
  );

  const checkedAnyAutoResponse = (evidenceText: string) => ({
    status: "completed",
    output_text: JSON.stringify({
      extraction: {
        ...extraction,
        policies: [{
          ...extraction.policies[0]!,
          formBasis: `${extraction.policies[0]!.formBasis}; Any Auto`,
        }],
      },
      checkboxAudit: checkboxAudit.map((item) => (
        item.selection === "Any Auto"
          ? { ...item, state: "checked", evidence: { page: 1, text: evidenceText } }
          : item
      )),
    }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  });
  assert.match(
    parseCoiVerificationProviderResponse(
      checkedAnyAutoResponse("ANY AUTO; X OWNED AUTOS"),
    ).extraction.uncertainFields.join(" "),
    /checked Any Auto lacks a tightly aligned visible mark/i,
  );
  assert.match(
    parseCoiVerificationProviderResponse(
      checkedAnyAutoResponse("ANY AUTO: no X visible"),
    ).extraction.uncertainFields.join(" "),
    /checked Any Auto lacks a tightly aligned visible mark/i,
  );
  assert.match(
    parseCoiVerificationProviderResponse(
      checkedAnyAutoResponse("ANY AUTO column visibly shows Y"),
    ).extraction.uncertainFields.join(" "),
    /checked Any Auto lacks a tightly aligned visible mark/i,
  );
  const checkedAdditionalInsuredResponse = (evidenceText: string) => ({
    status: "completed",
    output_text: JSON.stringify({
      extraction: {
        ...extraction,
        policies: [{
          ...extraction.policies[0]!,
          formBasis: `${extraction.policies[0]!.formBasis}; Additional Insured`,
        }],
      },
      checkboxAudit: checkboxAudit.map((item) => (
        item.selection === "Additional Insured"
          ? { ...item, state: "checked", evidence: { page: 1, text: evidenceText } }
          : item
      )),
    }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  });
  assert.doesNotMatch(
    parseCoiVerificationProviderResponse(
      checkedAdditionalInsuredResponse(
        "Commercial General Liability row: ADDL INSD column visibly shows Y.",
      ),
    ).extraction.uncertainFields.join(" "),
    /checked Additional Insured lacks a tightly aligned visible mark/i,
  );
  assert.doesNotMatch(
    parseCoiVerificationProviderResponse(
      checkedAdditionalInsuredResponse(
        "General Liability — printed Y in the ADDL INSD column.",
      ),
    ).extraction.uncertainFields.join(" "),
    /checked Additional Insured lacks a tightly aligned visible mark/i,
  );
  assert.match(
    parseCoiVerificationProviderResponse(
      checkedAdditionalInsuredResponse(
        "ADDL INSD label; neighboring SUBR WVD column visibly shows Y.",
      ),
    ).extraction.uncertainFields.join(" "),
    /checked Additional Insured lacks a tightly aligned visible mark/i,
  );

  const ownedFromNonOwned = {
    ...checkedAnyAutoResponse("ANY AUTO: unmarked"),
    output_text: JSON.stringify({
      extraction: {
        ...extraction,
        policies: [{
          ...extraction.policies[0]!,
          formBasis: `${extraction.policies[0]!.formBasis}; Owned Auto`,
        }],
      },
      checkboxAudit: checkboxAudit.map((item) => (
        item.selection === "Owned Auto"
          ? {
              ...item,
              state: "checked",
              evidence: { page: 1, text: "NON-OWNED AUTOS ONLY X" },
            }
          : item
      )),
    }),
  };
  assert.match(
    parseCoiVerificationProviderResponse(ownedFromNonOwned)
      .extraction.uncertainFields.join(" "),
    /(?:does not identify|lacks a tightly aligned visible mark).*Owned Auto|Owned Auto.*(?:does not identify|lacks a tightly aligned visible mark)/i,
  );

  const deniedPrintedExcess = {
    ...base,
    policies: [{
      coverage: "Excess Liability",
      carrier: "TEST CARRIER",
      carrierIdentifier: null,
      policyNumber: "EXCESS-1",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: "Excess Liability; Follow form",
      limits: [{
        type: "Each Occurrence",
        amount: 5_000_000,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "EACH OCCURRENCE $5,000,000" },
      }],
      evidence: [{ page: 1, text: "Excess Liability (follow form)" }],
    }],
  };
  const excessAudit = [
    ["Umbrella", "not-present", "UMBRELLA: not present"],
    ["Excess Liability", "printed-applicable", "Excess Liability (follow form) not provided"],
    ["Claims-Made", "not-present", "CLAIMS-MADE: not present"],
    ["Occurrence", "not-present", "OCCURRENCE: not present"],
    ["Follow Form", "printed-applicable", "Excess Liability (follow form)"],
    ["Additional Insured", "not-present", "ADDITIONAL INSURED: not present"],
    ["Waiver of Subrogation", "not-present", "WAIVER OF SUBROGATION: not present"],
  ].map(([selection, state, text]) => ({
    policyIndex: 0,
    selection,
    state,
    evidence: { page: 1, text },
  }));
  assert.match(
    parseCoiVerificationProviderResponse({
      status: "completed",
      output_text: JSON.stringify({
        extraction: deniedPrintedExcess,
        checkboxAudit: excessAudit,
      }),
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    }).extraction.uncertainFields.join(" "),
    /printed wording cannot establish Excess Liability/i,
  );
});

test("rendered page budget rejects the page that crosses 50 MiB", () => {
  const underLimit = addRenderedPageBytes(49 * 1024 * 1024, 1024 * 1024);
  assert.equal(underLimit, 50 * 1024 * 1024);
  assert.throws(
    () => addRenderedPageBytes(underLimit, 1),
    /50 MiB extraction limit/i,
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

test("corrected approval accepts exact ACORD Y and normalizes retention and follow form", () => {
  const original = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "Excess Liability",
      carrier: "TEST CARRIER",
      carrierIdentifier: null,
      policyNumber: "TEST-EXCESS",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: "Follow form; Additional Insured",
      limits: [
        {
          type: "Each occurrence",
          amount: 1_000_000,
          statedValue: null,
          currency: "USD",
          evidence: { page: 1, text: "Each occurrence $1,000,000" },
        },
        {
          type: "Retention",
          amount: 0,
          statedValue: null,
          currency: "USD",
          evidence: { page: 1, text: "Retention $0" },
        },
      ],
      evidence: [
        { page: 1, text: "Excess Liability (follow form)" },
        { page: 1, text: "ADDL INSD column visibly shows Y" },
      ],
    }],
    uncertainFields: ["TEST business match must be reviewed"],
  });
  const validated = validateCorrectedCoiExtraction(
    original,
    { ...original, uncertainFields: [] },
    original.uncertainFields,
  );
  assert.equal(
    validated.policies[0]!.formBasis,
    "Excess Liability (follow form); Additional Insured; Retention $0",
  );
  assert.deepEqual(
    validated.policies[0]!.limits.map((limit) => limit.type),
    ["Each occurrence"],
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
