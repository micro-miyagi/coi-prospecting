import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { and, eq } from "drizzle-orm";
import {
  db, deliveriesTable, deliverySourceFilesTable, processingJobsTable,
  publicEntitiesTable, recordsRequestsTable, returnedBusinessRecordsTable,
  reviewItemsTable, stageOneGmailSendSettingsTable,
} from "@workspace/db";
import app from "../app";

async function fixture(blocker: "authorization" | "recipient", email: string | null) {
  const token = randomUUID();
  const entityId = `TEST-ST2-ENTITY-${token}`;
  const requestId = `TEST-ST2-REQUEST-${token}`;
  const deliveryId = `TEST-ST2-DELIVERY-${token}`;
  const sourceFileId = `TEST-ST2-SOURCE-${token}`;
  const jobId = `TEST-ST2-JOB-${token}`;
  const reviewId = `TEST-ST2-REVIEW-${token}`;
  const hash = `test-sha-${token}`;
  await db.insert(publicEntitiesTable).values({
    id: entityId, officialName: `Test Custodian ${token}`, entityType: "City", state: "OH",
    publicRecordsEmail: email,
  });
  await db.insert(recordsRequestsTable).values({
    id: requestId, publicEntityId: entityId, state: `TEST-${token}`, sequenceNumber: 1,
    shortTitle: "Test", stage: "Stage 1", status: "Draft", requestText: "Test",
    ...(blocker === "recipient" ? { stageTwoAutomationAuthorizedAt: new Date() } : {}),
  });
  await db.insert(deliveriesTable).values({
    id: deliveryId, recordsRequestId: requestId, dateReceived: "2026-01-01",
    deliveryType: "Records", deliveryMethod: "Email", shortSummary: "Test",
  });
  await db.insert(deliverySourceFilesTable).values({
    id: sourceFileId, deliveryId, objectPath: `test/${token}`, originalFilename: "test.csv",
    contentType: "text/csv", sizeBytes: 1, sha256: hash, storageGeneration: "1",
  });
  await db.insert(returnedBusinessRecordsTable).values({
    id: `TEST-ST2-ROW-${token}`, publicEntityId: entityId, recordsRequestId: requestId,
    deliveryId, sourceFileId, businessName: "Vendor", sourceLocation: "1",
  });
  await db.insert(processingJobsTable).values({
    id: jobId, jobType: "stage-two.records.create", idempotencyKey: `${requestId}:${hash}`,
    relatedRecordType: "records_request", relatedRecordId: requestId,
    payload: { recordsRequestId: requestId, sourceFileId, sourceSha256: hash },
    status: "Completed", result: { test: true }, lastError: "old", completedAt: new Date(),
  });
  await db.insert(reviewItemsTable).values({
    id: reviewId, reviewType: "stage-two-authorization",
    idempotencyKey: `${requestId}:${hash}:${blocker}`, relatedRecordType: "records_request",
    relatedRecordId: requestId, summary: "Test blocker",
    proposedData: { blocker, recordsRequestId: requestId, sourceFileId, sourceSha256: hash },
  });
  return { token, entityId, requestId, sourceFileId, hash, jobId, reviewId };
}

async function cleanup(f: Awaited<ReturnType<typeof fixture>>) {
  await db.delete(reviewItemsTable).where(eq(reviewItemsTable.id, f.reviewId));
  await db.delete(processingJobsTable).where(eq(processingJobsTable.id, f.jobId));
  await db.delete(returnedBusinessRecordsTable).where(eq(returnedBusinessRecordsTable.recordsRequestId, f.requestId));
  await db.delete(deliverySourceFilesTable).where(eq(deliverySourceFilesTable.id, f.sourceFileId));
  await db.delete(deliveriesTable).where(eq(deliveriesTable.recordsRequestId, f.requestId));
  await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, f.requestId));
  await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, f.entityId));
}

test("Stage 2 recovery validates and requeues only its original job", async (context) => {
  const server = app.listen(0);
  context.after(() => server.close());
  const address = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${address.port}/api`;
  const auth = await fixture("authorization", "records@example.test");
  const recipient = await fixture("recipient", "bad-address");
  const liveClaim = await fixture("authorization", "live@example.test");
  const wrongReviewId = `TEST-ST2-WRONG-${auth.token}`;
  const unrelatedJobId = `TEST-ST2-UNRELATED-${auth.token}`;
  await db.insert(reviewItemsTable).values({
    id: wrongReviewId, reviewType: "not-stage-two", idempotencyKey: wrongReviewId,
    summary: "Wrong review type",
  });
  await db.insert(processingJobsTable).values({
    id: unrelatedJobId, jobType: "unrelated-test-job", idempotencyKey: unrelatedJobId,
    payload: { unchanged: true }, status: "Completed", result: { unchanged: true },
    lastError: "unchanged", completedAt: new Date(),
  });
  context.after(async () => {
    await db.delete(reviewItemsTable).where(eq(reviewItemsTable.id, wrongReviewId));
    await db.delete(processingJobsTable).where(eq(processingJobsTable.id, unrelatedJobId));
    await cleanup(auth);
    await cleanup(recipient);
    await cleanup(liveClaim);
  });
  const recover = (id: string, confirmed = true) => fetch(
    `${base}/review-items/${id}/stage-two/recover`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmed }),
    },
  );

  assert.equal((await recover(auth.reviewId, false)).status, 400);
  assert.equal((await recover(wrongReviewId)).status, 409);
  await db.update(processingJobsTable).set({
    status: "Running",
    claimedBy: "TEST-LIVE-STAGE-TWO-WORKER",
    claimedAt: new Date(),
    claimExpiresAt: new Date(Date.now() + 60_000),
    startedAt: new Date(),
  }).where(eq(processingJobsTable.id, liveClaim.jobId));
  const [liveJobBefore] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, liveClaim.jobId));
  assert.equal((await recover(liveClaim.reviewId)).status, 409);
  const [[liveJobAfter], [liveReview], [liveOrigin]] = await Promise.all([
    db.select().from(processingJobsTable).where(eq(processingJobsTable.id, liveClaim.jobId)),
    db.select().from(reviewItemsTable).where(eq(reviewItemsTable.id, liveClaim.reviewId)),
    db.select().from(recordsRequestsTable).where(eq(recordsRequestsTable.id, liveClaim.requestId)),
  ]);
  assert.deepEqual(liveJobAfter, liveJobBefore, "recovery never clears a live worker claim");
  assert.equal(liveReview!.status, "Open");
  assert.match(liveReview!.resolutionNotes!, /currently running/i);
  assert.equal(liveOrigin!.stageTwoAutomationAuthorizedAt, null);
  await db.update(processingJobsTable).set({
    claimExpiresAt: new Date(Date.now() - 1),
  }).where(eq(processingJobsTable.id, liveClaim.jobId));
  assert.equal((await recover(liveClaim.reviewId)).status, 200);
  await db.update(reviewItemsTable).set({ proposedData: null })
    .where(eq(reviewItemsTable.id, auth.reviewId));
  const settingsBefore = await db.select().from(stageOneGmailSendSettingsTable);
  const [first, second] = await Promise.all([recover(auth.reviewId), recover(auth.reviewId)]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const [origin] = await db.select().from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, auth.requestId));
  assert.equal(origin!.stageOneAutomationStartedAt, null);
  assert.ok(origin!.stageTwoAutomationAuthorizedAt);
  const [job] = await db.select().from(processingJobsTable).where(eq(processingJobsTable.id, auth.jobId));
  assert.equal(job!.status, "Pending");
  assert.equal(job!.result, null);
  assert.equal(job!.lastError, null);
  assert.equal(job!.completedAt, null);
  const jobRunAt = job!.runAt;
  assert.equal((await db.select().from(processingJobsTable).where(and(
    eq(processingJobsTable.relatedRecordId, auth.requestId),
    eq(processingJobsTable.jobType, "stage-two.records.create"),
  ))).length, 1);
  assert.deepEqual(await db.select().from(stageOneGmailSendSettingsTable), settingsBefore);
  const [unrelated] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, unrelatedJobId));
  assert.equal(unrelated!.status, "Completed");
  assert.deepEqual(unrelated!.result, { unchanged: true });

  await db.update(reviewItemsTable).set({ status: "Rejected" })
    .where(eq(reviewItemsTable.id, recipient.reviewId));
  assert.equal((await recover(recipient.reviewId)).status, 409);
  await db.update(reviewItemsTable).set({ status: "Open" })
    .where(eq(reviewItemsTable.id, recipient.reviewId));
  assert.equal((await recover(recipient.reviewId)).status, 422);
  const [stillOpen] = await db.select().from(reviewItemsTable).where(eq(reviewItemsTable.id, recipient.reviewId));
  assert.equal(stillOpen!.status, "Open");
  assert.match(stillOpen!.resolutionNotes!, /email/i);
  await db.update(publicEntitiesTable).set({ publicRecordsEmail: "fixed@example.test" })
    .where(eq(publicEntitiesTable.id, recipient.entityId));
  assert.equal((await recover(recipient.reviewId)).status, 200);
  assert.equal((await recover(auth.reviewId)).status, 200);
  const [afterRetry] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, auth.jobId));
  assert.deepEqual(afterRetry!.runAt, jobRunAt);
});