import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { after, afterEach } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  db, deliveriesTable, deliverySourceFilesTable, pool, processingJobsTable,
  publicEntitiesTable, recordsRequestsTable, reviewItemsTable,
} from "@workspace/db";
import { GmailDraftError, gmailDraftOperations } from "./lib/gmailDrafts";
import {
  gmailReplyImportDependencies, importGmailReply,
} from "./lib/gmail-reply-import";
import {
  stageOneGmailSendDependencies, STAGE_ONE_GMAIL_SEND_JOB_TYPE,
} from "./lib/stage-one-gmail-send";
import { stageTwoDependencies } from "./lib/stage-two-records-requests";
import { claimNextJob, enqueueJob } from "./jobs/queue";
import { requireWorkerTestIsolation, runStageOneGmailWorkerOnce } from "./worker";

requireWorkerTestIsolation();

const originalGmail = { ...gmailDraftOperations };
const originalReply = { ...gmailReplyImportDependencies };
const originalRead = stageTwoDependencies.read;
const originalSendHooks = { ...stageOneGmailSendDependencies };
let sequence = 2_100_000_000;

type Fixture = { entityId: string; requestIds: string[]; jobIds: string[] };

function nyNow() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "long", hour: "2-digit",
    minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return { weekday: part("weekday"), time: `${part("hour")}:${part("minute")}` };
}

function settings(overrides: Partial<{
  paused: boolean; dailyLimit: number; sendingDays: string[];
  windowStart: string; windowEnd: string; minimumSpacingMinutes: number;
}> = {}) {
  return {
    paused: false, dailyLimit: 25, sendingDays: [nyNow().weekday],
    windowStart: "00:00", windowEnd: "23:59", minimumSpacingMinutes: 0,
    ...overrides,
  };
}

async function fixture(): Promise<Fixture> {
  const entityId = `TEST-B15-SHARED-${randomUUID()}`;
  await db.insert(publicEntitiesTable).values({
    id: entityId, officialName: `Build 15 ${entityId}`, entityType: "School district",
    state: "OH", publicRecordsEmail: "records@example.gov",
  });
  return { entityId, requestIds: [], jobIds: [] };
}

async function request(
  f: Fixture,
  stage: "Stage 1" | "Stage 2",
  status = "Ready to send",
) {
  const id = `TEST-B15-${stage.replace(" ", "-")}-${randomUUID()}`;
  f.requestIds.push(id);
  const attachment = Buffer.from("vendorName,vendorNumber\r\nVendor,V-1\r\n");
  let originatingStageOneRequestId: string | undefined;
  if (stage === "Stage 2") {
    originatingStageOneRequestId = `TEST-B15-ORIGIN-${randomUUID()}`;
    f.requestIds.push(originatingStageOneRequestId);
    await db.insert(recordsRequestsTable).values({
      id: originatingStageOneRequestId, publicEntityId: f.entityId, state: "OH",
      sequenceNumber: sequence++, shortTitle: "Stage 2 origin", stage: "Stage 1",
      status: "Partial return", requestText: "Stage 1 vendor list response.",
    });
  }
  await db.insert(recordsRequestsTable).values({
    id, publicEntityId: f.entityId, state: "OH", sequenceNumber: sequence++,
    shortTitle: `${stage} controlled send`, stage, status,
    requestText: "Provide responsive records.", recipientEmail: "records@example.gov",
    gmailDraftId: `DRAFT-${id}`, gmailThreadId: `THREAD-${id}`,
    ...(stage === "Stage 2" ? {
      stageOneAutomationStartedAt: new Date(), stageTwoAutomationAuthorizedAt: new Date(),
      originatingStageOneRequestId,
      outboundAttachmentPath: `/objects/${id}`,
      outboundAttachmentGeneration: "1",
      outboundAttachmentSha256: createHash("sha256").update(attachment).digest("hex"),
      outboundAttachmentSizeBytes: attachment.length,
      outboundAttachmentName: "complete-vendors.csv",
      outboundAttachmentContentType: "text/csv",
    } : {}),
  });
  return { id, attachment };
}

async function sendJob(f: Fixture, requestId: string) {
  const job = await enqueueJob({
    jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE, idempotencyKey: `TEST-B15-SEND-${randomUUID()}`,
    relatedRecordType: "records_request", relatedRecordId: requestId,
  });
  f.jobIds.push(job.id);
  return job;
}

async function cleanup(f: Fixture) {
  if (f.requestIds.length) {
    const deliveries = await db.select({ id: deliveriesTable.id }).from(deliveriesTable)
      .where(inArray(deliveriesTable.recordsRequestId, f.requestIds));
    if (deliveries.length) await db.delete(deliverySourceFilesTable)
      .where(inArray(deliverySourceFilesTable.deliveryId, deliveries.map((row) => row.id)));
    await db.delete(deliveriesTable).where(inArray(deliveriesTable.recordsRequestId, f.requestIds));
    await db.delete(reviewItemsTable).where(inArray(reviewItemsTable.relatedRecordId, f.requestIds));
    await db.delete(processingJobsTable).where(inArray(processingJobsTable.relatedRecordId, f.requestIds));
    const stageTwoIds = (await db.select({ id: recordsRequestsTable.id })
      .from(recordsRequestsTable)
      .where(and(
        inArray(recordsRequestsTable.id, f.requestIds),
        eq(recordsRequestsTable.stage, "Stage 2"),
      ))).map((row) => row.id);
    if (stageTwoIds.length) {
      await db.delete(recordsRequestsTable).where(inArray(recordsRequestsTable.id, stageTwoIds));
    }
    await db.delete(recordsRequestsTable).where(inArray(recordsRequestsTable.id, f.requestIds));
  }
  await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, f.entityId));
}

function installFakeGmail() {
  const sent = new Map<string, { messageId: string; threadId: string; sentAt: Date }>();
  let sends = 0;
  Object.assign(gmailDraftOperations, {
    findSent: async (threadId: string) => sent.get(threadId) ?? null,
    findSentByCorrelation: async () => ({ kind: "absent" }),
    update: async (draftId: string) => ({ draftId, threadId: draftId.replace("DRAFT-", "THREAD-") }),
    send: async (draftId: string) => {
      sends += 1;
      const threadId = draftId.replace("DRAFT-", "THREAD-");
      const confirmation = { messageId: `SENT-${draftId}`, threadId, sentAt: new Date() };
      sent.set(threadId, confirmation);
      return confirmation;
    },
  });
  stageTwoDependencies.read = async () => Buffer.from("vendorName,vendorNumber\r\nVendor,V-1\r\n");
  return { sent, get sends() { return sends; } };
}

const isolation = {
  verifyExternalServicesIsolated: () => {
    if (gmailDraftOperations.send === originalGmail.send) throw new Error("fake Gmail is required");
  },
};

afterEach(() => {
  Object.assign(gmailDraftOperations, originalGmail);
  Object.assign(gmailReplyImportDependencies, originalReply);
  Object.assign(stageOneGmailSendDependencies, originalSendHooks);
  stageTwoDependencies.read = originalRead;
});

after(async () => { await pool.end(); });

test("Build 15 sends any day/hour while preserving pause, daily limit, spacing, and lease controls", async () => {
  const f = await fixture();
  const gmail = installFakeGmail();
  try {
    const one = await request(f, "Stage 1");
    const two = await request(f, "Stage 2");
    const oneJob = await sendJob(f, one.id);
    const twoJob = await sendJob(f, two.id);
    const unrestricted = await request(f, "Stage 1");
    const unrestrictedJob = await sendJob(f, unrestricted.id);
    let pauses = 0;
    await runStageOneGmailWorkerOnce({
      jobIds: [oneJob.id], testIsolation: isolation, settingsOverride: settings({ paused: true }),
      pauseQueue: async () => { pauses += 1; },
    });
    await runStageOneGmailWorkerOnce({
      jobIds: [unrestrictedJob.id], testIsolation: isolation,
      settingsOverride: settings({
        sendingDays: [],
        windowStart: "09:00",
        windowEnd: "09:00",
      }),
      pauseQueue: async () => { pauses += 1; },
    });
    assert.equal(gmail.sends, 1, "legacy day/window values do not restrict sending");
    assert.equal(pauses, 0);
    await db.update(recordsRequestsTable).set({
      dateSent: null,
      gmailSentAt: new Date(Date.now() - 2 * 60 * 60_000),
    }).where(eq(recordsRequestsTable.id, unrestricted.id));

    const dateParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const datePart = (type: string) =>
      dateParts.find((part) => part.type === type)?.value ?? "";
    const today = `${datePart("year")}-${datePart("month")}-${datePart("day")}`;
    await db.update(recordsRequestsTable).set({ dateSent: today, gmailSentAt: new Date() })
      .where(eq(recordsRequestsTable.id, one.id));
    await runStageOneGmailWorkerOnce({
      jobIds: [twoJob.id], testIsolation: isolation, settingsOverride: settings({ dailyLimit: 1 }),
      pauseQueue: async () => { pauses += 1; },
    });
    await runStageOneGmailWorkerOnce({
      jobIds: [twoJob.id], testIsolation: isolation,
      settingsOverride: settings({ minimumSpacingMinutes: 60 }), pauseQueue: async () => { pauses += 1; },
    });
    assert.equal(gmail.sends, 1, "a Stage 1 send blocks Stage 2 by limit and spacing");

    await db.update(recordsRequestsTable).set({ dateSent: null, gmailSentAt: null })
      .where(eq(recordsRequestsTable.id, one.id));
    const old = new Date(Date.now() - 60_000);
    await db.update(processingJobsTable).set({ runAt: old })
      .where(eq(processingJobsTable.id, oneJob.id));
    const claimed = await claimNextJob("TEST-B15-DEAD-WORKER", {
      jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE, jobIds: [oneJob.id], now: old, claimLengthMs: 1,
    });
    assert.equal(claimed?.id, oneJob.id);
    await runStageOneGmailWorkerOnce({
      jobIds: [oneJob.id], testIsolation: isolation, settingsOverride: settings(),
      pauseQueue: async () => { pauses += 1; },
    });
    assert.equal(gmail.sends, 2, "expired Stage 1 lease is reclaimed once");
    await runStageOneGmailWorkerOnce({
      jobIds: [twoJob.id], testIsolation: isolation,
      settingsOverride: settings({ minimumSpacingMinutes: 60 }), pauseQueue: async () => { pauses += 1; },
    });
    assert.equal(gmail.sends, 2, "the same spacing also blocks Stage 2 after Stage 1");

    await db.update(recordsRequestsTable).set({ gmailSentAt: new Date(Date.now() - 2 * 60 * 60_000) })
      .where(eq(recordsRequestsTable.id, one.id));
    await runStageOneGmailWorkerOnce({
      jobIds: [twoJob.id], testIsolation: isolation, settingsOverride: settings(),
      pauseQueue: async () => { pauses += 1; },
    });
    const three = await request(f, "Stage 1");
    const threeJob = await sendJob(f, three.id);
    await runStageOneGmailWorkerOnce({
      jobIds: [threeJob.id], testIsolation: isolation,
      settingsOverride: settings({ minimumSpacingMinutes: 60 }), pauseQueue: async () => { pauses += 1; },
    });
    assert.equal(gmail.sends, 3, "Stage 2 also blocks the following Stage 1 send");
  } finally { await cleanup(f); }
});

test("Build 15 reconciles a sent Stage 2 CSV after persistence failure without a duplicate send", async () => {
  const f = await fixture();
  const gmail = installFakeGmail();
  try {
    const two = await request(f, "Stage 2");
    const job = await sendJob(f, two.id);
    stageOneGmailSendDependencies.afterSendTransactionCommit = async () => {
      throw new Error("injected persistence acknowledgement failure");
    };
    await runStageOneGmailWorkerOnce({
      jobIds: [job.id], testIsolation: isolation, settingsOverride: settings(),
      pauseQueue: async () => {},
    });
    const [saved] = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, two.id));
    const [savedJob] = await db.select().from(processingJobsTable).where(eq(processingJobsTable.id, job.id));
    assert.equal(gmail.sends, 1);
    assert.equal(saved!.status, "Sent");
    assert.equal(saved!.gmailSentMessageId, `SENT-DRAFT-${two.id}`);
    assert.equal(savedJob!.status, "Completed");
  } finally { await cleanup(f); }
});

test("Build 15 Stage 2 reply exceptions are one idempotent review and benign COI attachment is saved", async () => {
  const f = await fixture();
  const reply = await request(f, "Stage 2", "Sent");
  const objects = new Map<string, Buffer>();
  Object.assign(gmailReplyImportDependencies, {
    getConnectedAddress: async () => "operator@example.com",
    findPublicRecordsLabel: async () => null,
    downloadAttachment: async () => Buffer.from("fake COI"),
    storeAttachment: async ({ bytes, objectId }: { bytes: Buffer; objectId: string }) => {
      const objectPath = `/objects/${objectId}`; objects.set(objectPath, bytes);
      return { objectPath, storageGeneration: "1", sizeBytes: bytes.length };
    },
    deleteAttachment: async () => undefined,
    verifyAttachment: async () => ({ exists: true, storageGeneration: "1", sizeBytes: 8 }),
  });
  try {
    for (const text of [
      "Please approve the $25 fee.", "Question: please clarify.", "Denied: no records.",
      "Use the portal login to access files.", "Please narrow this request to a subset.",
    ]) {
      const id = `TEST-B15-REPLY-${randomUUID()}`;
      gmailReplyImportDependencies.getMessage = async () => ({
        id, threadId: reply.id, receivedAt: new Date(), senderName: "Officer",
        senderEmail: "records@example.gov", subject: `Re: ${reply.id}`,
        snippet: text, bodyText: `${reply.id}\n${text}`, labelIds: ["INBOX"], attachments: [],
      });
      await importGmailReply({ messageId: id, recordsRequestId: reply.id, requireSingleExactMatch: true });
      await importGmailReply({ messageId: id, recordsRequestId: reply.id, requireSingleExactMatch: true });
      const reviews = await db.select().from(reviewItemsTable).where(and(
        eq(reviewItemsTable.relatedRecordId, reply.id),
        eq(reviewItemsTable.idempotencyKey, `${id}:${reply.id}:stage-two-reply-exception`),
      ));
      assert.equal(reviews.length, 1, text);
    }
    const unsupportedId = `TEST-B15-UNSUPPORTED-${randomUUID()}`;
    gmailReplyImportDependencies.getMessage = async () => ({
      id: unsupportedId, threadId: reply.id, receivedAt: new Date(), senderName: "Officer",
      senderEmail: "records@example.gov", subject: `Re: ${reply.id}`, snippet: "Attached.",
      bodyText: reply.id, labelIds: ["INBOX"],
      attachments: [{ attachmentId: "unsupported", filename: "coi.exe", contentType: "application/octet-stream", sizeBytes: 8 }],
    });
    await importGmailReply({ messageId: unsupportedId, recordsRequestId: reply.id, requireSingleExactMatch: true });
    await importGmailReply({ messageId: unsupportedId, recordsRequestId: reply.id, requireSingleExactMatch: true });
    const unsupportedReviews = await db.select().from(reviewItemsTable).where(and(
      eq(reviewItemsTable.relatedRecordId, reply.id),
      eq(reviewItemsTable.idempotencyKey, `${unsupportedId}:${reply.id}:stage-two-reply-exception`),
    ));
    assert.equal(unsupportedReviews.length, 1);
    const benignId = `TEST-B15-COI-${randomUUID()}`;
    gmailReplyImportDependencies.getMessage = async () => ({
      id: benignId, threadId: reply.id, receivedAt: new Date(), senderName: "Officer",
      senderEmail: "records@example.gov", subject: `Re: ${reply.id}`, snippet: "Attached.",
      bodyText: reply.id, labelIds: ["INBOX"],
      attachments: [{ attachmentId: "coi", filename: "coi.pdf", contentType: "application/pdf", sizeBytes: 8 }],
    });
    await importGmailReply({ messageId: benignId, recordsRequestId: reply.id, requireSingleExactMatch: true });
    const files = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.gmailMessageId, benignId));
    assert.equal(files.length, 1);
    assert.equal(objects.size, 1);
  } finally { await cleanup(f); }
});

test("Build 15 Gmail auth, rate, and reconciliation failures create existing send reviews", async () => {
  const f = await fixture();
  try {
    for (const status of [401, 429] as const) {
      installFakeGmail();
      gmailDraftOperations.findSent = async () => { throw new GmailDraftError("blocked", status); };
      const item = await request(f, "Stage 1");
      const job = await sendJob(f, item.id);
      let pauses = 0;
      await runStageOneGmailWorkerOnce({
        jobIds: [job.id], testIsolation: isolation, settingsOverride: settings(),
        pauseQueue: async () => { pauses += 1; },
      });
      const reviews = await db.select().from(reviewItemsTable).where(and(
        eq(reviewItemsTable.relatedRecordId, item.id),
        eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_SEND_JOB_TYPE),
      ));
      assert.equal(reviews.length, 1);
      assert.equal(pauses, 1);
    }
    const gmail = installFakeGmail();
    const uncertain = await request(f, "Stage 2");
    const uncertainJob = await sendJob(f, uncertain.id);
    let sentOnce = false;
    const realSend = gmailDraftOperations.send;
    gmailDraftOperations.send = async (draftId) => {
      sentOnce = true;
      return realSend(draftId);
    };
    gmailDraftOperations.findSent = async () => sentOnce
      ? Promise.reject(new GmailDraftError("rate limited during reconciliation", 429))
      : null;
    stageOneGmailSendDependencies.afterSendBeforePersistence = async () => {
      throw new Error("injected post-send persistence failure");
    };
    let pauses = 0;
    await runStageOneGmailWorkerOnce({
      jobIds: [uncertainJob.id], testIsolation: isolation, settingsOverride: settings(),
      pauseQueue: async () => { pauses += 1; },
    });
    const uncertainReviews = await db.select().from(reviewItemsTable).where(and(
      eq(reviewItemsTable.relatedRecordId, uncertain.id),
      eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_SEND_JOB_TYPE),
    ));
    assert.equal(gmail.sends, 1);
    assert.equal(uncertainReviews.length, 1);
    assert.equal(pauses, 1);
  } finally { await cleanup(f); }
});