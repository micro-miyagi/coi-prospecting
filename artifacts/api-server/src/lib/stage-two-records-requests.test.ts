import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";
import test, { afterEach } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  reviewItemsTable,
} from "@workspace/db";
import {
  buildStageTwoCsv,
  buildStageTwoRequestText,
  stageTwoDependencies,
  stageTwoGmailInput,
  processStageTwoCreateJob,
  STAGE_TWO_CREATE_JOB_TYPE,
} from "./stage-two-records-requests";
import {
  approveVendorList,
  enqueueVendorListPreparation,
  processVendorListJob,
} from "./vendor-list-proposals";

const originalRead = stageTwoDependencies.read;
const originalStore = stageTwoDependencies.store;

afterEach(() => {
  stageTwoDependencies.read = originalRead;
  stageTwoDependencies.store = originalStore;
});

test("approved authorized import creates one complete linked Stage 2 request and preparation job", async () => {
  const prefix = `TEST-B15-${randomUUID()}`;
  const ids = {
    entity: `${prefix}-ENTITY`, stageOne: `${prefix}-STAGE-ONE`,
    delivery: `${prefix}-DELIVERY`, source: `${prefix}-SOURCE`,
  };
  const csv = 'vendorName,vendorNumber\r\nVisible,V-1\r\n"Excluded payee",V-2\r\n';
  const source = {
    id: ids.source, deliveryId: ids.delivery, objectPath: `/objects/source-files/${prefix}`,
    originalFilename: "complete.csv", contentType: "text/csv", sizeBytes: Buffer.byteLength(csv),
    sha256: createHash("sha256").update(csv).digest("hex"), storageGeneration: "1",
  };
  const objects = new Map<string, Buffer>();
  stageTwoDependencies.store = async (bytes, objectId) => {
    const objectPath = `/objects/source-files/${objectId}`;
    objects.set(objectPath, Buffer.from(bytes));
    return { objectPath, storageGeneration: "fake-generation", sizeBytes: bytes.length };
  };
  try {
    await db.insert(publicEntitiesTable).values({
      id: ids.entity, officialName: "Example Custodian", state: "OH",
      entityType: "School district",
      publicRecordsEmail: "records@example.gov",
    });
    await db.insert(recordsRequestsTable).values({
      id: ids.stageOne, publicEntityId: ids.entity, state: "OH", sequenceNumber: 910001,
      shortTitle: "Vendor/payee list", stage: "Stage 1", status: "Partial return",
      requestText: "stage one", stageOneAutomationStartedAt: new Date(),
      stageTwoAutomationAuthorizedAt: new Date(),
    });
    await db.insert(deliveriesTable).values({
      id: ids.delivery, recordsRequestId: ids.stageOne, dateReceived: "2026-01-01",
      deliveryType: "Records produced", deliveryMethod: "Email", shortSummary: "complete list",
    });
    await db.insert(deliverySourceFilesTable).values(source);
    const reader = async (id: string) => id === ids.source
      ? { sourceFile: { ...source, notes: null, createdAt: new Date() }, bytes: Buffer.from(csv) }
      : null;
    const job = await enqueueVendorListPreparation(ids.delivery, ids.source, undefined, reader);
    await processVendorListJob(job, reader);
    const [review] = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.processingJobId, job.id));
    assert.ok(review);
    await Promise.allSettled([
      approveVendorList(review!.id, "approve", undefined, reader),
      approveVendorList(review!.id, "duplicate", undefined, reader),
    ]);
    const [createJob] = await db.select().from(processingJobsTable).where(and(
      eq(processingJobsTable.jobType, STAGE_TWO_CREATE_JOB_TYPE),
      eq(processingJobsTable.relatedRecordId, ids.stageOne),
    ));
    assert.ok(createJob);
    await processStageTwoCreateJob(createJob!);
    const stageTwo = await db.select().from(recordsRequestsTable).where(
      eq(recordsRequestsTable.originatingStageOneRequestId, ids.stageOne),
    );
    assert.equal(stageTwo.length, 1);
    const request = stageTwo[0]!;
    assert.equal(request.stage, "Stage 2");
    assert.equal(request.recipientEmail, "records@example.gov");
    assert.equal(request.vendorListSourceFileId, ids.source);
    assert.equal(request.vendorListSourceSha256, source.sha256);
    assert.equal(request.outboundAttachmentGeneration, "fake-generation");
    assert.deepEqual(objects.get(request.outboundAttachmentPath!), buildStageTwoCsv([
      { vendorName: "Visible", vendorNumber: "V-1" },
      { vendorName: "Excluded payee", vendorNumber: "V-2" },
    ]));
    const records = await db.select().from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.sourceFileId, ids.source));
    assert.equal(records.length, 2);
    const jobs = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.relatedRecordId, request.id));
    assert.equal(jobs.length, 1);
  } finally {
    const stages = await db.select({ id: recordsRequestsTable.id }).from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.originatingStageOneRequestId, ids.stageOne));
    const relatedIds = [ids.stageOne, ids.source, ...stages.map((row) => row.id)];
    const jobs = await db.select({ id: processingJobsTable.id }).from(processingJobsTable)
      .where(inArray(processingJobsTable.relatedRecordId, relatedIds));
    if (jobs.length) await db.delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.processingJobId, jobs.map((row) => row.id)));
    await db.delete(reviewItemsTable).where(inArray(reviewItemsTable.relatedRecordId, relatedIds));
    if (jobs.length) await db.delete(processingJobsTable)
      .where(inArray(processingJobsTable.id, jobs.map((row) => row.id)));
    if (stages.length) await db.delete(recordsRequestsTable)
      .where(inArray(recordsRequestsTable.id, stages.map((row) => row.id)));
    await db.delete(returnedBusinessRecordsTable).where(eq(returnedBusinessRecordsTable.sourceFileId, ids.source));
    await db.delete(deliverySourceFilesTable).where(eq(deliverySourceFilesTable.id, ids.source));
    await db.delete(deliveriesTable).where(eq(deliveriesTable.id, ids.delivery));
    await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, ids.stageOne));
    await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, ids.entity));
    const residue = await db.select({ id: processingJobsTable.id }).from(processingJobsTable)
      .where(inArray(processingJobsTable.relatedRecordId, relatedIds));
    assert.equal(residue.length, 0, "fixture cleanup removes every related job");
  }
});

test("Stage 2 CSV is deterministic, complete, and preserves displayed vendor values", () => {
  const rows = [
    { vendorName: 'Acme, "North"', vendorNumber: " 001 " },
    // This is intentionally an excluded/hidden-view row: Stage 2 gets it too.
    { vendorName: "Hidden Payee", vendorNumber: "X-9" },
  ];
  const bytes = buildStageTwoCsv(rows);
  assert.equal(
    bytes.toString("utf8"),
    'vendorName,vendorNumber\r\n"Acme, ""North"""," 001 "\r\n"Hidden Payee","X-9"\r\n',
  );
  assert.match(buildStageTwoRequestText("Example Custodian"), /all existing certificates of insurance/i);
  assert.match(buildStageTwoRequestText("Example Custodian"), /ACORD 25 or equivalent/i);
  assert.match(buildStageTwoRequestText("Example Custodian"), /all certificates/i);
  assert.match(buildStageTwoRequestText("Example Custodian"), /No explanation is needed/i);
});

test("Stage 2 Gmail input uses the exact verified persisted attachment bytes", async () => {
  const bytes = buildStageTwoCsv([{ vendorName: "Acme", vendorNumber: "V-1" }]);
  const hash = createHash("sha256").update(bytes).digest("hex");
  let reads = 0;
  stageTwoDependencies.read = async (path, generation) => {
    reads += 1;
    assert.equal(path, "/objects/source-files/fake");
    assert.equal(generation, "77");
    return Buffer.from(bytes);
  };
  const input = await stageTwoGmailInput({
    id: "OH-PRR-000002",
    shortTitle: "Certificates of insurance",
    recipientEmail: "records@example.gov",
    requestText: "fixed request",
    outboundAttachmentPath: "/objects/source-files/fake",
    outboundAttachmentGeneration: "77",
    outboundAttachmentSha256: hash,
    outboundAttachmentSizeBytes: bytes.length,
    outboundAttachmentName: "vendor-payee-list-OH-PRR-000001.csv",
    outboundAttachmentContentType: "text/csv",
  } as any);
  assert.equal(reads, 1);
  assert.equal(input.to, "records@example.gov");
  assert.equal(input.attachment.filename, "vendor-payee-list-OH-PRR-000001.csv");
  assert.deepEqual(input.attachment.bytes, bytes);
});

test("Stage 2 refuses an attachment whose persisted bytes no longer match metadata", async () => {
  stageTwoDependencies.read = async () => Buffer.from("vendorName,vendorNumber\r\nTampered,X\r\n");
  await assert.rejects(
    () => stageTwoGmailInput({
      recipientEmail: "records@example.gov",
      outboundAttachmentPath: "/objects/source-files/fake",
      outboundAttachmentGeneration: "1",
      outboundAttachmentSha256: "0".repeat(64),
      outboundAttachmentSizeBytes: 1,
      outboundAttachmentName: "list.csv",
      outboundAttachmentContentType: "text/csv",
    } as any),
    /verification failed/,
  );
});