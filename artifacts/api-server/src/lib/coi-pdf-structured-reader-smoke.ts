import assert from "node:assert/strict";
import { createRendererFixturePdf } from "./coi-pdf-renderer-smoke";
import { readStructuredCoiPdf } from "./coi-pdf-structured-reader";

/** Verifies the shipped reader can start its adjacent PDF.js child runner. */
export async function runCoiStructuredReaderSmoke() {
  const document = await readStructuredCoiPdf(createRendererFixturePdf());
  assert.equal(document.pages.length, 2);
  assert.equal(document.fields.length, 0);
  assert.equal(document.needsVisualFallback, true);
}