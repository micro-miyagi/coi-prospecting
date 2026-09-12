import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  companiesTable,
  db,
  pool,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  reviewItemsTable,
} from "@workspace/db";
import {
  BUSINESS_IDENTITY_REVIEW_TYPE,
  resolveReturnedBusinessRecord,
} from "./business-resolution";
import { CoiPdfRendererUnavailableError } from "./coi-pdf-renderer";
import { CoiBusinessResolutionPendingError } from "./coi-extraction";
import {
  ensureCoiRendererReady,
  markCoiRendererUnavailable,
} from "./coi-pdf-renderer-readiness";
import { runWorkerOnce } from "../worker";

const prefix = `TEST-BUSINESS-RESOLUTION-${randomUUID()}`;
const entityId = `${prefix}-ENTITY`;
const requestId = `${prefix}-REQUEST`;
const otherEntityId = `${prefix}-OTHER-ENTITY`;
const otherRequestId = `${prefix}-OTHER-REQUEST`;
const createdCompanyIds: string[] = [];
const sequenceNumber = 1_000_000 + Number.parseInt(
  prefix.slice("TEST-BUSINESS-RESOLUTION-".length, 6 + "TEST-BUSINESS-RESOLUTION-".length),
  16,
);

async function addRecord(id: string, businessName: string, vendorNumber: string) {
  await db.insert(returnedBusinessRecordsTable).values({
    id,
    publicEntityId: entityId,
    recordsRequestId: requestId,
    businessName,
    vendorNumber,
  });
}

function job(recordId: string) {
  return {
    id: `${prefix}-JOB-${recordId}`,
    relatedRecordId: requestId,
    payload: { returnedBusinessRecordId: recordId, recordsRequestId: requestId },
  };
}

test("Business resolution only reuses Custodian-scoped evidence and queues global-name conflicts", async () => {
  await db.insert(publicEntitiesTable).values({
    id: entityId,
    officialName: `${prefix} Custodian`,
    entityType: "City",
    state: "NY",
  });
  await db.insert(recordsRequestsTable).values({
    id: requestId,
    publicEntityId: entityId,
    state: "NY",
    sequenceNumber,
    shortTitle: "Test vendor list",
    stage: "Stage 1",
    status: "Draft",
    requestText: "test",
  });

  const first = `${prefix}-RBR-1`;
  const repeated = `${prefix}-RBR-2`;
  await addRecord(first, "Clear Vendor LLC", "V-1");
  await addRecord(repeated, " Clear Vendor LLC ", " v-1 ");
  const created = await resolveReturnedBusinessRecord(job(first));
  assert.equal(created.kind, "created");
  if (created.kind !== "created") throw new Error("Expected a created Business.");
  createdCompanyIds.push(created.companyId);
  const reused = await resolveReturnedBusinessRecord(job(repeated));
  assert.deepEqual(reused, {
    kind: "reused",
    companyId: created.companyId,
  });

  const sameNameElsewhere = `${prefix}-SAME-NAME-ELSEWHERE`;
  const otherRecord = `${prefix}-OTHER-RBR`;
  const globalCompany = `${prefix}-GLOBAL-COMPANY`;
  createdCompanyIds.push(globalCompany);
  await db.insert(publicEntitiesTable).values({
    id: otherEntityId,
    officialName: `${prefix} Other custodian`,
    entityType: "County",
    state: "NY",
  });
  await db.insert(recordsRequestsTable).values({
    id: otherRequestId,
    publicEntityId: otherEntityId,
    state: "NY",
    sequenceNumber: sequenceNumber + 1,
    shortTitle: "Other vendor list",
    stage: "Stage 1",
    status: "Draft",
    requestText: "test",
  });
  await db.insert(companiesTable).values({ id: globalCompany, legalName: "Same Name LLC" });
  await db.insert(returnedBusinessRecordsTable).values({
    id: otherRecord,
    publicEntityId: otherEntityId,
    recordsRequestId: otherRequestId,
    businessName: "Same Name LLC",
    vendorNumber: "OTHER-1",
    companyId: globalCompany,
  });
  await addRecord(sameNameElsewhere, "Same Name LLC", "LOCAL-1");
  await db.insert(processingJobsTable).values({
    id: job(sameNameElsewhere).id,
    jobType: "returned-business.resolve",
    idempotencyKey: sameNameElsewhere,
    relatedRecordType: "records_request",
    relatedRecordId: requestId,
    payload: job(sameNameElsewhere).payload,
  });
  assert.deepEqual(await resolveReturnedBusinessRecord(job(sameNameElsewhere)), {
    kind: "review",
    reason: "unverified-global-name",
    candidateCompanyIds: [globalCompany],
  });
  const [sameNameUnlinked] = await db.select({ companyId: returnedBusinessRecordsTable.companyId })
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, sameNameElsewhere));
  assert.equal(sameNameUnlinked?.companyId, null);

  const noNumberFirst = `${prefix}-NO-NUMBER-1`;
  const noNumberRepeated = `${prefix}-NO-NUMBER-2`;
  await addRecord(noNumberFirst, "No Number Vendor LLC", "");
  await addRecord(noNumberRepeated, " No Number Vendor LLC ", " ");
  const noNumberCreated = await resolveReturnedBusinessRecord(job(noNumberFirst));
  assert.equal(noNumberCreated.kind, "created");
  if (noNumberCreated.kind !== "created") throw new Error("Expected a missing-number Business creation.");
  createdCompanyIds.push(noNumberCreated.companyId);
  assert.deepEqual(await resolveReturnedBusinessRecord(job(noNumberRepeated)), {
    kind: "reused",
    companyId: noNumberCreated.companyId,
  });

  const punctuationExisting = `${prefix}-PUNCTUATION-EXISTING`;
  const punctuationSource = `${prefix}-PUNCTUATION-SOURCE`;
  createdCompanyIds.push(punctuationExisting);
  await db.insert(companiesTable).values({
    id: punctuationExisting,
    legalName: "Punctuation AB LLC",
  });
  await addRecord(punctuationSource, "Punctuation A-B LLC", "P-1");
  const punctuationDecision = await resolveReturnedBusinessRecord(job(punctuationSource));
  assert.equal(punctuationDecision.kind, "created");
  if (punctuationDecision.kind !== "created") throw new Error("Punctuation-distinct Business must not be treated as the same name.");
  createdCompanyIds.push(punctuationDecision.companyId);
  assert.notEqual(punctuationDecision.companyId, punctuationExisting);

  const exactOne = `${prefix}-EXACT-ONE`;
  const exactTwo = `${prefix}-EXACT-TWO`;
  createdCompanyIds.push(exactOne, exactTwo);
  await db.insert(companiesTable).values([
    { id: exactOne, legalName: "Ambiguous Vendor Inc" },
    { id: exactTwo, legalName: "Ambiguous Vendor Inc" },
  ]);
  const ambiguous = `${prefix}-RBR-3`;
  await addRecord(ambiguous, "Ambiguous Vendor Inc", "V-2");
  await db.insert(processingJobsTable).values({
    id: job(ambiguous).id,
    jobType: "returned-business.resolve",
    idempotencyKey: ambiguous,
    relatedRecordType: "records_request",
    relatedRecordId: requestId,
    payload: job(ambiguous).payload,
  });
  const decision = await resolveReturnedBusinessRecord(job(ambiguous));
  assert.deepEqual(decision, {
    kind: "review",
    reason: "unverified-global-name",
    candidateCompanyIds: [exactOne, exactTwo],
  });
  const [unlinked] = await db.select({ companyId: returnedBusinessRecordsTable.companyId })
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, ambiguous));
  assert.equal(unlinked?.companyId, null);
  const [review] = await db.select()
    .from(reviewItemsTable)
    .where(and(
      eq(reviewItemsTable.reviewType, BUSINESS_IDENTITY_REVIEW_TYPE),
      eq(reviewItemsTable.idempotencyKey, ambiguous),
    ));
  assert.equal(review?.status, "Open");
});

test("conflicting unlinked Custodian/vendor rows never create a Vendor in either concurrent order", async () => {
  for (const [suffix, firstName, secondName] of [
    ["FIRST", "Conflict Alpha LLC", "Conflict Beta LLC"],
    ["SECOND", "Conflict Delta LLC", "Conflict Gamma LLC"],
  ] as const) {
    const firstId = `${prefix}-CONFLICT-${suffix}-A`;
    const secondId = `${prefix}-CONFLICT-${suffix}-B`;
    const vendorNumber = `CONFLICT-${suffix}`;
    await addRecord(firstId, firstName, vendorNumber);
    await addRecord(secondId, secondName, vendorNumber);
    await db.insert(processingJobsTable).values([firstId, secondId].map((recordId) => ({
      id: job(recordId).id,
      jobType: "returned-business.resolve",
      idempotencyKey: recordId,
      relatedRecordType: "records_request",
      relatedRecordId: requestId,
      payload: job(recordId).payload,
    })));
    const decisions = await Promise.all(
      suffix === "FIRST"
        ? [resolveReturnedBusinessRecord(job(firstId)), resolveReturnedBusinessRecord(job(secondId))]
        : [resolveReturnedBusinessRecord(job(secondId)), resolveReturnedBusinessRecord(job(firstId))],
    );
    for (const decision of decisions) {
      assert.equal(decision.kind, "review");
      assert.equal(
        decision.kind === "review" ? decision.reason : undefined,
        "conflicting-established-identity",
      );
    }
    const rows = await db.select({
      id: returnedBusinessRecordsTable.id,
      companyId: returnedBusinessRecordsTable.companyId,
    }).from(returnedBusinessRecordsTable)
      .where(inArray(returnedBusinessRecordsTable.id, [firstId, secondId]));
    assert.deepEqual(rows.map((row) => row.companyId), [null, null]);
    const reviews = await db.select({ id: reviewItemsTable.id })
      .from(reviewItemsTable)
      .where(inArray(reviewItemsTable.idempotencyKey, [firstId, secondId]));
    assert.equal(reviews.length, 2, "each source row receives an actionable identity review");
  }
});

test("unavailable renderer cache skips COIs while other jobs run, and a midflight outage defers without charges", async () => {
  const businessRecordId = `${prefix}-WORKER-BUSINESS`;
  const businessJobId = `${prefix}-WORKER-BUSINESS-JOB`;
  const requestJobId = `${prefix}-WORKER-REQUEST-JOB`;
  const unavailableCoiJobId = `${prefix}-WORKER-UNAVAILABLE-COI-JOB`;
  await addRecord(businessRecordId, "Worker-safe Vendor LLC", "WORKER-1");
  await db.insert(processingJobsTable).values([
    {
      id: businessJobId,
      jobType: "returned-business.resolve",
      idempotencyKey: businessRecordId,
      relatedRecordType: "records_request",
      relatedRecordId: requestId,
      payload: { returnedBusinessRecordId: businessRecordId, recordsRequestId: requestId },
    },
    {
      id: requestJobId,
      jobType: "fixture-request-work",
      idempotencyKey: `${prefix}-fixture-request-work`,
      relatedRecordType: "records_request",
      relatedRecordId: requestId,
      payload: {},
    },
    {
      id: unavailableCoiJobId,
      jobType: "coi-extraction",
      idempotencyKey: `${prefix}-unavailable-coi`,
      relatedRecordType: "records_request",
      relatedRecordId: requestId,
      payload: {
        coiAiAccounting: { actualCostUsd: 0, attempts: [], reservation: null },
      },
    },
  ]);

  markCoiRendererUnavailable(new CoiPdfRendererUnavailableError("test renderer unavailable"));
  const unavailablePass = await runWorkerOnce({
    jobIds: [businessJobId, requestJobId, unavailableCoiJobId],
    maxJobs: 3,
    handlers: {
      "returned-business.resolve": resolveReturnedBusinessRecord,
      "fixture-request-work": async () => ({ completed: true }),
    },
  });
  assert.equal(unavailablePass.processed, 2);
  const [businessRecord] = await db.select({ companyId: returnedBusinessRecordsTable.companyId })
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, businessRecordId));
  assert.ok(businessRecord?.companyId, "non-COI Business work remains runnable");
  createdCompanyIds.push(businessRecord!.companyId!);
  const workerJobs = await db.select()
    .from(processingJobsTable)
    .where(inArray(processingJobsTable.id, [requestJobId, unavailableCoiJobId]));
  const requestJob = workerJobs.find((item) => item.id === requestJobId);
  const unavailableCoiJob = workerJobs.find((item) => item.id === unavailableCoiJobId);
  assert.equal(requestJob?.status, "Completed");
  assert.equal(unavailableCoiJob?.status, "Pending");
  assert.equal(unavailableCoiJob?.attemptCount, 0);

  assert.equal(await ensureCoiRendererReady({ force: true }), true);
  const midflightCoiJobId = `${prefix}-WORKER-MIDFLIGHT-COI-JOB`;
  const accounting = { actualCostUsd: 0, attempts: [], reservation: null };
  await db.insert(processingJobsTable).values({
    id: midflightCoiJobId,
    jobType: "coi-extraction",
    idempotencyKey: `${prefix}-midflight-coi`,
    relatedRecordType: "records_request",
    relatedRecordId: requestId,
    payload: { coiAiAccounting: accounting },
  });
  const midflightPass = await runWorkerOnce({
    jobType: "coi-extraction",
    jobIds: [midflightCoiJobId],
    handlers: {
      "coi-extraction": async () => {
        throw new CoiPdfRendererUnavailableError("renderer became unavailable midflight");
      },
    },
  });
  assert.equal(midflightPass.processed, 1);
  const [midflightCoiJob] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, midflightCoiJobId));
  assert.equal(midflightCoiJob?.status, "Pending");
  assert.equal(midflightCoiJob?.attemptCount, 0);
  assert.deepEqual(midflightCoiJob?.payload.coiAiAccounting, accounting);
  const failureReviews = await db.select({ id: reviewItemsTable.id }).from(reviewItemsTable)
    .where(eq(reviewItemsTable.processingJobId, midflightCoiJobId));
  assert.equal(failureReviews.length, 0);

  await ensureCoiRendererReady({ force: true });
  const identityDeferredJobId = `${prefix}-WORKER-IDENTITY-DEFERRED-COI-JOB`;
  await db.insert(processingJobsTable).values({
    id: identityDeferredJobId,
    jobType: "coi-extraction",
    idempotencyKey: `${prefix}-identity-deferred-coi`,
    relatedRecordType: "records_request",
    relatedRecordId: requestId,
    payload: { coiAiAccounting: accounting },
  });
  const identityDeferredPass = await runWorkerOnce({
    jobType: "coi-extraction",
    jobIds: [identityDeferredJobId],
    maxJobs: 3,
    handlers: {
      "coi-extraction": async () => {
        throw new CoiBusinessResolutionPendingError(otherRequestId, 1);
      },
    },
  });
  assert.equal(identityDeferredPass.processed, 1, "post-defer reconciliation does not re-claim unresolved work");
  const [identityDeferred] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, identityDeferredJobId));
  assert.equal(identityDeferred?.status, "Pending");
  assert.equal(identityDeferred?.attemptCount, 0);
  assert.equal(
    (identityDeferred?.payload.coiBusinessResolutionDeferral as {
      originatingStageOneRequestId?: string;
    } | undefined)?.originatingStageOneRequestId,
    otherRequestId,
  );
});

after(async () => {
  const jobs = await db.select({ id: processingJobsTable.id })
    .from(processingJobsTable)
    .where(eq(processingJobsTable.relatedRecordId, requestId));
  if (jobs.length) {
    await db.delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.processingJobId, jobs.map((job) => job.id)));
  }
  await db.delete(processingJobsTable)
    .where(eq(processingJobsTable.relatedRecordId, requestId));
  await db.delete(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.recordsRequestId, requestId));
  await db.delete(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.recordsRequestId, otherRequestId));
  await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, requestId));
  await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, otherRequestId));
  if (createdCompanyIds.length) {
    await db.delete(companiesTable).where(inArray(companiesTable.id, createdCompanyIds));
  }
  await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, entityId));
  await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, otherEntityId));
  await pool.end();
});