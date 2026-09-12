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
  assert.match(detail, /background worker/);
  assert.match(detail, /worker will prepare and send the request when existing send controls permit it/);
  assert.match(detail, /does not resume a paused queue or send immediately/);
  assert.match(detail, /loading-review-item-detail/);
  assert.match(detail, /error-review-item-detail/);
  assert.match(detail, /returned-business-identity/);
  assert.match(detail, /link-resolve-business-identity/);
  assert.match(detail, /matching name alone does not prove/i);
  assert.doesNotMatch(
    list + detail,
    /button-(approve|reject|resolve)|use(Create|Update|Delete).*ReviewItem/i,
  );
});

test("Vendor List proposals have narrowly scoped preparation and decision controls", async () => {
  const [sourceFiles, detail, vendorReview] = await Promise.all([
    source("./components/source-files-section.tsx"),
    source("./pages/review-item-detail.tsx"),
    source("./components/vendor-list-review.tsx"),
  ]);

  assert.match(sourceFiles, /Prepare vendor list/);
  assert.match(sourceFiles, /dialog-prepare-vendor-list/);
  assert.match(sourceFiles, /useGetVendorListHeaders/);
  assert.match(sourceFiles, /vendor-list-headers/);
  assert.match(sourceFiles, /select-vendor-name-column/);
  assert.match(sourceFiles, /select-vendor-number-column/);
  assert.match(sourceFiles, /header\.index === vendorNumberColumn/);
  assert.match(sourceFiles, /header\.index === vendorNameColumn/);
  assert.match(sourceFiles, /vendorNameColumn,/);
  assert.match(sourceFiles, /vendorNumberColumn,/);
  assert.match(sourceFiles, /request\.shortTitle/);
  assert.match(detail, /stage-one-vendor-list/);
  assert.match(vendorReview, /Approve Vendor List/);
  assert.match(vendorReview, /Reject Vendor List/);
  assert.match(vendorReview, /Invalid rows prevent approval/);
  assert.match(vendorReview, /useApproveVendorList/);
  assert.match(vendorReview, /useRejectVendorList/);
  assert.match(vendorReview, /Selected name column/);
  assert.match(vendorReview, /Selected number column/);
});

test("Custodian recovery reads Wouter query parameters separately from the pathname", async () => {
  const detail = await source("./pages/public-entity-detail.tsx");

  assert.match(detail, /useSearch/);
  assert.match(detail, /const search = useSearch\(\)/);
  assert.match(detail, /new URLSearchParams\(search\)/);
  assert.doesNotMatch(detail, /location\.split\(['"]\?['"]\)/);
});