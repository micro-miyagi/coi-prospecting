import assert from "node:assert/strict";
import test from "node:test";
import {
  CoiExtractionSchema,
  coiExtractionDependencies,
  extractCoi,
  resolveCoiInsurerAssociations,
  validateCoiDocumentInventory,
} from "./coi-extraction";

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
  return Buffer.from(
    `${pdf}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  );
}

function visualProofExtraction(options: {
  carrier?: string | null;
  carrierIdentifier?: string | null;
} = {}) {
  return CoiExtractionSchema.parse({
    documentType: "coi",
    insuredLegalName: "TEST INSURED",
    insuredDbas: [],
    insuredAddress: null,
    certificateHolder: "TEST HOLDER",
    agencyName: null,
    agencyAddress: null,
    producerName: null,
    issueDate: null,
    insurers: ["Sole Mutual"],
    insurerRoster: [{
      letter: "A",
      carrier: "Sole Mutual",
      naic: "12345",
      evidence: { page: 1, text: "INSURER A: Sole Mutual" },
    }],
    insurerRosterObservation: {
      status: "complete",
      evidence: [{ page: 1, text: "Entire insurer roster is readable." }],
    },
    policies: [{
      coverage: "Test Coverage",
      carrier: options.carrier === undefined ? "Sole Mutual" : options.carrier,
      carrierIdentifier: options.carrierIdentifier === undefined ? "12345" : options.carrierIdentifier,
      insurerLetter: null,
      insurerLetterObservation: {
        state: "blank",
        evidence: { page: 1, text: "INSR LTR: blank" },
      },
      policyNumber: "TEST-1",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: null,
      limits: [{
        type: "Each Occurrence",
        amount: 1,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "EACH OCCURRENCE $1" },
      }],
      evidence: [{ page: 1, text: "TEST COVERAGE TEST-1; INSR LTR: blank" }],
    }],
    uncertainFields: [],
    evidence: [{ page: 1, text: "INSURED: TEST INSURED" }],
  });
}

function visualDocument(extraction: ReturnType<typeof visualProofExtraction>) {
  return {
    certificates: [{
      id: "visual-proof-certificate",
      pages: [1, 2],
      extraction,
      method: "visual",
      issues: [],
    }],
    documentPages: [
      {
        page: 1,
        kind: "certificate",
        certificateId: "visual-proof-certificate",
        evidence: "certificate page",
      },
      {
        page: 2,
        kind: "continuation",
        certificateId: "visual-proof-certificate",
        evidence: "continuation page",
      },
    ],
    documentIssues: [],
  };
}

function providerResponse(payload: unknown) {
  return {
    status: "completed",
    output_text: JSON.stringify(payload),
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  };
}

test("mocked initial-to-verification extraction never borrows omitted visual proof", async () => {
  const originalOpenAi = coiExtractionDependencies.openaiClient;
  const initialExtraction = visualProofExtraction({
    carrier: null,
    carrierIdentifier: null,
  });
  let calls = 0;
  const requests: unknown[] = [];
  coiExtractionDependencies.openaiClient = {
    responses: {
      create: async (request) => {
        requests.push(request);
        calls += 1;
        if (calls === 1) return providerResponse(visualDocument(initialExtraction));
        if (calls === 2) {
          // Simulate a legacy verifier which returns field values but fails to
          // independently re-establish either typed observation.
          const policies = initialExtraction.policies.map((policy) => {
            const { insurerLetterObservation: _observation, ...withoutObservation } = policy;
            return withoutObservation;
          });
          return providerResponse({
            extraction: {
              ...initialExtraction,
              insurerRosterObservation: undefined,
              policies,
            },
            checkboxAudit: [],
          });
        }
        return providerResponse({ checkboxAudit: [] });
      },
    },
  };
  try {
    const result = await extractCoi(flattenedTwoPagePdf());
    assert.equal(calls, 3, "initial extraction, verification, and checkbox adjudication should run");
    assert.equal(result.requiresDocumentReview, true);
    assert.equal(result.extraction.insurerRosterObservation, undefined);
    assert.equal(result.extraction.policies[0]?.insurerLetterObservation, undefined);
    assert.match(
      [...(result.documentIssues ?? []), ...result.extraction.uncertainFields].join(" "),
      /did not independently/i,
    );
    assert.match(
      JSON.stringify((requests[1] as { text?: unknown })?.text),
      /insurerRosterObservation|insurerLetterObservation/i,
    );
  } finally {
    coiExtractionDependencies.openaiClient = originalOpenAi;
  }
});

test("mocked initial-to-verification-to-adjudication preserves proof and leaves carrier inference to the application", async () => {
  const originalOpenAi = coiExtractionDependencies.openaiClient;
  const initialExtraction = visualProofExtraction({
    carrier: null,
    carrierIdentifier: null,
  });
  const verifiedExtraction = CoiExtractionSchema.parse({
    ...initialExtraction,
    insurerRosterObservation: {
      ...initialExtraction.insurerRosterObservation!,
      evidence: [
        ...initialExtraction.insurerRosterObservation!.evidence,
        { page: 2, text: "Associated continuation page was checked for additional insurer rows." },
      ],
    },
  });
  let calls = 0;
  coiExtractionDependencies.openaiClient = {
    responses: {
      create: async () => {
        calls += 1;
        if (calls === 1) return providerResponse(visualDocument(initialExtraction));
        if (calls === 2) {
          return providerResponse({
            extraction: verifiedExtraction,
            checkboxAudit: [],
          });
        }
        return providerResponse({ checkboxAudit: [] });
      },
    },
  };
  try {
    const result = await extractCoi(flattenedTwoPagePdf());
    assert.equal(calls, 3, "initial extraction, verification, and adjudication should all run");
    assert.equal(result.requiresDocumentReview, false);
    assert.deepEqual(result.documentIssues, []);
    assert.equal(result.extraction.policies[0]?.carrier, null);
    assert.equal(result.extraction.policies[0]?.carrierIdentifier, null);
    assert.equal(result.extraction.policies[0]?.insurerLetter, null);
    assert.equal(result.extraction.policies[0]?.insurerLetterObservation?.state, "blank");
    assert.equal(result.extraction.insurerRosterObservation?.status, "complete");
    assert.equal(result.extraction.insurerRosterObservation?.evidence.length, 2);

    const resolved = resolveCoiInsurerAssociations(result.extraction);
    assert.equal(result.extraction.policies[0]?.carrier, null, "application resolution must not mutate the source reading");
    assert.equal(result.extraction.policies[0]?.carrierIdentifier, null);
    assert.equal(resolved.extraction.policies[0]?.carrier, "Sole Mutual");
    assert.equal(resolved.extraction.policies[0]?.carrierIdentifier, "12345");
    assert.equal(resolved.associations.length, 1);
    assert.deepEqual(resolved.extraction.uncertainFields, []);
  } finally {
    coiExtractionDependencies.openaiClient = originalOpenAi;
  }
});

test("document inventory rejects roster and INSR LTR observations outside assigned pages", () => {
  const extraction = visualProofExtraction();
  const certificate = {
    id: "visual-proof-certificate",
    pages: [1],
    extraction,
    method: "visual" as const,
  };
  const documentPages = [{
    page: 1,
    kind: "certificate" as const,
    certificateId: certificate.id,
    evidence: "certificate page",
  }];
  const cases = [
    {
      name: "insurer roster evidence",
      extraction: {
        ...extraction,
        insurerRoster: extraction.insurerRoster?.map((entry) => ({
          ...entry,
          evidence: { ...entry.evidence, page: 2 },
        })),
      },
      expected: /insurerRoster evidence.*outside/i,
    },
    {
      name: "roster observation evidence",
      extraction: {
        ...extraction,
        insurerRosterObservation: {
          ...extraction.insurerRosterObservation!,
          evidence: [{ page: 2, text: "Roster was observed on page 2." }],
        },
      },
      expected: /insurerRosterObservation evidence.*outside/i,
    },
    {
      name: "policy letter observation evidence",
      extraction: {
        ...extraction,
        policies: extraction.policies.map((policy) => ({
          ...policy,
          insurerLetterObservation: {
            ...policy.insurerLetterObservation!,
            evidence: { page: 2, text: "INSR LTR: blank" },
          },
        })),
      },
      expected: /insurerLetterObservation.*evidence.*outside/i,
    },
  ];
  for (const scenario of cases) {
    const issues = validateCoiDocumentInventory(
      [{ ...certificate, extraction: scenario.extraction }],
      documentPages,
      1,
    );
    assert.match(issues.join("\n"), scenario.expected, scenario.name);
  }
});