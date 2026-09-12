import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CoiPdfRendererUnavailableError,
  renderPdfPages,
} from "./coi-pdf-renderer";
import { runCoiPdfRendererSmoke } from "./coi-pdf-renderer-smoke";
import {
  ensureCoiRendererReady,
  getCoiRendererReadiness,
  markCoiRendererUnavailable,
} from "./coi-pdf-renderer-readiness";

test("COI PDF renderer produces valid PNGs and cleans up on success and failure", async () => {
  await runCoiPdfRendererSmoke();
});

test("COI PDF renderer reports missing packaged infrastructure and cleans up", async () => {
  const directory = await mkdtemp(join(tmpdir(), "coi-renderer-unavailable-"));
  try {
    await assert.rejects(
      () => renderPdfPages(Buffer.from("%PDF-1.4\n%%EOF\n", "ascii"), 1, {
        tempDirectory: directory,
        pageRunnerPath: join(directory, "missing-renderer.mjs"),
      }),
      CoiPdfRendererUnavailableError,
    );
    assert.deepEqual(await readdir(directory), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("renderer readiness invalidates a successful cache after a midflight outage", async () => {
  assert.equal(await ensureCoiRendererReady({ force: true }), true);
  markCoiRendererUnavailable(new CoiPdfRendererUnavailableError("native binding vanished"));
  assert.equal(await ensureCoiRendererReady(), false);
  assert.equal(getCoiRendererReadiness().error, "native binding vanished");
});
