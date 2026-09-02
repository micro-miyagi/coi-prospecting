import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

async function source(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Review Queue UI keeps the routed read-only surface wired", async () => {
  const [app, shell, list, detail] = await Promise.all([
    source("./App.tsx"),
    source("./components/app-shell.tsx"),
    source("./pages/review-items-list.tsx"),
    source("./pages/review-item-detail.tsx"),
  ]);

  assert.match(app, /path="\/review-items" component=\{ReviewItemsList\}/);
  assert.match(app, /path="\/review-items\/:id" component=\{ReviewItemDetail\}/);
  assert.match(shell, /href="\/review-items"/);
  assert.match(list, /useListReviewItems/);
  assert.match(list, /useState<'all' \| StatusFilter>\('Open'\)/);
  assert.match(list, /select-filter-review-status/);
  assert.match(list, /select-filter-review-type/);
  assert.match(list, /<span>Created<\/span>/);
  assert.match(list, /item\.createdAt/);
  assert.doesNotMatch(list, /<span>Updated<\/span>/);
  assert.doesNotMatch(list, /item\.updatedAt/);
  assert.match(list, /loading-review-items/);
  assert.match(list, /error-review-items/);
  assert.match(list, /empty-review-items/);
  assert.match(detail, /useGetReviewItem/);
  assert.match(detail, /loading-review-item-detail/);
  assert.match(detail, /error-review-item-detail/);
  assert.doesNotMatch(
    list + detail,
    /button-(approve|reject|resolve)|use(Create|Update|Delete).*ReviewItem/i,
  );
});