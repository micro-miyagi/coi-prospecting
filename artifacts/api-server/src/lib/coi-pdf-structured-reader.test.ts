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
      const appearanceContents = field.appearanceText
        ? `BT /F1 10 Tf 0 0 Td (${field.appearanceText}) Tj ET`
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

const certificatePage: FixturePage = {
  text: [
    ["CERTIFICATE OF LIABILITY INSURANCE", 40, 720],
    ["COMMERCIAL GENERAL LIABILITY", 65, 402],
    ["OCCURRENCE", 180, 402],
    ["CLAIMS-MADE", 280, 402],
  ],
  fields: [
    { name: "Insured", value: "Example Roofing LLC", rect: [75, 600, 300, 616] },
    { name: "InsurerA", value: "Example Mutual Insurance", rect: [75, 560, 300, 576] },
    { name: "General Liability.Policy Number", value: "GL-12345", rect: [75, 395, 165, 409] },
    { name: "General Liability.Effective Date", value: "01/01/2025", rect: [75, 380, 165, 394] },
    { name: "General Liability.Expiration Date", value: "01/01/2026", rect: [170, 380, 260, 394] },
    { name: "General Liability.Occurrence", value: "Yes", type: "Btn", as: "Yes", rect: [165, 397, 178, 410] },
    { name: "General Liability.Claims-Made", value: "Off", type: "Btn", as: "Off", rect: [265, 397, 278, 410] },
  ],
};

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