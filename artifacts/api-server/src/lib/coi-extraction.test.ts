import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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
  coiExtractionDependencies,
  completeCoiCheckboxAdjudication,
  extractCoi,
  markIncompleteCoiExtraction,
  matchCoiBusiness,
  normalizePolicyRetentionTerms,
  parseCoiProviderResponse,
  parseCoiVerificationProviderResponse,
  reconcileCoiCheckboxAudits,
  resolveCoiInsurerAssociations,
  storedCoiAuditIssues,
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

function soleInsurerProofFixture(options: {
  rosterNaic?: string | null;
  rosterStatus?: "complete" | "unreadable" | "unknown";
  includeRosterObservation?: boolean;
  policyState?: "blank" | "present" | "unreadable" | "unknown";
  includePolicyObservation?: boolean;
  policyCarrier?: string | null;
  policyCarrierIdentifier?: string | null;
  policyObservationPage?: number;
  policyEvidencePage?: number;
} = {}) {
  const policyState = options.policyState ?? "blank";
  const policyEvidenceText = `INSR LTR: ${policyState}`;
  const policyObservationPage = options.policyObservationPage ?? 1;
  const policyEvidencePage = options.policyEvidencePage ?? 1;
  return CoiExtractionSchema.parse({
    ...base,
    insurers: ["Sole Mutual"],
    insurerRoster: [{
      letter: "A",
      carrier: "Sole Mutual",
      naic: options.rosterNaic ?? "12345",
      evidence: { page: 1, text: "INSURER A: Sole Mutual" },
    }],
    ...(options.includeRosterObservation === false
      ? {}
      : {
          insurerRosterObservation: {
            status: options.rosterStatus ?? "complete",
            evidence: [{ page: 1, text: `Insurer roster observation: ${options.rosterStatus ?? "complete"}.` }],
          },
        }),
    policies: [{
      coverage: "Commercial General Liability",
      carrier: options.policyCarrier ?? null,
      carrierIdentifier: options.policyCarrierIdentifier ?? null,
      insurerLetter: null,
      ...(options.includePolicyObservation === false
        ? {}
        : {
            insurerLetterObservation: {
              state: policyState,
              evidence: { page: policyObservationPage, text: policyEvidenceText },
            },
          }),
      policyNumber: "GL-1",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: null,
      limits: [{
        type: "Each Occurrence",
        amount: 1,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "limit" },
      }],
      evidence: [{ page: policyEvidencePage, text: policyEvidenceText }],
    }],
  });
}

function mockedVisualProviderResponse(
  extraction: ReturnType<typeof soleInsurerProofFixture>,
) {
  return {
    status: "completed",
    output_text: JSON.stringify({
      certificates: [{
        id: "mocked-visual-certificate",
        pages: [1],
        extraction,
        method: "visual",
        issues: [],
      }],
      documentPages: [{
        page: 1,
        kind: "certificate",
        certificateId: "mocked-visual-certificate",
        evidence: "Mocked provider page inventory.",
      }],
      documentIssues: [],
    }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  };
}

test("sole-roster carrier inference preserves the observed blank insurer letter", () => {
  const raw = CoiExtractionSchema.parse({
    ...base,
    insurerRoster: [{
      letter: "B", carrier: "Non-A Mutual", naic: "12345",
      evidence: { page: 1, text: "INSURER B: Non-A Mutual" },
    }],
    insurerRosterObservation: {
      status: "complete",
      evidence: [{ page: 1, text: "Complete insurer roster: INSURER B: Non-A Mutual" }],
    },
    policies: [{
      coverage: "Commercial General Liability", carrier: null, carrierIdentifier: null,
      insurerLetter: null, policyNumber: "GL-1", effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01", formBasis: null, limits: [{
        type: "Each Occurrence", amount: 1, statedValue: null, currency: "USD",
        evidence: { page: 1, text: "limit" },
      }],
      insurerLetterObservation: {
        state: "blank",
        evidence: { page: 1, text: "INSR LTR: blank" },
      },
      evidence: [{ page: 1, text: "INSR LTR: blank" }],
    }],
    uncertainFields: ["Commercial General Liability: carrier mapping is missing or unreadable."],
  });
  const resolved = resolveCoiInsurerAssociations(raw);
  assert.equal(raw.policies[0]?.carrier, null);
  assert.equal(raw.policies[0]?.insurerLetter, null);
  assert.equal(resolved.extraction.policies[0]?.carrier, "Non-A Mutual");
  assert.equal(resolved.extraction.policies[0]?.carrierIdentifier, "12345");
  assert.deepEqual(resolved.associations, [{
    policyIndex: 0, kind: "inferred-single-insurer", originalInsurerLetter: null,
    roster: raw.insurerRoster![0],
  }]);
  assert.deepEqual(resolved.extraction.uncertainFields, []);
});

test("carrier inference distinguishes bare, observed blank, unreadable, and null letter observations", () => {
  const bare = resolveCoiInsurerAssociations(
    soleInsurerProofFixture({ includePolicyObservation: false }),
  );
  assert.equal(bare.extraction.policies[0]?.carrier, null);
  assert.deepEqual(bare.associations, []);

  const omittedLetter = soleInsurerProofFixture();
  const omittedLetterResolved = resolveCoiInsurerAssociations(
    CoiExtractionSchema.parse({
      ...omittedLetter,
      policies: [{
        ...omittedLetter.policies[0]!,
        insurerLetter: undefined,
      }],
    }),
  );
  assert.equal(omittedLetterResolved.extraction.policies[0]?.carrier, null);
  assert.deepEqual(omittedLetterResolved.associations, []);

  const observedBlank = resolveCoiInsurerAssociations(soleInsurerProofFixture());
  assert.equal(observedBlank.extraction.policies[0]?.carrier, "Sole Mutual");
  assert.deepEqual(observedBlank.associations, [{
    policyIndex: 0,
    kind: "inferred-single-insurer",
    originalInsurerLetter: null,
    roster: observedBlank.extraction.insurerRoster![0],
  }]);

  const unreadable = resolveCoiInsurerAssociations(
    soleInsurerProofFixture({ policyState: "unreadable" }),
  );
  assert.equal(unreadable.extraction.policies[0]?.carrier, null);
  assert.deepEqual(unreadable.associations, []);

  const wrongPage = resolveCoiInsurerAssociations(
    soleInsurerProofFixture({ policyObservationPage: 1, policyEvidencePage: 2 }),
  );
  assert.equal(wrongPage.extraction.policies[0]?.carrier, null);
  assert.deepEqual(wrongPage.associations, []);

  const nullObservation = CoiExtractionSchema.safeParse({
    ...soleInsurerProofFixture(),
    policies: [{
      ...soleInsurerProofFixture().policies[0]!,
      insurerLetterObservation: null,
    }],
  });
  assert.equal(nullObservation.success, false, "null is not a valid letter observation");
});

test("carrier inference requires a complete insurer roster observation", () => {
  const complete = resolveCoiInsurerAssociations(soleInsurerProofFixture());
  assert.equal(complete.extraction.policies[0]?.carrier, "Sole Mutual");

  for (const status of ["unknown", "unreadable"] as const) {
    const unresolved = resolveCoiInsurerAssociations(
      soleInsurerProofFixture({ rosterStatus: status }),
    );
    assert.equal(unresolved.extraction.policies[0]?.carrier, null, `${status} roster cannot infer`);
    assert.deepEqual(unresolved.associations, []);
  }

  const incomplete = resolveCoiInsurerAssociations(
    soleInsurerProofFixture({ includeRosterObservation: false }),
  );
  assert.equal(incomplete.extraction.policies[0]?.carrier, null);
  assert.deepEqual(incomplete.associations, []);
});

test("letterless competing carrier and NAIC source values block sole-insurer inference", () => {
  const competingCarrier = resolveCoiInsurerAssociations(
    soleInsurerProofFixture({
      policyCarrier: "Competing Mutual",
      policyCarrierIdentifier: "12345",
    }),
  );
  assert.equal(competingCarrier.extraction.policies[0]?.carrier, "Competing Mutual");
  assert.equal(competingCarrier.extraction.policies[0]?.carrierIdentifier, "12345");
  assert.deepEqual(competingCarrier.associations, []);
  assert.match(
    competingCarrier.extraction.uncertainFields.join(" "),
    /explicit insurer-letter\/carrier\/NAIC mapping conflicts/i,
  );

  const competingNaic = resolveCoiInsurerAssociations(
    soleInsurerProofFixture({
      rosterNaic: null,
      policyCarrierIdentifier: "99999",
    }),
  );
  assert.equal(competingNaic.extraction.policies[0]?.carrier, null);
  assert.equal(competingNaic.extraction.policies[0]?.carrierIdentifier, "99999");
  assert.deepEqual(competingNaic.associations, []);
  assert.match(
    competingNaic.extraction.uncertainFields.join(" "),
    /explicit insurer-letter\/carrier\/NAIC mapping conflicts/i,
  );
});

test("carrier inference refuses multiple rosters and nonblank insurer letters", () => {
  const raw = CoiExtractionSchema.parse({
    ...base,
    insurerRoster: [
      { letter: "A", carrier: "One", naic: null, evidence: { page: 1, text: "A" } },
      { letter: "B", carrier: "Two", naic: null, evidence: { page: 1, text: "B" } },
    ],
    insurerRosterObservation: {
      status: "complete",
      evidence: [{ page: 1, text: "Complete insurer roster: INSURER A and INSURER B." }],
    },
    policies: [{
      coverage: "Commercial General Liability", carrier: null, carrierIdentifier: null,
      insurerLetter: "Z", policyNumber: "GL-1", effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01", formBasis: null, limits: [{
        type: "Each Occurrence", amount: 1, statedValue: null, currency: "USD",
        evidence: { page: 1, text: "limit" },
      }],
      insurerLetterObservation: {
        state: "present",
        evidence: { page: 1, text: "INSR LTR: Z" },
      },
      evidence: [{ page: 1, text: "INSR LTR: Z" }],
    }],
  });
  const resolved = resolveCoiInsurerAssociations(raw);
  assert.equal(resolved.extraction.policies[0]?.carrier, null);
  assert.deepEqual(resolved.associations, []);
});

test("carrier inference fails closed on competing roster/source evidence and unsupported blank proof", () => {
  const inferenceCandidate = CoiExtractionSchema.parse({
    ...base,
    insurers: ["Sole Mutual"],
    insurerRoster: [{ letter: "A", carrier: "Sole Mutual", naic: "12345", evidence: { page: 1, text: "INSURER A: Sole Mutual" } }],
    insurerRosterObservation: {
      status: "complete",
      evidence: [{ page: 1, text: "Complete insurer roster: INSURER A: Sole Mutual" }],
    },
    policies: [{
      coverage: "Commercial General Liability", carrier: null, carrierIdentifier: null,
      insurerLetter: null, policyNumber: "GL-1", effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01", formBasis: null, limits: [{
        type: "Each Occurrence", amount: 1, statedValue: null, currency: "USD", evidence: { page: 1, text: "limit" },
      }],
      insurerLetterObservation: {
        state: "blank",
        evidence: { page: 1, text: "INSR LTR: blank" },
      },
      evidence: [{ page: 1, text: "INSR LTR: blank" }],
    }],
    uncertainFields: ["Commercial General Liability: carrier mapping is missing or unreadable."],
  });
  for (const unsafe of [
    { ...inferenceCandidate, insurers: ["Sole Mutual", "Competing Mutual"] },
    { ...inferenceCandidate, insurerRoster: [
      inferenceCandidate.insurerRoster![0]!,
      { ...inferenceCandidate.insurerRoster![0]!, carrier: "Duplicate Mutual" },
    ] },
    { ...inferenceCandidate, policies: [
      inferenceCandidate.policies[0]!,
      {
        ...inferenceCandidate.policies[0]!,
        insurerLetter: "Z",
        insurerLetterObservation: {
          state: "present",
          evidence: { page: 1, text: "INSR LTR: Z" },
        },
        evidence: [{ page: 1, text: "INSR LTR: Z" }],
      },
    ] },
    { ...inferenceCandidate, policies: [{
      ...inferenceCandidate.policies[0]!, evidence: [{ page: 1, text: "policy row is blank" }],
    }] },
  ]) {
    const resolved = resolveCoiInsurerAssociations(CoiExtractionSchema.parse(unsafe));
    assert.equal(resolved.extraction.policies[0]?.carrier, null);
    assert.deepEqual(resolved.associations, []);
  }
});

test("conflicting explicit mappings and duplicate coverage labels cannot partially save after inference", () => {
  const roster = [{ letter: "A", carrier: "Alpha Mutual", naic: "11111", evidence: { page: 1, text: "INSURER A: Alpha Mutual" } }];
  const policy = {
    coverage: "Commercial General Liability", carrier: null, carrierIdentifier: null,
    insurerLetter: null, policyNumber: "GL-1", effectiveDate: "2026-01-01",
    expirationDate: "2027-01-01", formBasis: null, limits: [{
      type: "Each Occurrence", amount: 1, statedValue: null, currency: "USD", evidence: { page: 1, text: "limit" },
    }],
    insurerLetterObservation: {
      state: "blank",
      evidence: { page: 1, text: "INSR LTR: blank" },
    },
    evidence: [{ page: 1, text: "INSR LTR: blank" }],
  };
  const explicitConflict = resolveCoiInsurerAssociations(CoiExtractionSchema.parse({
    ...base, insurers: ["Alpha Mutual"], insurerRoster: roster,
    insurerRosterObservation: {
      status: "complete",
      evidence: [{ page: 1, text: "Complete insurer roster: INSURER A: Alpha Mutual" }],
    },
    policies: [{
      ...policy,
      insurerLetter: "A",
      insurerLetterObservation: {
        state: "present",
        evidence: { page: 1, text: "INSR LTR: A" },
      },
      carrier: "Beta Mutual",
      carrierIdentifier: "11111",
      evidence: [{ page: 1, text: "INSR LTR: A" }],
    }],
  }));
  assert.equal(explicitConflict.extraction.policies[0]?.carrier, "Beta Mutual");
  assert.match(explicitConflict.extraction.uncertainFields.join(" "), /explicit insurer-letter\/carrier\/NAIC mapping conflicts/i);

  const duplicateLabel = resolveCoiInsurerAssociations(CoiExtractionSchema.parse({
    ...base, insurers: ["Alpha Mutual"], insurerRoster: roster,
    insurerRosterObservation: {
      status: "complete",
      evidence: [{ page: 1, text: "Complete insurer roster: INSURER A: Alpha Mutual" }],
    },
    policies: [
      policy,
      {
        ...policy,
        policyNumber: "GL-2",
        insurerLetter: undefined,
        insurerLetterObservation: undefined,
        evidence: [{ page: 1, text: "policy row has no letter field" }],
      },
    ],
    uncertainFields: ["Commercial General Liability: carrier mapping is missing or unreadable."],
  }));
  assert.equal(duplicateLabel.associations.length, 1);
  assert.equal(duplicateLabel.extraction.policies[0]?.carrier, "Alpha Mutual");
  assert.equal(duplicateLabel.extraction.policies[1]?.carrier, null);
  assert.match(duplicateLabel.extraction.uncertainFields.join(" "), /carrier mapping is missing or unreadable/i);
});

function matcherExecutor(...results: unknown[]) {
  let index = 0;
  return {
    select: () => {
      const query = {
        from: () => query,
        where: () => Promise.resolve(results[index++]),
      };
      return query;
    },
  } as never;
}

test("Business matcher preserves exact and alias precedence and only permits unambiguous suffix differences", async () => {
  const candidates = [
    { returnedBusinessRecordId: "REC-EXACT", companyId: "CO-EXACT", businessName: "Acme Roofing LLC", legalName: null, dbaName: null },
    { returnedBusinessRecordId: "REC-OTHER", companyId: "CO-OTHER", businessName: "Acme", legalName: null, dbaName: null },
  ];
  const exact = await matchCoiBusiness(CoiExtractionSchema.parse({
    ...base, insuredLegalName: "Acme Roofing LLC",
  }), candidates);
  assert.deepEqual(exact, {
    kind: "matched",
    match: { method: "exact", returnedBusinessRecordId: "REC-EXACT", companyId: "CO-EXACT" },
  });

  const alias = await matchCoiBusiness(CoiExtractionSchema.parse({
    ...base, insuredLegalName: "Acme Trade Name",
  }), [candidates[1]!], matcherExecutor([{ companyId: "CO-OTHER", name: "Acme Trade Name" }]));
  assert.deepEqual(alias, {
    kind: "matched",
    match: { method: "alias", returnedBusinessRecordId: "REC-OTHER", companyId: "CO-OTHER" },
  });

  const ambiguousSuffix = await matchCoiBusiness(CoiExtractionSchema.parse({
    ...base, insuredLegalName: "Acme LLC",
  }), [
    { returnedBusinessRecordId: "REC-ONE", companyId: "CO-ONE", businessName: "Acme", legalName: null, dbaName: null },
    { returnedBusinessRecordId: "REC-TWO", companyId: "CO-TWO", businessName: "ACME", legalName: null, dbaName: null },
  ], matcherExecutor([]));
  assert.equal(ambiguousSuffix.kind, "ambiguous");

  const meaningfulDifference = await matchCoiBusiness(CoiExtractionSchema.parse({
    ...base, insuredLegalName: "Acme Roofing LLC",
  }), [{ returnedBusinessRecordId: "REC-OUT", companyId: "CO-OUT", businessName: "Acme Siding", legalName: null, dbaName: null }], matcherExecutor([]));
  assert.equal(meaningfulDifference.kind, "unmatched");
});

test("Business matcher blocks a known conflicting address but accepts a matching stored street line", async () => {
  const extracted = CoiExtractionSchema.parse({
    ...base, insuredLegalName: "Acme Roofing", insuredAddress: "12 Main Street",
  });
  const candidate = [{ returnedBusinessRecordId: "REC-ADDRESS", companyId: "CO-ADDRESS", businessName: "Acme Roofing", legalName: null, dbaName: null }];
  const conflict = await matchCoiBusiness(extracted, candidate, matcherExecutor([], [
    { addressLine1: "99 Elsewhere Road", addressLine2: null, city: "Columbus", state: "OH", zipCode: "43215" },
  ]));
  assert.equal(conflict.kind, "unmatched");
  const compatible = await matchCoiBusiness(extracted, candidate, matcherExecutor([], [
    { addressLine1: "12 Main Street", addressLine2: null, city: "Columbus", state: "OH", zipCode: "43215" },
  ]));
  assert.equal(compatible.kind, "matched", JSON.stringify(compatible));
});

test("stored per-reading audits remain independently conflicting at approval", () => {
  const extraction = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "TEST COVERAGE", carrier: "TEST", carrierIdentifier: null,
      policyNumber: "TEST-1", effectiveDate: "2026-01-01", expirationDate: "2027-01-01",
      formBasis: null, limits: [{ type: "Limit", amount: 1, statedValue: null, currency: "USD", evidence: { page: 1, text: "LIMIT" } }],
      evidence: [{ page: 1, text: "ROW" }],
    }],
  });
  const issues = storedCoiAuditIssues(extraction, [
    {
      label: "structured source", trustedStructuredEvidence: true,
      audit: [{ policyIndex: 0, selection: "Any Auto", state: "checked", evidence: { page: 1, text: "field value" } }],
    },
    {
      label: "visual source", trustedStructuredEvidence: false,
      audit: [{
        policyIndex: 0, selection: "Any Auto", state: "unmarked",
        evidence: { page: 1, text: "blank ANY AUTO", optionLabel: "Any Auto", mark: "blank", markRelationship: "aligned-option", policyRow: "row 1" },
      }],
    },
  ]);
  assert.match(issues.join(" "), /structured source and visual source disagree.*checked versus unmarked/i);
});

function originalCoiFixture(name: "bobs.pdf" | "sams.pdf") {
  const candidates = [
    join(dirname(fileURLToPath(import.meta.url)), "fixtures/coi", name),
    join(process.cwd(), "artifacts/api-server/src/lib/fixtures/coi", name),
    join(process.cwd(), "src/lib/fixtures/coi", name),
  ];
  const path = candidates.find((candidate) => existsSync(candidate));
  if (!path) throw new Error(`Missing checked-in COI fixture ${name}.`);
  return path;
}

function flattenedTwoPagePdf() {
  const firstContent = "BT /F1 12 Tf 72 720 Td (FLATTENED CERTIFICATE PAGE) Tj ET";
  const secondContent = "BT /F1 12 Tf 72 720 Td (FLATTENED CONTINUATION PAGE) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(firstContent)} >>\nstream\n${firstContent}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>",
    `<< /Length ${Buffer.byteLength(secondContent)} >>\nstream\n${secondContent}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  return Buffer.from(`${pdf}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

function rasterOnlyPdf() {
  const content = "q 612 0 0 792 0 0 cm /Im1 Do Q";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 1 /Length 1 >>\nstream\n\u0000\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  return Buffer.from(`${pdf}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "latin1");
}

test("COI schema keeps holder separate and allows explicitly missing fields", () => {
  const result = CoiExtractionSchema.parse(base);
  assert.equal(result.insuredLegalName, "TEST INSURED");
  assert.equal(result.certificateHolder, "TEST HOLDER (not the insured)");
  assert.equal(result.issueDate, null);
  assert.equal(result.insuredAddress, null);
});

test("actual Bob's and Sam's fillable ACORD PDFs read directly without a model request", async () => {
  const originalOpenAi = coiExtractionDependencies.openaiClient;
  let modelCalls = 0;
  coiExtractionDependencies.openaiClient = {
    responses: {
      create: async () => {
        modelCalls += 1;
        throw new Error("This real-AcroForm test must not call the model.");
      },
    },
  };
  try {
    for (const expected of [
      {
        file: "bobs.pdf" as const,
        insured: "Bob's Roofing LLC",
        generalLiabilityPolicy: "LM89348845",
        automobilePolicy: "LM334856",
      },
      {
        file: "sams.pdf" as const,
        insured: "Sam's Masonry LLC",
        generalLiabilityPolicy: "LM89348822",
        automobilePolicy: "LM334893",
      },
    ]) {
      const result = await extractCoi(await readFile(originalCoiFixture(expected.file)));
      assert.equal(result.ai.totalTokens, 0, `${expected.file} must be direct reader only`);
      assert.equal(result.certificates?.length, 1);
      assert.equal(result.certificates?.[0]?.method, "acroform");
      assert.equal(result.extraction.insuredLegalName, expected.insured);
      const generalLiability = result.extraction.policies.find((policy) =>
        /general liability/i.test(policy.coverage ?? "")
      );
      const automobile = result.extraction.policies.find((policy) =>
        /automobile liability/i.test(policy.coverage ?? "")
      );
      assert.equal(generalLiability?.policyNumber, expected.generalLiabilityPolicy);
      assert.equal(automobile?.policyNumber, expected.automobilePolicy);
      assert.equal(generalLiability?.effectiveDate, "2026-09-06");
      assert.equal(generalLiability?.expirationDate, "2027-09-06");
      assert.equal(generalLiability?.limits.find((limit) => /each occurrence/i.test(limit.type))?.amount, 1_000_000);
      assert.equal(automobile?.limits.find((limit) => /combined single/i.test(limit.type))?.amount, 1_000_000);
      assert.equal(generalLiability?.carrier, null, "the source leaves this policy carrier association blank");
      assert.equal(automobile?.carrier, null, "the source leaves this policy carrier association blank");
      assert.equal(generalLiability?.carrierIdentifier, null);
      assert.equal(automobile?.carrierIdentifier, null);
      assert.match(
        result.extraction.uncertainFields.join("\n"),
        /(?:general|automobile) liability.*carrier mapping is missing or unreadable/i,
      );
      assert.doesNotMatch(
        result.extraction.uncertainFields.join("\n"),
        /(?:Additional Insured|Waiver of Subrogation) form basis lacks exact marked-box/i,
        `${expected.file} has source-backed checkbox evidence, not a prose-only warning`,
      );

      const corrected = {
        ...result.extraction,
        policies: result.extraction.policies.map((policy) => policy.carrier === null
          ? { ...policy, carrier: "TEST REVIEWED CARRIER" }
          : policy),
        uncertainFields: [],
      };
      const validated = validateCorrectedCoiExtraction(
        result.extraction,
        corrected,
        result.extraction.uncertainFields,
        result.certificates?.[0]?.checkboxAudit,
        { trustedStructuredEvidence: true },
      );
      assert.deepEqual(
        validated.policies.map((policy) => ({ ...policy, carrier: null })),
        corrected.policies.map((policy) => ({ ...policy, carrier: null })),
        "approval changes only the explicitly reviewed carrier value",
      );
      assert.throws(
        () => validateCorrectedCoiExtraction(
          result.extraction,
          { ...corrected, policies: [...corrected.policies].reverse() },
          result.extraction.uncertainFields,
          result.certificates?.[0]?.checkboxAudit,
          { trustedStructuredEvidence: true },
        ),
        /policy order or coverage/i,
      );
    }
    assert.equal(modelCalls, 0);
  } finally {
    coiExtractionDependencies.openaiClient = originalOpenAi;
  }
});

test("MOCKED AI ONLY: a real flattened multi-page PDF takes the rendered visual fallback", async () => {
  const originalOpenAi = coiExtractionDependencies.openaiClient;
  let calls = 0;
  coiExtractionDependencies.openaiClient = {
    responses: {
      create: async () => {
        calls += 1;
        if (calls > 1) {
          return {
            status: "completed",
            output_text: JSON.stringify({ extraction: base, checkboxAudit: [] }),
            usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
          };
        }
        return {
          status: "completed",
          output_text: JSON.stringify({
            certificates: [{
              id: "visual-certificate-1",
              pages: [1, 2],
              extraction: base,
              method: "visual",
              issues: [],
            }],
            documentPages: [
              { page: 1, kind: "certificate", certificateId: "visual-certificate-1", evidence: "Visual inventory identifies the flattened certificate." },
              { page: 2, kind: "continuation", certificateId: "visual-certificate-1", evidence: "Visual inventory associates the flattened continuation." },
            ],
            documentIssues: [],
          }),
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        };
      },
    },
  };
  try {
    const result = await extractCoi(flattenedTwoPagePdf());
    assert.equal(calls, 2, "the actual PDF was rendered and the clear visual inventory continued through mocked verification");
    assert.equal(result.ai.totalTokens, 4);
    assert.equal(result.requiresDocumentReview, false, "reader fallback alone is not a document-review issue");
    assert.deepEqual(result.documentPages?.map((page) => page.page), [1, 2]);
    assert.equal(result.certificates?.[0]?.method, "visual");
    assert.match(result.extraction.uncertainFields.join("\n"), /no readable insurance policies/i);
  } finally {
    coiExtractionDependencies.openaiClient = originalOpenAi;
  }
});

test("MOCKED AI ONLY: a real raster-only PDF takes the rendered visual fallback", async () => {
  const originalOpenAi = coiExtractionDependencies.openaiClient;
  let calls = 0;
  coiExtractionDependencies.openaiClient = {
    responses: {
      create: async () => {
        calls += 1;
        if (calls > 1) {
          return {
            status: "completed",
            output_text: JSON.stringify({ extraction: base, checkboxAudit: [] }),
            usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
          };
        }
        return {
          status: "completed",
          output_text: JSON.stringify({
            certificates: [{
              id: "raster-certificate-1",
              pages: [1],
              extraction: base,
              method: "visual",
              issues: [],
            }],
            documentPages: [
              { page: 1, kind: "certificate", certificateId: "raster-certificate-1", evidence: "Visual inventory identifies the raster certificate." },
            ],
            documentIssues: [],
          }),
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        };
      },
    },
  };
  try {
    const result = await extractCoi(rasterOnlyPdf());
    assert.equal(calls, 2);
    assert.equal(result.requiresDocumentReview, false);
    assert.equal(result.documentPages?.[0]?.kind, "certificate");
    assert.equal(result.certificates?.[0]?.method, "visual");
  } finally {
    coiExtractionDependencies.openaiClient = originalOpenAi;
  }
});

test("MOCKED AI ONLY: rendered visual continuation retains its shorter structured source reading and blocks differing limits", async () => {
  const originalOpenAi = coiExtractionDependencies.openaiClient;
  const originalReader = coiExtractionDependencies.readStructuredCoi;
  const structured = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "TEST COVERAGE", carrier: "TEST CARRIER", carrierIdentifier: null,
      policyNumber: "DIRECT-1", effectiveDate: "2026-01-01", expirationDate: "2027-01-01",
      formBasis: null,
      limits: [{ type: "Each occurrence", amount: 1, statedValue: null, currency: "USD", evidence: { page: 1, text: "DIRECT LIMIT 1" } }],
      evidence: [{ page: 1, text: "DIRECT ROW" }],
    }],
  });
  const visual = {
    ...structured,
    policies: [{
      ...structured.policies[0]!,
      policyNumber: "VISUAL-1",
      limits: [{ ...structured.policies[0]!.limits[0]!, amount: 2, evidence: { page: 2, text: "VISUAL LIMIT 2" } }],
      evidence: [{ page: 1, text: "VISUAL ROW" }],
    }],
  };
  let calls = 0;
  coiExtractionDependencies.readStructuredCoi = async () => ({
    certificates: [{
      id: "direct-start", pages: [1], extraction: structured, checkboxAudit: [{
        policyIndex: 0, selection: "Any Auto", state: "checked",
        evidence: { page: 1, text: "X ANY AUTO" },
      }],
      method: "acroform", issues: [],
    }],
    pages: [
      { page: 1, kind: "certificate", certificateId: "direct-start", evidence: "fillable certificate" },
      { page: 2, kind: "continuation", certificateId: "direct-start", evidence: "direct continuation" },
    ],
    fields: {}, needsVisualFallback: true, issues: [],
  });
  coiExtractionDependencies.openaiClient = {
    responses: { create: async () => {
      calls += 1;
      const output = calls === 1
        ? {
            certificates: [{ id: "visual-start", pages: [1, 2], extraction: visual, method: "visual", issues: [] }],
            documentPages: [
              { page: 1, kind: "certificate", certificateId: "visual-start", evidence: "visible certificate" },
              { page: 2, kind: "continuation", certificateId: "visual-start", evidence: "visible continuation" },
            ],
            documentIssues: [],
          }
        : calls === 2
          ? { extraction: visual, checkboxAudit: [] }
          : { checkboxAudit: [] };
      return { status: "completed", output_text: JSON.stringify(output), usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
    } },
  };
  try {
    const result = await extractCoi(flattenedTwoPagePdf());
    assert.equal(calls, 3, "uses actual bounded rendering plus verification and adjudication");
    assert.equal(result.requiresDocumentReview, true);
    assert.match(result.documentIssues?.join(" ") ?? "", /policy 1 policyNumber.*policy 1 limits.*checkbox 0:Any Auto/i);
    assert.deepEqual(result.certificates?.[0]?.sourceReadings?.map((reading) => reading.pages), [[1, 2], [1]]);
    assert.equal(result.certificates?.[0]?.sourceReadings?.[1]?.extraction.policies[0]?.policyNumber, "DIRECT-1");
  } finally {
    coiExtractionDependencies.openaiClient = originalOpenAi;
    coiExtractionDependencies.readStructuredCoi = originalReader;
  }
});

test("MOCKED AI ONLY: an actual fillable source can retain direct and rendered readings together", async () => {
  const originalOpenAi = coiExtractionDependencies.openaiClient;
  const originalReader = coiExtractionDependencies.readStructuredCoi;
  const bytes = await readFile(originalCoiFixture("bobs.pdf"));
  const { readStructuredCoiPdf } = await import("./coi-pdf-structured-reader");
  const direct = await readStructuredCoiPdf(bytes);
  const directCertificate = direct.certificates[0]!;
  assert.ok(directCertificate, "fixture must remain a direct-reader COI");
  const visualAudit = (directCertificate.checkboxAudit ?? []).map((item) =>
    item.state !== "checked"
      ? item
      : {
          ...item,
          evidence: {
            ...item.evidence,
            optionLabel: item.selection,
            mark: "X" as const,
            markRelationship: "aligned-option" as const,
            policyRow: directCertificate.extraction.policies[item.policyIndex]!.coverage!,
          },
        }
  );
  let calls = 0;
  coiExtractionDependencies.readStructuredCoi = async () => ({
    ...direct,
    needsVisualFallback: true,
  }) as never;
  coiExtractionDependencies.openaiClient = {
    responses: { create: async () => {
      calls += 1;
      const output = calls === 1
        ? {
            certificates: [{
              id: "rendered-bob",
              pages: directCertificate.pages,
              extraction: directCertificate.extraction,
              checkboxAudit: visualAudit,
              method: "visual",
              issues: [],
            }],
            documentPages: direct.pages.map((page) => ({
              ...page,
              certificateId: page.certificateId ? "rendered-bob" : null,
            })),
            documentIssues: [],
          }
        : calls === 2
          ? { extraction: directCertificate.extraction, checkboxAudit: visualAudit }
          : { checkboxAudit: visualAudit };
      return { status: "completed", output_text: JSON.stringify(output), usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
    } },
  };
  try {
    const result = await extractCoi(bytes);
    assert.ok(calls >= 2, "actual PDF pages are rendered for the mocked visual reader");
    assert.deepEqual(
      result.certificates?.[0]?.sourceReadings?.map((reading) => reading.method),
      ["visual", "acroform"],
    );
    assert.equal(
      result.certificates?.[0]?.sourceReadings?.[1]?.extraction.insuredLegalName,
      "Bob's Roofing LLC",
    );
  } finally {
    coiExtractionDependencies.openaiClient = originalOpenAi;
    coiExtractionDependencies.readStructuredCoi = originalReader;
  }
});

test("MOCKED AI ONLY: a cover page before a COI cannot make the later certificate skip visual inventory", async () => {
  const originalOpenAi = coiExtractionDependencies.openaiClient;
  const originalReader = coiExtractionDependencies.readStructuredCoi;
  const extraction = CoiExtractionSchema.parse({
    ...base,
    evidence: [{ page: 2, text: "COI on page 2" }],
    policies: [{
      coverage: "TEST COVERAGE", carrier: "TEST CARRIER", carrierIdentifier: null,
      policyNumber: "COI-ON-PAGE-2", effectiveDate: "2026-01-01", expirationDate: "2027-01-01",
      formBasis: null,
      limits: [{ type: "Each occurrence", amount: 1, statedValue: null, currency: "USD", evidence: { page: 2, text: "LIMIT" } }],
      evidence: [{ page: 2, text: "COI ROW" }],
    }],
  });
  let calls = 0;
  coiExtractionDependencies.readStructuredCoi = async () => ({
    certificates: [{ id: "direct-page-2", pages: [2], extraction, checkboxAudit: [], method: "acroform", issues: [] }],
    pages: [
      { page: 1, kind: "blank", certificateId: null, evidence: "cover page" },
      { page: 2, kind: "certificate", certificateId: "direct-page-2", evidence: "direct certificate" },
    ],
    fields: {}, needsVisualFallback: true, issues: [],
  });
  coiExtractionDependencies.openaiClient = {
    responses: { create: async () => {
      calls += 1;
      const output = calls === 1
        ? {
            certificates: [{ id: "visual-page-2", pages: [2], extraction, method: "visual", issues: [] }],
            documentPages: [
              { page: 1, kind: "blank", certificateId: null, evidence: "cover page" },
              { page: 2, kind: "certificate", certificateId: "visual-page-2", evidence: "certificate" },
            ],
            documentIssues: [],
          }
        : calls === 2 ? { extraction, checkboxAudit: [] } : { checkboxAudit: [] };
      return { status: "completed", output_text: JSON.stringify(output), usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
    } },
  };
  try {
    const result = await extractCoi(flattenedTwoPagePdf());
    assert.equal(calls, 3);
    assert.equal(result.extraction.documentType, "coi");
    assert.deepEqual(result.documentPages?.map((page) => page.page), [1, 2]);
    assert.equal(result.certificates?.[0]?.sourceReadings?.[1]?.pages[0], 2);
  } finally {
    coiExtractionDependencies.openaiClient = originalOpenAi;
    coiExtractionDependencies.readStructuredCoi = originalReader;
  }
});

test("MOCKED AI ONLY: final inventory blocks verification evidence moved across page groups", async () => {
  const originalOpenAi = coiExtractionDependencies.openaiClient;
  const extraction = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "TEST COVERAGE", carrier: "TEST CARRIER", carrierIdentifier: null,
      policyNumber: "PAGE-1", effectiveDate: "2026-01-01", expirationDate: "2027-01-01",
      formBasis: null,
      limits: [{ type: "Each occurrence", amount: 1, statedValue: null, currency: "USD", evidence: { page: 1, text: "LIMIT" } }],
      evidence: [{ page: 1, text: "ROW" }],
    }],
  });
  const moved = {
    ...extraction,
    policies: [{
      ...extraction.policies[0]!,
      evidence: [{ page: 2, text: "verification incorrectly moved row" }],
    }],
  };
  let calls = 0;
  coiExtractionDependencies.openaiClient = {
    responses: { create: async () => {
      calls += 1;
      const output = calls === 1
        ? {
            certificates: [{ id: "page-one", pages: [1], extraction, method: "visual", issues: [] }],
            documentPages: [
              { page: 1, kind: "certificate", certificateId: "page-one", evidence: "certificate" },
              { page: 2, kind: "blank", certificateId: null, evidence: "blank" },
            ],
            documentIssues: [],
          }
        : calls === 2 ? { extraction: moved, checkboxAudit: [] } : { checkboxAudit: [] };
      return { status: "completed", output_text: JSON.stringify(output), usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
    } },
  };
  try {
    const result = await extractCoi(flattenedTwoPagePdf());
    assert.equal(calls, 3);
    assert.equal(result.requiresDocumentReview, true);
    assert.match(result.documentIssues?.join(" ") ?? "", /outside its primary reading page group/i);
  } finally {
    coiExtractionDependencies.openaiClient = originalOpenAi;
  }
});

test("MOCKED AI ONLY: document review flags survive actual PDF fallback and final result assembly", async () => {
  const originalOpenAi = coiExtractionDependencies.openaiClient;
  try {
    const cases = [
      { bytes: flattenedTwoPagePdf(), output: base, issue: /inventory/i },
      {
        bytes: flattenedTwoPagePdf(),
        output: {
          certificates: [{ id: "visual", pages: [1], extraction: base, method: "visual", issues: [] }],
          documentPages: [{ page: 1, kind: "certificate", certificateId: "visual", evidence: "First page" }],
          documentIssues: [],
        },
        issue: /missing rendered page 2/i,
      },
      {
        bytes: rasterOnlyPdf(),
        output: {
          certificates: [{ id: "visual", pages: [1], extraction: base, method: "visual", issues: ["Conflicting insured address values."] }],
          documentPages: [{ page: 1, kind: "certificate", certificateId: "visual", evidence: "Source certificate" }],
          documentIssues: [],
        },
        issue: /conflicting insured address/i,
      },
    ];
    for (const scenario of cases) {
      let calls = 0;
      coiExtractionDependencies.openaiClient = {
        responses: { create: async () => {
          assert.equal(++calls, 1, "document issues stop before verification or persistence");
          return {
            status: "completed",
            output_text: JSON.stringify(scenario.output),
            usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
          };
        } },
      };
      const result = await extractCoi(scenario.bytes);
      assert.equal(result.requiresDocumentReview, true);
      assert.match(result.documentIssues?.join(" ") ?? "", scenario.issue);
      assert.ok(result.extraction, "rejected document readings are retained");
    }
  } finally {
    coiExtractionDependencies.openaiClient = originalOpenAi;
  }
});

test("visual inventory cannot hide a known certificate start as an unassociated blank page", () => {
  const result = parseCoiProviderResponse({
    status: "completed",
    output_text: JSON.stringify({
      certificates: [{ id: "visual", pages: [1], extraction: base, method: "visual", issues: [] }],
      documentPages: [
        { page: 1, kind: "certificate", certificateId: "visual", evidence: "First certificate" },
        { page: 2, kind: "blank", certificateId: null, evidence: "Incorrect model classification" },
      ],
      documentIssues: [],
    }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  }, undefined, 2, [1, 2]);
  assert.equal(result.requiresDocumentReview, true);
  assert.match(result.documentIssues?.join(" ") ?? "", /known certificate-start page 2/);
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

test("server-side AcroForm checkbox sidecar is accepted without prose, but the same raw audit is not client-style evidence", () => {
  const extraction = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "Automobile Liability",
      carrier: "TEST CARRIER",
      carrierIdentifier: null,
      policyNumber: "AUTO-STRUCTURED",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: "Scheduled Autos",
      limits: [{
        type: "Combined Single Limit",
        amount: 1_000_000,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "COMBINED SINGLE LIMIT $1,000,000" },
      }],
      evidence: [{ page: 1, text: "AUTOMOBILE LIABILITY AUTO-STRUCTURED" }],
    }],
  });
  const audit = [
    "Any Auto", "Owned Auto", "Scheduled Auto", "Hired Auto", "Non-Owned Auto",
    "Additional Insured", "Waiver of Subrogation",
  ].map((selection) => ({
    policyIndex: 0,
    selection,
    state: selection === "Scheduled Auto" ? "checked" : "unmarked",
    // A field ID and raw state are useful structured provenance but deliberately
    // do not satisfy the prose/evidence fallback used for provider output.
    evidence: { page: 1, text: `field.auto.${selection.replaceAll(" ", "")}: ${selection === "Scheduled Auto" ? "X" : "Off"}` },
  }));
  assert.match(
    markIncompleteCoiExtraction(extraction, audit as never).uncertainFields.join(" "),
    /does not identify Scheduled Auto|lacks a tightly aligned visible mark/i,
  );
  assert.deepEqual(
    markIncompleteCoiExtraction(extraction, audit as never, {
      trustedStructuredEvidence: true,
    }).uncertainFields,
    [],
  );
});

test("typed visual checkbox evidence accepts an exact row/option mark without explanation wording", () => {
  const extraction = CoiExtractionSchema.parse({
    ...base,
    policies: [{
      coverage: "Commercial General Liability",
      carrier: "TEST CARRIER",
      carrierIdentifier: null,
      policyNumber: "GL-TYPED",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: "Occurrence",
      limits: [{
        type: "Each Occurrence", amount: 1, statedValue: null, currency: "USD",
        evidence: { page: 1, text: "Each occurrence $1" },
      }],
      evidence: [{ page: 1, text: "GL row" }],
    }],
  });
  const audit = [
    ["Claims-Made", "unmarked"], ["Policy Aggregate", "unmarked"],
    ["Project Aggregate", "unmarked"], ["Location Aggregate", "unmarked"],
    ["Additional Insured", "unmarked"], ["Waiver of Subrogation", "unmarked"],
  ].map(([selection, state]) => ({
    policyIndex: 0,
    selection,
    state,
    evidence: {
      page: 1,
      text: "reader observation",
      optionLabel: selection,
      mark: state === "checked" ? "X" : "blank",
      markRelationship: state === "checked" ? "aligned-option" : "same-row",
      policyRow: "row-1",
    },
  }));
  const occurrence = {
    policyIndex: 0,
    selection: "Occurrence",
    state: "checked",
    evidence: {
      page: 1,
      text: "independent visual observation",
      optionLabel: "OCCUR",
      mark: "X",
      markRelationship: "aligned-option",
      policyRow: "row-1",
    },
  };
  assert.deepEqual(
    markIncompleteCoiExtraction(extraction, [...audit, occurrence] as never).uncertainFields,
    [],
  );
  assert.deepEqual(
    markIncompleteCoiExtraction(extraction, [...audit, {
      ...occurrence,
      evidence: { page: 1, text: "OCCUR checkbox contains a visible X" },
    }] as never).uncertainFields,
    [],
    "legacy excerpts use token relationships, not one prescribed AI sentence",
  );
  assert.match(
    markIncompleteCoiExtraction(extraction, [{
      ...occurrence,
      evidence: { ...occurrence.evidence, optionLabel: "ANY AUTO" },
    }] as never).uncertainFields.join(" "),
    /does not identify Occurrence|lacks a tightly aligned visible mark/i,
  );
  assert.match(
    markIncompleteCoiExtraction(extraction, [...audit, {
      ...occurrence,
      evidence: { ...occurrence.evidence, mark: undefined },
    }] as never).uncertainFields.join(" "),
    /checked Occurrence lacks a tightly aligned visible mark/i,
    "typed relationship without an actual positive mark is not evidence",
  );
});

test("server-held source row tokens permit a policy-number correction but block row transfer", () => {
  const original = CoiExtractionSchema.parse({
    ...base,
    policies: [
      {
        coverage: "Automobile Liability", carrier: "TEST CARRIER", carrierIdentifier: null,
        policyNumber: "MISREAD", effectiveDate: "2026-01-01", expirationDate: "2027-01-01",
        formBasis: null, limits: [{
          type: "Combined limit", amount: 1, statedValue: null, currency: "USD",
          evidence: { page: 1, text: "limit" },
        }],
        evidence: [{ page: 1, text: "auto source row" }],
        sourceRowToken: "1e5ce6c2-d9c9-4c8d-a503-f390fb51c321",
      },
      {
        coverage: "Commercial General Liability", carrier: "TEST CARRIER", carrierIdentifier: null,
        policyNumber: "GL-1", effectiveDate: "2026-01-01", expirationDate: "2027-01-01",
        formBasis: null, limits: [{
          type: "Each occurrence", amount: 1, statedValue: null, currency: "USD",
          evidence: { page: 2, text: "limit" },
        }],
        evidence: [{ page: 2, text: "GL source row" }],
        sourceRowToken: "b30f0012-1f3a-4363-a17d-b864d63c4b8d",
      },
    ],
    uncertainFields: ["Correct the first policy number."],
  });
  assert.equal(
    validateCorrectedCoiExtraction(
      original,
      { ...original, policies: [{ ...original.policies[0]!, policyNumber: "ACTUAL-1" }, original.policies[1]!], uncertainFields: [] },
      original.uncertainFields,
      undefined,
      {},
    ).policies[0]!.policyNumber,
    "ACTUAL-1",
  );
  assert.throws(
    () => validateCorrectedCoiExtraction(
      original,
      { ...original, policies: [...original.policies].reverse(), uncertainFields: [] },
      original.uncertainFields,
      undefined,
      {},
    ),
    /server-held source row/i,
  );
  const legacy = CoiExtractionSchema.parse({
    ...original,
    policies: original.policies.map((policy) => ({
      ...policy,
      coverage: "Automobile Liability",
      sourceRowToken: undefined,
    })),
  });
  assert.throws(
    () => validateCorrectedCoiExtraction(
      legacy,
      { ...legacy, policies: [...legacy.policies].reverse(), uncertainFields: [] },
      legacy.uncertainFields,
    ),
    /source-row (?:fingerprint|pages)/i,
    "tokenless historical proposals cannot transfer evidence between same-coverage rows",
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

test("visual document parsing preserves every certificate and page inventory", () => {
  const second = {
    ...base,
    insuredLegalName: "SECOND INSURED",
    evidence: [{ page: 2, text: "INSURED: SECOND INSURED" }],
  };
  const parsed = parseCoiProviderResponse({
    status: "completed",
    output_text: JSON.stringify({
      certificates: [
        {
          id: "certificate-1",
          pages: [1],
          extraction: base,
          method: "visual",
          issues: [],
        },
        {
          id: "certificate-2",
          pages: [2],
          extraction: second,
          method: "visual",
          issues: [],
        },
      ],
      documentPages: [
        { page: 1, kind: "certificate", certificateId: "certificate-1", evidence: "Certificate title." },
        { page: 2, kind: "certificate", certificateId: "certificate-2", evidence: "Certificate title." },
      ],
      documentIssues: [],
    }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  });
  assert.equal(parsed.certificates?.length, 2);
  assert.equal(parsed.certificates?.[1]?.extraction.insuredLegalName, "SECOND INSURED");
  assert.equal(parsed.documentPages?.[1]?.certificateId, "certificate-2");
  assert.equal(parsed.requiresDocumentReview, true);
});

test("MOCKED VISUAL PROVIDER RESPONSE ONLY (not a live PDF/model): insurer proof facts survive parsing and resolve", () => {
  const source = soleInsurerProofFixture();
  const parsed = parseCoiProviderResponse(
    mockedVisualProviderResponse(source),
    undefined,
    1,
  );
  const visual = parsed.certificates?.[0]?.extraction;
  assert.deepEqual(visual?.insurerRosterObservation, source.insurerRosterObservation);
  assert.deepEqual(
    visual?.policies[0]?.insurerLetterObservation,
    source.policies[0]?.insurerLetterObservation,
  );
  assert.equal(visual?.policies[0]?.evidence[0]?.text, "INSR LTR: blank");

  const resolved = resolveCoiInsurerAssociations(visual!);
  assert.equal(resolved.extraction.policies[0]?.carrier, "Sole Mutual");
  assert.equal(resolved.extraction.policies[0]?.carrierIdentifier, "12345");
  assert.equal(resolved.associations.length, 1);
});

test("MOCKED VISUAL PROVIDER RESPONSE ONLY (not a live PDF/model): unresolved proof facts remain retained and fail inference", () => {
  const source = soleInsurerProofFixture({
    rosterStatus: "unknown",
    policyState: "unknown",
  });
  const parsed = parseCoiProviderResponse(
    mockedVisualProviderResponse(source),
    undefined,
    1,
  );
  const visual = parsed.certificates?.[0]?.extraction;
  assert.equal(visual?.insurerRosterObservation?.status, "unknown");
  assert.equal(visual?.policies[0]?.insurerLetterObservation?.state, "unknown");
  assert.equal(visual?.policies[0]?.carrier, null);

  const resolved = resolveCoiInsurerAssociations(visual!);
  assert.equal(resolved.extraction.policies[0]?.carrier, null);
  assert.deepEqual(resolved.associations, []);
  assert.match(
    resolved.extraction.uncertainFields.join(" "),
    /carrier mapping is missing or unreadable/i,
  );
});

test("visual document inventory rejects malformed page grouping without discarding extracted results", () => {
  const certificate = {
    id: "certificate-1",
    pages: [1, 2],
    extraction: base,
    method: "visual" as const,
    issues: [],
  };
  const pages: Array<{
    page: number;
    kind: "certificate" | "continuation" | "unknown" | "blank";
    certificateId: string | null;
    evidence: string;
  }> = [
    { page: 1, kind: "certificate" as const, certificateId: "certificate-1", evidence: "Certificate start." },
    { page: 2, kind: "continuation" as const, certificateId: "certificate-1", evidence: "Continuation." },
  ];
  const response = (certificates = [certificate], documentPages = pages) => parseCoiProviderResponse({
    status: "completed",
    output_text: JSON.stringify({ certificates, documentPages, documentIssues: [] }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  }, undefined, 2);
  const scenarios: Array<[string, ReturnType<typeof response>]> = [
    ["duplicate certificate ID", response([certificate, { ...certificate }], pages)],
    ["missing rendered page", response([certificate], [pages[0]!])],
    ["more than once", response([certificate], [pages[0]!, { ...pages[0]!, kind: "continuation" as const }])],
    ["unknown certificate", response([certificate], [pages[0]!, { ...pages[1]!, certificateId: "foreign" }])],
    ["out-of-range", response([certificate], [...pages, { page: 3, kind: "blank", certificateId: null, evidence: "Unexpected." }])],
    ["exactly one certificate-start", response([certificate], [{ ...pages[0]! }, { ...pages[1]!, kind: "certificate" as const }])],
    ["do not match", response([{ ...certificate, pages: [1] }], pages)],
    ["outside its primary reading page group", response([{ ...certificate, extraction: { ...base, evidence: [{ page: 3, text: "wrong group" }] } }], pages)],
  ];
  for (const [expected, parsed] of scenarios) {
    assert.equal(parsed.requiresDocumentReview, true);
    assert.match(parsed.documentIssues?.join("\n") ?? "", new RegExp(expected, "i"));
    assert.equal(parsed.extraction.insuredLegalName, base.insuredLegalName);
  }
  const knownStartWasRelabeled = parseCoiProviderResponse({
    status: "completed",
    output_text: JSON.stringify({
      certificates: [certificate],
      documentPages: [{ ...pages[0]!, kind: "continuation" }, { ...pages[1]!, kind: "certificate" }],
      documentIssues: [],
    }),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  }, undefined, 2, [1]);
  assert.match(knownStartWasRelabeled.documentIssues?.join("\n") ?? "", /known certificate-start/i);
});

test("legacy visual extraction without inventory is blocked for multi-page PDFs", () => {
  const parsed = parseCoiProviderResponse({
    status: "completed",
    output_text: JSON.stringify(base),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  }, undefined, 2);
  assert.equal(parsed.extraction.insuredLegalName, base.insuredLegalName);
  assert.equal(parsed.requiresDocumentReview, true);
  assert.match(parsed.documentIssues?.join("\n") ?? "", /no document inventory for a multi-page PDF/i);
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
    evidence: state === "checked"
      ? {
          page: 1, text: `${selection}: X checked`, optionLabel: selection,
          mark: "X", markRelationship: "aligned-option", policyRow: "row 1",
        }
      : { page: 1, text: `${selection}: ${state}` },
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
            ...item.evidence,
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
            ...item.evidence,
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
            ...item.evidence,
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
      checkedAnyAutoResponse("ANY AUTO; OWNED AUTOS checkbox contains a visible X"),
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
  assert.match(
    parseCoiVerificationProviderResponse(
      checkedAdditionalInsuredResponse(
        "Commercial General Liability row: ADDL INSD column visibly shows Y.",
      ),
    ).extraction.uncertainFields.join(" "),
    /checked Additional Insured lacks a tightly aligned visible mark/i,
  );
  assert.match(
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

test("corrected approval cannot reuse a server audit after policy rows are reordered", () => {
  const policy = {
    coverage: "Automobile Liability",
    carrier: "TEST CARRIER",
    carrierIdentifier: null,
    policyNumber: "AUTO-1",
    effectiveDate: "2026-01-01",
    expirationDate: "2027-01-01",
    formBasis: null,
    limits: [{
      type: "Combined Single Limit",
      amount: 1_000_000,
      statedValue: null,
      currency: "USD",
      evidence: { page: 1, text: "COMBINED SINGLE LIMIT $1,000,000" },
    }],
    evidence: [{ page: 1, text: "AUTOMOBILE LIABILITY AUTO-1" }],
  };
  const secondPolicy = {
    ...policy,
    coverage: "Commercial General Liability",
    policyNumber: "GL-1",
    evidence: [{ page: 2, text: "COMMERCIAL GENERAL LIABILITY GL-1" }],
  };
  const original = CoiExtractionSchema.parse({
    ...base,
    policies: [policy, secondPolicy],
    uncertainFields: ["Policy row order must be reviewed."],
  });
  const audit = [{
    policyIndex: 0,
    selection: "Scheduled Auto" as const,
    state: "unmarked" as const,
    evidence: { page: 1, text: "Scheduled Auto is unmarked." },
  }];
  assert.throws(
    () => validateCorrectedCoiExtraction(
      original,
      {
        ...original,
        policies: [secondPolicy, policy],
        uncertainFields: [],
      },
      original.uncertainFields,
      audit,
    ),
    /policy order or coverage/i,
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
