import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const source = (path: string) => readFile(new URL(path, import.meta.url), "utf8");

test("COI document reviews expose all certificate readings and raw provenance", async () => {
  const reading = await source("./components/coi-document-reading.tsx");
  assert.match(reading, /data\.certificates\?\.map/);
  assert.match(reading, /certificate\.extraction\.insuredLegalName/);
  assert.match(reading, /certificate\.pages\.join/);
  assert.match(reading, /checkboxAudit: certificate\.checkboxAudit/);
  assert.match(reading, /certificate\.sourceReadings\.map/);
  assert.match(reading, /Independent source readings/);
  assert.match(reading, /JSON\.stringify\(data\.readingProvenance/);
  assert.match(reading, /data\.documentPages\.map/);
  assert.match(reading, /No certificate will be saved by selecting only the first result/);
});

test("grouped and unresolved-page reviews cannot enable or submit single-certificate approval", async () => {
  const [reading, review] = await Promise.all([
    source("./components/coi-document-reading.tsx"),
    source("./components/coi-extraction-review.tsx"),
  ]);
  assert.match(reading, /data\.requiresDocumentReview === true/);
  assert.match(reading, /data\.certificates\?\.length \?\? 0\) > 1/);
  assert.match(review, /const canApprove = Boolean\(\s*!needsWholeDocumentReview\(proposal\)/);
  assert.match(review, /decision === 'approve' && needsWholeDocumentReview\(proposal\)\) return/);
  assert.match(review, /<CoiDocumentReading data=\{proposal\}/);
  assert.match(review, /!needsWholeDocumentReview\(proposal\) && <>/);
  assert.match(review, /button-reject-coi-extraction/);
  assert.match(review, /hasIndependentAuditConflict/);
  assert.match(review, /activeAuditConflict/);
  assert.match(review, /sourceBoundRows/);
  assert.match(review, /including a policy number/);
  assert.match(review, /readOnly=\{sourceBoundRows\}/);
});

test("COI review exposes the stored-only matching recheck action", async () => {
  const review = await source("./components/coi-extraction-review.tsx");
  assert.match(review, /useRecheckCoiExtractionMatching/);
  assert.match(review, /data: \{ confirmed: true \}/);
  assert.match(review, /Recheck matching/);
  assert.match(review, /does not read the PDF or request AI/i);
  assert.match(review, /getListCoiRecordsQueryKey/);
  assert.match(review, /proposal\?\.approvedExtraction \?\? proposal\?\.resolvedExtraction \?\? proposal\?\.extraction/);
  assert.match(review, /\(proposal\.resolvedExtraction \?\? proposal\.extraction\)\.uncertainFields/);
});