import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import {
  countVendorLists,
  getDashboardPeriodBounds,
  isDateInDashboardPeriod,
} from "./lib/home-dashboard";

test("This Week begins Monday at midnight in America/New_York", () => {
  const bounds = getDashboardPeriodBounds(
    "This Week",
    new Date("2026-09-04T16:00:00Z"),
  );

  assert.equal(
    isDateInDashboardPeriod("2026-08-31T03:59:59Z", bounds),
    false,
  );
  assert.equal(
    isDateInDashboardPeriod("2026-08-31T04:00:00Z", bounds),
    true,
  );
  assert.equal(
    isDateInDashboardPeriod("2026-09-04T16:00:01Z", bounds),
    false,
  );
});

test("Today follows New York boundaries rather than the browser timezone", () => {
  const bounds = getDashboardPeriodBounds(
    "Today",
    new Date("2026-01-15T15:00:00Z"),
  );

  assert.equal(
    isDateInDashboardPeriod("2026-01-15T04:59:59Z", bounds),
    false,
  );
  assert.equal(
    isDateInDashboardPeriod("2026-01-15T05:00:00Z", bounds),
    true,
  );
});

test("period boundaries remain exact across daylight-saving transitions", () => {
  const springBounds = getDashboardPeriodBounds(
    "Today",
    new Date("2026-03-08T16:00:00Z"),
  );
  assert.equal(
    isDateInDashboardPeriod("2026-03-08T04:59:59.999Z", springBounds),
    false,
  );
  assert.equal(
    isDateInDashboardPeriod("2026-03-08T05:00:00.000Z", springBounds),
    true,
  );

  const fallBounds = getDashboardPeriodBounds(
    "This Week",
    new Date("2026-11-04T17:00:00Z"),
  );
  assert.equal(
    isDateInDashboardPeriod("2026-11-02T04:59:59.999Z", fallBounds),
    false,
  );
  assert.equal(
    isDateInDashboardPeriod("2026-11-02T05:00:00.000Z", fallBounds),
    true,
  );
});

test("events after the exact current instant are excluded", () => {
  const bounds = getDashboardPeriodBounds(
    "Today",
    new Date("2026-09-04T16:00:00.500Z"),
  );

  assert.equal(
    isDateInDashboardPeriod("2026-09-04T16:00:00.500Z", bounds),
    true,
  );
  assert.equal(
    isDateInDashboardPeriod("2026-09-04T16:00:00.501Z", bounds),
    false,
  );
});

test("Vendor Lists count distinct Stage 1 requests with returned records", () => {
  assert.equal(
    countVendorLists(
      [
        { recordsRequestId: "stage-1-a" },
        { recordsRequestId: "stage-1-a" },
        { recordsRequestId: "stage-1-b" },
        { recordsRequestId: "stage-2" },
      ],
      [
        { id: "stage-1-a", stage: "Stage 1" },
        { id: "stage-1-b", stage: "Stage 1" },
        { id: "stage-2", stage: "Stage 2" },
      ],
    ),
    2,
  );
});

test("Home page uses exact labels and 10-item limits", () => {
  const homeSrc = fs.readFileSync(new URL("./pages/home.tsx", import.meta.url), "utf-8");
  assert.match(homeSrc, />Custodians<\/h3>/);
  assert.match(homeSrc, />Vendor lists<\/h3>/);
  assert.match(homeSrc, />Vendors<\/h3>/);
  assert.match(homeSrc, />COIs<\/h3>/);
  assert.equal(homeSrc.match(/\.slice\(0,\s*10\)/g)?.length, 3);
  assert.match(homeSrc, /publicEntity\.officialName/);
});

test("App shell uses requested dimensions and active states", () => {
  const shellSrc = fs.readFileSync(new URL("./components/app-shell.tsx", import.meta.url), "utf-8");
  assert.match(shellSrc, /w-\[240px\]/);
  assert.match(shellSrc, /h-\[60px\]/);
  assert.match(shellSrc, /fixed inset-y-0 left-0/);
  assert.match(shellSrc, /md:ml-\[240px\]/);
  assert.match(shellSrc, /bg-\[\#F0F0F0\].*text-\[\#111111\]/);
  assert.match(shellSrc, /app-nav-item-inactive/);
  const themeSrc = fs.readFileSync(new URL("./index.css", import.meta.url), "utf-8");
  assert.match(
    themeSrc,
    /\.app-nav-item-inactive:hover[\s\S]*background-color:\s*#F5F5F5/,
  );
  assert.match(shellSrc, /border-\[\#E5E5E5\]/);
  assert.match(shellSrc, /whitespace-nowrap font-display text-\[24px\] font-bold/);
  assert.match(shellSrc, /data-testid="select-dashboard-period"/);
  assert.match(
    shellSrc,
    /useState<DashboardPeriod>\("Today"\)/,
  );
  assert.doesNotMatch(shellSrc, />MC</);
  assert.doesNotMatch(shellSrc, /navChildClass\s*=\s*\(isActive/);
});

test("App keeps Home and Custodian route mapping", () => {
  const appSrc = fs.readFileSync(new URL("./App.tsx", import.meta.url), "utf-8");
  assert.match(appSrc, /<Route path="\/" component=\{Home\}/);
  assert.match(
    appSrc,
    /<Route path="\/public-entities" component=\{PublicEntitiesList\}/,
  );
});

test("shared primitives use rounded-md corners", () => {
  const files = [
    "alert.tsx",
    "alert-dialog.tsx",
    "badge.tsx",
    "button.tsx",
    "card.tsx",
    "dialog.tsx",
    "input.tsx",
    "select.tsx",
    "textarea.tsx",
  ];
  files.forEach((file) => {
    const source = fs.readFileSync(
      new URL(`./components/ui/${file}`, import.meta.url),
      "utf-8",
    );
    assert.match(source, /rounded-md/);
  });
});