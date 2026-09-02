import assert from "node:assert/strict";
import test, { after } from "node:test";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  reviewItemsTable,
  type ReviewItem,
} from "@workspace/db";
import app from "./app";
import { createReviewItem } from "./lib/review-items";

const createdIds = new Set<string>();
const server = app.listen(0);
const address = server.address();
if (!address || typeof address === "string") {
  throw new Error("Could not determine the test server address.");
}
const baseUrl = `http://127.0.0.1:${address.port}/api`;

async function api(path: string, init?: RequestInit) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
}

async function createTestItem(
  overrides: Partial<Parameters<typeof createReviewItem>[0]> = {},
) {
  const item = await createReviewItem({
    reviewType: `test.review.${randomUUID()}`,
    idempotencyKey: `test-key-${randomUUID()}`,
    summary: "Reviewable test item",
    proposedData: { source: "test", value: 1 },
    ...overrides,
  });
  createdIds.add(item.id);
  return item;
}

after(async () => {
  if (createdIds.size > 0) {
    const deleted = await db
      .delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.id, [...createdIds]))
      .returning({ id: reviewItemsTable.id });
    assert.equal(
      deleted.length,
      createdIds.size,
      "Review item cleanup must delete exactly the test-created rows.",
    );
  }

  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
});

test("review item creation is idempotent under concurrent calls", async () => {
  const idempotencyKey = `concurrent-${randomUUID()}`;
  const testReviewType = `test.review.concurrent.${randomUUID()}`;
  const [first, second] = await Promise.all([
    createTestItem({ reviewType: testReviewType, idempotencyKey }),
    createTestItem({ reviewType: testReviewType, idempotencyKey }),
  ]);

  assert.equal(first.id, second.id);
  assert.match(first.id, /^REV-[0-9A-F-]{36}$/);

  const rows = await db
    .select()
    .from(reviewItemsTable)
    .where(
      and(
        eq(reviewItemsTable.reviewType, testReviewType),
        eq(reviewItemsTable.idempotencyKey, idempotencyKey),
      ),
    );
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.status, "Open");
});

test("sequential duplicate review item creation preserves original data", async () => {
  const reviewType = `test.review.sequential.${randomUUID()}`;
  const idempotencyKey = `sequential-${randomUUID()}`;
  const originalProposedData = { source: "original", value: 1 };
  const first = await createTestItem({
    reviewType,
    idempotencyKey,
    summary: "Original summary",
    proposedData: originalProposedData,
  });
  const second = await createTestItem({
    reviewType,
    idempotencyKey,
    summary: "Replacement summary",
    proposedData: { source: "replacement", value: 2 },
  });

  assert.equal(second.id, first.id);
  assert.equal(second.summary, "Original summary");
  assert.deepEqual(second.proposedData, originalProposedData);

  const rows = await db
    .select()
    .from(reviewItemsTable)
    .where(
      and(
        eq(reviewItemsTable.reviewType, reviewType),
        eq(reviewItemsTable.idempotencyKey, idempotencyKey),
      ),
    );
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.summary, "Original summary");
  assert.deepEqual(rows[0]?.proposedData, originalProposedData);
});

test("review item creation rejects incomplete relationships", async () => {
  await assert.rejects(
    () =>
      createTestItem({
        relatedRecordType: "PublicEntity",
      }),
    /relatedRecordType and relatedRecordId must be supplied together/,
  );

  await assert.rejects(
    () =>
      createTestItem({
        relatedRecordId: "PE-MISSING-TYPE",
      }),
    /relatedRecordType and relatedRecordId must be supplied together/,
  );

  await assert.rejects(() =>
    createTestItem({
      summary: "   ",
    }),
  );
});

test("review item database checks reject invalid status and blank identity fields", async () => {
  const base = {
    id: `REV-${randomUUID().toUpperCase()}`,
    reviewType: `constraint-${randomUUID()}`,
    idempotencyKey: `constraint-${randomUUID()}`,
    summary: "Constraint test",
  };

  await assert.rejects(() =>
    db.insert(reviewItemsTable).values({ ...base, status: "Unknown" }),
  );
  await assert.rejects(() =>
    db.insert(reviewItemsTable).values({ ...base, id: base.id, reviewType: " " }),
  );
  await assert.rejects(() =>
    db.insert(reviewItemsTable).values({
      ...base,
      id: `REV-${randomUUID().toUpperCase()}`,
      idempotencyKey: " ",
    }),
  );
  await assert.rejects(() =>
    db.insert(reviewItemsTable).values({
      ...base,
      id: `REV-${randomUUID().toUpperCase()}`,
      relatedRecordType: "Company",
    }),
  );
});

test("review item list and detail APIs are read-only and filterable", async () => {
  const reviewType = `test.review.api.${randomUUID()}`;
  const secondReviewType = `test.review.api.other.${randomUUID()}`;
  const openItem = await createTestItem({
    reviewType,
    status: "Open",
    summary: "Open API filter item",
    relatedRecordType: "PublicEntity",
    relatedRecordId: `PE-${randomUUID().toUpperCase()}`,
  });
  const resolvedItem = await createTestItem({
    reviewType,
    status: "Resolved",
    summary: "Resolved API filter item",
  });
  const otherTypeItem = await createTestItem({
    reviewType: secondReviewType,
    status: "Open",
    summary: "Other type API filter item",
  });

  const filtered = await api(
    `/review-items?status=Open&reviewType=${encodeURIComponent(reviewType)}`,
  );
  assert.equal(filtered.status, 200);
  const filteredItems = (await filtered.json()) as ReviewItem[];
  assert.deepEqual(
    filteredItems.map(({ id, reviewType: returnedType, status }) => ({
      id,
      reviewType: returnedType,
      status,
    })),
    [{ id: openItem.id, reviewType, status: "Open" }],
  );
  assert.deepEqual(
    filteredItems.map((item) => item.id),
    [openItem.id],
  );

  const listed = await api(`/review-items?reviewType=${encodeURIComponent(reviewType)}`);
  assert.equal(listed.status, 200);
  const listedItems = (await listed.json()) as ReviewItem[];
  assert.deepEqual(
    listedItems.map((item) => item.id),
    [openItem.id, resolvedItem.id],
  );

  const detail = await api(`/review-items/${openItem.id}`);
  assert.equal(detail.status, 200);
  assert.equal(((await detail.json()) as ReviewItem).id, openItem.id);

  const missing = await api(`/review-items/REV-${randomUUID().toUpperCase()}`);
  assert.equal(missing.status, 404);

  const createAttempt = await api("/review-items", {
    method: "POST",
    body: JSON.stringify({
      reviewType,
      idempotencyKey: `api-create-${randomUUID()}`,
      summary: "Must remain read-only",
    }),
  });
  assert.equal(createAttempt.status, 404);

  const otherTypeDetail = await api(`/review-items/${otherTypeItem.id}`);
  assert.equal(otherTypeDetail.status, 200);
  assert.equal(((await otherTypeDetail.json()) as ReviewItem).reviewType, secondReviewType);
});