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

test("previous and current calendar presets use exact New York boundaries", () => {
  const now = new Date("2026-09-04T16:00:00Z");
  const cases = [
    ["Yesterday", "2026-09-03T04:00:00.000Z", "2026-09-04T03:59:59.999Z"],
    ["Last Week", "2026-08-24T04:00:00.000Z", "2026-08-31T03:59:59.999Z"],
    ["Last Month", "2026-08-01T04:00:00.000Z", "2026-09-01T03:59:59.999Z"],
    ["Last Quarter", "2026-04-01T04:00:00.000Z", "2026-07-01T03:59:59.999Z"],
    ["This Year", "2026-01-01T05:00:00.000Z", "2026-09-04T16:00:00.000Z"],
    ["Last Year", "2025-01-01T05:00:00.000Z", "2026-01-01T04:59:59.999Z"],
  ] as const;

  for (const [period, expectedStart, expectedEnd] of cases) {
    const bounds = getDashboardPeriodBounds(period, now);
    assert.equal(new Date(bounds.startKey).toISOString(), expectedStart);
    assert.equal(new Date(bounds.endKey).toISOString(), expectedEnd);
  }
});

test("Custom includes complete selected New York calendar dates", () => {
  const bounds = getDashboardPeriodBounds(
    "Custom",
    new Date("2026-09-04T16:00:00Z"),
    { start: "2026-08-10", end: "2026-08-12" },
  );
  assert.equal(new Date(bounds.startKey).toISOString(), "2026-08-10T04:00:00.000Z");
  assert.equal(new Date(bounds.endKey).toISOString(), "2026-08-13T03:59:59.999Z");

  const invalid = getDashboardPeriodBounds(
    "Custom",
    new Date("2026-09-04T16:00:00Z"),
    { start: "2026-08-12", end: "2026-08-10" },
  );
  assert.equal(invalid.startKey, Number.POSITIVE_INFINITY);
  assert.equal(invalid.endKey, Number.NEGATIVE_INFINITY);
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

test("Dashboard uses requested metrics, compact engine control, and 10-item limits", () => {
  const homeSrc = fs.readFileSync(new URL("./pages/home.tsx", import.meta.url), "utf-8");
  const engineSrc = fs.readFileSync(new URL("./components/automatic-engine-control.tsx", import.meta.url), "utf-8");
  const queueSrc = fs.readFileSync(new URL("./components/gmail-send-queue-status.tsx", import.meta.url), "utf-8");
  assert.match(homeSrc, />Custodians<\/h3>/);
  assert.match(homeSrc, />Businesses<\/h3>/);
  assert.match(homeSrc, />Risk Profiles<\/h3>/);
  assert.doesNotMatch(homeSrc, />Vendor lists<\/h3>/);
  assert.doesNotMatch(homeSrc, />COIs<\/h3>/);
  assert.match(homeSrc, /useListCommercialRiskProfiles/);
  for (const label of [
    "Subscribed Risk Profiles",
    "Active Buyers",
    "Active Subscriptions",
    "Average Subscriptions Per Buyer",
    "Average Subscriptions Per Risk Profile",
    "Annual Recurring Revenue \\(ARR\\)",
    "Profiles Overdue for Enrichment",
    "Gross Margin",
    "Subscription Renewal Rate",
  ]) {
    assert.match(homeSrc, new RegExp(label));
  }
  assert.match(homeSrc, /placeholderMetrics\.map/);
  assert.match(homeSrc, />—<\/div>/);
  assert.equal(homeSrc.match(/\.slice\(0,\s*10\)/g)?.length, 3);
  assert.match(homeSrc, /publicEntity\.officialName/);
  assert.doesNotMatch(homeSrc, /<AutomaticEngineControl \/>/);
  assert.match(engineSrc, /Start engine/);
  assert.match(engineSrc, /Pause engine/);
  assert.match(engineSrc, /automatic-engine-control/);
  assert.match(engineSrc, /data-testid="button-start-engine"/);
  assert.match(engineSrc, /onClick=\{start\}/);
  assert.doesNotMatch(engineSrc, /Start automatic engine\?/);
  assert.doesNotMatch(engineSrc, /dialog-start-engine/);
  assert.doesNotMatch(engineSrc, /button-confirm-start-engine/);
  assert.doesNotMatch(engineSrc, /AlertDialog/);
  assert.doesNotMatch(engineSrc, /No new automatic work starts/);
  assert.doesNotMatch(engineSrc, /existing pipeline can create and send eligible requests/);
  assert.doesNotMatch(engineSrc, /<section/);
  assert.match(engineSrc, /refetchInterval: 15_000/);
  assert.match(engineSrc, /onSettled/);
  assert.match(engineSrc, /Reloading the persisted engine state/);
  assert.doesNotMatch(queueSrc, /button-resume-queue/);
  assert.doesNotMatch(queueSrc, /button-pause-queue/);
  assert.match(queueSrc, /Manage engine on Dashboard/);
});

test("App shell uses requested dimensions, grouped navigation, and active states", () => {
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
  assert.match(shellSrc, /border-\[\#DDDDDD\]/);
  assert.match(shellSrc, /whitespace-nowrap font-display text-\[24px\] font-bold/);
  assert.match(shellSrc, /data-testid="select-dashboard-period"/);
  assert.match(shellSrc, />Dashboard<\/Link>/);
  assert.match(shellSrc, />Work Queue<\/Link>/);
  assert.match(shellSrc, />Businesses<\/Link>/);
  assert.doesNotMatch(shellSrc, />Vendors<\/Link>/);
  assert.doesNotMatch(shellSrc, />Review Queue<\/Link>/);
  assert.doesNotMatch(shellSrc, /data-testid="heading-dashboard"/);
  assert.match(shellSrc, /<AutomaticEngineControl \/>/);
  assert.match(
    shellSrc,
    /useState<DashboardPeriod>\("Today"\)/,
  );
  for (const option of [
    "Today",
    "Yesterday",
    "This Week",
    "Last Week",
    "This Month",
    "Last Month",
    "This Quarter",
    "Last Quarter",
    "This Year",
    "Last Year",
    "Custom",
  ]) {
    assert.match(shellSrc, new RegExp(`value="${option}"`));
  }
  assert.match(shellSrc, /input-custom-range-start/);
  assert.match(shellSrc, /input-custom-range-end/);
  assert.match(shellSrc, /customRangeAutoOpeningRef\.current = true/);
  assert.match(shellSrc, /setCustomRangeOpen\(true\)/);
  assert.doesNotMatch(shellSrc, /CalendarRange/);
  assert.doesNotMatch(shellSrc, /button-custom-dashboard-range/);
  assert.match(shellSrc, /button-cancel-custom-range/);
  assert.match(shellSrc, /button-apply-custom-range/);
  assert.doesNotMatch(shellSrc, /Dates use America\/New_York/);
  assert.doesNotMatch(shellSrc, />MC</);
  assert.match(shellSrc, /const NavContent/);
  assert.match(shellSrc, /href="\/public-entities".*navItemClass\(isCustodians\)/);
  assert.match(shellSrc, /href="\/review-items".*navItemClass\(isReview\)/);
  assert.match(shellSrc, /href="\/commercial-risk-profiles".*navItemClass\(isRisk \|\| isCOIs\)/);
  assert.doesNotMatch(shellSrc, /href="\/coi-records".*aria-label="Primary navigation"/);
  assert.match(shellSrc, />Enrichment<\/span>/);
  assert.doesNotMatch(shellSrc, />Data Sources</);
  assert.match(shellSrc, /useState\(false\)/);
  assert.match(shellSrc, /aria-expanded=\{enrichmentOpen\}/);
  assert.match(shellSrc, /setEnrichmentOpen\(\(open\) => !open\)/);
  assert.match(shellSrc, /\{enrichmentOpen && \(/);
  assert.match(shellSrc, /href="\/records-requests".*navChildClass\(isPublicRecords\)/);
  assert.match(shellSrc, /href="\/web-scraping".*navChildClass\(isWebScraping\)/);
  assert.match(shellSrc, /href="\/clay".*navChildClass\(isClay\)/);
  assert.match(shellSrc, /location\.startsWith\("\/deliveries"\)/);
});

test("App keeps existing routes and adds source placeholders", () => {
  const appSrc = fs.readFileSync(new URL("./App.tsx", import.meta.url), "utf-8");
  assert.match(appSrc, /<Route path="\/" component=\{Home\}/);
  assert.match(
    appSrc,
    /<Route path="\/public-entities" component=\{PublicEntitiesList\}/,
  );
  assert.match(appSrc, /<Route path="\/records-requests" component=\{RecordsRequestsList\}/);
  assert.match(appSrc, /<Route path="\/coi-records" component=\{CoiRecordsList\}/);
  assert.match(appSrc, /<Route path="\/web-scraping"><DataSourcePlaceholder title="Web Scraping"/);
  assert.match(appSrc, /<Route path="\/clay"><DataSourcePlaceholder title="Clay"/);
});

test("Public Records and Risk Profiles reuse existing request and COI pages", () => {
  const requestsSrc = fs.readFileSync(new URL("./pages/records-requests-list.tsx", import.meta.url), "utf-8");
  const riskSrc = fs.readFileSync(new URL("./pages/commercial-risk-profiles-list.tsx", import.meta.url), "utf-8");
  const coiSrc = fs.readFileSync(new URL("./pages/coi-records-list.tsx", import.meta.url), "utf-8");
  const sectionNavSrc = fs.readFileSync(new URL("./components/risk-profiles-section-nav.tsx", import.meta.url), "utf-8");
  assert.match(requestsSrc, /data-testid="heading-records-requests">Public Records<\/h1>/);
  assert.match(requestsSrc, /Add request<\/Button>/);
  assert.match(riskSrc, /<RiskProfilesSectionNav \/>/);
  assert.match(coiSrc, /<RiskProfilesSectionNav \/>/);
  assert.match(sectionNavSrc, /href="\/commercial-risk-profiles"/);
  assert.match(sectionNavSrc, /href="\/coi-records"/);
  assert.match(sectionNavSrc, /location\.startsWith\('\/coi-records'\)/);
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