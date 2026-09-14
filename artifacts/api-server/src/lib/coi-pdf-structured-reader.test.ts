import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readStructuredCoiPdf } from "./coi-pdf-structured-reader";

type Field = {
  name: string;
  value: string;
  type?: "Tx" | "Btn";
  as?: string;
  appearanceText?: string;
  appearancePaint?: "vector" | "raster";
  rect?: [number, number, number, number];
};

type FixturePage = { text: Array<[string, number, number]>; fields: Field[] };

// Deliberately small, deterministic real PDFs. They exercise PDF.js parsing
// and AcroForm widgets rather than injecting prewritten reader results.
function serializePdf(objects: string[]) {
  let output = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(output));
    output += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(output);
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) output += `${String(offset).padStart(10, "0")} 00000 n \n`;
  output += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output, "latin1");
}

function fixturePdf(pages: FixturePage[]) {
  const objects: string[] = ["", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const pageIds: number[] = [];
  const allFieldIds: number[] = [];
  const add = (body: string) => (objects.push(body), objects.length);
  for (const model of pages) {
    const pageId = add("");
    pageIds.push(pageId);
    const contents = model.text.map(([text, x, y]) =>
      `BT /F1 11 Tf ${x} ${y} Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET`,
    ).join("\n");
    const contentId = add(`<< /Length ${Buffer.byteLength(contents)} >>\nstream\n${contents}\nendstream`);
    const fieldIds = model.fields.map((field) => {
      const [left, bottom, right, top] = field.rect ?? [35, 395, 48, 409];
      const value = field.value === "Off" ? "/Off" : `/${field.value}`;
      const appearance = field.as === undefined ? "" : ` /AS /${field.as}`;
      const ft = field.type ?? "Tx";
      const encodedValue = ft === "Tx" ? `(${field.value})` : value;
      const appearancePaint = field.appearancePaint === "vector"
        ? "0 0 4 4 re f"
        : field.appearancePaint === "raster"
          ? "BI /W 1 /H 1 /CS /DeviceGray /BPC 1 ID\n\u0000\nEI"
          : "";
      const appearanceText = field.appearanceText !== undefined
        ? `BT /F1 10 Tf 0 0 Td (${field.appearanceText}) Tj ET`
        : "";
      const appearanceContents = appearancePaint || field.appearanceText !== undefined
        ? `${appearancePaint}${appearancePaint && appearanceText ? "\n" : ""}${appearanceText}`
        : null;
      const appearanceId = appearanceContents
        ? add(`<< /Length ${Buffer.byteLength(appearanceContents)} /Resources << /Font << /F1 3 0 R >> >> >>\nstream\n${appearanceContents}\nendstream`)
        : null;
      const id = add(
        `<< /Type /Annot /Subtype /Widget /FT /${ft} /T (${field.name}) /V ${encodedValue}${appearance}` +
        (appearanceId ? ` /AP << /N ${appearanceId} 0 R >>` : "") +
        ` /Rect [${left} ${bottom} ${right} ${top}] /P ${pageId} 0 R >>`,
      );
      allFieldIds.push(id);
      return id;
    });
    objects[pageId - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >>` +
      ` /Contents ${contentId} 0 R /Annots [${fieldIds.map((id) => `${id} 0 R`).join(" ")}] >>`;
  }
  objects[0] = "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [" +
    allFieldIds.map((id) => `${id} 0 R`).join(" ") + "] >> >>";
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  return serializePdf(objects);
}

function rasterOnlyPdf() {
  // A 1-bit image XObject is enough to model a scanned page: no text layer,
  // no widgets, but a real page-painting raster operation visible to PDF.js.
  const content = "q 612 0 0 792 0 0 cm /Im1 Do Q";
  return serializePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 1 /Length 1 >>\nstream\n\u0000\nendstream",
  ]);
}

function completeRosterFields(carrier = "Fixture Mutual"): Field[] {
  return [
    { name: "InsurerA", value: carrier, appearanceText: carrier, rect: [75, 560, 300, 576] },
    { name: "InsurerB", value: "", appearanceText: "", rect: [75, 545, 300, 559] },
    { name: "InsurerC", value: "", appearanceText: "", rect: [75, 530, 300, 544] },
    { name: "InsurerD", value: "", appearanceText: "", rect: [75, 515, 300, 529] },
    { name: "InsurerE", value: "", appearanceText: "", rect: [75, 500, 300, 514] },
    { name: "InsurerF", value: "", appearanceText: "", rect: [75, 485, 300, 499] },
  ];
}

const certificatePage: FixturePage = {
  text: [
    ["CERTIFICATE OF LIABILITY INSURANCE", 40, 720],
    ["COMMERCIAL GENERAL LIABILITY", 65, 402],
    ["OCCURRENCE", 180, 402],
    ["CLAIMS-MADE", 280, 402],
  ],
  fields: [
    { name: "Insured", value: "Example Roofing LLC", rect: [75, 600, 300, 616] },
    ...completeRosterFields("Example Mutual Insurance"),
    { name: "General Liability.Policy Number", value: "GL-12345", rect: [75, 395, 165, 409] },
    { name: "General Liability.Effective Date", value: "01/01/2025", rect: [75, 380, 165, 394] },
    { name: "General Liability.Expiration Date", value: "01/01/2026", rect: [170, 380, 260, 394] },
    { name: "General Liability.Occurrence", value: "Yes", type: "Btn", as: "Yes", rect: [165, 397, 178, 410] },
    { name: "General Liability.Claims-Made", value: "Off", type: "Btn", as: "Off", rect: [265, 397, 278, 410] },
  ],
};

function directSelectionPage(fields: Field[], includePolicyNumber = true): FixturePage {
  const policyNumberField: Field = {
    name: "General Liability.Policy Number",
    value: "GL-DIRECT",
    rect: [75, 395, 165, 409],
  };
  return {
    text: [
      ["CERTIFICATE OF LIABILITY INSURANCE", 40, 720],
      ["COVERAGE", 40, 430],
      ["COMMERCIAL GENERAL LIABILITY", 65, 402],
      ["OCCURRENCE", 180, 402],
      ["CLAIMS-MADE", 280, 402],
      ["ADDL INSD", 175, 430],
      ["SUBR WVD", 200, 430],
    ],
    fields: [
      { name: "Insured", value: "Direct Evidence LLC", rect: [75, 600, 300, 616] },
      ...completeRosterFields(),
      ...(includePolicyNumber ? [policyNumberField] : []),
      ...fields,
    ],
  };
}

const originalFixtures = [
  {
    name: "bobs",
    hash: "fedb4bf106826b33e63171e2b6648539e17a9a69db160eec96d33c8193704f91",
    insured: "Bob's Roofing LLC",
    glPolicy: "LM89348845",
    autoPolicy: "LM334856",
  },
  {
    name: "sams",
    hash: "8415ac823a7a24aeb3d2773272191472ec8166ac44aefad172bc546f7fd1592d",
    insured: "Sam's Masonry LLC",
    glPolicy: "LM89348822",
    autoPolicy: "LM334893",
  },
] as const;

function auditState(
  document: Awaited<ReturnType<typeof readStructuredCoiPdf>>,
  policyIndex: number,
  selection: string,
) {
  return document.certificates[0]?.checkboxAudit.find((item) =>
    item.policyIndex === policyIndex && item.selection === selection,
  )?.state;
}

for (const fixture of originalFixtures) {
  test(`reads the SHA-checked original ${fixture.name} ACORD 25 without AI`, async () => {
    const bytes = await readFile(fileURLToPath(new URL(`./fixtures/coi/${fixture.name}.pdf`, import.meta.url)));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), fixture.hash);
    const document = await readStructuredCoiPdf(bytes);
    const certificate = document.certificates[0];
    assert.equal(document.certificates.length, 1);
    assert.equal(document.needsVisualFallback, false);
    assert.deepEqual(document.issues, []);
    assert.equal(certificate?.extraction.insuredLegalName, fixture.insured);
    assert.equal(certificate?.extraction.insurers[0], "Liberty Mutual");
    assert.equal(certificate?.extraction.issueDate, "2026-09-09");
    assert.deepEqual(certificate?.extraction.policies.map((policy) => ({
      coverage: policy.coverage, policyNumber: policy.policyNumber,
      effectiveDate: policy.effectiveDate, expirationDate: policy.expirationDate,
      carrier: policy.carrier, carrierIdentifier: policy.carrierIdentifier,
      limits: policy.limits.map((limit) => ({ type: limit.type, amount: limit.amount, currency: limit.currency })),
    })), [
      {
        coverage: "Commercial General Liability", policyNumber: fixture.glPolicy,
        effectiveDate: "2026-09-06", expirationDate: "2027-09-06",
        carrier: null, carrierIdentifier: null,
        limits: [
          { type: "Each Occurrence", amount: 1_000_000, currency: "USD" },
          { type: "General Aggregate", amount: 2_000_000, currency: "USD" },
        ],
      },
      {
        coverage: "Automobile Liability", policyNumber: fixture.autoPolicy,
        effectiveDate: "2026-09-06", expirationDate: "2027-06-06",
        carrier: null, carrierIdentifier: null,
        limits: [{ type: "Combined Single Limit", amount: 1_000_000, currency: "USD" }],
      },
    ]);
    assert.deepEqual(certificate?.extraction.insurerRoster?.map((entry) => ({
      letter: entry.letter, carrier: entry.carrier, naic: entry.naic,
    })), [{ letter: "A", carrier: "Liberty Mutual", naic: "23035" }]);
    assert.equal(certificate?.extraction.insurerRosterObservation?.status, "complete");
    assert.equal(certificate?.extraction.insurerRosterObservation?.evidence.length, 6);
    assert.deepEqual(
      certificate?.extraction.insurerRosterObservation?.evidence.map((item) => item.text.match(/INSURER ([A-F]):/)?.[1]),
      ["A", "B", "C", "D", "E", "F"],
    );
    assert.deepEqual(certificate?.extraction.policies.map((policy) => policy.insurerLetter), [null, null]);
    assert.equal(auditState(document, 0, "Occurrence"), "checked");
    assert.equal(auditState(document, 0, "Claims-Made"), "unmarked");
    assert.equal(auditState(document, 0, "Additional Insured"), "checked");
    assert.equal(auditState(document, 0, "Waiver of Subrogation"), "checked");
    assert.equal(auditState(document, 1, "Scheduled Auto"), "checked");
    assert.equal(auditState(document, 1, "Any Auto"), "unmarked");
    assert.equal(auditState(document, 1, "Additional Insured"), "unmarked");
    assert.equal(auditState(document, 1, "Waiver of Subrogation"), "unmarked");
    assert.equal(document.fields.find((field) => field.name?.includes("NamedInsured_FullName"))?.appearanceText, fixture.insured);
  });
}

test("reads a real fillable ACORD-shaped PDF through the isolated PDF.js reader", async () => {
  const document = await readStructuredCoiPdf(fixturePdf([certificatePage]));
  assert.equal(document.certificates.length, 1);
  const [certificate] = document.certificates;
  assert.equal(certificate.extraction.insuredLegalName, "Example Roofing LLC");
  assert.equal(certificate.extraction.policies[0]?.policyNumber, "GL-12345");
  assert.equal(certificate.extraction.policies[0]?.effectiveDate, "2025-01-01");
  assert.equal(certificate.extraction.policies[0]?.expirationDate, "2026-01-01");
  assert.equal(certificate.checkboxAudit.find((item) => item.selection === "Occurrence")?.state, "checked");
  assert.equal(certificate.checkboxAudit.find((item) => item.selection === "Claims-Made")?.state, "unmarked");
  assert.equal(document.fields.find((field) => field.name === "Insured")?.rawV, "Example Roofing LLC");
});

test("accepts aligned ADDL INSD and SUBR WVD text Y, X, and Yes values with stable direct evidence", async () => {
  const document = await readStructuredCoiPdf(fixturePdf([directSelectionPage([
    {
      name: "Certificate of Insurance General Liability Additional Insured Code",
      value: "Y",
      rect: [175, 395, 188, 409],
    },
    {
      name: "Policy General Liability Subrogation Waived Code",
      value: "X",
      rect: [200, 395, 213, 409],
    },
    { name: "General Liability.Occurrence", value: "Yes", rect: [165, 397, 178, 410] },
  ], false)]));
  assert.equal(document.needsVisualFallback, false);
  assert.equal(document.certificates[0]?.extraction.policies[0]?.policyNumber, null);
  assert.equal(auditState(document, 0, "Additional Insured"), "checked");
  assert.equal(auditState(document, 0, "Waiver of Subrogation"), "checked");
  assert.equal(auditState(document, 0, "Occurrence"), "checked");
  const additionalInsured = document.certificates[0]?.checkboxAudit.find((item) =>
    item.selection === "Additional Insured",
  );
  assert.match(additionalInsured?.evidence.text ?? "", /Additional Insured: .*\[field \d+R\].*@ 175,395,188,409: Y/);
});

test("marks blank and Off direct form cells unmarked but routes unknown nonblank statuses to visual fallback", async () => {
  const blanks = await readStructuredCoiPdf(fixturePdf([directSelectionPage([
    {
      name: "Certificate of Insurance General Liability Additional Insured Code",
      value: "",
      rect: [175, 395, 188, 409],
    },
    {
      name: "Policy General Liability Subrogation Waived Code",
      value: "Off",
      rect: [200, 395, 213, 409],
    },
  ])]));
  assert.equal(blanks.needsVisualFallback, false);
  assert.equal(auditState(blanks, 0, "Additional Insured"), "unmarked");
  assert.equal(auditState(blanks, 0, "Waiver of Subrogation"), "unmarked");

  const unknown = await readStructuredCoiPdf(fixturePdf([directSelectionPage([
    {
      name: "Certificate of Insurance General Liability Additional Insured Code",
      value: "MAYBE",
      rect: [175, 395, 188, 409],
    },
  ])]));
  assert.equal(auditState(unknown, 0, "Additional Insured"), "unclear");
  assert.equal(unknown.needsVisualFallback, true);
  assert.match(unknown.certificates[0]?.issues.join("\n") ?? "", /unrecognized or unverifiable value.*Additional Insured/i);
});

test("recognizes finite textual positive and negative status tokens without reinterpreting native button exports", async () => {
  const knownPositive = await readStructuredCoiPdf(fixturePdf([directSelectionPage([
    {
      name: "Certificate of Insurance General Liability Additional Insured Code",
      value: "true",
      rect: [175, 395, 188, 409],
    },
    {
      name: "Policy General Liability Subrogation Waived Code",
      value: "checked",
      rect: [200, 395, 213, 409],
    },
    { name: "General Liability.Occurrence", value: "1", rect: [165, 397, 178, 410] },
    // A native button export is a display-state name, not a textual negative.
    { name: "General Liability.Claims-Made", value: "No", type: "Btn", as: "No", rect: [265, 397, 278, 410] },
  ])]));
  assert.equal(knownPositive.needsVisualFallback, false);
  assert.equal(auditState(knownPositive, 0, "Additional Insured"), "checked");
  assert.equal(auditState(knownPositive, 0, "Waiver of Subrogation"), "checked");
  assert.equal(auditState(knownPositive, 0, "Occurrence"), "checked");
  assert.equal(auditState(knownPositive, 0, "Claims-Made"), "checked");

  const wordNegatives = await readStructuredCoiPdf(fixturePdf([directSelectionPage([
    {
      name: "Certificate of Insurance General Liability Additional Insured Code",
      value: "No",
      rect: [175, 395, 188, 409],
    },
    {
      name: "Policy General Liability Subrogation Waived Code",
      value: "N",
      rect: [200, 395, 213, 409],
    },
    { name: "General Liability.Occurrence", value: "false", rect: [165, 397, 178, 410] },
  ])]));
  assert.equal(wordNegatives.needsVisualFallback, false);
  assert.equal(auditState(wordNegatives, 0, "Additional Insured"), "unmarked");
  assert.equal(auditState(wordNegatives, 0, "Waiver of Subrogation"), "unmarked");
  assert.equal(auditState(wordNegatives, 0, "Occurrence"), "unmarked");

  const statusNegatives = await readStructuredCoiPdf(fixturePdf([directSelectionPage([
    {
      name: "Certificate of Insurance General Liability Additional Insured Code",
      value: "0",
      rect: [175, 395, 188, 409],
    },
    {
      name: "Policy General Liability Subrogation Waived Code",
      value: "unselected",
      rect: [200, 395, 213, 409],
    },
    { name: "General Liability.Occurrence", value: "unchecked", rect: [165, 397, 178, 410] },
  ])]));
  assert.equal(statusNegatives.needsVisualFallback, false);
  assert.equal(auditState(statusNegatives, 0, "Additional Insured"), "unmarked");
  assert.equal(auditState(statusNegatives, 0, "Waiver of Subrogation"), "unmarked");
  assert.equal(auditState(statusNegatives, 0, "Occurrence"), "unmarked");
});

test("does not infer a policy from blank ACORD template cells", async () => {
  const document = await readStructuredCoiPdf(fixturePdf([directSelectionPage([
    {
      name: "Certificate of Insurance General Liability Additional Insured Code",
      value: "",
      rect: [175, 395, 188, 409],
    },
    {
      name: "Policy General Liability Subrogation Waived Code",
      value: "Off",
      rect: [200, 395, 213, 409],
    },
  ], false)]));
  assert.deepEqual(document.certificates[0]?.extraction.policies, []);
  assert.match(document.certificates[0]?.issues.join("\n") ?? "", /no safely mapped policy rows/i);
});

test("routes /V and /AS conflicts and refuses a named checkbox placed beside another option", async () => {
  const wrongNeighbor = structuredClone(certificatePage);
  wrongNeighbor.fields = wrongNeighbor.fields.map((field) => field.name.endsWith("Occurrence")
    ? { ...field, value: "Yes", as: "Off", rect: [265, 397, 278, 410] }
    : field);
  const document = await readStructuredCoiPdf(fixturePdf([wrongNeighbor]));
  assert.equal(document.needsVisualFallback, true);
  assert.match(document.issues.join("\n"), /\/V and \/AS disagreement/);
  assert.equal(document.certificates[0]?.checkboxAudit.find((item) => item.selection === "Occurrence")?.state, "unclear");
});

test("refuses an otherwise current checkbox value placed beside its neighboring option", async () => {
  const wrongNeighbor = structuredClone(certificatePage);
  wrongNeighbor.fields = wrongNeighbor.fields.map((field) => field.name.endsWith("Occurrence")
    ? { ...field, value: "X", as: "X", rect: [265, 397, 278, 410] }
    : field);
  const document = await readStructuredCoiPdf(fixturePdf([wrongNeighbor]));
  assert.equal(document.fields.find((field) => field.name?.endsWith("Occurrence"))?.vAndAppearanceConflict, false);
  assert.equal(document.needsVisualFallback, true);
  assert.equal(auditState(document, 0, "Occurrence"), "unclear");
  assert.match(document.certificates[0]?.issues.join("\n") ?? "", /not aligned with the printed Occurrence label/i);
});

test("refuses a standardized-column selection when a different printed option is nearer", async () => {
  const document = await readStructuredCoiPdf(fixturePdf([directSelectionPage([
    {
      name: "Certificate of Insurance General Liability Additional Insured Code",
      value: "Y",
      // This still falls inside the broad ADDL INSD standard column, but is
      // materially closer to the explicitly printed SUBR WVD column heading.
      rect: [190, 395, 200, 409],
    },
  ])]));
  assert.equal(auditState(document, 0, "Additional Insured"), "unclear");
  assert.equal(document.needsVisualFallback, true);
  assert.match(document.certificates[0]?.issues.join("\n") ?? "", /not aligned with the printed Additional Insured label/i);
});

test("routes a stale text appearance instead of trusting its /V", async () => {
  const stale = structuredClone(certificatePage);
  stale.fields = stale.fields.map((field) => field.name === "Insured"
    ? { ...field, appearanceText: "Old Insured LLC" }
    : field);
  const document = await readStructuredCoiPdf(fixturePdf([stale]));
  assert.equal(document.needsVisualFallback, true);
  assert.match(document.issues.join("\n"), /rendered appearance that differs from \/V/);
  assert.equal(document.fields.find((field) => field.name === "Insured")?.appearanceComparison, "conflict");
});

test("preserves explicit and blank insurer letters; carrier inference is a later guarded decision", async () => {
  const zeroLimit: FixturePage = {
    text: [
      ["CERTIFICATE OF LIABILITY INSURANCE", 40, 720],
      ["COMMERCIAL GENERAL LIABILITY", 65, 402],
      ["$", 65, 402],
    ],
    fields: [
      { name: "Insured", value: "Zero Limit LLC", rect: [75, 600, 300, 616] },
      ...completeRosterFields("Roster-Only Mutual"),
      {
        name: "Policy General Liability Insurer Letter Code",
        value: "A",
        rect: [50, 395, 63, 409],
      },
      {
        name: "General Liability.NAIC Code",
        value: "99999",
        rect: [50, 380, 63, 394],
      },
      {
        name: "General Liability.Each Occurrence Limit Amount",
        value: "0",
        rect: [75, 395, 165, 409],
      },
    ],
  };
  const document = await readStructuredCoiPdf(fixturePdf([zeroLimit]));
  const policy = document.certificates[0]?.extraction.policies[0];
  assert.equal(policy?.policyNumber, null);
  assert.equal(policy?.carrier, "Roster-Only Mutual");
  assert.equal(policy?.carrierIdentifier, "99999");
  assert.equal(policy?.insurerLetter, "A");
  assert.equal(policy?.insurerLetterObservation?.state, "present");
  assert.deepEqual(policy?.limits.map((limit) => ({
    type: limit.type, amount: limit.amount, statedValue: limit.statedValue, currency: limit.currency,
  })), [{
    type: "Each Occurrence", amount: 0, statedValue: null, currency: "USD",
  }]);
  assert.match(policy?.evidence.map((item) => item.text).join("\n") ?? "", /\[field \d+R\].*@ 75,395,165,409: 0/);

  const blankLetter = structuredClone(zeroLimit);
  blankLetter.fields = blankLetter.fields.map((field) => field.name === "Policy General Liability Insurer Letter Code"
    ? { ...field, value: "" }
    : field);
  const withoutLetter = await readStructuredCoiPdf(fixturePdf([blankLetter]));
  assert.equal(withoutLetter.certificates[0]?.extraction.policies[0]?.carrier, null);
  assert.equal(withoutLetter.certificates[0]?.extraction.policies[0]?.carrierIdentifier, "99999");
  assert.equal(withoutLetter.certificates[0]?.extraction.policies[0]?.insurerLetter, null);
  assert.equal(withoutLetter.certificates[0]?.extraction.policies[0]?.insurerLetterObservation?.state, "unreadable");
  assert.match(
    withoutLetter.certificates[0]?.extraction.policies[0]?.insurerLetterObservation?.evidence.text ?? "",
    /^INSR LTR: blank;/,
  );
});

test("does not treat one populated roster line as proof of the complete A-F roster", async () => {
  const incomplete = directSelectionPage([], false);
  incomplete.fields = incomplete.fields.filter((field) => field.name !== "InsurerF");
  const document = await readStructuredCoiPdf(fixturePdf([incomplete]));
  assert.equal(document.certificates[0]?.extraction.insurerRosterObservation?.status, "unknown");
  assert.deepEqual(
    document.certificates[0]?.extraction.insurerRoster?.map((entry) => entry.letter),
    ["A"],
  );
  assert.equal(document.needsVisualFallback, true);
});

test("requires a retained comparable appearance before calling a blank INSR LTR blank", async () => {
  const trustedBlank = directSelectionPage([
    {
      name: "Policy General Liability Insurer Letter Code",
      value: "",
      appearanceText: "",
      rect: [50, 395, 63, 409],
    },
  ]);
  const trusted = await readStructuredCoiPdf(fixturePdf([trustedBlank]));
  const trustedObservation = trusted.certificates[0]?.extraction.policies[0]?.insurerLetterObservation;
  assert.equal(trustedObservation?.state, "blank");
  assert.match(trustedObservation?.evidence.text ?? "", /^INSR LTR: blank;/);
  assert.equal(trusted.needsVisualFallback, false);

  const ambiguousBlank = directSelectionPage([
    {
      name: "Policy General Liability Insurer Letter Code",
      value: "",
      rect: [50, 395, 63, 409],
    },
  ]);
  const ambiguous = await readStructuredCoiPdf(fixturePdf([ambiguousBlank]));
  const ambiguousObservation = ambiguous.certificates[0]?.extraction.policies[0]?.insurerLetterObservation;
  assert.equal(ambiguousObservation?.state, "unreadable");
  assert.match(ambiguousObservation?.evidence.text ?? "", /^INSR LTR: blank;/);
  assert.equal(ambiguous.needsVisualFallback, true);
});

test("does not treat non-text AP paint as proof of a blank roster slot or INSR LTR", async () => {
  for (const appearancePaint of ["vector", "raster"] as const) {
    const painted = directSelectionPage([
      {
        name: "Policy General Liability Insurer Letter Code",
        value: "",
        appearancePaint,
        rect: [50, 395, 63, 409],
      },
    ]);
    painted.fields = painted.fields.map((field) => field.name === "InsurerB"
      ? { ...field, appearancePaint }
      : field);
    const document = await readStructuredCoiPdf(fixturePdf([painted]));
    assert.equal(
      document.fields.find((field) => field.name === "InsurerB")?.appearanceHasNonTextPaint,
      true,
    );
    assert.equal(
      document.fields.find((field) => field.name === "Policy General Liability Insurer Letter Code")
        ?.appearanceHasNonTextPaint,
      true,
    );
    assert.equal(
      document.certificates[0]?.extraction.insurerRosterObservation?.status,
      "unreadable",
      `${appearancePaint} roster AP paint must not prove blank`,
    );
    assert.equal(
      document.certificates[0]?.extraction.policies[0]?.insurerLetterObservation?.state,
      "unreadable",
      `${appearancePaint} letter AP paint must not prove blank`,
    );
    assert.equal(document.needsVisualFallback, true);
  }
});

test("identifies actual raster-only PDF pages as unknown, not blank", async () => {
  const document = await readStructuredCoiPdf(rasterOnlyPdf());
  assert.deepEqual(document.pages.map((page) => page.kind), ["unknown"]);
  assert.equal(document.needsVisualFallback, true);
  assert.match(document.pages[0]?.evidence ?? "", /No recognized fillable/);
});

test("keeps a policy-number-linked continuation separate and preserves unfamiliar flattened pages", async () => {
  const continuation: FixturePage = {
    text: [["CONTINUATION SCHEDULE GL-12345", 40, 720]],
    fields: [],
  };
  const flattened: FixturePage = { text: [["unfamiliar scanned or flattened form", 40, 720]], fields: [] };
  const document = await readStructuredCoiPdf(fixturePdf([certificatePage, continuation, flattened]));
  assert.deepEqual(document.certificates[0]?.pages, [1, 2]);
  assert.deepEqual(document.pages.map((page) => page.kind), ["certificate", "continuation", "unknown"]);
  assert.equal(document.certificates[0]?.extraction.insurerRosterObservation?.status, "unknown");
  assert.equal(document.needsVisualFallback, true);
  const withoutUnknownPage = await readStructuredCoiPdf(fixturePdf([certificatePage, continuation]));
  assert.deepEqual(withoutUnknownPage.certificates[0]?.pages, [1, 2]);
  assert.equal(withoutUnknownPage.needsVisualFallback, true, "association must not silently skip reading continuation data");
});

test("vector-only content without a text layer is not discarded as blank", async () => {
  const contents = "0 0 0 rg 100 100 80 80 re f";
  const bytes = serializePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents 4 0 R >>",
    `<< /Length ${contents.length} >>\nstream\n${contents}\nendstream`,
  ]);
  const document = await readStructuredCoiPdf(bytes);
  assert.equal(document.pages[0]?.kind, "unknown");
  assert.equal(document.needsVisualFallback, true);
});

test("actual two-certificate PDF keeps separate identities, policy values, and evidence pages", async () => {
  const second = structuredClone(certificatePage);
  second.fields = second.fields.map((field) =>
    field.name === "Insured" ? { ...field, value: "Another Insured LLC" } :
    field.name === "General Liability.Policy Number" ? { ...field, value: "GL-SECOND" } : field
  );
  const document = await readStructuredCoiPdf(fixturePdf([certificatePage, second]));
  assert.equal(document.certificates.length, 2);
  assert.deepEqual(document.certificates.map((certificate) => certificate.pages), [[1], [2]]);
  assert.deepEqual(document.certificates.map((certificate) => certificate.extraction.insuredLegalName),
    ["Example Roofing LLC", "Another Insured LLC"]);
  assert.deepEqual(document.certificates.map((certificate) => certificate.extraction.policies[0]?.policyNumber),
    ["GL-12345", "GL-SECOND"]);
  for (const [index, certificate] of document.certificates.entries()) {
    assert.ok(certificate.extraction.policies.every((policy) =>
      policy.evidence.every((evidence) => evidence.page === index + 1)));
  }
});