import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("source-file finalization enqueues COI extraction in its transaction", async () => {
  const source = await readFile(new URL("./source-files.ts", import.meta.url), "utf8");
  const transaction = source.match(
    /db\.transaction\(async \(tx\) => \{([\s\S]*?)\n\s*\}\);/,
  )?.[1];
  assert.ok(transaction, "finalization must use a database transaction");
  assert.match(transaction, /tx\.insert\(deliverySourceFilesTable\)/);
  assert.match(transaction, /await enqueueCoiExtraction\(inserted, tx\)/);
});