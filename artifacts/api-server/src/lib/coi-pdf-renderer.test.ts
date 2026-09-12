import test from "node:test";
import { runCoiPdfRendererSmoke } from "./coi-pdf-renderer-smoke";

test("COI PDF renderer produces valid PNGs and cleans up on success and failure", async () => {
  await runCoiPdfRendererSmoke();
});
