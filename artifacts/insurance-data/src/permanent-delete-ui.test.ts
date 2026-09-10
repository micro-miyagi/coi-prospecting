import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL("./components/permanent-delete-action.tsx", import.meta.url);
const entityPageUrl = new URL("./pages/public-entity-detail.tsx", import.meta.url);
const requestPageUrl = new URL("./pages/records-request-detail.tsx", import.meta.url);

test("detail headers expose only menu-based permanent deletion", async () => {
  const [component, entityPage, requestPage] = await Promise.all([
    readFile(componentUrl, "utf8"),
    readFile(entityPageUrl, "utf8"),
    readFile(requestPageUrl, "utf8"),
  ]);
  assert.match(entityPage, /PermanentDeleteAction id=\{entity\.id\} type="Custodian"/);
  assert.match(requestPage, /PermanentDeleteAction id=\{request\.id\} type="Request"/);
  assert.match(component, /DropdownMenu/);
  assert.match(component, /> Delete\s*</);
  assert.doesNotMatch(entityPage, /button-open-delete/);
  assert.doesNotMatch(requestPage, /button-open-delete/);
});

test("confirmation names scope, preserves records, handles stale errors, and navigates", async () => {
  const component = await readFile(componentUrl, "utf8");
  assert.match(component, /preview\.targetName/);
  assert.match(component, /preview\.counts/);
  assert.match(component, /linkedStage2Requests/);
  assert.match(component, /preview\.preserved/);
  assert.match(component, /<AlertDialogCancel[^>]*>Cancel<\/AlertDialogCancel>/);
  assert.match(component, /`Delete \$\{type\}`/);
  assert.match(component, /previewQuery\.isFetching/);
  assert.match(component, /setNeedsReconfirmation\(true\)/);
  assert.match(component, /queryClient\.invalidateQueries\(\{ refetchType: 'none' \}\)/);
  assert.match(component, /'\/public-entities'/);
  assert.match(component, /'\/records-requests'/);
  assert.match(component, /role="alert"/);
});