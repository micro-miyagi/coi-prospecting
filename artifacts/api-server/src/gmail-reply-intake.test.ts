import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  db, deliveriesTable, deliverySourceFilesTable, processingJobsTable,
  publicEntitiesTable, recordsRequestsTable, reviewItemsTable, pool,
  returnedBusinessRecordsTable, stageOneGmailSendSettingsTable,
  gmailAttachmentIntakeStagesTable,
} from "@workspace/db";
import type { ParsedGmailMessage } from "./lib/gmailReplies";
import {
  GmailReplyImportCrashError, gmailReplyImportDependencies, importGmailReply,
  STAGE_ONE_GMAIL_INTAKE_JOB_TYPE, STAGE_ONE_GMAIL_INTAKE_PROBLEM_REVIEW_TYPE,
} from "./lib/gmail-reply-import";
import { claimNextJob, enqueueJob } from "./jobs/queue";
import { runDefaultStageOneBackgroundPass, runStageOneGmailIntakeWorkerOnce, requireWorkerTestIsolation } from "./worker";
import { scanStageOneGmailReplies, stageOneGmailReplyScanDependencies, STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE } from "./lib/stage-one-gmail-reply-scan";
import { STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE } from "./lib/stage-one-records-requests";
import {
  vendorListProcessingDependencies,
  VENDOR_LIST_JOB_TYPE,
} from "./lib/vendor-list-proposals";
import { getStageOneGmailSendSettings } from "./lib/stage-one-gmail-send";

const original = { ...gmailReplyImportDependencies };
const originalScan = { ...stageOneGmailReplyScanDependencies };
const originalVendorList = { ...vendorListProcessingDependencies };
const fakeObjects = new Map<string, Buffer>();
let sequence =
  1_000_000_000 +
  (Number.parseInt(randomUUID().replaceAll("-", "").slice(0, 7), 16) %
    900_000_000);
requireWorkerTestIsolation();

async function fixture() {
  const entityId = `TEST-B13-PE-${randomUUID()}`;
  const requestId = `TEST-B13-RR-${randomUUID()}`;
  await db.insert(publicEntitiesTable).values({
    id: entityId, officialName: `Test custodian ${randomUUID()}`, entityType: "School District",
    state: "OH", publicRecordsEmail: "records@example.gov",
  });
  await db.insert(recordsRequestsTable).values({
    id: requestId, publicEntityId: entityId, state: "OH", sequenceNumber: sequence++,
    shortTitle: "Build 13 intake", stage: "Stage 1", status: "Sent",
    requestText: "records", dateSent: "2026-01-10", externalCaseNumber: `CASE-${sequence}`,
    gmailThreadId: `THREAD-${sequence}`,
  });
  return { entityId, requestId };
}
async function cleanup(f: Awaited<ReturnType<typeof fixture>>) {
  const deliveries = await db.select({ id: deliveriesTable.id }).from(deliveriesTable)
    .where(eq(deliveriesTable.recordsRequestId, f.requestId));
  const sources = deliveries.length
    ? await db.select({ id: deliverySourceFilesTable.id })
      .from(deliverySourceFilesTable)
      .where(inArray(deliverySourceFilesTable.deliveryId, deliveries.map((x) => x.id)))
    : [];
  if (sources.length) {
    const sourceJobs = await db.select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(inArray(processingJobsTable.relatedRecordId, sources.map((x) => x.id)));
    if (sourceJobs.length) {
      await db.delete(reviewItemsTable).where(
        inArray(reviewItemsTable.processingJobId, sourceJobs.map((x) => x.id)),
      );
      await db.delete(processingJobsTable).where(
        inArray(processingJobsTable.id, sourceJobs.map((x) => x.id)),
      );
    }
    await db.delete(returnedBusinessRecordsTable)
      .where(inArray(returnedBusinessRecordsTable.sourceFileId, sources.map((x) => x.id)));
    await db.delete(deliverySourceFilesTable)
      .where(inArray(deliverySourceFilesTable.id, sources.map((x) => x.id)));
  }
  await db.delete(reviewItemsTable).where(eq(reviewItemsTable.relatedRecordId, f.requestId));
  await db.delete(processingJobsTable).where(eq(processingJobsTable.relatedRecordId, f.requestId));
  await db.delete(deliveriesTable).where(eq(deliveriesTable.recordsRequestId, f.requestId));
  await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, f.requestId));
  await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, f.entityId));
}
function message(requestId: string, attachments: ParsedGmailMessage["attachments"], text = ""): ParsedGmailMessage {
  return {
    id: `TEST-B13-MSG-${randomUUID()}`, threadId: null, receivedAt: new Date("2026-01-11T12:00:00Z"),
    senderName: "Officer", senderEmail: "records@example.gov", subject: `Re: ${requestId}`,
    snippet: text, bodyText: `${requestId}\n${text}`, labelIds: ["INBOX"], attachments,
  };
}
function install(messageRef: { current: ParsedGmailMessage }, unavailable = new Set<string>()) {
  Object.assign(gmailReplyImportDependencies, {
    getConnectedAddress: async () => "operator@example.com",
    getMessage: async () => messageRef.current,
    findPublicRecordsLabel: async () => "PUBLIC",
    downloadAttachment: async (_messageId: string, attachmentId: string) => {
      if (unavailable.has(attachmentId)) throw new Error("fake unavailable");
      return Buffer.from(`bytes:${attachmentId}`);
    },
    storeAttachment: async ({ bytes, objectId }: { bytes: Buffer; objectId: string }) => {
      const objectPath = `/objects/source-files/${objectId}`;
      fakeObjects.set(objectPath, bytes);
      return { objectPath, storageGeneration: "1", sizeBytes: bytes.length };
    },
    deleteAttachment: async (path: string) => { fakeObjects.delete(path); },
    verifyAttachment: async (path: string) => ({
      exists: fakeObjects.has(path),
      storageGeneration: "1",
      sizeBytes: fakeObjects.get(path)?.length,
    }),
    afterAttachmentStored: undefined,
    afterSourceFileInserted: undefined,
  });
  Object.assign(stageOneGmailReplyScanDependencies, {
    getConnectedAddress: async () => "operator@example.com",
    readStrongCandidates: async () => [messageRef.current],
    readFallbackCandidates: async () => [],
  });
  vendorListProcessingDependencies.readSourceFile = async (sourceFileId) => {
    const [sourceFile] = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, sourceFileId));
    if (!sourceFile) return null;
    const bytes = fakeObjects.get(sourceFile.objectPath);
    return bytes ? { sourceFile, bytes } : null;
  };
}
const isolation = { verifyExternalServicesIsolated: () => {
  if (gmailReplyImportDependencies.getMessage === original.getMessage) throw new Error("fake Gmail required");
}};

async function intakeJob(
  requestId: string,
  messageId: string,
  values: { maxAttempts?: number; runAt?: Date } = {},
) {
  return enqueueJob({
    jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE,
    idempotencyKey: `${messageId}:${randomUUID()}`,
    relatedRecordType: "records_request",
    relatedRecordId: requestId,
    payload: { gmailMessageId: messageId, recordsRequestId: requestId },
    ...values,
  });
}

after(async () => {
  Object.assign(gmailReplyImportDependencies, original);
  Object.assign(stageOneGmailReplyScanDependencies, originalScan);
  Object.assign(vendorListProcessingDependencies, originalVendorList);
  await pool.end();
});

test("automatic exact intake stores supported files and persists reviews/partial recovery safely", async () => {
  const f = await fixture();
  const attachments = [
    { attachmentId: "csv", filename: "records.csv", contentType: "text/csv", sizeBytes: 10 },
    { attachmentId: "tsv", filename: "records.tsv", contentType: "text/tab-separated-values", sizeBytes: 10 },
    { attachmentId: "xls", filename: "records.xls", contentType: "application/vnd.ms-excel", sizeBytes: 10 },
    { attachmentId: "xlsx", filename: "records.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", sizeBytes: 10 },
    { attachmentId: "pdf", filename: "records.pdf", contentType: "application/pdf", sizeBytes: 10 },
    { attachmentId: "zip", filename: "records.zip", contentType: "application/zip", sizeBytes: 10 },
  ];
  const ref = { current: message(f.requestId, attachments) };
  install(ref);
  try {
    const scanJob = await enqueueJob({ jobType: STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE, idempotencyKey: `scan:${randomUUID()}`, relatedRecordType: "records_request", relatedRecordId: f.requestId });
    await scanStageOneGmailReplies(scanJob.id, {
      getConnectedAddress: async () => "operator@example.com",
      readStrongCandidates: async () => [ref.current],
      readFallbackCandidates: async () => [],
    }, [f.requestId]);
    const [job] = await db.select().from(processingJobsTable).where(and(
      eq(processingJobsTable.jobType, STAGE_ONE_GMAIL_INTAKE_JOB_TYPE),
      eq(processingJobsTable.relatedRecordId, f.requestId),
    ));
    assert.ok(job);
    const result = await runStageOneGmailIntakeWorkerOnce({ jobIds: [job.id], testIsolation: isolation });
    assert.equal(result.processed, 1);
    const deliveries = await db.select().from(deliveriesTable).where(eq(deliveriesTable.gmailMessageId, ref.current.id));
    const files = await db.select().from(deliverySourceFilesTable).where(eq(deliverySourceFilesTable.deliveryId, deliveries[0]!.id));
    assert.equal(deliveries.length, 1); assert.equal(files.length, 6);
    const [request] = await db.select().from(recordsRequestsTable).where(eq(recordsRequestsTable.id, f.requestId));
    assert.notEqual(request!.status, "Complete");

    // A question is saved but remains actionable.
    ref.current = message(f.requestId, [attachments[2]!], "What fee do you approve?");
    await importGmailReply({ messageId: ref.current.id, recordsRequestId: f.requestId, requireSingleExactMatch: true });
    const questions = await db.select().from(reviewItemsTable).where(and(eq(reviewItemsTable.relatedRecordId, f.requestId), eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_INTAKE_PROBLEM_REVIEW_TYPE)));
    assert.ok(questions.some((x) => /response language/.test(x.summary)));

    // A partial retry commits the good file once, then resolves unavailable review.
    ref.current = message(f.requestId, [attachments[0]!, attachments[1]!]);
    install(ref, new Set(["tsv"]));
    await assert.rejects(() => importGmailReply({ messageId: ref.current.id, recordsRequestId: f.requestId, requireSingleExactMatch: true }));
    install(ref);
    await importGmailReply({ messageId: ref.current.id, recordsRequestId: f.requestId, requireSingleExactMatch: true });
    const partial = await db.select().from(deliverySourceFilesTable).where(eq(deliverySourceFilesTable.gmailMessageId, ref.current.id));
    assert.equal(partial.length, 2);
    const unavailableReview = await db.select().from(reviewItemsTable).where(and(eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_INTAKE_PROBLEM_REVIEW_TYPE), eq(reviewItemsTable.relatedRecordId, f.requestId)));
    assert.ok(unavailableReview.some((x) => x.status === "Resolved"));
  } finally { await cleanup(f); fakeObjects.clear(); }
});

test("link-only, unsupported/signature/oversize, and crash recovery are idempotent", async () => {
  const f = await fixture();
  const ref = { current: message(f.requestId, [], "Download https://example.gov/files/1") };
  install(ref);
  try {
    await importGmailReply({ messageId: ref.current.id, recordsRequestId: f.requestId, requireSingleExactMatch: true });
    const [linkReview] = await db.select().from(reviewItemsTable).where(eq(reviewItemsTable.relatedRecordId, f.requestId));
    assert.deepEqual((linkReview!.proposedData as { sourceUrls: string[] }).sourceUrls, ["https://example.gov/files/1"]);
    const [request] = await db.select().from(recordsRequestsTable).where(eq(recordsRequestsTable.id, f.requestId));
    assert.match(request!.nextAction!, /access/i);

    ref.current = message(f.requestId, [
      { attachmentId: "sig", filename: "signature-logo.png", contentType: "image/png", sizeBytes: 8 },
      { attachmentId: "bad", filename: "records.exe", contentType: "application/octet-stream", sizeBytes: 8 },
      { attachmentId: "huge", filename: "huge.pdf", contentType: "application/pdf", sizeBytes: 101 * 1024 * 1024 },
      { attachmentId: "crash", filename: "crash.pdf", contentType: "application/pdf", sizeBytes: 8 },
    ]);
    let crash = true;
    gmailReplyImportDependencies.afterAttachmentStored = async ({ attachmentId }) => {
      if (attachmentId === "crash" && crash) { crash = false; throw new GmailReplyImportCrashError(); }
    };
    await assert.rejects(() => importGmailReply({ messageId: ref.current.id, recordsRequestId: f.requestId, requireSingleExactMatch: true }), GmailReplyImportCrashError);
    const path = [...fakeObjects.keys()][0]!;
    await importGmailReply({ messageId: ref.current.id, recordsRequestId: f.requestId, requireSingleExactMatch: true });
    const files = await db.select().from(deliverySourceFilesTable).where(eq(deliverySourceFilesTable.gmailMessageId, ref.current.id));
    assert.equal(files.length, 1); assert.equal(files[0]!.objectPath, path); assert.equal(fakeObjects.size, 1);
    const problems = await db.select().from(reviewItemsTable).where(eq(reviewItemsTable.relatedRecordId, f.requestId));
    assert.ok(problems.filter((x) => x.status === "Open").length >= 2);
  } finally { await cleanup(f); fakeObjects.clear(); }
});

test("intake worker crash after source row insert is atomic and Stored legacy stage reconciles without transfer or duplicate", async () => {
  const f = await fixture();
  const ref = { current: message(f.requestId, [{
    attachmentId: "source-stage-crash",
    filename: "source-stage-crash.pdf",
    contentType: "application/pdf",
    sizeBytes: 8,
  }]) };
  install(ref);
  let downloads = 0;
  let uploads = 0;
  const download = gmailReplyImportDependencies.downloadAttachment;
  const store = gmailReplyImportDependencies.storeAttachment;
  gmailReplyImportDependencies.downloadAttachment = async (...args) => {
    downloads += 1;
    return download(...args);
  };
  gmailReplyImportDependencies.storeAttachment = async (input) => {
    uploads += 1;
    return store(input);
  };
  let injectCrash = true;
  gmailReplyImportDependencies.afterSourceFileInserted = async () => {
    if (injectCrash) {
      injectCrash = false;
      throw new GmailReplyImportCrashError();
    }
  };
  try {
    const expectedSourceId = `SRC-${createHash("sha256")
      .update(`${ref.current.id}\0source-stage-crash`)
      .digest("hex")
      .toUpperCase()}`;
    const job = await enqueueJob({
      jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE,
      idempotencyKey: ref.current.id,
      relatedRecordType: "records_request",
      relatedRecordId: f.requestId,
      payload: {
        gmailMessageId: ref.current.id,
        recordsRequestId: f.requestId,
      },
    });
    const firstRun = await runStageOneGmailIntakeWorkerOnce({
      jobIds: [job.id],
      maxJobs: 1,
      retryDelayMs: 0,
      testIsolation: isolation,
    });
    assert.equal(firstRun.processed, 1);
    let [persistedJob] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, job.id));
    assert.equal(persistedJob!.status, "Pending");
    assert.equal(persistedJob!.attemptCount, 1);
    let sources = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.gmailMessageId, ref.current.id));
    let [stage] = await db.select().from(gmailAttachmentIntakeStagesTable)
      .where(eq(gmailAttachmentIntakeStagesTable.gmailMessageId, ref.current.id));
    assert.equal(sources.length, 0, "source insert rolls back with stage commit");
    assert.equal(stage!.state, "Stored");
    assert.equal(downloads, 1);
    assert.equal(uploads, 1);
    let vendorJobs = await db.select().from(processingJobsTable).where(and(
      eq(processingJobsTable.jobType, VENDOR_LIST_JOB_TYPE),
      eq(processingJobsTable.relatedRecordId, expectedSourceId),
    ));
    assert.equal(vendorJobs.length, 0, "rolled-back source insert does not enqueue");

    const secondRun = await runStageOneGmailIntakeWorkerOnce({
      jobIds: [job.id],
      maxJobs: 1,
      retryDelayMs: 0,
      testIsolation: isolation,
    });
    assert.equal(secondRun.processed, 1);
    [persistedJob] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, job.id));
    assert.equal(persistedJob!.status, "Completed");
    assert.equal(persistedJob!.attemptCount, 2);
    sources = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.gmailMessageId, ref.current.id));
    [stage] = await db.select().from(gmailAttachmentIntakeStagesTable)
      .where(eq(gmailAttachmentIntakeStagesTable.gmailMessageId, ref.current.id));
    assert.equal(sources.length, 1);
    assert.equal(stage!.state, "Committed");
    assert.equal(stage!.sourceFileId, sources[0]!.id);
    assert.equal(downloads, 1, "Stored retry does not redownload");
    assert.equal(uploads, 1, "Stored retry does not reupload");
    assert.equal(fakeObjects.size, 1);
    vendorJobs = await db.select().from(processingJobsTable).where(and(
      eq(processingJobsTable.jobType, VENDOR_LIST_JOB_TYPE),
      eq(processingJobsTable.relatedRecordId, expectedSourceId),
    ));
    assert.equal(vendorJobs.length, 1);

    await db.update(gmailAttachmentIntakeStagesTable).set({
      state: "Stored",
      sourceFileId: null,
      committedAt: null,
    }).where(eq(gmailAttachmentIntakeStagesTable.id, stage!.id));
    await importGmailReply({
      messageId: ref.current.id,
      recordsRequestId: f.requestId,
      requireSingleExactMatch: true,
    });
    sources = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.gmailMessageId, ref.current.id));
    [stage] = await db.select().from(gmailAttachmentIntakeStagesTable)
      .where(eq(gmailAttachmentIntakeStagesTable.gmailMessageId, ref.current.id));
    assert.equal(sources.length, 1, "legacy reconciliation does not duplicate");
    assert.equal(stage!.state, "Committed");
    assert.equal(stage!.sourceFileId, sources[0]!.id);
    assert.equal(downloads, 1, "legacy reconciliation does not download");
    assert.equal(uploads, 1, "legacy reconciliation does not upload");
    assert.equal(fakeObjects.size, 1, "legacy reconciliation leaves one object");
    vendorJobs = await db.select().from(processingJobsTable).where(and(
      eq(processingJobsTable.jobType, VENDOR_LIST_JOB_TYPE),
      eq(processingJobsTable.relatedRecordId, expectedSourceId),
    ));
    assert.equal(vendorJobs.length, 1, "reconciliation does not duplicate vendor job");
  } finally {
    await cleanup(f);
    fakeObjects.clear();
  }
});

test("retryable partial attachment worker failure advances Pending job then completes only missing file and resolves review", async () => {
  const f = await fixture();
  const unavailable = new Set(["missing"]);
  const ref = { current: message(f.requestId, [
    { attachmentId: "good", filename: "good.pdf", contentType: "application/pdf", sizeBytes: 8 },
    { attachmentId: "missing", filename: "missing.pdf", contentType: "application/pdf", sizeBytes: 8 },
  ]) };
  install(ref, unavailable);
  const downloads = new Map<string, number>();
  const uploads = new Map<string, number>();
  const download = gmailReplyImportDependencies.downloadAttachment;
  const store = gmailReplyImportDependencies.storeAttachment;
  gmailReplyImportDependencies.downloadAttachment = async (messageId, attachmentId) => {
    downloads.set(attachmentId, (downloads.get(attachmentId) ?? 0) + 1);
    return download(messageId, attachmentId);
  };
  gmailReplyImportDependencies.storeAttachment = async (input) => {
    uploads.set(input.objectId, (uploads.get(input.objectId) ?? 0) + 1);
    return store(input);
  };
  try {
    const job = await intakeJob(f.requestId, ref.current.id);
    await runStageOneGmailIntakeWorkerOnce({
      jobIds: [job.id], maxJobs: 1, retryDelayMs: 0,
      testIsolation: isolation,
    });
    let [persistedJob] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, job.id));
    let files = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.gmailMessageId, ref.current.id));
    let reviews = await db.select().from(reviewItemsTable).where(and(
      eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_INTAKE_PROBLEM_REVIEW_TYPE),
      eq(reviewItemsTable.relatedRecordId, f.requestId),
      eq(reviewItemsTable.status, "Open"),
    ));
    assert.equal(persistedJob!.status, "Pending");
    assert.equal(persistedJob!.attemptCount, 1);
    assert.deepEqual(files.map((file) => file.originalFilename), ["good.pdf"]);
    assert.equal(reviews.length, 1);
    assert.match(reviews[0]!.summary, /missing\.pdf/);

    unavailable.delete("missing");
    await runStageOneGmailIntakeWorkerOnce({
      jobIds: [job.id], maxJobs: 1, retryDelayMs: 0,
      testIsolation: isolation,
    });
    [persistedJob] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, job.id));
    const deliveries = await db.select().from(deliveriesTable)
      .where(eq(deliveriesTable.gmailMessageId, ref.current.id));
    files = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.gmailMessageId, ref.current.id));
    reviews = await db.select().from(reviewItemsTable).where(and(
      eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_INTAKE_PROBLEM_REVIEW_TYPE),
      eq(reviewItemsTable.relatedRecordId, f.requestId),
    ));
    assert.equal(persistedJob!.status, "Completed");
    assert.equal(persistedJob!.attemptCount, 2);
    assert.equal(deliveries.length, 1);
    assert.deepEqual(files.map((file) => file.originalFilename).sort(), [
      "good.pdf", "missing.pdf",
    ]);
    assert.equal(fakeObjects.size, 2);
    assert.equal(new Set(files.map((file) => file.objectPath)).size, 2);
    assert.equal(downloads.get("good"), 1);
    assert.equal(downloads.get("missing"), 2);
    assert.equal([...uploads.values()].reduce((sum, count) => sum + count, 0), 2);
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0]!.status, "Resolved");
  } finally { await cleanup(f); fakeObjects.clear(); }
});

test("expired Running intake claim after simulated restart is reclaimed and completed without rescan", async () => {
  const f = await fixture();
  const ref = { current: message(f.requestId, [
    { attachmentId: "restart", filename: "restart.pdf", contentType: "application/pdf", sizeBytes: 8 },
  ]) };
  install(ref);
  try {
    const old = new Date(Date.now() - 60_000);
    const job = await intakeJob(f.requestId, ref.current.id, { runAt: old });
    const claimed = await claimNextJob("TEST-B13-DEAD-WORKER", {
      jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE,
      jobIds: [job.id],
      now: old,
      claimLengthMs: 1,
    });
    assert.equal(claimed!.status, "Running");
    assert.equal(claimed!.attemptCount, 1);
    await runStageOneGmailIntakeWorkerOnce({
      jobIds: [job.id], testIsolation: isolation,
    });
    const [[completed], deliveries, files, scans] = await Promise.all([
      db.select().from(processingJobsTable)
        .where(eq(processingJobsTable.id, job.id)),
      db.select().from(deliveriesTable)
        .where(eq(deliveriesTable.gmailMessageId, ref.current.id)),
      db.select().from(deliverySourceFilesTable)
        .where(eq(deliverySourceFilesTable.gmailMessageId, ref.current.id)),
      db.select().from(processingJobsTable).where(and(
        eq(processingJobsTable.jobType, STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE),
        eq(processingJobsTable.relatedRecordId, f.requestId),
      )),
    ]);
    assert.equal(completed!.status, "Completed");
    assert.equal(completed!.attemptCount, 2);
    assert.equal(deliveries.length, 1);
    assert.equal(files.length, 1);
    assert.equal(scans.length, 0);
  } finally { await cleanup(f); fakeObjects.clear(); }
});

test("final retryable intake failure leaves Problem stage and exactly one open actionable intake review", async () => {
  const f = await fixture();
  const ref = { current: message(f.requestId, [
    { attachmentId: "terminal", filename: "terminal.pdf", contentType: "application/pdf", sizeBytes: 8 },
  ]) };
  install(ref, new Set(["terminal"]));
  try {
    const job = await intakeJob(f.requestId, ref.current.id, { maxAttempts: 1 });
    await runStageOneGmailIntakeWorkerOnce({
      jobIds: [job.id], retryDelayMs: 0, testIsolation: isolation,
    });
    const [[failed], stages, reviews, files] = await Promise.all([
      db.select().from(processingJobsTable)
        .where(eq(processingJobsTable.id, job.id)),
      db.select().from(gmailAttachmentIntakeStagesTable)
        .where(eq(gmailAttachmentIntakeStagesTable.gmailMessageId, ref.current.id)),
      db.select().from(reviewItemsTable).where(and(
        eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_INTAKE_PROBLEM_REVIEW_TYPE),
        eq(reviewItemsTable.relatedRecordId, f.requestId),
        eq(reviewItemsTable.status, "Open"),
      )),
      db.select().from(deliverySourceFilesTable)
        .where(eq(deliverySourceFilesTable.gmailMessageId, ref.current.id)),
    ]);
    assert.equal(failed!.status, "Failed");
    assert.equal(failed!.attemptCount, 1);
    assert.equal(stages.length, 1);
    assert.equal(stages[0]!.state, "Problem");
    assert.equal(reviews.length, 1);
    assert.match(reviews[0]!.summary, /could not be downloaded or stored/);
    assert.equal(
      (reviews[0]!.proposedData as { attachmentStageId: string })
        .attachmentStageId,
      stages[0]!.id,
    );
    assert.equal(files.length, 0);
  } finally { await cleanup(f); fakeObjects.clear(); }
});

test("concurrent manual import and automatic intake worker produce one Delivery source object and completed job", async () => {
  const f = await fixture();
  const ref = { current: message(f.requestId, [
    { attachmentId: "race", filename: "race.pdf", contentType: "application/pdf", sizeBytes: 8 },
  ]) };
  install(ref);
  let downloads = 0;
  let uploads = 0;
  const download = gmailReplyImportDependencies.downloadAttachment;
  const store = gmailReplyImportDependencies.storeAttachment;
  gmailReplyImportDependencies.downloadAttachment = async (...args) => {
    downloads += 1;
    return download(...args);
  };
  gmailReplyImportDependencies.storeAttachment = async (input) => {
    uploads += 1;
    return store(input);
  };
  try {
    const job = await intakeJob(f.requestId, ref.current.id);
    await Promise.all([
      importGmailReply({
        messageId: ref.current.id,
        recordsRequestId: f.requestId,
        requireSingleExactMatch: false,
      }),
      runStageOneGmailIntakeWorkerOnce({
        jobIds: [job.id], testIsolation: isolation,
      }),
    ]);
    const [[completed], deliveries, files] = await Promise.all([
      db.select().from(processingJobsTable)
        .where(eq(processingJobsTable.id, job.id)),
      db.select().from(deliveriesTable)
        .where(eq(deliveriesTable.gmailMessageId, ref.current.id)),
      db.select().from(deliverySourceFilesTable)
        .where(eq(deliverySourceFilesTable.gmailMessageId, ref.current.id)),
    ]);
    assert.equal(completed!.status, "Completed");
    assert.equal(deliveries.length, 1);
    assert.equal(files.length, 1);
    assert.equal(fakeObjects.size, 1);
    assert.equal(downloads, 1);
    assert.equal(uploads, 1);
  } finally { await cleanup(f); fakeObjects.clear(); }
});

test("Request intake boundary maps no-file to Acknowledged committed files to Partial return and hides noncommitted files", async () => {
  const noFile = await fixture();
  const committed = await fixture();
  const failed = await fixture();
  try {
    const noFileRef = { current: message(noFile.requestId, []) };
    install(noFileRef);
    await importGmailReply({
      messageId: noFileRef.current.id,
      recordsRequestId: noFile.requestId,
      requireSingleExactMatch: true,
    });
    const [noFileRequest] = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, noFile.requestId));
    const noFileSources = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.gmailMessageId, noFileRef.current.id));
    assert.equal(noFileRequest!.status, "Acknowledged");
    assert.notEqual(noFileRequest!.status, "Complete");
    assert.equal(noFileSources.length, 0);

    const committedRef = { current: message(committed.requestId, [
      { attachmentId: "committed", filename: "committed.pdf", contentType: "application/pdf", sizeBytes: 8 },
    ]) };
    install(committedRef);
    await importGmailReply({
      messageId: committedRef.current.id,
      recordsRequestId: committed.requestId,
      requireSingleExactMatch: true,
    });
    const [committedRequest] = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, committed.requestId));
    const committedSources = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.gmailMessageId, committedRef.current.id));
    assert.equal(committedRequest!.status, "Partial return");
    assert.notEqual(committedRequest!.status, "Complete");
    assert.equal(committedSources.length, 1);

    const failedRef = { current: message(failed.requestId, [
      { attachmentId: "noncommitted", filename: "noncommitted.pdf", contentType: "application/pdf", sizeBytes: 8 },
    ]) };
    install(failedRef, new Set(["noncommitted"]));
    await assert.rejects(() => importGmailReply({
      messageId: failedRef.current.id,
      recordsRequestId: failed.requestId,
      requireSingleExactMatch: true,
    }));
    const [failedRequest] = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, failed.requestId));
    const failedSources = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.gmailMessageId, failedRef.current.id));
    assert.equal(failedRequest!.status, "Acknowledged");
    assert.notEqual(failedRequest!.status, "Complete");
    assert.equal(failedSources.length, 0);
  } finally {
    await cleanup(noFile);
    await cleanup(committed);
    await cleanup(failed);
    fakeObjects.clear();
  }
});

test("default background pass paused outgoing imports scoped inbound and preserves settings plus all unrelated rows and jobs", async () => {
  const f = await fixture();
  const unrelated = [await fixture(), await fixture(), await fixture()];
  const ref = { current: message(f.requestId, [
    { attachmentId: "pass-csv", filename: "pass.csv", contentType: "text/csv", sizeBytes: 55 },
  ]) };
  install(ref);
  gmailReplyImportDependencies.downloadAttachment = async () =>
    Buffer.from("Vendor Name,Vendor Number\n Same-cycle Vendor , 0009 \n");
  try {
    await getStageOneGmailSendSettings();
    const [before] = await db.select().from(stageOneGmailSendSettingsTable)
      .where(eq(stageOneGmailSendSettingsTable.id, "stage-1-gmail"));
    assert.ok(before);
    const jobTypes = [
      STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE,
      VENDOR_LIST_JOB_TYPE,
      STAGE_ONE_GMAIL_INTAKE_JOB_TYPE,
    ];
    const unrelatedJobs = [];
    const old = new Date(Date.now() - 60_000);
    for (let index = 0; index < jobTypes.length; index += 1) {
      const request = unrelated[index]!;
      unrelatedJobs.push(await enqueueJob({
        jobType: jobTypes[index]!,
        idempotencyKey: `TEST-B13-PENDING-${randomUUID()}`,
        relatedRecordType: "records_request",
        relatedRecordId: request.requestId,
        payload: { recordsRequestId: request.requestId },
        runAt: old,
      }));
      const running = await enqueueJob({
        jobType: jobTypes[index]!,
        idempotencyKey: `TEST-B13-EXPIRED-${randomUUID()}`,
        relatedRecordType: "records_request",
        relatedRecordId: request.requestId,
        payload: { recordsRequestId: request.requestId },
        runAt: old,
      });
      const claimed = await claimNextJob(`TEST-B13-DEAD-${index}`, {
        jobType: jobTypes[index],
        jobIds: [running.id],
        now: old,
        claimLengthMs: 1,
      });
      assert.equal(claimed!.status, "Running");
      unrelatedJobs.push(claimed!);
    }
    const reviewId = `TEST-B13-REV-${randomUUID()}`;
    await db.insert(reviewItemsTable).values({
      id: reviewId,
      reviewType: "TEST-unrelated-review",
      idempotencyKey: reviewId,
      relatedRecordType: "records_request",
      relatedRecordId: unrelated[0]!.requestId,
      summary: "TEST unrelated review",
    });
    const jobIds = unrelatedJobs.map((job) => job.id);
    const requestIds = unrelated.map((item) => item.requestId);
    const entityIds = unrelated.map((item) => item.entityId);
    const [jobsBefore, requestsBefore, entitiesBefore, reviewsBefore] =
      await Promise.all([
        db.select().from(processingJobsTable)
          .where(inArray(processingJobsTable.id, jobIds)),
        db.select().from(recordsRequestsTable)
          .where(inArray(recordsRequestsTable.id, requestIds)),
        db.select().from(publicEntitiesTable)
          .where(inArray(publicEntitiesTable.id, entityIds)),
        db.select().from(reviewItemsTable)
          .where(eq(reviewItemsTable.id, reviewId)),
      ]);
    let sends = 0;
    await runDefaultStageOneBackgroundPass({
      testIsolation: isolation,
      testRequestIds: [f.requestId],
      settingsOverride: { ...before, paused: true },
      pauseQueue: async () => { sends += 1; },
    });
    const [afterSettings] = await db.select().from(stageOneGmailSendSettingsTable)
      .where(eq(stageOneGmailSendSettingsTable.id, "stage-1-gmail"));
    assert.deepEqual(afterSettings, before);
    assert.equal(sends, 0);
    const imported = await db.select().from(deliveriesTable)
      .where(eq(deliveriesTable.gmailMessageId, ref.current.id));
    assert.equal(imported.length, 1);
    const vendorRecords = await db.select().from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.recordsRequestId, f.requestId));
    assert.equal(vendorRecords.length, 1);
    assert.equal(vendorRecords[0]!.businessName, " Same-cycle Vendor ");
    assert.equal(vendorRecords[0]!.vendorNumber, " 0009 ");
    const [jobsAfter, requestsAfter, entitiesAfter, reviewsAfter] =
      await Promise.all([
        db.select().from(processingJobsTable)
          .where(inArray(processingJobsTable.id, jobIds)),
        db.select().from(recordsRequestsTable)
          .where(inArray(recordsRequestsTable.id, requestIds)),
        db.select().from(publicEntitiesTable)
          .where(inArray(publicEntitiesTable.id, entityIds)),
        db.select().from(reviewItemsTable)
          .where(eq(reviewItemsTable.id, reviewId)),
      ]);
    assert.deepEqual(jobsAfter, jobsBefore);
    assert.deepEqual(requestsAfter, requestsBefore);
    assert.deepEqual(entitiesAfter, entitiesBefore);
    assert.deepEqual(reviewsAfter, reviewsBefore);
  } finally {
    await cleanup(f);
    for (const item of unrelated) await cleanup(item);
    fakeObjects.clear();
  }
});