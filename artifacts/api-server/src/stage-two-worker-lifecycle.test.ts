import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  coiRecordsTable,
  deliveriesTable,
  deliverySourceFilesTable,
  gmailAttachmentIntakeStagesTable,
  pool,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  reviewItemsTable,
  stageOneGmailSendSettingsTable,
} from "@workspace/db";
import { createStage1RecordsRequests, startAutomaticStage1RecordsRequests } from "./lib/stage-one-records-requests";
import { gmailDraftOperations } from "./lib/gmailDrafts";
import { gmailReplyImportDependencies } from "./lib/gmail-reply-import";
import { type ParsedGmailMessage } from "./lib/gmailReplies";
import {
  stageOneGmailReplyScanDependencies,
} from "./lib/stage-one-gmail-reply-scan";
import {
  approveVendorList,
  enqueueVendorListPreparation,
  processVendorListJob,
  VENDOR_LIST_JOB_TYPE,
} from "./lib/vendor-list-proposals";
import {
  COI_EXTRACTION_JOB_TYPE,
  COI_EXTRACTION_REVIEW_TYPE,
  coiExtractionDependencies,
} from "./lib/coi-extraction";
import {
  stageTwoDependencies,
  STAGE_TWO_CREATE_JOB_TYPE,
  STAGE_TWO_REVIEW_TYPE,
} from "./lib/stage-two-records-requests";
import {
  requireWorkerTestIsolation,
  runDefaultStageOneBackgroundPass,
  runStageOneGmailWorkerOnce,
  type WorkerTestIsolation,
} from "./worker";

const prefix = `TEST-B15-WORKER-${randomUUID()}`;
const objectBytes = new Map<string, Buffer>();
const createdDrafts: Array<{ to: string; attachment?: Buffer }> = [];
const sentMessages = new Map<string, { messageId: string; threadId: string; sentAt: Date }>();
const original = {
  scan: { ...stageOneGmailReplyScanDependencies },
  intake: { ...gmailReplyImportDependencies },
  drafts: { ...gmailDraftOperations },
  coi: { ...coiExtractionDependencies },
  store: stageTwoDependencies.store,
  read: stageTwoDependencies.read,
};
let messages: ParsedGmailMessage[] = [];
let stageOneId = "";
let stageTwoId = "";
let entityId = "";
let deliveryId = "";
let vendorSourceId = "";
let replyMessageId = "";
let priorSettings: typeof stageOneGmailSendSettingsTable.$inferSelect | undefined;
let unrelatedJobId = "";

requireWorkerTestIsolation();

function installFakes() {
  Object.assign(stageOneGmailReplyScanDependencies, {
    getConnectedAddress: async () => "operator@example.com",
    readStrongCandidates: async () => messages,
    readFallbackCandidates: async () => [],
  });
  Object.assign(gmailReplyImportDependencies, {
    getConnectedAddress: async () => "operator@example.com",
    getMessage: async (id: string) => messages.find((message) => message.id === id) ?? null,
    downloadAttachment: async (_messageId: string, attachmentId: string) => {
      assert.equal(attachmentId, "coi-pdf");
      return Buffer.from("%PDF-1.4 fake COI");
    },
    deleteAttachment: async () => {},
    storeAttachment: async ({ bytes, objectId }: { bytes: Buffer; objectId: string }) => {
      const objectPath = `/fake/gmail/${objectId}`;
      objectBytes.set(objectPath, Buffer.from(bytes));
      return { objectPath, storageGeneration: "reply-generation", sizeBytes: bytes.length };
    },
    verifyAttachment: async (objectPath: string) => ({
      exists: objectBytes.has(objectPath),
      sizeBytes: objectBytes.get(objectPath)?.length,
    }),
    findPublicRecordsLabel: async () => null,
  });
  Object.assign(gmailDraftOperations, {
    buildCorrelationIndex: async () => ({ find: () => [], add: () => {} }),
    findDraftByCorrelation: async () => [],
    create: async (input: { to: string; attachment?: { bytes: Buffer } }) => {
      createdDrafts.push({ to: input.to, attachment: input.attachment?.bytes });
      return {
        draftId: `fake-draft-${createdDrafts.length}`,
        threadId: `fake-thread-${createdDrafts.length}`,
      };
    },
    update: async (draftId: string) => {
      const draftNumber = draftId.replace("fake-draft-", "");
      return {
        draftId,
        threadId: `fake-thread-${draftNumber}`,
      };
    },
    delete: async () => {},
    findSent: async (threadId: string) => sentMessages.get(threadId) ?? null,
    findSentByCorrelation: async () => ({ kind: "absent" }),
    send: async (draftId: string) => {
      const threadId = `fake-thread-${draftId.replace("fake-draft-", "")}`;
      const sent = {
        messageId: `${prefix}-SENT-${draftId}`,
        threadId,
        sentAt: new Date("2026-01-02T12:00:00.000Z"),
      };
      sentMessages.set(threadId, sent);
      return sent;
    },
  });
  Object.assign(coiExtractionDependencies, {
    readSourceFile: async (sourceFileId: string) => {
      const [sourceFile] = await db.select().from(deliverySourceFilesTable)
        .where(eq(deliverySourceFilesTable.id, sourceFileId));
      const bytes = sourceFile ? objectBytes.get(sourceFile.objectPath) : undefined;
      return sourceFile && bytes ? { sourceFile, bytes: Buffer.from(bytes) } : null;
    },
    reserveAndExtract: async () => ({
      extraction: {
        documentType: "coi" as const,
        insuredLegalName: "Visible vendor",
        insuredDbas: [],
        insuredAddress: null,
        certificateHolder: null,
        agencyName: null,
        agencyAddress: null,
        producerName: null,
        issueDate: null,
        insurers: [],
        policies: [],
        uncertainFields: ["fixture: operator verification required"],
        evidence: [],
      },
      ai: {
        provider: "openai" as const,
        model: "gpt-5.6-sol" as const,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        pricingEstimate: {
          inputUsdPerMillionTokens: 0.25,
          outputUsdPerMillionTokens: 2,
          estimated: true as const,
        },
      },
    }),
  });
  stageTwoDependencies.store = async (bytes, objectId) => {
    const objectPath = `/fake/stage-two/${objectId}`;
    objectBytes.set(objectPath, Buffer.from(bytes));
    return { objectPath, storageGeneration: "stage-two-generation", sizeBytes: bytes.length };
  };
  stageTwoDependencies.read = async (path) => {
    const bytes = objectBytes.get(path);
    if (!bytes) throw new Error(`Missing fake object ${path}`);
    return Buffer.from(bytes);
  };
}

const isolation: WorkerTestIsolation = {
  verifyExternalServicesIsolated: () => {
    assert.notEqual(stageOneGmailReplyScanDependencies.getConnectedAddress, original.scan.getConnectedAddress);
    assert.notEqual(gmailReplyImportDependencies.getMessage, original.intake.getMessage);
    assert.notEqual(gmailDraftOperations.create, original.drafts.create);
    assert.notEqual(coiExtractionDependencies.readSourceFile, original.coi.readSourceFile);
    assert.notEqual(stageTwoDependencies.store, original.store);
  },
};

function pausedSettings() {
  return {
    paused: true,
    dailyLimit: 1,
    sendingDays: [],
    windowStart: "00:00",
    windowEnd: "00:01",
    minimumSpacingMinutes: 0,
  };
}

function eligibleSettings() {
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
  }).format(new Date());
  return {
    paused: false,
    dailyLimit: 25,
    sendingDays: [weekday],
    windowStart: "00:00",
    windowEnd: "23:59",
    minimumSpacingMinutes: 0,
  };
}

async function addApprovedVendorList(requestId: string) {
  // Automatic resolution now creates real fixture Businesses. Keep names
  // request-scoped so separate Custodian scenarios do not create intentional
  // cross-Custodian identity ambiguity for one another.
  const csv = `vendorName,vendorNumber\r\nVisible vendor ${requestId},V-1\r\nHidden payee ${requestId},V-2\r\n`;
  deliveryId = `${prefix}-DELIVERY`;
  vendorSourceId = `${prefix}-VENDORS`;
  const source = {
    id: vendorSourceId,
    deliveryId,
    objectPath: `/fake/vendor/${vendorSourceId}`,
    originalFilename: "vendors.csv",
    contentType: "text/csv",
    sizeBytes: Buffer.byteLength(csv),
    sha256: createHash("sha256").update(csv).digest("hex"),
    storageGeneration: "vendor-generation",
  };
  await db.insert(deliveriesTable).values({
    id: deliveryId, recordsRequestId: requestId, dateReceived: "2026-01-01",
    deliveryType: "Records produced", deliveryMethod: "Email", shortSummary: "test vendor list",
  });
  await db.insert(deliverySourceFilesTable).values(source);
  const reader = async (id: string) => id === source.id
    ? { sourceFile: { ...source, notes: null, createdAt: new Date() }, bytes: Buffer.from(csv) }
    : null;
  const vendorJob = await enqueueVendorListPreparation(deliveryId, source.id, undefined, reader);
  const proposal = await processVendorListJob(vendorJob, reader);
  await approveVendorList(proposal.reviewItemId, "Test approval.", undefined, reader);
  // The proposal is processed directly with this fixture's reader. Mark that
  // owned job complete so the default pass never retries it through real
  // object storage while it is exercising the downstream Stage 2 lifecycle.
  await db.update(processingJobsTable).set({
    status: "Completed",
    completedAt: new Date(),
    result: { fixtureProcessed: true },
  }).where(eq(processingJobsTable.id, vendorJob.id));
  return source;
}

test("manual unmarked Stage 1 import remains in review and never prepares Stage 2", async () => {
  installFakes();
  const id = `${prefix}-MANUAL`;
  const entity = `${prefix}-MANUAL-ENTITY`;
  try {
    await db.insert(publicEntitiesTable).values({
      id: entity, officialName: "Manual Custodian", entityType: "School district",
      state: "OH", publicRecordsEmail: "manual@example.gov",
    });
    const created = await createStage1RecordsRequests({
      publicEntityIds: [entity], recordsStartDate: "2025-01-01", recordsEndDate: "2025-12-31",
    });
    assert.equal(created.createdCount, 1);
    const requestId = created.createdRequestIds[0]!;
    await db.update(recordsRequestsTable).set({ status: "Partial return" })
      .where(eq(recordsRequestsTable.id, requestId));
    await addApprovedVendorList(requestId);
    const [pending] = await db.select().from(processingJobsTable).where(and(
      eq(processingJobsTable.jobType, STAGE_TWO_CREATE_JOB_TYPE),
      eq(processingJobsTable.relatedRecordId, requestId),
    ));
    assert.equal(pending?.status, "Pending");
    await runDefaultStageOneBackgroundPass({
      workerId: `${id}-WORKER`, testRequestIds: [requestId], testIsolation: isolation,
      settingsOverride: pausedSettings(), pauseQueue: async () => {},
    });
    const [stageTwo, reviews, preparation] = await Promise.all([
      db.select().from(recordsRequestsTable)
        .where(eq(recordsRequestsTable.originatingStageOneRequestId, requestId)),
      db.select().from(reviewItemsTable).where(and(
        eq(reviewItemsTable.relatedRecordId, requestId),
        eq(reviewItemsTable.reviewType, STAGE_TWO_REVIEW_TYPE),
      )),
      db.select().from(processingJobsTable).where(and(
        eq(processingJobsTable.relatedRecordId, requestId),
        eq(processingJobsTable.jobType, "stage-one.gmail.prepare"),
      )),
    ]);
    assert.equal(stageTwo.length, 0);
    assert.equal(reviews.length, 1);
    assert.equal(preparation.length, 0);
  } finally {
    const request = await db.select({ id: recordsRequestsTable.id }).from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.publicEntityId, entity));
    const requestIds = request.map((row) => row.id);
    const deliveries = requestIds.length ? await db.select({ id: deliveriesTable.id })
      .from(deliveriesTable).where(inArray(deliveriesTable.recordsRequestId, requestIds)) : [];
    await db.delete(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.sourceFileId, vendorSourceId));
    if (deliveries.length) await db.delete(deliverySourceFilesTable)
      .where(inArray(deliverySourceFilesTable.deliveryId, deliveries.map((row) => row.id)));
    const relatedIds = [...requestIds, vendorSourceId].filter(Boolean);
    const jobs = relatedIds.length ? await db.select({ id: processingJobsTable.id })
      .from(processingJobsTable).where(inArray(processingJobsTable.relatedRecordId, relatedIds)) : [];
    if (jobs.length) await db.delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.processingJobId, jobs.map((row) => row.id)));
    if (relatedIds.length) await db.delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.relatedRecordId, relatedIds));
    if (jobs.length) await db.delete(processingJobsTable)
      .where(inArray(processingJobsTable.id, jobs.map((row) => row.id)));
    if (deliveries.length) await db.delete(deliveriesTable)
      .where(inArray(deliveriesTable.id, deliveries.map((row) => row.id)));
    if (requestIds.length) await db.delete(recordsRequestsTable)
      .where(inArray(recordsRequestsTable.id, requestIds));
    await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, entity));
    if (relatedIds.length) {
      const residue = await db.select({ id: processingJobsTable.id }).from(processingJobsTable)
        .where(inArray(processingJobsTable.relatedRecordId, relatedIds));
      assert.equal(residue.length, 0, "manual fixture cleanup removes every related job");
    }
  }
});

test("automatic Stage 1 authorization drains Stage 2 create and draft exactly once, then intakes a PDF reply", async () => {
  installFakes();
  [priorSettings] = await db.select().from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, "stage-1-gmail"));
  entityId = `${prefix}-AUTO-ENTITY`;
  try {
    unrelatedJobId = `${prefix}-UNRELATED-JOB`;
    await db.insert(processingJobsTable).values({
      id: unrelatedJobId,
      jobType: "unrelated-test-job",
      idempotencyKey: unrelatedJobId,
      payload: { untouched: true },
    });
    const [unrelatedBefore] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, unrelatedJobId));
    await db.insert(publicEntitiesTable).values({
      id: entityId, officialName: "Automatic Custodian", entityType: "School district",
      state: "OH", publicRecordsEmail: "records@example.gov",
    });
    const automatic = await startAutomaticStage1RecordsRequests({
      publicEntityIds: [entityId], recordsStartDate: "2024-01-01", recordsEndDate: "2024-12-31",
    });
    stageOneId = automatic.createdRequestIds[0]!;
    const [authorized] = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, stageOneId));
    assert.ok(authorized?.stageOneAutomationStartedAt);
    assert.ok(authorized?.stageTwoAutomationAuthorizedAt);
    const source = await addApprovedVendorList(stageOneId);
    const [queued] = await db.select().from(processingJobsTable).where(and(
      eq(processingJobsTable.jobType, STAGE_TWO_CREATE_JOB_TYPE),
      eq(processingJobsTable.relatedRecordId, stageOneId),
    ));
    assert.equal(queued?.status, "Pending", "approval commits the durable create job");
    await runDefaultStageOneBackgroundPass({
      workerId: `${prefix}-FIRST`, testRequestIds: [stageOneId], testIsolation: isolation,
      settingsOverride: pausedSettings(), pauseQueue: async () => {},
    });
    const stageTwos = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.originatingStageOneRequestId, stageOneId));
    assert.equal(stageTwos.length, 1);
    stageTwoId = stageTwos[0]!.id;
    assert.equal(stageTwos[0]!.stage, "Stage 2");
    assert.equal(stageTwos[0]!.recipientEmail, "records@example.gov");
    assert.deepEqual(
      objectBytes.get(stageTwos[0]!.outboundAttachmentPath!),
      Buffer.from(`vendorName,vendorNumber\r\n"Visible vendor ${stageOneId}","V-1"\r\n"Hidden payee ${stageOneId}","V-2"\r\n`),
    );
    assert.equal(createdDrafts.filter((draft) => draft.attachment).length, 1);
    assert.deepEqual(createdDrafts.find((draft) => draft.attachment)?.attachment,
      objectBytes.get(stageTwos[0]!.outboundAttachmentPath!));
    const [unrelatedAfterFirstPass] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, unrelatedJobId));
    assert.deepEqual(unrelatedAfterFirstPass, unrelatedBefore);

    await runDefaultStageOneBackgroundPass({
      workerId: `${prefix}-RESTART`, testRequestIds: [stageOneId], testIsolation: isolation,
      settingsOverride: pausedSettings(), pauseQueue: async () => {},
    });
    assert.equal(createdDrafts.filter((draft) => draft.attachment).length, 1);

    const [drafted] = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, stageTwoId));
    assert.equal(drafted?.status, "Ready to send");
    const [sendJob] = await db.select().from(processingJobsTable).where(and(
      eq(processingJobsTable.relatedRecordId, stageTwoId),
      eq(processingJobsTable.jobType, "stage-one.gmail.send"),
    ));
    assert.ok(sendJob, "real preparation persists the controlled send job");
    await runStageOneGmailWorkerOnce({
      workerId: `${prefix}-SEND`, jobIds: [sendJob!.id], testIsolation: isolation,
      settingsOverride: eligibleSettings(), pauseQueue: async () => {},
    });
    await runStageOneGmailWorkerOnce({
      workerId: `${prefix}-SEND-RETRY`, jobIds: [sendJob!.id], testIsolation: isolation,
      settingsOverride: eligibleSettings(), pauseQueue: async () => {},
    });
    const [[sentRequest], [completedSendJob]] = await Promise.all([
      db.select().from(recordsRequestsTable).where(eq(recordsRequestsTable.id, stageTwoId)),
      db.select().from(processingJobsTable).where(eq(processingJobsTable.id, sendJob!.id)),
    ]);
    assert.equal(sentMessages.size, 1, "repeated controlled passes send Stage 2 once");
    assert.equal(sentRequest?.status, "Sent");
    assert.ok(sentRequest?.gmailSentMessageId);
    assert.ok(sentRequest?.gmailSentAt);
    assert.equal(completedSendJob?.status, "Completed");
    replyMessageId = `${prefix}-STAGE-TWO-REPLY`;
    messages = [{
      id: replyMessageId, threadId: sentRequest!.gmailThreadId,
      receivedAt: new Date("2026-01-03T12:00:00.000Z"), senderName: "Records Officer",
      senderEmail: "records@example.gov", subject: `Re: ${stageTwoId}`,
      snippet: "Attached certificate.", bodyText: stageTwoId, labelIds: ["INBOX"],
      attachments: [{
        attachmentId: "coi-pdf", filename: "certificate.pdf",
        contentType: "application/pdf", sizeBytes: Buffer.byteLength("%PDF-1.4 fake COI"),
      }],
    }];
    await runDefaultStageOneBackgroundPass({
      workerId: `${prefix}-REPLY`, testRequestIds: [stageTwoId], testIsolation: isolation,
      settingsOverride: pausedSettings(), pauseQueue: async () => {},
    });
    const [files, stages, importedRows, jobs] = await Promise.all([
      db.select().from(deliverySourceFilesTable)
        .where(eq(deliverySourceFilesTable.gmailMessageId, replyMessageId)),
      db.select().from(gmailAttachmentIntakeStagesTable)
        .where(eq(gmailAttachmentIntakeStagesTable.gmailMessageId, replyMessageId)),
      db.select().from(returnedBusinessRecordsTable)
        .where(eq(returnedBusinessRecordsTable.sourceFileId, vendorSourceId)),
      db.select().from(processingJobsTable)
        .where(eq(processingJobsTable.relatedRecordId, vendorSourceId)),
    ]);
    assert.equal(files.length, 1);
    assert.equal(stages.length, 1);
    assert.equal(stages[0]!.state, "Committed");
    assert.equal(jobs.filter((job) => job.jobType === VENDOR_LIST_JOB_TYPE).length, 1);
    assert.equal(importedRows.length, 2, "Stage 2 PDF creates no vendor-list import");
    const [pdfJobs, coiRecords] = await Promise.all([
      db.select().from(processingJobsTable)
        .where(eq(processingJobsTable.relatedRecordId, files[0]!.id)),
      db.select().from(coiRecordsTable)
        .where(eq(coiRecordsTable.sourceFileId, files[0]!.id)),
    ]);
    assert.equal(pdfJobs.length, 1, "Stage 2 intake creates exactly one COI extraction job");
    assert.equal(pdfJobs[0]!.jobType, COI_EXTRACTION_JOB_TYPE);
    assert.equal(pdfJobs[0]!.status, "Completed");
    const coiReviews = await db.select().from(reviewItemsTable).where(and(
      eq(reviewItemsTable.processingJobId, pdfJobs[0]!.id),
      eq(reviewItemsTable.reviewType, COI_EXTRACTION_REVIEW_TYPE),
    ));
    assert.equal(coiReviews.length, 1, "uncertain fixture extraction routes to review");
    assert.equal(coiRecords.length, 0, "uncertain COI extraction creates no profile records");
    const [unrelatedAfterLifecycle] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, unrelatedJobId));
    assert.deepEqual(unrelatedAfterLifecycle, unrelatedBefore);
    if (priorSettings) {
      const [currentSettings] = await db.select().from(stageOneGmailSendSettingsTable)
        .where(eq(stageOneGmailSendSettingsTable.id, "stage-1-gmail"));
      assert.deepEqual(currentSettings, priorSettings);
    }
  } finally {
    const requestIds = [stageOneId, stageTwoId].filter(Boolean);
    const deliveries = requestIds.length ? await db.select({ id: deliveriesTable.id }).from(deliveriesTable)
      .where(inArray(deliveriesTable.recordsRequestId, requestIds)) : [];
    const sourceFiles = deliveries.length ? await db.select({ id: deliverySourceFilesTable.id })
      .from(deliverySourceFilesTable)
      .where(inArray(deliverySourceFilesTable.deliveryId, deliveries.map((row) => row.id))) : [];
    if (deliveries.length) await db.delete(gmailAttachmentIntakeStagesTable)
      .where(inArray(gmailAttachmentIntakeStagesTable.deliveryId, deliveries.map((row) => row.id)));
    await db.delete(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.sourceFileId, vendorSourceId));
    const relatedIds = [...requestIds, vendorSourceId, ...sourceFiles.map((row) => row.id)].filter(Boolean);
    const jobs = relatedIds.length ? await db.select({ id: processingJobsTable.id })
      .from(processingJobsTable).where(inArray(processingJobsTable.relatedRecordId, relatedIds)) : [];
    if (jobs.length) await db.delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.processingJobId, jobs.map((row) => row.id)));
    if (relatedIds.length) await db.delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.relatedRecordId, relatedIds));
    if (jobs.length) await db.delete(processingJobsTable)
      .where(inArray(processingJobsTable.id, jobs.map((row) => row.id)));
    await db.delete(processingJobsTable).where(eq(processingJobsTable.id, unrelatedJobId));
    if (deliveries.length) await db.delete(deliverySourceFilesTable)
      .where(inArray(deliverySourceFilesTable.deliveryId, deliveries.map((row) => row.id)));
    if (deliveries.length) await db.delete(deliveriesTable)
      .where(inArray(deliveriesTable.id, deliveries.map((row) => row.id)));
    if (requestIds.length) await db.delete(recordsRequestsTable)
      .where(inArray(recordsRequestsTable.id, requestIds));
    await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, entityId));
    if (!priorSettings) await db.delete(stageOneGmailSendSettingsTable)
      .where(eq(stageOneGmailSendSettingsTable.id, "stage-1-gmail"));
    if (relatedIds.length) {
      const residue = await db.select({ id: processingJobsTable.id }).from(processingJobsTable)
        .where(inArray(processingJobsTable.relatedRecordId, relatedIds));
      assert.equal(residue.length, 0, "automatic fixture cleanup removes every related job");
    }
  }
});

after(async () => {
  Object.assign(stageOneGmailReplyScanDependencies, original.scan);
  Object.assign(gmailReplyImportDependencies, original.intake);
  Object.assign(gmailDraftOperations, original.drafts);
  Object.assign(coiExtractionDependencies, original.coi);
  stageTwoDependencies.store = original.store;
  stageTwoDependencies.read = original.read;
  await pool.end();
});