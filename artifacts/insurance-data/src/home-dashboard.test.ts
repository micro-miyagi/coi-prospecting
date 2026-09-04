import assert from "node:assert/strict";
import test from "node:test";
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