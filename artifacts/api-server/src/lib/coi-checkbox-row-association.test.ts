import assert from "node:assert/strict";
import test from "node:test";
import {
  CoiExtractionSchema,
  CoiExtractionReviewProposalSchema,
  markIncompleteCoiExtraction,
  storedCoiAuditIssues,
  validateCorrectedCoiExtraction,
  type CoiCheckboxAudit,
} from "./coi-extraction";

const visual = { trustedStructuredEvidence: false, requireTypedVisualCheckedEvidence: true };
const selections = [
  ["Claims-Made", "Occurrence", "Policy Aggregate", "Project Aggregate", "Location Aggregate", "Additional Insured", "Waiver of Subrogation"],
  ["Any Auto", "Owned Auto", "Scheduled Auto", "Hired Auto", "Non-Owned Auto", "Additional Insured", "Waiver of Subrogation"],
];

function fixture(target: number, policyRow: string, text = `Visible X aligned with ADDL INSD in the ${policyRow} row.`) {
  const extraction = CoiExtractionSchema.parse({
    documentType: "coi", insuredLegalName: "SYNTHETIC INSURED", insuredDbas: [],
    insuredAddress: null, certificateHolder: "SYNTHETIC HOLDER", agencyName: null,
    agencyAddress: null, producerName: null, issueDate: null,
    insurers: ["SYNTHETIC CARRIER"], uncertainFields: [],
    evidence: [{ page: 1, text: "INSURED: SYNTHETIC INSURED" }],
    policies: ["Commercial General Liability", "Automobile Liability"].map((coverage, index) => ({
      coverage, carrier: "SYNTHETIC CARRIER", carrierIdentifier: null,
      policyNumber: index === 0 ? "GL-1" : "AUTO-1",
      effectiveDate: "2026-01-01", expirationDate: "2027-01-01",
      sourceRowToken: `00000000-0000-4000-8000-00000000000${index + 1}`,
      formBasis: index === target ? "Additional Insured" : null,
      evidence: [{ page: 1, text: `${coverage} policy row` }],
      limits: [{
        type: "Limit", amount: 1000000, statedValue: null, currency: "USD",
        evidence: { page: 1, text: `${coverage} limit 1000000` },
      }],
    })),
  });
  const audit = CoiExtractionReviewProposalSchema.shape.checkboxAudit.parse(
    selections.flatMap((items, policyIndex) => items.map((selection) => {
      const checked = policyIndex === target && selection === "Additional Insured";
      return {
        policyIndex, selection, state: checked ? "checked" : "unmarked",
        evidence: checked
          ? { page: 1, text, optionLabel: "ADDL INSD", mark: "X", markRelationship: "aligned-option", policyRow }
          : {
              page: 1, text: `${selection} blank in ${extraction.policies[policyIndex]!.coverage} row`,
              optionLabel: selection, mark: "blank", markRelationship: "same-row",
            },
      };
    })),
  )!;
  return { extraction, audit };
}

function issues(extraction: ReturnType<typeof fixture>["extraction"], audit: CoiCheckboxAudit) {
  return storedCoiAuditIssues(extraction, [{ label: "visual", audit, trustedStructuredEvidence: false }]);
}

test("same-page Additional Insured observations pass their GL/Auto row with equivalent wording", () => {
  for (const [target, row] of [[0, "Commercial General Liability"], [0, "CGL"], [1, "Automobile Liability"], [1, "Auto"]] as const) {
    for (const text of [`Visible X aligned with ADDL INSD in the ${row} row.`, "Independent observation", "Checkmark beside ADDL INSD."]) {
      const { extraction, audit } = fixture(target, row, text);
      assert.deepEqual(markIncompleteCoiExtraction(extraction, audit, visual).uncertainFields, []);
      assert.deepEqual(issues(extraction, audit), []);
      assert.deepEqual(validateCorrectedCoiExtraction(extraction, extraction, [], audit, visual).uncertainFields, []);
    }
  }
});

for (const [target, wrongRow] of [[1, "Commercial General Liability"], [0, "Automobile Liability"]] as const) {
  test(`same-page ${wrongRow} observation cannot be assigned to policy ${target} during extraction or approval`, () => {
    const { extraction, audit } = fixture(target, wrongRow);
    assert.match(markIncompleteCoiExtraction(extraction, audit, visual).uncertainFields.join(" "), /different coverage/);
    assert.match(issues(extraction, audit).join(" "), /different coverage/);
    assert.throws(() => validateCorrectedCoiExtraction(extraction, extraction, [], audit, visual), /different coverage/);
  });
}

test("arbitrary same-page row names remain actionable uncertainties rather than authority", () => {
  const { extraction, audit } = fixture(1, "row-1", "Independent observation");
  assert.match(markIncompleteCoiExtraction(extraction, audit, visual).uncertainFields.join(" "), /source-row association is ambiguous/);
  assert.throws(() => validateCorrectedCoiExtraction(extraction, extraction, [], audit, visual), /source-row association is ambiguous/);
});

test("a matching typed row does not erase a contradictory explicit prose row", () => {
  const { extraction, audit } = fixture(1, "Automobile Liability", "Visible X aligned with ADDL INSD in the Commercial General Liability row.");
  assert.match(issues(extraction, audit).join(" "), /different coverage/);
});

test("policy-number correction preserves the same source row and cannot clear a row mismatch", () => {
  const { extraction, audit } = fixture(0, "GL");
  const corrected = structuredClone(extraction);
  corrected.policies[0]!.policyNumber = "GL-CORRECTED";
  assert.equal(validateCorrectedCoiExtraction(extraction, corrected, [], audit, visual).policies[0]!.policyNumber, "GL-CORRECTED");
  const wrong = fixture(0, "Auto").audit;
  assert.throws(() => validateCorrectedCoiExtraction(extraction, corrected, [], wrong, visual), /different coverage/);
});

test("duplicate coverage rows need unique source evidence, not just matching coverage names", () => {
  const { extraction, audit } = fixture(0, "GL");
  extraction.policies.push({ ...structuredClone(extraction.policies[0]!), sourceRowToken: "00000000-0000-4000-8000-000000000003" });
  assert.match(issues(extraction, audit).join(" "), /source-row association is ambiguous/);
  extraction.policies[0]!.evidence = [{ page: 1, text: "GL upper source row" }];
  const positive = audit.find((item) => item.state === "checked")!;
  positive.evidence.policyRow = "GL upper source row";
  assert.doesNotMatch(issues(extraction, audit).join(" "), /source-row association is ambiguous/);
  positive.policyIndex = 2;
  assert.match(issues(extraction, audit).join(" "), /another policy's source evidence/);
});