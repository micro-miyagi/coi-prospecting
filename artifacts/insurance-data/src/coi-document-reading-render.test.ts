import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CoiExtraction } from "@workspace/api-client-react";
import { CoiDocumentReading, needsWholeDocumentReview } from "./components/coi-document-reading";

const extraction = (name: string): CoiExtraction => ({
  documentType: "coi", insuredLegalName: name, insuredDbas: [],
  insuredAddress: null, certificateHolder: null, agencyName: null,
  agencyAddress: null, producerName: null, issueDate: null,
  insurers: [], policies: [], uncertainFields: [], evidence: [],
});

test("separate certificates and an unassociated page remain visible without a save-first action", () => {
  const data = {
    certificates: [
      { id: "certificate-1", pages: [1, 2], extraction: extraction("FIRST INSURED"), method: "acroform" },
      { id: "certificate-2", pages: [3], extraction: extraction("SECOND INSURED"), method: "visual" },
    ],
    documentPages: [
      { page: 1, kind: "certificate", certificateId: "certificate-1", evidence: "Certificate page." },
      { page: 2, kind: "continuation", certificateId: "certificate-1", evidence: "Same policy." },
      { page: 3, kind: "certificate", certificateId: "certificate-2", evidence: "Separate certificate." },
      { page: 4, kind: "unknown", certificateId: null, evidence: "Association unclear." },
    ],
    documentIssues: ["Page 4 cannot be associated safely."],
    readingProvenance: { fields: [{ name: "FieldName", value: "ORIGINAL VALUE", page: 1 }] },
  };
  assert.equal(needsWholeDocumentReview(data), true);
  const html = renderToStaticMarkup(createElement(CoiDocumentReading, { data }));
  for (const text of ["FIRST INSURED", "SECOND INSURED", "Page 4", "Association unresolved", "ORIGINAL VALUE"]) {
    assert.ok(html.includes(text), `renders ${text}`);
  }
  assert.ok(html.includes("cannot save multiple certificates"));
  assert.ok(!html.includes("<button"));
});

test("single-certificate provenance stays inspectable and legacy proposals remain compatible", () => {
  assert.equal(needsWholeDocumentReview({}), false);
  assert.equal(renderToStaticMarkup(createElement(CoiDocumentReading, { data: {} })), "");
  const data = {
    certificates: [{ id: "certificate-1", pages: [1], extraction: extraction("ONE INSURED"), method: "acroform" }],
    readingProvenance: { fieldName: "NamedInsured_FullName_A[0]" },
  };
  assert.equal(needsWholeDocumentReview(data), false);
  const html = renderToStaticMarkup(createElement(CoiDocumentReading, { data }));
  assert.ok(html.includes("ONE INSURED"));
  assert.ok(html.includes("NamedInsured_FullName_A[0]"));
  assert.ok(!html.includes("Document-level review required"));
  assert.equal(needsWholeDocumentReview({ ...data, requiresDocumentReview: true }), true);
});