import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  pool,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  reviewItemsTable,
} from "@workspace/db";
import {
  approveVendorList,
  enqueueVendorListPreparation,
  inspectVendorListCsv,
  parseVendorListCsv,
  processVendorListJob,
  rejectVendorList,
  VENDOR_LIST_REVIEW_TYPE,
} from "./lib/vendor-list-proposals";

const prefix = `TEST-${randomUUID()}`;
const ids = {
  entity: `${prefix}-ENTITY`,
  request: `${prefix}-REQUEST`,
  delivery: `${prefix}-DELIVERY`,
  validSource: `${prefix}-VALID-SOURCE`,
  invalidSource: `${prefix}-INVALID-SOURCE`,
};
const validCsv =
  'vendorName,vendorNumber\r\n"Acme, LLC"," V-001 "\r\n\r\nMissing Number,\r\nQuoted Co,"V-003"\r\n';
const invalidCsv = "vendorName,vendorNumber\nInvalid Vendor,\n";

function sourceValues(id: string, csv: string) {
  return {
    id,
    deliveryId: ids.delivery,
    objectPath: `/objects/source-files/${randomUUID()}`,
    originalFilename: `${id}.csv`,
    contentType: "text/csv",
    sizeBytes: Buffer.byteLength(csv),
    sha256: createHash("sha256").update(csv).digest("hex"),
    storageGeneration: "1",
  };
}

const validSource = sourceValues(ids.validSource, validCsv);
const invalidSource = sourceValues(ids.invalidSource, invalidCsv);

function fixtureReader(source: ReturnType<typeof sourceValues>, csv: string) {
  return async () => ({
    sourceFile: {
      ...source,
      notes: null,
      createdAt: new Date(),
    },
    bytes: Buffer.from(csv),
  });
}

before(async () => {
  await db.insert(publicEntitiesTable).values({
    id: ids.entity,
    officialName: "Build 10 Test Custodian",
    entityType: "Municipality",
    state: "OH",
  });
  await db.insert(recordsRequestsTable).values({
    id: ids.request,
    publicEntityId: ids.entity,
    state: "OH",
    sequenceNumber:
      Number.parseInt(randomUUID().replaceAll("-", "").slice(0, 8), 16) %
      1_000_000,
    shortTitle: "Build 10 Vendor List",
    stage: "Stage 1",
    status: "Sent",
    requestText: "Fixture",
  });
  await db.insert(deliveriesTable).values({
    id: ids.delivery,
    recordsRequestId: ids.request,
    dateReceived: "2026-09-06",
    deliveryType: "Records produced",
    deliveryMethod: "Email",
    shortSummary: "Build 10 fixture",
  });
  await db
    .insert(deliverySourceFilesTable)
    .values([validSource, invalidSource]);
});

after(async () => {
  await db
    .delete(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.recordsRequestId, ids.request));
  await db
    .delete(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, ids.request));
  await db
    .delete(processingJobsTable)
    .where(
      inArray(processingJobsTable.relatedRecordId, [
        ids.validSource,
        ids.invalidSource,
      ]),
    );
  await db
    .delete(deliverySourceFilesTable)
    .where(inArray(deliverySourceFilesTable.id, [ids.validSource, ids.invalidSource]));
  await db.delete(deliveriesTable).where(eq(deliveriesTable.id, ids.delivery));
  await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, ids.request));
  await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, ids.entity));
  await pool.end();
});

test("parses exact headers, preserves values, and counts blank and invalid rows", () => {
  const report = parseVendorListCsv(validCsv);
  assert.deepEqual(
    {
      total: report.totalRows,
      valid: report.validRows,
      blank: report.blankRows,
      invalid: report.invalidRows,
    },
    { total: 4, valid: 2, blank: 1, invalid: 1 },
  );
  assert.deepEqual(report.rows[0], {
    rowNumber: 2,
    vendorName: "Acme, LLC",
    vendorNumber: " V-001 ",
    valid: true,
    errors: [],
  });
  assert.throws(
    () => parseVendorListCsv("vendorName\nAcme\n"),
    /at least two columns/,
  );
  assert.throws(
    () =>
      parseVendorListCsv(
        "vendorName,vendorNumber,extra\nAcme,ACME-1,ignored\n",
      ),
    /exactly the columns/,
  );
});

test("inspects and maps arbitrary headers while ignoring unselected columns", () => {
  const csv =
    'Supplier ID,Legal Name,Notes\n" ID-7 "," Acme Holdings ","ignore me"\n';
  const inspection = inspectVendorListCsv(csv);
  assert.deepEqual(inspection, {
    headers: [
      { index: 0, name: "Supplier ID" },
      { index: 1, name: "Legal Name" },
      { index: 2, name: "Notes" },
    ],
    preselectedVendorNameColumn: -1,
    preselectedVendorNumberColumn: -1,
  });
  const report = parseVendorListCsv(csv, {
    vendorNameColumn: 1,
    vendorNumberColumn: 0,
  });
  assert.deepEqual(report.rows, [
    {
      rowNumber: 2,
      vendorName: " Acme Holdings ",
      vendorNumber: " ID-7 ",
      valid: true,
      errors: [],
    },
  ]);
  assert.throws(
    () =>
      parseVendorListCsv(csv, {
        vendorNameColumn: 1,
        vendorNumberColumn: 1,
      }),
    /different columns/,
  );
  assert.throws(
    () =>
      parseVendorListCsv(csv, {
        vendorNameColumn: 8,
        vendorNumberColumn: 0,
      }),
    /columns are invalid/,
  );
});

test("processing is idempotent and creates one proposal with no authoritative records", async () => {
  const fakeRead = fixtureReader(validSource, validCsv);
  const [firstJob, secondJob] = await Promise.all([
    enqueueVendorListPreparation(ids.delivery, ids.validSource, {
      vendorNameColumn: 0,
      vendorNumberColumn: 1,
    }, fakeRead),
    enqueueVendorListPreparation(
      ids.delivery,
      ids.validSource,
      undefined,
      fakeRead,
    ),
  ]);
  assert.equal(firstJob.id, secondJob.id);
  const beforeSource = await db
    .select()
    .from(deliverySourceFilesTable)
    .where(eq(deliverySourceFilesTable.id, ids.validSource));
  const [firstResult, secondResult] = await Promise.all([
    processVendorListJob(firstJob, fakeRead),
    processVendorListJob(firstJob, fakeRead),
  ]);
  assert.equal(firstResult.reviewItemId, secondResult.reviewItemId);
  const reviews = await db
    .select()
    .from(reviewItemsTable)
    .where(eq(reviewItemsTable.reviewType, VENDOR_LIST_REVIEW_TYPE));
  const fixtureReviews = reviews.filter(
    (review) => review.relatedRecordId === ids.request,
  );
  assert.equal(fixtureReviews.length, 1);
  assert.equal(fixtureReviews[0].proposedData?.invalidRows, 1);
  assert.equal(
    (
      await db
        .select()
        .from(returnedBusinessRecordsTable)
        .where(eq(returnedBusinessRecordsTable.recordsRequestId, ids.request))
    ).length,
    0,
  );
  assert.deepEqual(
    await db
      .select()
      .from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, ids.validSource)),
    beforeSource,
  );
  await assert.rejects(
    approveVendorList(fixtureReviews[0].id),
    /invalid rows/,
  );
  const rejected = await rejectVendorList(
    fixtureReviews[0].id,
    "One row is incomplete.",
  );
  assert.equal(rejected.status, "Rejected");
});

test("approval creates linked records once and repeated concurrent approval cannot duplicate", async () => {
  const approvalCsv =
    'vendorName,vendorNumber\n"First Vendor","ONE-1"\n"Second Vendor","TWO-2"\n';
  const approvalSourceId = `${prefix}-APPROVAL-SOURCE`;
  const approvalSource = sourceValues(approvalSourceId, approvalCsv);
  const fakeRead = fixtureReader(approvalSource, approvalCsv);
  await db.insert(deliverySourceFilesTable).values(approvalSource);
  try {
    const job = await enqueueVendorListPreparation(
      ids.delivery,
      approvalSourceId,
      { vendorNameColumn: 0, vendorNumberColumn: 1 },
      fakeRead,
    );
    const result = await processVendorListJob(job, fakeRead);
    const decisions = await Promise.allSettled([
      approveVendorList(result.reviewItemId, "Approved fixture."),
      approveVendorList(result.reviewItemId, "Approved fixture."),
    ]);
    assert.equal(
      decisions.filter((decision) => decision.status === "fulfilled").length,
      1,
    );
    const records = await db
      .select()
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.sourceFileId, approvalSourceId));
    assert.equal(records.length, 2);
    assert.deepEqual(
      records.map((record) => ({
        businessName: record.businessName,
        vendorNumber: record.vendorNumber,
        sourceLocation: record.sourceLocation,
        publicEntityId: record.publicEntityId,
        recordsRequestId: record.recordsRequestId,
        deliveryId: record.deliveryId,
      })),
      [
        {
          businessName: "First Vendor",
          vendorNumber: "ONE-1",
          sourceLocation: "CSV row 2",
          publicEntityId: ids.entity,
          recordsRequestId: ids.request,
          deliveryId: ids.delivery,
        },
        {
          businessName: "Second Vendor",
          vendorNumber: "TWO-2",
          sourceLocation: "CSV row 3",
          publicEntityId: ids.entity,
          recordsRequestId: ids.request,
          deliveryId: ids.delivery,
        },
      ],
    );
    const [review] = await db
      .select()
      .from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, result.reviewItemId));
    assert.equal(review.status, "Resolved");
    assert.deepEqual(
      JSON.parse(review.resolutionNotes ?? "{}").returnedBusinessRecordIds.sort(),
      records.map((record) => record.id).sort(),
    );
    await assert.rejects(
      enqueueVendorListPreparation(
        ids.delivery,
        approvalSourceId,
        { vendorNameColumn: 0, vendorNumberColumn: 1 },
        fakeRead,
      ),
      /already has an approved Vendor List/,
    );
  } finally {
    await db
      .delete(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.sourceFileId, approvalSourceId));
    const jobs = await db
      .select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(eq(processingJobsTable.relatedRecordId, approvalSourceId));
    if (jobs.length) {
      await db
        .delete(reviewItemsTable)
        .where(inArray(reviewItemsTable.processingJobId, jobs.map((job) => job.id)));
      await db
        .delete(processingJobsTable)
        .where(inArray(processingJobsTable.id, jobs.map((job) => job.id)));
    }
    await db
      .delete(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, approvalSourceId));
  }
});

test("a rejected review can be retried with a different mapping but never alongside an active job", async () => {
  const csv =
    "supplierNumber,rejectedName,correctName,ignored\nSUP-9,Wrong Name,Correct Name,unused\n";
  const sourceId = `${prefix}-REMAP-SOURCE`;
  const source = sourceValues(sourceId, csv);
  const fakeRead = fixtureReader(source, csv);
  await db.insert(deliverySourceFilesTable).values(source);
  try {
    const rejectedJob = await enqueueVendorListPreparation(
      ids.delivery,
      sourceId,
      { vendorNameColumn: 1, vendorNumberColumn: 0 },
      fakeRead,
    );
    await assert.rejects(
      enqueueVendorListPreparation(
        ids.delivery,
        sourceId,
        { vendorNameColumn: 2, vendorNumberColumn: 0 },
        fakeRead,
      ),
      /active Vendor List job/,
    );
    const rejectedProposal = await processVendorListJob(rejectedJob, fakeRead);
    await rejectVendorList(rejectedProposal.reviewItemId, "Use correctName.");
    await assert.rejects(
      enqueueVendorListPreparation(
        ids.delivery,
        sourceId,
        { vendorNameColumn: 1, vendorNumberColumn: 0 },
        fakeRead,
      ),
      /mapping was rejected/,
    );
    const retryJob = await enqueueVendorListPreparation(
      ids.delivery,
      sourceId,
      { vendorNameColumn: 2, vendorNumberColumn: 0 },
      fakeRead,
    );
    assert.notEqual(retryJob.id, rejectedJob.id);
    const retryProposal = await processVendorListJob(retryJob, fakeRead);
    const [review] = await db
      .select()
      .from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, retryProposal.reviewItemId));
    const proposal = review.proposedData as {
      vendorNameColumn?: { name: string };
      vendorNumberColumn?: { name: string };
      rows?: unknown[];
    };
    assert.equal(review.status, "Open");
    assert.equal(proposal.vendorNameColumn?.name, "correctName");
    assert.equal(proposal.vendorNumberColumn?.name, "supplierNumber");
    assert.deepEqual(proposal.rows, [
      {
        rowNumber: 2,
        vendorName: "Correct Name",
        vendorNumber: "SUP-9",
        valid: true,
        errors: [],
      },
    ]);
    const openReviews = await db
      .select()
      .from(reviewItemsTable)
      .innerJoin(
        processingJobsTable,
        eq(reviewItemsTable.processingJobId, processingJobsTable.id),
      )
      .where(eq(processingJobsTable.relatedRecordId, sourceId));
    assert.equal(
      openReviews.filter(({ review_items }) => review_items.status === "Open")
        .length,
      1,
    );
  } finally {
    const jobs = await db
      .select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(eq(processingJobsTable.relatedRecordId, sourceId));
    if (jobs.length) {
      await db
        .delete(reviewItemsTable)
        .where(inArray(reviewItemsTable.processingJobId, jobs.map((job) => job.id)));
      await db
        .delete(processingJobsTable)
        .where(inArray(processingJobsTable.id, jobs.map((job) => job.id)));
    }
    await db
      .delete(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, sourceId));
  }
});