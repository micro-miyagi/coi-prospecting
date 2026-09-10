import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { eq, inArray } from "drizzle-orm";
import {
  coiRecordsTable,
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  pool,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  stageOneGmailSendSettingsTable,
  sourceFileUploadIntentsTable,
} from "@workspace/db";
import {
  PermanentDeletionError,
  permanentDeletionTestHooks,
  permanentlyDelete,
  previewPermanentDeletion,
} from "./permanent-deletion";
import { enqueueJob } from "../jobs/queue";
import { claimNextJob } from "../jobs/queue";
import {
  processStageTwoCreateJob,
  stageTwoDependencies,
  STAGE_TWO_CREATE_JOB_TYPE,
} from "./stage-two-records-requests";
import { lockExistingRequestLifecycle } from "./request-lifecycle-lock";

let sequence = -Number.parseInt(randomUUID().slice(0, 7), 16);
const remainingEntities = new Set<string>();

async function fixture(stage: "Stage 1" | "Stage 2" = "Stage 1", origin?: string) {
  const entityId = `TEST-DELETE-PE-${randomUUID()}`;
  const requestId = `TEST-DELETE-RR-${randomUUID()}`;
  await db.insert(publicEntitiesTable).values({
    id: entityId,
    officialName: `Delete fixture ${randomUUID()}`,
    entityType: "School District",
    state: "OH",
    publicRecordsEmail: "records@example.gov",
  });
  remainingEntities.add(entityId);
  await db.insert(recordsRequestsTable).values({
    id: requestId,
    publicEntityId: entityId,
    state: "OH",
    sequenceNumber: sequence--,
    shortTitle: `${stage} fixture`,
    stage,
    status: "Draft",
    requestText: "Test records",
    originatingStageOneRequestId: origin,
  });
  return { entityId, requestId };
}

after(async () => {
  for (const entityId of remainingEntities) {
    const requests = await db.select({ id: recordsRequestsTable.id })
      .from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.publicEntityId, entityId));
    const ids = requests.map((row) => row.id);
    if (ids.length) {
      await db.delete(processingJobsTable).where(inArray(processingJobsTable.relatedRecordId, ids));
      await db.delete(recordsRequestsTable).where(inArray(recordsRequestsTable.id, ids));
    }
    await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, entityId));
  }
  await pool.end();
});

test("Stage 1 deletion closes over Stage 2 and removes pending work", async () => {
  const root = await fixture();
  const childId = `TEST-DELETE-RR-${randomUUID()}`;
  await db.insert(recordsRequestsTable).values({
    id: childId,
    publicEntityId: root.entityId,
    state: "OH",
    sequenceNumber: sequence--,
    shortTitle: "Linked Stage 2",
    stage: "Stage 2",
    status: "Draft",
    requestText: "COIs",
    originatingStageOneRequestId: root.requestId,
  });
  const jobId = `TEST-DELETE-JOB-${randomUUID()}`;
  await db.insert(processingJobsTable).values({
    id: jobId,
    jobType: "test.delete",
    idempotencyKey: randomUUID(),
    relatedRecordType: "records_request",
    relatedRecordId: childId,
  });
  const deliveryId = `TEST-DELETE-DLV-${randomUUID()}`;
  await db.insert(deliveriesTable).values({
    id: deliveryId,
    recordsRequestId: childId,
    dateReceived: "2026-01-01",
    deliveryType: "Other",
    deliveryMethod: "Manual",
    shortSummary: "upload intent fixture",
  });
  await db.insert(sourceFileUploadIntentsTable).values({
    id: `TEST-DELETE-UPLOAD-${randomUUID()}`,
    deliveryId,
    objectPath: `/test/upload/${randomUUID()}`,
    originalFilename: "pending.pdf",
    expectedSizeBytes: 1,
    expectedContentType: "application/pdf",
    expiresAt: new Date(Date.now() + 60_000),
  });
  const preview = await previewPermanentDeletion({ type: "Request", id: root.requestId });
  assert.deepEqual(preview.linkedStage2Requests.map((row) => row.id), [childId]);
  assert.equal(preview.counts.requests, 2);
  assert.equal(preview.counts.processingJobs, 1);
  assert.equal(preview.counts.uploadIntents, 1);
  await permanentlyDelete({ type: "Request", id: root.requestId }, preview);
  assert.equal((await db.select().from(recordsRequestsTable)
    .where(inArray(recordsRequestsTable.id, [root.requestId, childId]))).length, 0);
  assert.equal((await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, jobId))).length, 0);
  assert.equal((await db.select().from(publicEntitiesTable)
    .where(eq(publicEntitiesTable.id, root.entityId))).length, 1);
});

test("Stage 2 deletion preserves its originating Stage 1", async () => {
  const root = await fixture();
  const stage2Id = `TEST-DELETE-RR-${randomUUID()}`;
  await db.insert(recordsRequestsTable).values({
    id: stage2Id,
    publicEntityId: root.entityId,
    state: "OH",
    sequenceNumber: sequence--,
    shortTitle: "Stage 2 only",
    stage: "Stage 2",
    status: "Draft",
    requestText: "COIs",
    originatingStageOneRequestId: root.requestId,
  });
  const preview = await previewPermanentDeletion({ type: "Request", id: stage2Id });
  assert.equal(preview.counts.requests, 1);
  await permanentlyDelete({ type: "Request", id: stage2Id }, preview);
  assert.equal((await db.select().from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, root.requestId))).length, 1);
});

test("Running work blocks even with an expired lease and stale scope is rejected", async () => {
  const f = await fixture();
  const preview = await previewPermanentDeletion({ type: "Request", id: f.requestId });
  const jobId = `TEST-DELETE-JOB-${randomUUID()}`;
  await db.insert(processingJobsTable).values({
    id: jobId,
    jobType: "test.delete",
    idempotencyKey: randomUUID(),
    relatedRecordType: "records_request",
    relatedRecordId: f.requestId,
    status: "Running",
    claimedBy: "fake-worker",
    claimedAt: new Date(0),
    claimExpiresAt: new Date(1),
  });
  await assert.rejects(
    permanentlyDelete({ type: "Request", id: f.requestId }, preview),
    (error) => error instanceof PermanentDeletionError &&
      error.status === 409 && /Running/.test(error.message),
  );
  await db.update(processingJobsTable).set({ status: "Failed" })
    .where(eq(processingJobsTable.id, jobId));
  await assert.rejects(
    permanentlyDelete({ type: "Request", id: f.requestId }, preview),
    (error) => error instanceof PermanentDeletionError &&
      error.status === 409 && /scope changed/.test(error.message),
  );
  assert.equal((await db.select().from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, f.requestId))).length, 1);
});

test("COI reference to a candidate returned record is an exact blocker", async () => {
  const f = await fixture();
  const deliveryId = `TEST-DELETE-DLV-${randomUUID()}`;
  const sourceId = `TEST-DELETE-SRC-${randomUUID()}`;
  await db.insert(deliveriesTable).values({
    id: deliveryId,
    recordsRequestId: f.requestId,
    dateReceived: "2026-01-01",
    deliveryType: "Other",
    deliveryMethod: "Email",
    shortSummary: "test",
  });
  await db.insert(deliverySourceFilesTable).values({
    id: sourceId,
    deliveryId,
    objectPath: `/test/${randomUUID()}`,
    originalFilename: "test.pdf",
    contentType: "application/pdf",
    sizeBytes: 1,
    sha256: randomUUID().replaceAll("-", ""),
    storageGeneration: "1",
  });
  const recordId = `TEST-DELETE-RBR-${randomUUID()}`;
  await db.insert(returnedBusinessRecordsTable).values({
    id: recordId,
    publicEntityId: f.entityId,
    recordsRequestId: f.requestId,
    deliveryId,
    sourceFileId: sourceId,
    businessName: "Test business",
  });
  const coiId = `TEST-DELETE-COI-${randomUUID()}`;
  await db.insert(coiRecordsTable).values({
    id: coiId,
    returnedBusinessRecordId: recordId,
    sourceFileId: sourceId,
    insuredName: "Test business",
  });
  const preview = await previewPermanentDeletion({ type: "Request", id: f.requestId });
  assert.ok(preview.blockers.some((message) =>
    message.includes(recordId) && message.includes(coiId)));
  await assert.rejects(permanentlyDelete({ type: "Request", id: f.requestId }, preview));
  await db.delete(coiRecordsTable).where(eq(coiRecordsTable.id, coiId));
});

test("an unexpected dependency failure rolls back every prior delete", async () => {
  const f = await fixture();
  const jobId = `TEST-DELETE-JOB-${randomUUID()}`;
  await db.insert(processingJobsTable).values({
    id: jobId,
    jobType: "test.rollback",
    idempotencyKey: randomUUID(),
    relatedRecordType: "records_request",
    relatedRecordId: f.requestId,
  });
  const preview = await previewPermanentDeletion({ type: "Request", id: f.requestId });
  permanentDeletionTestHooks.beforeDeletingRequests = () => {
    throw new Error("Injected dependency failure");
  };
  try {
    await assert.rejects(
      permanentlyDelete({ type: "Request", id: f.requestId }, preview),
      /Injected dependency failure/,
    );
  } finally {
    permanentDeletionTestHooks.beforeDeletingRequests = undefined;
  }
  assert.equal((await db.select().from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, f.requestId))).length, 1);
  assert.equal((await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, jobId))).length, 1);
});

test("Custodian deletion preserves engine settings and permits a fresh same-name import", async () => {
  const f = await fixture();
  const [before] = await db.select().from(stageOneGmailSendSettingsTable);
  const [oldEntity] = await db.select().from(publicEntitiesTable)
    .where(eq(publicEntitiesTable.id, f.entityId));
  const preview = await previewPermanentDeletion({ type: "Custodian", id: f.entityId });
  await permanentlyDelete({ type: "Custodian", id: f.entityId }, preview);
  remainingEntities.delete(f.entityId);
  await assert.rejects(
    enqueueJob({
      jobType: "test.no-reappearance",
      idempotencyKey: randomUUID(),
      relatedRecordType: "records_request",
      relatedRecordId: f.requestId,
    }),
    /no longer exists/,
  );
  const replacementId = `TEST-DELETE-PE-${randomUUID()}`;
  await db.insert(publicEntitiesTable).values({
    id: replacementId,
    officialName: oldEntity!.officialName,
    entityType: oldEntity!.entityType,
    state: oldEntity!.state,
    publicRecordsEmail: "records@example.gov",
  });
  remainingEntities.add(replacementId);
  await db.insert(recordsRequestsTable).values({
    id: `TEST-DELETE-RR-${randomUUID()}`,
    publicEntityId: replacementId,
    state: "OH",
    sequenceNumber: sequence--,
    shortTitle: "Fresh request",
    stage: "Stage 1",
    status: "Draft",
    requestText: "Fresh records",
  });
  const [afterSettings] = await db.select().from(stageOneGmailSendSettingsTable);
  assert.deepEqual(afterSettings, before);
});

test("deletion wins deterministically against concurrent enqueue and claim", async () => {
  const enqueueFixture = await fixture();
  const enqueuePreview = await previewPermanentDeletion({
    type: "Request",
    id: enqueueFixture.requestId,
  });
  let releaseDelete!: () => void;
  let deletionReachedHook!: () => void;
  const deletionAtHook = new Promise<void>((resolve) => {
    deletionReachedHook = resolve;
  });
  const holdDelete = new Promise<void>((resolve) => {
    releaseDelete = resolve;
  });
  permanentDeletionTestHooks.beforeDeletingRequests = async () => {
    deletionReachedHook();
    await holdDelete;
  };
  const deleting = permanentlyDelete(
    { type: "Request", id: enqueueFixture.requestId },
    enqueuePreview,
  );
  await deletionAtHook;
  const enqueueing = enqueueJob({
    jobType: "test.concurrent-delete-enqueue",
    idempotencyKey: randomUUID(),
    relatedRecordType: "records_request",
    relatedRecordId: enqueueFixture.requestId,
  });
  releaseDelete();
  try {
    await deleting;
    await assert.rejects(enqueueing, /no longer exists/);
  } finally {
    permanentDeletionTestHooks.beforeDeletingRequests = undefined;
  }

  const claimFixture = await fixture();
  const claimJob = await enqueueJob({
    jobType: `test.concurrent-delete-claim.${randomUUID()}`,
    idempotencyKey: randomUUID(),
    relatedRecordType: "records_request",
    relatedRecordId: claimFixture.requestId,
  });
  const claimPreview = await previewPermanentDeletion({
    type: "Request",
    id: claimFixture.requestId,
  });
  let releaseClaimDelete!: () => void;
  let claimDeleteReachedHook!: () => void;
  const claimDeleteAtHook = new Promise<void>((resolve) => {
    claimDeleteReachedHook = resolve;
  });
  const holdClaimDelete = new Promise<void>((resolve) => {
    releaseClaimDelete = resolve;
  });
  permanentDeletionTestHooks.beforeDeletingRequests = async () => {
    claimDeleteReachedHook();
    await holdClaimDelete;
  };
  const deletingClaimFixture = permanentlyDelete(
    { type: "Request", id: claimFixture.requestId },
    claimPreview,
  );
  await claimDeleteAtHook;
  const claimed = await claimNextJob("test-delete-race-worker", {
    jobType: claimJob.jobType,
    jobIds: [claimJob.id],
  });
  assert.equal(claimed, null, "a row locked for deletion cannot be claimed");
  releaseClaimDelete();
  try {
    await deletingClaimFixture;
  } finally {
    permanentDeletionTestHooks.beforeDeletingRequests = undefined;
  }
  assert.equal((await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, claimJob.id))).length, 0);
});

test("direct Stage 2 deletion tombstones its producer and replay cannot recreate it", async () => {
  const root = await fixture();
  const sourceHash = createHash("sha256").update(randomUUID()).digest("hex");
  const deliveryId = `TEST-DELETE-DLV-${randomUUID()}`;
  const sourceId = `TEST-DELETE-SRC-${randomUUID()}`;
  const returnedId = `TEST-DELETE-RBR-${randomUUID()}`;
  await db.update(recordsRequestsTable).set({
    stageTwoAutomationAuthorizedAt: new Date(),
  }).where(eq(recordsRequestsTable.id, root.requestId));
  await db.insert(deliveriesTable).values({
    id: deliveryId,
    recordsRequestId: root.requestId,
    dateReceived: "2026-01-01",
    deliveryType: "Records produced",
    deliveryMethod: "Email",
    shortSummary: "producer replay fixture",
  });
  await db.insert(deliverySourceFilesTable).values({
    id: sourceId,
    deliveryId,
    objectPath: `/test/${randomUUID()}`,
    originalFilename: "vendors.csv",
    contentType: "text/csv",
    sizeBytes: 1,
    sha256: sourceHash,
    storageGeneration: "1",
  });
  await db.insert(returnedBusinessRecordsTable).values({
    id: returnedId,
    publicEntityId: root.entityId,
    recordsRequestId: root.requestId,
    deliveryId,
    sourceFileId: sourceId,
    businessName: "Preserved producer source",
    vendorNumber: "V-1",
    sourceLocation: "CSV row 2",
  });
  const producer = await enqueueJob({
    jobType: STAGE_TWO_CREATE_JOB_TYPE,
    idempotencyKey: `${root.requestId}:${sourceHash}`,
    relatedRecordType: "records_request",
    relatedRecordId: root.requestId,
    payload: {
      recordsRequestId: root.requestId,
      sourceFileId: sourceId,
      sourceSha256: sourceHash,
    },
  });
  await db.update(processingJobsTable).set({
    status: "Completed",
    completedAt: new Date(),
  }).where(eq(processingJobsTable.id, producer.id));
  const stage2Id = `TEST-DELETE-RR-${randomUUID()}`;
  await db.insert(recordsRequestsTable).values({
    id: stage2Id,
    publicEntityId: root.entityId,
    state: "OH",
    sequenceNumber: sequence--,
    shortTitle: "Created Stage 2",
    stage: "Stage 2",
    status: "Draft",
    requestText: "COIs",
    originatingStageOneRequestId: root.requestId,
    vendorListSourceFileId: sourceId,
    vendorListSourceSha256: sourceHash,
  });
  const originalStore = stageTwoDependencies.store;
  let stores = 0;
  stageTwoDependencies.store = async (bytes, objectId) => {
    stores += 1;
    return {
      objectPath: `/test/stage-two/${objectId}`,
      storageGeneration: "test",
      sizeBytes: bytes.byteLength,
    };
  };
  try {
    const preview = await previewPermanentDeletion({ type: "Request", id: stage2Id });
    await permanentlyDelete({ type: "Request", id: stage2Id }, preview);
    const replayed = await processStageTwoCreateJob({ payload: {
      recordsRequestId: root.requestId,
      sourceFileId: sourceId,
      sourceSha256: sourceHash,
    } });
    assert.equal(replayed, null);
    assert.equal((await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.originatingStageOneRequestId, root.requestId))).length, 0);
    const [tombstone] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, producer.id));
    assert.equal(tombstone?.status, "Completed");
    assert.equal(tombstone?.payload.deletedStageTwoSource, true);
    assert.equal((await db.select().from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.id, returnedId))).length, 1);
    assert.equal(stores, 1, "replay may stage bytes but cannot commit a recreated Request");
  } finally {
    stageTwoDependencies.store = originalStore;
    await db.delete(returnedBusinessRecordsTable).where(eq(returnedBusinessRecordsTable.id, returnedId));
    await db.delete(deliverySourceFilesTable).where(eq(deliverySourceFilesTable.id, sourceId));
    await db.delete(deliveriesTable).where(eq(deliveriesTable.id, deliveryId));
  }
});

test("request deletion preserves an unrelated sibling and its work exactly", async () => {
  const target = await fixture();
  const siblingId = `TEST-DELETE-RR-${randomUUID()}`;
  await db.insert(recordsRequestsTable).values({
    id: siblingId,
    publicEntityId: target.entityId,
    state: "OH",
    sequenceNumber: sequence--,
    shortTitle: "Unrelated sibling",
    stage: "Stage 1",
    status: "Draft",
    requestText: "Unrelated records",
  });
  const siblingJob = await enqueueJob({
    jobType: "test.unrelated-preservation",
    idempotencyKey: randomUUID(),
    relatedRecordType: "records_request",
    relatedRecordId: siblingId,
    payload: { preserve: true },
  });
  const [before] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, siblingJob.id));
  const preview = await previewPermanentDeletion({ type: "Request", id: target.requestId });
  await permanentlyDelete({ type: "Request", id: target.requestId }, preview);
  const [[sibling], [afterJob], [entity]] = await Promise.all([
    db.select().from(recordsRequestsTable).where(eq(recordsRequestsTable.id, siblingId)),
    db.select().from(processingJobsTable).where(eq(processingJobsTable.id, siblingJob.id)),
    db.select().from(publicEntitiesTable).where(eq(publicEntitiesTable.id, target.entityId)),
  ]);
  assert.ok(sibling);
  assert.ok(entity);
  assert.deepEqual(afterJob, before);
});

test("Stage 1 deletion discovers a child committed while waiting for its parent lifecycle", async () => {
  const root = await fixture();
  const stalePreview = await previewPermanentDeletion({
    type: "Request",
    id: root.requestId,
  });
  const childId = `TEST-DELETE-RR-${randomUUID()}`;
  const childJobId = `TEST-DELETE-JOB-${randomUUID()}`;
  let producerHasParent!: () => void;
  let allowProducerCommit!: () => void;
  const parentHeld = new Promise<void>((resolve) => {
    producerHasParent = resolve;
  });
  const producerMayCommit = new Promise<void>((resolve) => {
    allowProducerCommit = resolve;
  });
  const producer = db.transaction(async (tx) => {
    assert.equal(await lockExistingRequestLifecycle(tx, root.requestId), true);
    producerHasParent();
    await producerMayCommit;
    await tx.insert(recordsRequestsTable).values({
      id: childId,
      publicEntityId: root.entityId,
      state: "OH",
      sequenceNumber: sequence--,
      shortTitle: "Late Stage 2",
      stage: "Stage 2",
      status: "Draft",
      requestText: "COIs",
      originatingStageOneRequestId: root.requestId,
    });
    await enqueueJob({
      id: childJobId,
      jobType: "test.late-stage-two-work",
      idempotencyKey: randomUUID(),
      relatedRecordType: "records_request",
      relatedRecordId: childId,
    }, tx);
  });
  await parentHeld;
  let deletionReadTarget!: () => void;
  let allowDeletionLock!: () => void;
  const targetRead = new Promise<void>((resolve) => {
    deletionReadTarget = resolve;
  });
  const deletionMayLock = new Promise<void>((resolve) => {
    allowDeletionLock = resolve;
  });
  permanentDeletionTestHooks.afterReadingRequestTarget = async () => {
    deletionReadTarget();
    await deletionMayLock;
  };
  const deleting = permanentlyDelete(
    { type: "Request", id: root.requestId },
    stalePreview,
  );
  await targetRead;
  allowProducerCommit();
  await producer;
  allowDeletionLock();
  try {
    await assert.rejects(
      deleting,
      (error) => error instanceof PermanentDeletionError &&
        error.status === 409 && /scope changed/.test(error.message),
    );
  } finally {
    permanentDeletionTestHooks.afterReadingRequestTarget = undefined;
  }
  assert.equal((await db.select().from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, childId))).length, 1);
  assert.equal((await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, childJobId))).length, 1);

  const currentPreview = await previewPermanentDeletion({
    type: "Request",
    id: root.requestId,
  });
  assert.deepEqual(currentPreview.linkedStage2Requests.map((row) => row.id), [childId]);
  await permanentlyDelete({ type: "Request", id: root.requestId }, currentPreview);
  assert.equal((await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, childJobId))).length, 0);
});

test("Custodian deletion row lock closes the concurrent Request creation boundary", async () => {
  const entityId = `TEST-DELETE-PE-${randomUUID()}`;
  const requestId = `TEST-DELETE-RR-${randomUUID()}`;
  await db.insert(publicEntitiesTable).values({
    id: entityId,
    officialName: `Custodian boundary ${randomUUID()}`,
    entityType: "School District",
    state: "OH",
    publicRecordsEmail: "records@example.gov",
  });
  remainingEntities.add(entityId);
  const preview = await previewPermanentDeletion({ type: "Custodian", id: entityId });
  let custodianLocked!: () => void;
  let releaseCustodianDelete!: () => void;
  const atBoundary = new Promise<void>((resolve) => {
    custodianLocked = resolve;
  });
  const holdBoundary = new Promise<void>((resolve) => {
    releaseCustodianDelete = resolve;
  });
  permanentDeletionTestHooks.afterLockingCustodian = async () => {
    custodianLocked();
    await holdBoundary;
  };
  const deleting = permanentlyDelete({ type: "Custodian", id: entityId }, preview);
  await atBoundary;
  const creating = Promise.resolve(db.insert(recordsRequestsTable).values({
    id: requestId,
    publicEntityId: entityId,
    state: "OH",
    sequenceNumber: sequence--,
    shortTitle: "Concurrent Request",
    stage: "Stage 1",
    status: "Draft",
    requestText: "Must not outlive its Custodian",
  }));
  releaseCustodianDelete();
  try {
    await deleting;
    remainingEntities.delete(entityId);
    await assert.rejects(creating);
  } finally {
    permanentDeletionTestHooks.afterLockingCustodian = undefined;
  }
  assert.equal((await db.select().from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, requestId))).length, 0);
});