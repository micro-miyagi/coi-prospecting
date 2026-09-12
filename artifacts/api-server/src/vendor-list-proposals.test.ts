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
  enqueueAutomaticVendorListProcessing,
  enqueueVendorListPreparation,
  inspectVendorListCsv,
  parseVendorListCsv,
  processVendorListJob,
  rejectVendorList,
  VENDOR_LIST_REVIEW_TYPE,
} from "./lib/vendor-list-proposals";
import * as XLSX from "xlsx";

const prefix = `TEST-${randomUUID()}`;
const ids = {
  entity: `${prefix}-ENTITY`,
  request: `${prefix}-REQUEST`,
  delivery: `${prefix}-DELIVERY`,
  validSource: `${prefix}-VALID-SOURCE`,
  invalidSource: `${prefix}-INVALID-SOURCE`,
};
const validCsv =
  'vendorName,vendorNumber\r\n"Acme, LLC"," V-001 "\r\n\r\n,V-002\r\nQuoted Co,"V-003"\r\n';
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

async function automaticFixture(
  filename: string,
  bytes: Buffer,
  deliveryId = `${prefix}-AUTO-DELIVERY-${randomUUID()}`,
) {
  const sourceId = `${prefix}-AUTO-SOURCE-${randomUUID()}`;
  await db.insert(deliveriesTable).values({
    id: deliveryId,
    recordsRequestId: ids.request,
    dateReceived: "2026-09-08",
    deliveryType: "Records produced",
    deliveryMethod: "Email",
    shortSummary: "Build 14 automatic fixture",
  }).onConflictDoNothing();
  const source = {
    id: sourceId,
    deliveryId,
    objectPath: `/objects/source-files/${randomUUID()}`,
    originalFilename: filename,
    contentType: "application/octet-stream",
    sizeBytes: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    storageGeneration: "1",
  };
  await db.insert(deliverySourceFilesTable).values(source);
  const job = await enqueueAutomaticVendorListProcessing(source);
  const reader = async (requestedId: string) => {
    if (requestedId !== sourceId) return null;
    return {
      sourceFile: { ...source, notes: null, createdAt: new Date() },
      bytes,
    };
  };
  return { deliveryId, sourceId, source, job, reader };
}

async function cleanupAutomatic(
  fixtures: Array<Awaited<ReturnType<typeof automaticFixture>>>,
) {
  const sourceIds = fixtures.map((item) => item.sourceId);
  const deliveryIds = [...new Set(fixtures.map((item) => item.deliveryId))];
  await db.delete(returnedBusinessRecordsTable)
    .where(inArray(returnedBusinessRecordsTable.sourceFileId, sourceIds));
  const jobs = await db.select({ id: processingJobsTable.id })
    .from(processingJobsTable)
    .where(inArray(processingJobsTable.relatedRecordId, sourceIds));
  if (jobs.length) {
    await db.delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.processingJobId, jobs.map((item) => item.id)));
    await db.delete(processingJobsTable)
      .where(inArray(processingJobsTable.id, jobs.map((item) => item.id)));
  }
  await db.delete(deliverySourceFilesTable)
    .where(inArray(deliverySourceFilesTable.id, sourceIds));
  await db.delete(deliveriesTable).where(inArray(deliveriesTable.id, deliveryIds));
  const residue = await db.select({ id: processingJobsTable.id }).from(processingJobsTable)
    .where(inArray(processingJobsTable.relatedRecordId, sourceIds));
  assert.equal(residue.length, 0, "automatic fixture cleanup removes every related job");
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
  const fixtureDeliveries = await db.select({ id: deliveriesTable.id }).from(deliveriesTable)
    .where(eq(deliveriesTable.recordsRequestId, ids.request));
  const fixtureSources = fixtureDeliveries.length
    ? await db.select({ id: deliverySourceFilesTable.id }).from(deliverySourceFilesTable)
      .where(inArray(deliverySourceFilesTable.deliveryId, fixtureDeliveries.map((row) => row.id)))
    : [];
  const relatedIds = [ids.request, ...fixtureSources.map((row) => row.id)];
  const fixtureJobs = await db.select({ id: processingJobsTable.id }).from(processingJobsTable)
    .where(inArray(processingJobsTable.relatedRecordId, relatedIds));
  if (fixtureJobs.length) await db.delete(reviewItemsTable)
    .where(inArray(reviewItemsTable.processingJobId, fixtureJobs.map((row) => row.id)));
  await db
    .delete(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.recordsRequestId, ids.request));
  await db
    .delete(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, ids.request));
  await db
    .delete(processingJobsTable)
    .where(inArray(processingJobsTable.relatedRecordId, relatedIds));
  await db
    .delete(deliverySourceFilesTable)
    .where(inArray(deliverySourceFilesTable.id, [ids.validSource, ids.invalidSource]));
  await db.delete(deliveriesTable).where(eq(deliveriesTable.id, ids.delivery));
  await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, ids.request));
  await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, ids.entity));
  const residue = await db.select({ id: processingJobsTable.id }).from(processingJobsTable)
    .where(inArray(processingJobsTable.relatedRecordId, relatedIds));
  assert.equal(residue.length, 0, "suite cleanup removes every related job");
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
  const noNumber = parseVendorListCsv("vendorName,vendorNumber\nName-only Vendor,\n");
  assert.equal(noNumber.validRows, 1);
  assert.equal(noNumber.invalidRows, 0);
  const nameOnly = parseVendorListCsv("vendorName\nAcme\n");
  assert.equal(nameOnly.validRows, 1);
  assert.equal(nameOnly.rows[0]?.vendorNumber, "");
  assert.throws(
    () =>
      parseVendorListCsv(
        "vendorName,vendorNumber,extra\nAcme,ACME-1,ignored\n",
      ),
    /only "vendorName"/,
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

test("automatic CSV TSV XLS and XLSX create resolved audited proposals exactly once", async () => {
  const matrix = [
    ["Vendor Name", "Vendor #"],
    [" Acme Holdings ", " 0007 "],
    [],
    ["Second Vendor", " V-2 "],
  ];
  const workbookBytes = (bookType: "xls" | "xlsx") => {
    const sheet = XLSX.utils.aoa_to_sheet(matrix);
    if (sheet.B2) {
      sheet.B2.v = 7;
      sheet.B2.t = "n";
      sheet.B2.z = "0000";
    }
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Vendors");
    return Buffer.from(XLSX.write(workbook, { type: "buffer", bookType }));
  };
  const cases = [
    {
      filename: "vendors.csv",
      bytes: Buffer.from(
        "Vendor Name,Vendor #\n Acme Holdings , 0007 \n,\nSecond Vendor, V-2 \n",
      ),
      expectedNumber: " 0007 ",
    },
    {
      filename: "vendors.tsv",
      bytes: Buffer.from(
        "Vendor Name\tVendor #\n Acme Holdings \t 0007 \n\t\nSecond Vendor\t V-2 \n",
      ),
      expectedNumber: " 0007 ",
    },
    { filename: "vendors.xls", bytes: workbookBytes("xls"), expectedNumber: "0007" },
    { filename: "vendors.xlsx", bytes: workbookBytes("xlsx"), expectedNumber: "0007" },
  ];
  const fixtures: Array<Awaited<ReturnType<typeof automaticFixture>>> = [];
  try {
    for (const candidate of cases) {
      const fixture = await automaticFixture(candidate.filename, candidate.bytes);
      fixtures.push(fixture);
      const first = await processVendorListJob(fixture.job, fixture.reader);
      const second = await processVendorListJob(fixture.job, fixture.reader);
      assert.equal(first.importedRows, 2);
      assert.equal(second.importedRows, 2);
      assert.equal(second.alreadyImported, true);
      const records = await db.select().from(returnedBusinessRecordsTable)
        .where(eq(returnedBusinessRecordsTable.sourceFileId, fixture.sourceId));
      assert.equal(records.length, 2);
      assert.equal(records[0]!.businessName, " Acme Holdings ");
      assert.equal(records[0]!.vendorNumber, candidate.expectedNumber);
      const [review] = await db.select().from(reviewItemsTable)
        .where(eq(reviewItemsTable.id, first.reviewItemId));
      assert.equal(review!.status, "Resolved");
      assert.equal(
        (review!.proposedData as { blankRows: number }).blankRows,
        1,
      );
      assert.equal(
        JSON.parse(review!.resolutionNotes ?? "{}").decision,
        "approved",
      );
    }
  } finally {
    await cleanupAutomatic(fixtures);
  }
});

test("automatic problem classifications are specific, atomic, and idempotent", async () => {
  const twoSheets = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(twoSheets, XLSX.utils.aoa_to_sheet([
    ["Vendor Name", "Vendor Number"], ["One", "1"],
  ]), "First");
  XLSX.utils.book_append_sheet(twoSheets, XLSX.utils.aoa_to_sheet([
    ["Supplier Name", "Supplier ID"], ["Two", "2"],
  ]), "Second");
  const oversizedZipEntry = Buffer.from(XLSX.write(twoSheets, {
    type: "buffer",
    bookType: "xlsx",
  }));
  for (let offset = 0; offset + 46 <= oversizedZipEntry.length; offset += 1) {
    if (oversizedZipEntry.readUInt32LE(offset) === 0x02014b50) {
      oversizedZipEntry.writeUInt32LE(50 * 1024 * 1024 + 1, offset + 24);
      break;
    }
  }
  const oversizedLegacyXls = Buffer.alloc(5 * 1024 * 1024 + 1);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    .copy(oversizedLegacyXls);
  const cases = [
    {
      filename: "unsupported.pdf",
      bytes: Buffer.from("%PDF fake"),
      reason: "unsupported-file-type",
    },
    {
      filename: "unsupported.zip",
      bytes: Buffer.from("PK fake"),
      reason: "unsupported-file-type",
    },
    {
      filename: "unreadable.xlsx",
      bytes: Buffer.from("not a zip"),
      reason: "unreadable-file",
    },
    {
      filename: "headers.csv",
      bytes: Buffer.from("Vendor Name,Vendor Name,Vendor Number\nOne,Other,1\n"),
      reason: "unclear-columns",
    },
    {
      filename: "invalid.csv",
      bytes: Buffer.from("Vendor Name,Vendor Number\nGood,1\n,2\n"),
      reason: "invalid-rows",
    },
    {
      filename: "sheets.xlsx",
      bytes: Buffer.from(XLSX.write(twoSheets, { type: "buffer", bookType: "xlsx" })),
      reason: "ambiguous-worksheet",
    },
    {
      filename: "oversized-cell.csv",
      bytes: Buffer.from(
        `Vendor Name,Vendor Number\n${"x".repeat(10_001)},1\n`,
      ),
      reason: "resource-limit",
    },
    {
      filename: "oversized-entry.xlsx",
      bytes: oversizedZipEntry,
      reason: "resource-limit",
    },
    {
      filename: "oversized-legacy.xls",
      bytes: oversizedLegacyXls,
      reason: "resource-limit",
    },
  ];
  const fixtures: Array<Awaited<ReturnType<typeof automaticFixture>>> = [];
  try {
    for (const candidate of cases) {
      const fixture = await automaticFixture(candidate.filename, candidate.bytes);
      fixtures.push(fixture);
      const first = await processVendorListJob(fixture.job, fixture.reader);
      const second = await processVendorListJob(fixture.job, fixture.reader);
      assert.equal(first.reviewReason, candidate.reason);
      assert.equal(second.reviewItemId, first.reviewItemId);
      const records = await db.select().from(returnedBusinessRecordsTable)
        .where(eq(returnedBusinessRecordsTable.sourceFileId, fixture.sourceId));
      assert.equal(records.length, 0);
      const reviews = await db.select().from(reviewItemsTable)
        .where(eq(reviewItemsTable.processingJobId, fixture.job.id));
      assert.equal(reviews.length, 1);
      assert.equal(
        (reviews[0]!.proposedData as { reason: string }).reason,
        candidate.reason,
      );
    }
  } finally {
    await cleanupAutomatic(fixtures);
  }
});

test("multiple real files are ambiguous while a zero-row template does not compete", async () => {
  const deliveryId = `${prefix}-AUTO-FILES-${randomUUID()}`;
  const fixtures: Array<Awaited<ReturnType<typeof automaticFixture>>> = [];
  try {
    const first = await automaticFixture(
      "first.csv",
      Buffer.from("Vendor Name,Vendor Number,Other\nFirst,1,\n"),
      deliveryId,
    );
    const second = await automaticFixture(
      "second.tsv",
      Buffer.from("Supplier Name\tSupplier ID\nSecond\t2\n"),
      deliveryId,
    );
    fixtures.push(first, second);
    const byId = new Map(fixtures.map((item) => [
      item.sourceId,
      { sourceFile: { ...item.source, notes: null, createdAt: new Date() },
        bytes: item.sourceId === first.sourceId
          ? Buffer.from("Vendor Name,Vendor Number,Other\nFirst,1,\n")
          : Buffer.from("Supplier Name\tSupplier ID\nSecond\t2\n") },
    ]));
    const reader = async (id: string) => byId.get(id) ?? null;
    const results = await Promise.all([
      processVendorListJob(first.job, reader),
      processVendorListJob(second.job, reader),
    ]);
    assert.ok(results.every((result) => result.reviewReason === "ambiguous-file"));
    const [firstReview] = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.processingJobId, first.job.id));
    const candidateFiles = (firstReview!.proposedData as {
      candidateFiles: Array<{
        sourceFileId: string;
        worksheets: Array<{ name: string; headers: Array<{ index: number; name: string }> }>;
      }>;
    }).candidateFiles;
    assert.equal(candidateFiles.length, 2);
    assert.deepEqual(
      candidateFiles.map((file) => file.sourceFileId).sort(),
      [first.sourceId, second.sourceId].sort(),
    );
    assert.deepEqual(candidateFiles[0]!.worksheets[0]!.headers, [
      { index: 0, name: "Vendor Name" },
      { index: 1, name: "Vendor Number" },
      { index: 2, name: "Other" },
    ]);
    let records: Array<typeof returnedBusinessRecordsTable.$inferSelect>;
    await assert.rejects(
      approveVendorList(
        firstReview!.id,
        "bad mapping",
        {
          sourceFileId: first.sourceId,
          worksheet: "CSV",
          nameColumn: 2,
          numberColumn: 1,
        },
        reader,
      ),
      /incomplete nonblank rows/,
    );
    const [heldReview] = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, firstReview!.id));
    assert.equal(heldReview!.status, "Open");
    assert.equal(
      ((heldReview!.proposedData as { candidateFiles: unknown[] }).candidateFiles).length,
      2,
    );
    records = await db.select().from(returnedBusinessRecordsTable)
      .where(inArray(returnedBusinessRecordsTable.sourceFileId, [
        first.sourceId, second.sourceId,
      ]));
    assert.equal(records.length, 0);
    const selection = {
      sourceFileId: first.sourceId,
      worksheet: "CSV",
      nameColumn: 0,
      numberColumn: 1,
    };
    const submissions = await Promise.allSettled([
      approveVendorList(firstReview!.id, "operator confirmed mapping", selection, reader),
      approveVendorList(firstReview!.id, "operator confirmed mapping", selection, reader),
    ]);
    assert.equal(submissions.filter((result) => result.status === "fulfilled").length, 1);
    records = await db.select().from(returnedBusinessRecordsTable)
      .where(inArray(returnedBusinessRecordsTable.sourceFileId, [
        first.sourceId,
        second.sourceId,
      ]));
    assert.equal(records.length, 1);
    assert.equal(records[0]!.businessName, "First");

    await db.delete(reviewItemsTable)
      .where(eq(reviewItemsTable.processingJobId, second.job.id));
    await db.delete(processingJobsTable)
      .where(eq(processingJobsTable.id, second.job.id));
    await db.delete(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, second.sourceId));
    fixtures.splice(1, 1);
    const template = await automaticFixture(
      "template.xlsx",
      Buffer.from(XLSX.write({
        SheetNames: ["Template"],
        Sheets: {
          Template: XLSX.utils.aoa_to_sheet([
            ["Vendor Name", "Vendor Number"],
          ]),
        },
      }, { type: "buffer", bookType: "xlsx" })),
      deliveryId,
    );
    fixtures.push(template);
    const realBytes = Buffer.from("Vendor Name,Vendor Number,Other\nFirst,1,\n");
    const templateBytes = Buffer.from(XLSX.write({
      SheetNames: ["Template"],
      Sheets: {
        Template: XLSX.utils.aoa_to_sheet([
          ["Vendor Name", "Vendor Number"],
        ]),
      },
    }, { type: "buffer", bookType: "xlsx" }));
    const noncompetingReader = async (id: string) => {
      const item = id === first.sourceId ? first : id === template.sourceId ? template : null;
      if (!item) return null;
      return {
        sourceFile: { ...item.source, notes: null, createdAt: new Date() },
        bytes: id === first.sourceId ? realBytes : templateBytes,
      };
    };
    // The operator-selected original source remains the one authoritative import.
    records = await db.select().from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.sourceFileId, first.sourceId));
    assert.equal(records.length, 1);
    const templateResult = await processVendorListJob(
      template.job,
      noncompetingReader,
    );
    assert.equal(templateResult.reviewReason, "no-valid-rows");
  } finally {
    await cleanupAutomatic(fixtures);
  }
});