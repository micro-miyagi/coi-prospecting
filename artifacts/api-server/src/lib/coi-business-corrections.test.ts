import assert from "node:assert/strict";
import test from "node:test";
import { CoiExtractionSchema, matchCoiBusiness } from "./coi-extraction";

const baseExtraction = {
  documentType: "coi" as const,
  insuredLegalName: "Acme Roofing LLC",
  insuredDbas: [],
  insuredAddress: null,
  certificateHolder: null,
  agencyName: null,
  agencyAddress: null,
  producerName: null,
  issueDate: null,
  insurers: [],
  policies: [],
  uncertainFields: [],
  evidence: [{ page: 1, text: "INSURED" }],
};

type MatcherResult = unknown;
function matcherExecutor(...results: MatcherResult[]) {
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

function candidate(
  returnedBusinessRecordId: string,
  companyId: string,
  businessName: string,
  legalName: string | null = null,
  dbaName: string | null = null,
) {
  return { returnedBusinessRecordId, companyId, businessName, legalName, dbaName };
}

test("Business matching treats equivalent LLC and Inc forms as exact identity", async () => {
  const llc = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...baseExtraction, insuredLegalName: "Acme Roofing L.L.C." }),
    [candidate("REC-LLC", "CO-LLC", "Acme Roofing Limited Liability Company")],
    matcherExecutor([]),
  );
  assert.deepEqual(llc, {
    kind: "matched",
    match: { method: "exact", returnedBusinessRecordId: "REC-LLC", companyId: "CO-LLC" },
  });

  const incorporated = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...baseExtraction, insuredLegalName: "Acme Roofing Incorporated" }),
    [candidate("REC-INC", "CO-INC", "Acme Roofing Inc.")],
    matcherExecutor([]),
  );
  assert.deepEqual(incorporated, {
    kind: "matched",
    match: { method: "exact", returnedBusinessRecordId: "REC-INC", companyId: "CO-INC" },
  });
});

test("Business matching keeps meaningful words and different legal forms distinct", async () => {
  const meaningfulDifference = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...baseExtraction, insuredLegalName: "Acme Siding LLC" }),
    [candidate("REC-ROOFING", "CO-ROOFING", "Acme Roofing LLC")],
    matcherExecutor([]),
  );
  assert.equal(meaningfulDifference.kind, "unmatched");

  const differentForm = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...baseExtraction, insuredLegalName: "Acme Roofing Inc." }),
    [candidate("REC-LLC", "CO-LLC", "Acme Roofing LLC")],
    matcherExecutor([]),
  );
  assert.equal(differentForm.kind, "unmatched");
});

test("Business matching does not let a suffixless returned, alias, or direct name mask a conflicting legal form", async () => {
  const returnedConflict = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...baseExtraction, insuredLegalName: "Acme Roofing Inc." }),
    [candidate("REC-RETURNED", "CO-RETURNED", "Acme Roofing", "Acme Roofing LLC")],
    matcherExecutor([]),
  );
  assert.equal(returnedConflict.kind, "unmatched");

  const aliasConflict = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...baseExtraction, insuredLegalName: "Acme Roofing Inc." }),
    [candidate("REC-ALIAS", "CO-ALIAS", "Other Trade Name", "Acme Roofing LLC")],
    matcherExecutor([{ companyId: "CO-ALIAS", name: "Acme Roofing" }]),
  );
  assert.equal(aliasConflict.kind, "unmatched");

  const directConflict = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...baseExtraction, insuredLegalName: "Acme Roofing Inc." }),
    [candidate("REC-DIRECT", "CO-DIRECT", "Other Trade Name", "Acme Roofing LLC", "Acme Roofing")],
    matcherExecutor([]),
  );
  assert.equal(directConflict.kind, "unmatched");

  const exactWithConflictingAlias = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...baseExtraction, insuredLegalName: "Acme Roofing Inc." }),
    [candidate("REC-EXACT", "CO-EXACT", "Acme Roofing Inc.")],
    matcherExecutor([{ companyId: "CO-EXACT", name: "Acme Roofing LLC" }]),
  );
  assert.equal(exactWithConflictingAlias.kind, "unmatched");
});

test("Business matching preserves exact then alias then fallback precedence and stops on ambiguity", async () => {
  const exactAmbiguous = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...baseExtraction, insuredLegalName: "Acme Roofing LLC" }),
    [
      candidate("REC-ONE", "CO-ONE", "Acme Roofing LLC"),
      candidate("REC-TWO", "CO-TWO", "Acme Roofing L.L.C."),
    ],
    matcherExecutor(),
  );
  assert.equal(exactAmbiguous.kind, "ambiguous");

  const aliasAmbiguous = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...baseExtraction, insuredLegalName: "Acme Roofing" }),
    [
      candidate("REC-ONE", "CO-ONE", "First Trade"),
      candidate("REC-TWO", "CO-TWO", "Second Trade"),
    ],
    matcherExecutor([
      { companyId: "CO-ONE", name: "Acme Roofing" },
      { companyId: "CO-TWO", name: "Acme Roofing" },
    ]),
  );
  assert.equal(aliasAmbiguous.kind, "ambiguous");
});

test("Business matching stops on a conflicting unique exact candidate instead of falling back", async () => {
  const extraction = CoiExtractionSchema.parse({
    ...baseExtraction,
    insuredLegalName: "Acme Roofing Inc.",
  });
  const conflictedExact = await matchCoiBusiness(
    extraction,
    [
      candidate("REC-EXACT", "CO-EXACT", "Acme Roofing Incorporated", "Acme Roofing LLC"),
      candidate("REC-FALLBACK", "CO-FALLBACK", "Acme Roofing"),
    ],
    matcherExecutor([]),
  );
  assert.equal(conflictedExact.kind, "unmatched");

  const rawExactAmbiguity = await matchCoiBusiness(
    extraction,
    [
      candidate("REC-CONFLICTED", "CO-CONFLICTED", "Acme Roofing Inc.", "Acme Roofing LLC"),
      candidate("REC-OTHER", "CO-OTHER", "Acme Roofing Inc."),
    ],
    matcherExecutor(),
  );
  assert.equal(rawExactAmbiguity.kind, "ambiguous");

  const conflictedAlias = await matchCoiBusiness(
    extraction,
    [
      candidate("REC-ALIAS", "CO-ALIAS", "Other Trade", "Acme Roofing LLC"),
      candidate("REC-FALLBACK", "CO-FALLBACK", "Acme Roofing"),
    ],
    matcherExecutor([{ companyId: "CO-ALIAS", name: "Acme Roofing Inc." }]),
  );
  assert.equal(conflictedAlias.kind, "unmatched");

  const rawAliasAmbiguity = await matchCoiBusiness(
    extraction,
    [
      candidate("REC-ALIAS-CONFLICTED", "CO-ALIAS-CONFLICTED", "Other One", "Acme Roofing LLC"),
      candidate("REC-ALIAS-OTHER", "CO-ALIAS-OTHER", "Other Two"),
    ],
    matcherExecutor([
      { companyId: "CO-ALIAS-CONFLICTED", name: "Acme Roofing Inc." },
      { companyId: "CO-ALIAS-OTHER", name: "Acme Roofing Inc." },
    ]),
  );
  assert.equal(rawAliasAmbiguity.kind, "ambiguous");
});

test("Business matching compares address components in order and permits either partial direction", async () => {
  const extraction = CoiExtractionSchema.parse({
    ...baseExtraction,
    insuredLegalName: "Acme Roofing LLC",
    insuredAddress: "12 Main Street, Columbus OH 43215",
  });
  const matched = await matchCoiBusiness(
    extraction,
    [candidate("REC-ADDRESS", "CO-ADDRESS", "Acme Roofing LLC")],
    matcherExecutor([], [{
      addressLine1: "12 Main Street",
      addressLine2: null,
      city: null,
      state: null,
      zipCode: null,
    }]),
  );
  assert.equal(matched.kind, "matched");

  for (const [field, value] of [
    ["city", "Dayton"],
    ["state", "MI"],
    ["zipCode", "43000"],
  ] as const) {
    const conflicting = await matchCoiBusiness(
      extraction,
      [candidate("REC-ADDRESS", "CO-ADDRESS", "Acme Roofing LLC")],
      matcherExecutor([], [{
        addressLine1: "12 Main Street",
        addressLine2: null,
        city: field === "city" ? value : "Columbus",
        state: field === "state" ? value : "OH",
        zipCode: field === "zipCode" ? value : "43215",
      }]),
    );
    assert.equal(conflicting.kind, "unmatched", `stored ${field} must conflict`);
  }

  const storedCityOnly = await matchCoiBusiness(
    extraction,
    [candidate("REC-CITY", "CO-CITY", "Acme Roofing LLC")],
    matcherExecutor([], [{
      addressLine1: null,
      addressLine2: null,
      city: "Columbus",
      state: null,
      zipCode: null,
    }]),
  );
  assert.equal(storedCityOnly.kind, "matched");

  const singleLine = CoiExtractionSchema.parse({
    ...baseExtraction,
    insuredLegalName: "Acme Roofing LLC",
    insuredAddress: "12 Main Street Columbus OH 43215",
  });
  const singleLineMatched = await matchCoiBusiness(
    singleLine,
    [candidate("REC-SINGLE-LINE", "CO-SINGLE-LINE", "Acme Roofing LLC")],
    matcherExecutor([], [{
      addressLine1: "12 Main Street",
      addressLine2: null,
      city: "Columbus",
      state: "OH",
      zipCode: "43215",
    }]),
  );
  assert.equal(singleLineMatched.kind, "matched");

  const singleLineConflict = await matchCoiBusiness(
    singleLine,
    [candidate("REC-SINGLE-LINE", "CO-SINGLE-LINE", "Acme Roofing LLC")],
    matcherExecutor([], [{
      addressLine1: "12 Main Street",
      addressLine2: null,
      city: "Dayton",
      state: "OH",
      zipCode: "43215",
    }]),
  );
  assert.equal(singleLineConflict.kind, "unmatched");

  const reorderedStreet = await matchCoiBusiness(
    CoiExtractionSchema.parse({ ...extraction, insuredAddress: "Main 12" }),
    [candidate("REC-REORDERED", "CO-REORDERED", "Acme Roofing LLC")],
    matcherExecutor([], [{
      addressLine1: "12 Main",
      addressLine2: null,
      city: null,
      state: null,
      zipCode: null,
    }]),
  );
  assert.equal(reorderedStreet.kind, "unmatched");
});