import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import test, { after } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  pool,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  reviewItemsTable,
} from "@workspace/db";
import app from "./app";
import { claimNextJob, enqueueJob } from "./jobs/queue";
import {
  isInboundEligible,
  type ParsedGmailMessage,
} from "./lib/gmailReplies";
import {
  scanStageOneGmailReplies,
  stageOneGmailReplyScanDependencies,
  STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE,
  STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
  type GmailReplyScanDependencies,
} from "./lib/stage-one-gmail-reply-scan";
import { createReviewItem } from "./lib/review-items";
import {
  messageMatches,
  toGmailReplyCandidate,
  type GmailReplyRequestMatch,
} from "./lib/gmail-reply-discovery";
import {
  requireWorkerTestIsolation,
  runStageOneGmailReplyScanWorkerOnce,
  type WorkerTestIsolation,
} from "./worker";
import { gmailReplyRouteDependencies } from "./routes/gmail-replies";

const server = app.listen(0);
const address = server.address() as AddressInfo;
const baseUrl = `http://127.0.0.1:${address.port}/api`;
let sequence = 1_800_000_000;

const originalScanDependencies = { ...stageOneGmailReplyScanDependencies };
const originalRouteDependencies = { ...gmailReplyRouteDependencies };

requireWorkerTestIsolation();

type Fixture = {
  entityId: string;
  requestId: string;
  jobIds: Set<string>;
  deliveryIds: Set<string>;
  reviewIds: Set<string>;
};

async function fixture(): Promise<Fixture> {
  const entityId = `TEST-B9-PE-${randomUUID()}`;
  const requestId = `TEST-B9-RR-${randomUUID()}`;
  await db.insert(publicEntitiesTable).values({
    id: entityId,
    officialName: `Build 9 Custodian ${randomUUID()}`,
    entityType: "School District",
    state: "OH",
    publicRecordsEmail: "records@example.gov",
  });
  await db.insert(recordsRequestsTable).values({
    id: requestId,
    publicEntityId: entityId,
    state: "OH",
    sequenceNumber: sequence++,
    shortTitle: "Build 9 reply scan",
    stage: "Stage 1",
    status: "Sent",
    requestText: "Provide responsive records.",
    recipientEmail: "records@example.gov",
    recordsStartDate: "2025-01-01",
    recordsEndDate: "2025-12-31",
    dateSent: "2026-01-10",
    externalCaseNumber: `CASE-${sequence}`,
    gmailThreadId: `THREAD-${sequence}`,
  });
  return {
    entityId,
    requestId,
    jobIds: new Set(),
    deliveryIds: new Set(),
    reviewIds: new Set(),
  };
}

async function insertSecondRequest(f: Fixture) {
  const requestId = `TEST-B13-RR-${randomUUID()}`;
  await db.insert(recordsRequestsTable).values({
    id: requestId,
    publicEntityId: f.entityId,
    state: "OH",
    sequenceNumber: sequence++,
    shortTitle: "Build 13 second reply target",
    stage: "Stage 1",
    status: "Sent",
    requestText: "Provide responsive records.",
    dateSent: "2026-01-10",
    externalCaseNumber: `TEST-B13-CASE-${randomUUID()}`,
    gmailThreadId: `TEST-B13-THREAD-${randomUUID()}`,
  });
  return requestId;
}

async function cleanup(f: Fixture) {
  if (f.deliveryIds.size) {
    await db
      .delete(deliverySourceFilesTable)
      .where(inArray(deliverySourceFilesTable.deliveryId, [...f.deliveryIds]));
  }
  await db
    .delete(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, f.requestId));
  if (f.deliveryIds.size) {
    await db
      .delete(deliveriesTable)
      .where(inArray(deliveriesTable.id, [...f.deliveryIds]));
  } else {
    await db
      .delete(deliveriesTable)
      .where(eq(deliveriesTable.recordsRequestId, f.requestId));
  }
  if (f.jobIds.size) {
    await db
      .delete(processingJobsTable)
      .where(inArray(processingJobsTable.id, [...f.jobIds]));
  }
  await db.delete(processingJobsTable).where(and(
    eq(processingJobsTable.jobType, "stage-one-gmail-intake"),
    eq(processingJobsTable.relatedRecordId, f.requestId),
  ));
  await db
    .delete(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, f.requestId));
  await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, f.entityId));
  const [remainingRequest, remainingEntity, remainingReview, remainingDelivery] =
    await Promise.all([
      db
        .select({ id: recordsRequestsTable.id })
        .from(recordsRequestsTable)
        .where(eq(recordsRequestsTable.id, f.requestId)),
      db
        .select({ id: publicEntitiesTable.id })
        .from(publicEntitiesTable)
        .where(eq(publicEntitiesTable.id, f.entityId)),
      db
        .select({ id: reviewItemsTable.id })
        .from(reviewItemsTable)
        .where(eq(reviewItemsTable.relatedRecordId, f.requestId)),
      db
        .select({ id: deliveriesTable.id })
        .from(deliveriesTable)
        .where(eq(deliveriesTable.recordsRequestId, f.requestId)),
    ]);
  assert.equal(remainingRequest.length, 0);
  assert.equal(remainingEntity.length, 0);
  assert.equal(remainingReview.length, 0);
  assert.equal(remainingDelivery.length, 0);
  if (f.jobIds.size) {
    const remainingJobs = await db
      .select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(inArray(processingJobsTable.id, [...f.jobIds]));
    assert.equal(remainingJobs.length, 0);
  }
}

function message(
  f: Fixture,
  id: string,
  overrides: Partial<ParsedGmailMessage> = {},
): ParsedGmailMessage {
  return {
    id,
    threadId: null,
    receivedAt: new Date("2026-01-11T12:00:00.000Z"),
    senderName: "Records Officer",
    senderEmail: "records@example.gov",
    subject: `Re: ${f.requestId}`,
    snippet: "Responsive records are attached.",
    bodyText: `Request ${f.requestId}`,
    labelIds: ["INBOX"],
    attachments: [],
    ...overrides,
  };
}

function installFake(
  messages: ParsedGmailMessage[],
  counters = { reads: 0, outbound: 0 },
) {
  const dependencies: GmailReplyScanDependencies = {
    getConnectedAddress: async () => {
      counters.reads += 1;
      return "operator@example.com";
    },
    readStrongCandidates: async () => {
      counters.reads += 1;
      return messages;
    },
    readFallbackCandidates: async () => {
      counters.reads += 1;
      return [];
    },
  };
  Object.assign(stageOneGmailReplyScanDependencies, dependencies);
  return counters;
}

function verifyFakeGmailReplyScanInstalled() {
  if (
    stageOneGmailReplyScanDependencies.getConnectedAddress
      === originalScanDependencies.getConnectedAddress ||
    stageOneGmailReplyScanDependencies.readStrongCandidates
      === originalScanDependencies.readStrongCandidates ||
    stageOneGmailReplyScanDependencies.readFallbackCandidates
      === originalScanDependencies.readFallbackCandidates
  ) {
    throw new Error("Gmail reply tests require complete fake Gmail dependencies.");
  }
}

const workerTestIsolation: WorkerTestIsolation = {
  verifyExternalServicesIsolated: verifyFakeGmailReplyScanInstalled,
};

async function api(path: string, init?: RequestInit) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

async function insertJob(
  f: Fixture,
  values: Partial<typeof processingJobsTable.$inferInsert> = {},
) {
  const id = `JOB-${randomUUID().toUpperCase()}`;
  f.jobIds.add(id);
  const [job] = await db
    .insert(processingJobsTable)
    .values({
      id,
      jobType: STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
      idempotencyKey: `test:${id}`,
      ...values,
    })
    .returning();
  return job;
}

after(async () => {
  Object.assign(stageOneGmailReplyScanDependencies, originalScanDependencies);
  Object.assign(gmailReplyRouteDependencies, originalRouteDependencies);
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await pool.end();
});

test("enqueue endpoint never calls Gmail and concurrent requests create one active job", async () => {
  const f = await fixture();
  const counters = installFake([]);
  try {
    const before = await db
      .select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(
        and(
          eq(processingJobsTable.jobType, STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE),
          inArray(processingJobsTable.status, ["Pending", "Running"]),
        ),
      );
    assert.equal(before.length, 0, "focused scan tests require no preexisting active scan");
    const [first, second] = await Promise.all([
      api("/stage-one-gmail-reply-scan", {
        method: "POST",
        body: JSON.stringify({ confirmed: true }),
      }),
      api("/stage-one-gmail-reply-scan", {
        method: "POST",
        body: JSON.stringify({ confirmed: true }),
      }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    assert.equal(counters.reads, 0);
    const jobs = await db
      .select()
      .from(processingJobsTable)
      .where(
        and(
          eq(processingJobsTable.jobType, STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE),
          inArray(processingJobsTable.status, ["Pending", "Running"]),
        ),
      );
    assert.equal(jobs.length, 1);
    const priorIds = new Set(before.map((job) => job.id));
    jobs
      .filter((job) => !priorIds.has(job.id))
      .forEach((job) => f.jobIds.add(job.id));
  } finally {
    await cleanup(f);
  }
});

test("worker uses thread, request ID, and external case matching rules", async () => {
  const f = await fixture();
  try {
    const [request] = await db
      .select()
      .from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, f.requestId));
    installFake([
      message(f, `MSG-THREAD-${randomUUID()}`, {
        threadId: request!.gmailThreadId,
        subject: "Plain reply",
        bodyText: "",
      }),
      message(f, `MSG-ID-${randomUUID()}`),
      message(f, `MSG-CASE-${randomUUID()}`, {
        subject: `Re: ${request!.externalCaseNumber}`,
        bodyText: "",
      }),
    ]);
    const job = await insertJob(f);
    const result = await runStageOneGmailReplyScanWorkerOnce({
      workerId: `TEST-WRK-${randomUUID()}`,
      jobIds: [job!.id],
      testIsolation: workerTestIsolation,
    });
    assert.equal(result.processed, 1);
    const intakeJobs = await db
      .select()
      .from(processingJobsTable)
      .where(eq(processingJobsTable.jobType, "stage-one-gmail-intake"));
    assert.equal(intakeJobs.filter((item) => item.relatedRecordId === f.requestId).length, 3);
    assert.equal(
      intakeJobs.filter((item) => item.relatedRecordId === f.requestId)
        .every((intake) => intake.payload.gmailMessageId),
      true,
    );
  } finally {
    await cleanup(f);
  }
});

test("reply worker test guard fails before claims or expired-job recovery", async () => {
  const f = await fixture();
  try {
    const runAt = new Date("2026-01-01T00:00:00.000Z");
    const target = await insertJob(f, { runAt });
    const expired = await insertJob(f, { runAt });
    const claimed = await claimNextJob(`TEST-WRK-${randomUUID()}`, {
      jobType: STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
      jobIds: [expired!.id],
      now: runAt,
      claimLengthMs: 1_000,
    });
    assert.equal(claimed?.id, expired!.id);
    const before = await db.select().from(processingJobsTable)
      .where(inArray(processingJobsTable.id, [target!.id, expired!.id]));

    await assert.rejects(
      () => runStageOneGmailReplyScanWorkerOnce({
        workerId: `TEST-WRK-${randomUUID()}`,
      }),
      /isolation setup is required/,
    );
    Object.assign(stageOneGmailReplyScanDependencies, originalScanDependencies);
    await assert.rejects(
      () => runStageOneGmailReplyScanWorkerOnce({
        workerId: `TEST-WRK-${randomUUID()}`,
        jobIds: [target!.id],
        testIsolation: workerTestIsolation,
      }),
      /complete fake Gmail dependencies/,
    );
    installFake([]);
    await assert.rejects(
      () => runStageOneGmailReplyScanWorkerOnce({
        workerId: `TEST-WRK-${randomUUID()}`,
        testIsolation: workerTestIsolation,
      }),
      /requires explicit job IDs/,
    );

    const after = await db.select().from(processingJobsTable)
      .where(inArray(processingJobsTable.id, [target!.id, expired!.id]));
    assert.deepEqual(after, before);
  } finally {
    await cleanup(f);
  }
});

test("reply worker scope leaves unrelated pending and expired jobs unchanged", async () => {
  const f = await fixture();
  try {
    const runAt = new Date("2026-01-01T00:00:00.000Z");
    const target = await insertJob(f, { runAt });
    const pending = await insertJob(f, { runAt });
    const expired = await insertJob(f, { runAt });
    const claimed = await claimNextJob(`TEST-WRK-${randomUUID()}`, {
      jobType: STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
      jobIds: [expired!.id],
      now: runAt,
      claimLengthMs: 1_000,
    });
    assert.equal(claimed?.id, expired!.id);
    const before = await db.select().from(processingJobsTable)
      .where(inArray(processingJobsTable.id, [pending!.id, expired!.id]));
    const counters = installFake([]);

    const result = await runStageOneGmailReplyScanWorkerOnce({
      workerId: `TEST-WRK-${randomUUID()}`,
      jobIds: [target!.id],
      testIsolation: workerTestIsolation,
    });
    assert.equal(result.processed, 1);
    assert.ok(counters.reads > 0);

    const [completed] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, target!.id));
    assert.equal(completed!.status, "Completed");
    const after = await db.select().from(processingJobsTable)
      .where(inArray(processingJobsTable.id, [pending!.id, expired!.id]));
    assert.deepEqual(after, before);
  } finally {
    await cleanup(f);
  }
});

test("dated Stage 1 requests that are not Sent are ignored", async () => {
  const f = await fixture();
  const unsentId = `TEST-B9-UNSENT-${randomUUID()}`;
  try {
    await db.insert(recordsRequestsTable).values({
      id: unsentId,
      publicEntityId: f.entityId,
      state: "OH",
      sequenceNumber: sequence++,
      shortTitle: "Not sent",
      stage: "Stage 1",
      status: "Draft",
      requestText: "Not sent.",
      dateSent: "2026-01-10",
    });
    installFake([message(f, `MSG-UNSENT-${randomUUID()}`, {
      subject: `Re: ${unsentId}`,
      bodyText: unsentId,
    })]);
    const job = await insertJob(f);
    await scanStageOneGmailReplies(job!.id);
    const reviews = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.relatedRecordId, unsentId));
    assert.equal(reviews.length, 0);
  } finally {
    await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, unsentId));
    await cleanup(f);
  }
});

test("fallback attribution prefers a global strong match deterministically", async () => {
  const f = await fixture();
  const secondId = `TEST-B9-RR-${randomUUID()}`;
  try {
    await db.insert(recordsRequestsTable).values({
      id: secondId,
      publicEntityId: f.entityId,
      state: "OH",
      sequenceNumber: sequence++,
      shortTitle: "Second sent request",
      stage: "Stage 1",
      status: "Sent",
      requestText: "Second request.",
      dateSent: "2026-01-10",
      gmailThreadId: `THREAD-${randomUUID()}`,
    });
    const fallbackMessage = message(f, `MSG-FALLBACK-${randomUUID()}`, {
      subject: `Re: ${secondId}`,
      bodyText: secondId,
    });
    Object.assign(stageOneGmailReplyScanDependencies, {
      getConnectedAddress: async () => "operator@example.com",
      readStrongCandidates: async () => [],
      readFallbackCandidates: async (
        request: GmailReplyRequestMatch,
        _connected: string,
        requests: GmailReplyRequestMatch[],
      ) =>
        request.id === f.requestId
          ? [toGmailReplyCandidate(
              fallbackMessage,
              messageMatches(fallbackMessage, requests),
              true,
            )]
          : [],
    });
    const job = await insertJob(f);
    await scanStageOneGmailReplies(job!.id);
    const [review] = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.idempotencyKey, fallbackMessage.id));
    assert.equal(review!.relatedRecordId, secondId);
  } finally {
    await db.delete(reviewItemsTable).where(eq(reviewItemsTable.relatedRecordId, secondId));
    await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, secondId));
    await cleanup(f);
  }
});

test("imported messages and existing review items are ignored idempotently", async () => {
  const f = await fixture();
  try {
    const importedMessage = `MSG-IMPORTED-${randomUUID()}`;
    const existingMessage = `MSG-REVIEWED-${randomUUID()}`;
    const deliveryId = `TEST-B9-DLV-${randomUUID()}`;
    f.deliveryIds.add(deliveryId);
    await db.insert(deliveriesTable).values({
      id: deliveryId,
      recordsRequestId: f.requestId,
      dateReceived: "2026-01-11",
      deliveryType: "Acknowledgment",
      deliveryMethod: "Email",
      shortSummary: "Already imported",
      gmailMessageId: importedMessage,
    });
    const prior = await createReviewItem({
      reviewType: STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE,
      idempotencyKey: existingMessage,
      relatedRecordType: "records_request",
      relatedRecordId: f.requestId,
      summary: "Existing review",
    });
    f.reviewIds.add(prior.id);
    installFake([
      message(f, importedMessage),
      message(f, existingMessage),
    ]);
    const job = await insertJob(f);
    const result = await scanStageOneGmailReplies(job!.id);
    assert.equal(result.reviewItemsCreated, 0);
    const reviews = await db
      .select()
      .from(reviewItemsTable)
      .where(eq(reviewItemsTable.relatedRecordId, f.requestId));
    assert.deepEqual(reviews.map((review) => review.id), [prior.id]);
  } finally {
    await cleanup(f);
  }
});

test("concurrent scans create one idempotent intake job and do not import attachments or send email", async () => {
  const f = await fixture();
  const concurrentMessageId = `MSG-CONCURRENT-${randomUUID()}`;
  const counters = installFake([
    message(f, concurrentMessageId, {
      attachments: [
        {
          attachmentId: "fake-attachment",
          filename: "records.pdf",
          contentType: "application/pdf",
          sizeBytes: 100,
        },
      ],
    }),
  ]);
  try {
    const first = await insertJob(f);
    const second = await insertJob(f);
    await Promise.all([
      scanStageOneGmailReplies(first!.id),
      scanStageOneGmailReplies(second!.id),
    ]);
    const reviews = await db
      .select()
      .from(reviewItemsTable)
      .where(eq(reviewItemsTable.relatedRecordId, f.requestId));
    const deliveries = await db
      .select()
      .from(deliveriesTable)
      .where(eq(deliveriesTable.recordsRequestId, f.requestId));
    assert.equal(reviews.length, 0);
    assert.equal(deliveries.length, 0);
    assert.equal(counters.outbound, 0);
    const sourceFiles = await db
      .select()
      .from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.gmailMessageId, concurrentMessageId));
    assert.equal(sourceFiles.length, 0);
  } finally {
    await cleanup(f);
  }
});

test("ambiguous strong message matching two Requests creates exactly one open review and no intake or Delivery", async () => {
  const f = await fixture();
  const secondRequestId = await insertSecondRequest(f);
  const messageId = `TEST-B13-MSG-AMBIGUOUS-${randomUUID()}`;
  const ambiguous = message(f, messageId, {
    subject: `Re: ${f.requestId} and ${secondRequestId}`,
    bodyText: `${f.requestId}\n${secondRequestId}`,
  });
  try {
    installFake([ambiguous]);
    const scanJob = await insertJob(f);
    await scanStageOneGmailReplies(scanJob!.id);
    const [reviews, intakeJobs, deliveries] = await Promise.all([
      db.select().from(reviewItemsTable).where(and(
        eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE),
        eq(reviewItemsTable.idempotencyKey, messageId),
        eq(reviewItemsTable.status, "Open"),
      )),
      db.select().from(processingJobsTable).where(and(
        eq(processingJobsTable.jobType, "stage-one-gmail-intake"),
        inArray(processingJobsTable.relatedRecordId, [f.requestId, secondRequestId]),
      )),
      db.select().from(deliveriesTable)
        .where(eq(deliveriesTable.gmailMessageId, messageId)),
    ]);
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0]!.idempotencyKey, messageId);
    assert.equal(intakeJobs.length, 0);
    assert.equal(deliveries.length, 0);
  } finally {
    await db.delete(reviewItemsTable)
      .where(eq(reviewItemsTable.idempotencyKey, messageId));
    await db.delete(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, secondRequestId));
    await cleanup(f);
  }
});

test("fallback-label-only message creates exactly one review and no intake or Delivery", async () => {
  const f = await fixture();
  const messageId = `TEST-B13-MSG-FALLBACK-${randomUUID()}`;
  const fallback = message(f, messageId, {
    subject: "Public records response",
    bodyText: "Responsive material is available.",
    labelIds: ["INBOX", "TEST-PUBLIC-RECORDS"],
  });
  try {
    Object.assign(stageOneGmailReplyScanDependencies, {
      getConnectedAddress: async () => "operator@example.com",
      readStrongCandidates: async () => [],
      readFallbackCandidates: async (
        request: GmailReplyRequestMatch,
        _connected: string,
        requests: GmailReplyRequestMatch[],
      ) => request.id === f.requestId
        ? [toGmailReplyCandidate(
            fallback,
            messageMatches(fallback, requests),
            true,
          )]
        : [],
    });
    const scanJob = await insertJob(f);
    await scanStageOneGmailReplies(scanJob!.id);
    const [reviews, intakeJobs, deliveries] = await Promise.all([
      db.select().from(reviewItemsTable).where(and(
        eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE),
        eq(reviewItemsTable.idempotencyKey, messageId),
        eq(reviewItemsTable.status, "Open"),
      )),
      db.select().from(processingJobsTable).where(and(
        eq(processingJobsTable.jobType, "stage-one-gmail-intake"),
        eq(processingJobsTable.relatedRecordId, f.requestId),
      )),
      db.select().from(deliveriesTable)
        .where(eq(deliveriesTable.gmailMessageId, messageId)),
    ]);
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0]!.idempotencyKey, messageId);
    assert.equal(intakeJobs.length, 0);
    assert.equal(deliveries.length, 0);
  } finally {
    await cleanup(f);
  }
});

test("outgoing SENT, Gmail DRAFT, SPAM, TRASH, and self-sent messages are ignored with no review intake or Delivery", async () => {
  const f = await fixture();
  const connected = "operator@example.com";
  const excluded = [
    message(f, `TEST-B13-MSG-SENT-${randomUUID()}`, { labelIds: ["SENT"] }),
    message(f, `TEST-B13-MSG-DRAFT-${randomUUID()}`, { labelIds: ["DRAFT"] }),
    message(f, `TEST-B13-MSG-SPAM-${randomUUID()}`, { labelIds: ["SPAM"] }),
    message(f, `TEST-B13-MSG-TRASH-${randomUUID()}`, { labelIds: ["TRASH"] }),
    message(f, `TEST-B13-MSG-SELF-${randomUUID()}`, {
      senderEmail: connected,
    }),
  ];
  const messageIds = excluded.map((item) => item.id);
  try {
    Object.assign(stageOneGmailReplyScanDependencies, {
      getConnectedAddress: async () => connected,
      readStrongCandidates: async () =>
        excluded.filter((item) => isInboundEligible(item, connected)),
      readFallbackCandidates: async () => [],
    });
    const scanJob = await insertJob(f);
    const result = await scanStageOneGmailReplies(scanJob!.id);
    const [reviews, intakeJobs, deliveries] = await Promise.all([
      db.select().from(reviewItemsTable)
        .where(inArray(reviewItemsTable.idempotencyKey, messageIds)),
      db.select().from(processingJobsTable).where(and(
        eq(processingJobsTable.jobType, "stage-one-gmail-intake"),
        eq(processingJobsTable.relatedRecordId, f.requestId),
      )),
      db.select().from(deliveriesTable)
        .where(inArray(deliveriesTable.gmailMessageId, messageIds)),
    ]);
    assert.equal(result.candidatesFound, 0);
    assert.equal(reviews.length, 0);
    assert.equal(intakeJobs.length, 0);
    assert.equal(deliveries.length, 0);
  } finally {
    await cleanup(f);
  }
});

for (const priorStatus of ["Resolved", "Rejected"] as const) {
  test(`existing ${priorStatus} reply review is not reopened and blocks automatic intake`, async () => {
    const f = await fixture();
    const messageId = `TEST-B13-MSG-${priorStatus.toUpperCase()}-${randomUUID()}`;
    try {
      const prior = await createReviewItem({
        reviewType: STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE,
        idempotencyKey: messageId,
        relatedRecordType: "records_request",
        relatedRecordId: f.requestId,
        summary: `TEST prior ${priorStatus} decision`,
      });
      await db.update(reviewItemsTable).set({
        status: priorStatus,
        resolvedAt: new Date(),
        resolutionNotes: `TEST ${priorStatus} decision`,
      }).where(eq(reviewItemsTable.id, prior.id));
      installFake([message(f, messageId)]);
      const scanJob = await insertJob(f);
      await scanStageOneGmailReplies(scanJob!.id);
      const [reviews, intakeJobs, deliveries] = await Promise.all([
        db.select().from(reviewItemsTable).where(and(
          eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE),
          eq(reviewItemsTable.idempotencyKey, messageId),
        )),
        db.select().from(processingJobsTable).where(and(
          eq(processingJobsTable.jobType, "stage-one-gmail-intake"),
          eq(processingJobsTable.relatedRecordId, f.requestId),
        )),
        db.select().from(deliveriesTable)
          .where(eq(deliveriesTable.gmailMessageId, messageId)),
      ]);
      assert.equal(reviews.length, 1);
      assert.equal(reviews[0]!.id, prior.id);
      assert.equal(reviews[0]!.status, priorStatus);
      assert.equal(intakeJobs.length, 0);
      assert.equal(deliveries.length, 0);
    } finally {
      await cleanup(f);
    }
  });
}

test("existing manually imported Delivery remains one and scanner creates no intake or review duplicate", async () => {
  const f = await fixture();
  const messageId = `TEST-B13-MSG-MANUAL-PRESERVED-${randomUUID()}`;
  const deliveryId = `TEST-B13-DLV-MANUAL-${randomUUID()}`;
  f.deliveryIds.add(deliveryId);
  try {
    await db.insert(deliveriesTable).values({
      id: deliveryId,
      recordsRequestId: f.requestId,
      dateReceived: "2026-01-11",
      deliveryType: "Records produced",
      deliveryMethod: "Email",
      shortSummary: "TEST manually imported delivery",
      gmailMessageId: messageId,
    });
    installFake([message(f, messageId)]);
    const scanJob = await insertJob(f);
    await scanStageOneGmailReplies(scanJob!.id);
    const [deliveries, reviews, intakeJobs] = await Promise.all([
      db.select().from(deliveriesTable)
        .where(eq(deliveriesTable.gmailMessageId, messageId)),
      db.select().from(reviewItemsTable).where(and(
        eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE),
        eq(reviewItemsTable.idempotencyKey, messageId),
      )),
      db.select().from(processingJobsTable).where(and(
        eq(processingJobsTable.jobType, "stage-one-gmail-intake"),
        eq(processingJobsTable.relatedRecordId, f.requestId),
      )),
    ]);
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0]!.id, deliveryId);
    assert.equal(reviews.length, 0);
    assert.equal(intakeJobs.length, 0);
  } finally {
    await cleanup(f);
  }
});

test("repeated scans and two concurrent scan workers create one exact intake idempotency key and one ambiguous review idempotency key", async () => {
  const f = await fixture();
  const secondRequestId = await insertSecondRequest(f);
  const exactMessageId = `TEST-B13-MSG-EXACT-IDEMPOTENT-${randomUUID()}`;
  const ambiguousMessageId = `TEST-B13-MSG-AMBIGUOUS-IDEMPOTENT-${randomUUID()}`;
  const exact = message(f, exactMessageId);
  const ambiguous = message(f, ambiguousMessageId, {
    subject: `Re: ${f.requestId} and ${secondRequestId}`,
    bodyText: `${f.requestId}\n${secondRequestId}`,
  });
  try {
    installFake([exact, ambiguous]);
    const first = await insertJob(f);
    const second = await insertJob(f);
    await Promise.all([
      runStageOneGmailReplyScanWorkerOnce({
        workerId: `TEST-B13-WRK-${randomUUID()}`,
        jobIds: [first!.id],
        requestIds: [f.requestId, secondRequestId],
        testIsolation: workerTestIsolation,
      }),
      runStageOneGmailReplyScanWorkerOnce({
        workerId: `TEST-B13-WRK-${randomUUID()}`,
        jobIds: [second!.id],
        requestIds: [f.requestId, secondRequestId],
        testIsolation: workerTestIsolation,
      }),
    ]);
    await scanStageOneGmailReplies(first!.id, undefined, [
      f.requestId,
      secondRequestId,
    ]);
    await scanStageOneGmailReplies(second!.id, undefined, [
      f.requestId,
      secondRequestId,
    ]);
    const intakeKey = `${exactMessageId}:${f.requestId}`;
    const [exactIntake, ambiguousIntake, ambiguousReviews, exactReviews] =
      await Promise.all([
        db.select().from(processingJobsTable).where(and(
          eq(processingJobsTable.jobType, "stage-one-gmail-intake"),
          eq(processingJobsTable.idempotencyKey, intakeKey),
        )),
        db.select().from(processingJobsTable).where(and(
          eq(processingJobsTable.jobType, "stage-one-gmail-intake"),
          inArray(processingJobsTable.idempotencyKey, [
            `${ambiguousMessageId}:${f.requestId}`,
            `${ambiguousMessageId}:${secondRequestId}`,
          ]),
        )),
        db.select().from(reviewItemsTable).where(and(
          eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE),
          eq(reviewItemsTable.idempotencyKey, ambiguousMessageId),
        )),
        db.select().from(reviewItemsTable).where(and(
          eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE),
          eq(reviewItemsTable.idempotencyKey, exactMessageId),
        )),
      ]);
    assert.equal(exactIntake.length, 1);
    assert.equal(exactIntake[0]!.idempotencyKey, intakeKey);
    assert.equal(ambiguousIntake.length, 0);
    assert.equal(ambiguousReviews.length, 1);
    assert.equal(ambiguousReviews[0]!.idempotencyKey, ambiguousMessageId);
    assert.equal(ambiguousReviews[0]!.status, "Open");
    assert.equal(exactReviews.length, 0);
  } finally {
    await db.delete(reviewItemsTable)
      .where(eq(reviewItemsTable.idempotencyKey, ambiguousMessageId));
    await db.delete(processingJobsTable).where(and(
      eq(processingJobsTable.jobType, "stage-one-gmail-intake"),
      inArray(processingJobsTable.relatedRecordId, [f.requestId, secondRequestId]),
    ));
    await db.delete(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, secondRequestId));
    await cleanup(f);
  }
});

test("failed scan preserves last success and successful scan advances it", async () => {
  const f = await fixture();
  try {
    const oldDate = new Date("2025-01-01T00:00:00.000Z");
    await insertJob(f, {
      status: "Completed",
      completedAt: oldDate,
      result: { candidatesFound: 0 },
    });
    const initialStatus = (await (
      await api("/stage-one-gmail-reply-scan")
    ).json()) as { lastSuccessfulScanAt: string };
    const lastSuccessfulBeforeFailure = new Date(
      initialStatus.lastSuccessfulScanAt,
    ).getTime();
    const failing = await insertJob(f, { maxAttempts: 1 });
    installFake([]);
    Object.assign(stageOneGmailReplyScanDependencies, {
      getConnectedAddress: async () => {
        throw new Error("Fake Gmail failure");
      },
    });
    await runStageOneGmailReplyScanWorkerOnce({
      workerId: `TEST-WRK-${randomUUID()}`,
      jobIds: [failing!.id],
      testIsolation: workerTestIsolation,
    });
    let status = (await (
      await api("/stage-one-gmail-reply-scan")
    ).json()) as { lastSuccessfulScanAt: string };
    assert.equal(
      new Date(status.lastSuccessfulScanAt).getTime(),
      lastSuccessfulBeforeFailure,
    );
    const [failed] = await db
      .select()
      .from(processingJobsTable)
      .where(eq(processingJobsTable.id, failing!.id));
    assert.equal(failed!.status, "Failed");

    installFake([]);
    const successful = await insertJob(f);
    await runStageOneGmailReplyScanWorkerOnce({
      workerId: `TEST-WRK-${randomUUID()}`,
      jobIds: [successful!.id],
      testIsolation: workerTestIsolation,
    });
    status = (await (
      await api("/stage-one-gmail-reply-scan")
    ).json()) as { lastSuccessfulScanAt: string };
    assert.ok(
      new Date(status.lastSuccessfulScanAt).getTime()
        > lastSuccessfulBeforeFailure,
    );
    const [completed] = await db
      .select()
      .from(processingJobsTable)
      .where(eq(processingJobsTable.id, successful!.id));
    assert.equal(completed!.status, "Completed");
  } finally {
    await cleanup(f);
  }
});

test("manual Gmail import resolves the matching reply review item", async () => {
  const f = await fixture();
  const gmailMessageId = `MSG-MANUAL-${randomUUID()}`;
  try {
    const parsed = message(f, gmailMessageId);
    Object.assign(gmailReplyRouteDependencies, {
      getConnectedAddress: async () => "operator@example.com",
      getMessage: async () => parsed,
      downloadAttachment: async () => {
        throw new Error("No attachment download expected");
      },
      findPublicRecordsLabel: async () => null,
    });
    const review = await createReviewItem({
      reviewType: STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE,
      idempotencyKey: gmailMessageId,
      relatedRecordType: "records_request",
      relatedRecordId: f.requestId,
      summary: "Reply awaiting import",
    });
    f.reviewIds.add(review.id);
    const response = await api(`/records-requests/${f.requestId}/gmail-replies`, {
      method: "POST",
      body: JSON.stringify({
        gmailMessageId,
        recordsRequestId: f.requestId,
        deliveryType: "Acknowledgment",
        shortSummary: "Imported after review",
        confirmRequestSelection: false,
      }),
    });
    assert.equal(response.status, 201);
    const delivery = (await response.json()) as { id: string };
    f.deliveryIds.add(delivery.id);
    const [resolved] = await db
      .select()
      .from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, review.id));
    assert.equal(resolved!.status, "Resolved");
    assert.equal(resolved!.resolutionNotes, `Imported as delivery ${delivery.id}`);
  } finally {
    Object.assign(gmailReplyRouteDependencies, originalRouteDependencies);
    await cleanup(f);
  }
});

test("concurrent scan and manual import leave no open review for the imported reply", async () => {
  const f = await fixture();
  const gmailMessageId = `MSG-RACE-${randomUUID()}`;
  const parsed = message(f, gmailMessageId, {
    attachments: [{
      attachmentId: "attachment-race",
      filename: "race-records.pdf",
      contentType: "application/pdf",
      sizeBytes: 12,
    }],
  });
  let scannerReachedFinalCheck!: () => void;
  const scannerReady = new Promise<void>((resolve) => {
    scannerReachedFinalCheck = resolve;
  });
  let releaseScanner!: () => void;
  const scannerMayContinue = new Promise<void>((resolve) => {
    releaseScanner = resolve;
  });
  let attachmentDownloads = 0;
  let outboundEmails = 0;
  try {
    installFake([parsed], { reads: 0, outbound: outboundEmails });
    stageOneGmailReplyScanDependencies.beforeCandidateLock = async (
      candidateMessageId,
    ) => {
      if (candidateMessageId !== gmailMessageId) return;
      scannerReachedFinalCheck();
      await scannerMayContinue;
    };
    Object.assign(gmailReplyRouteDependencies, {
      getConnectedAddress: async () => "operator@example.com",
      getMessage: async () => parsed,
      downloadAttachment: async () => {
        attachmentDownloads += 1;
        return Buffer.from("fake records");
      },
      findPublicRecordsLabel: async () => null,
      storeAttachment: async ({ bytes }: { bytes: Buffer }) => ({
        objectPath: `/objects/source-files/${randomUUID()}`,
        storageGeneration: "1",
        sizeBytes: bytes.byteLength,
      }),
      deleteAttachment: async () => undefined,
    });
    const job = await insertJob(f);
    const scanPromise = scanStageOneGmailReplies(job!.id);
    await scannerReady;
    const importResponse = await api(
      `/records-requests/${f.requestId}/gmail-replies`,
      {
        method: "POST",
        body: JSON.stringify({
          gmailMessageId,
          recordsRequestId: f.requestId,
          deliveryType: "Records produced",
          shortSummary: "Imported during reply scan",
          confirmRequestSelection: false,
        }),
      },
    );
    assert.equal(importResponse.status, 201);
    const imported = await importResponse.json() as { id: string };
    f.deliveryIds.add(imported.id);
    releaseScanner();
    await scanPromise;

    const [deliveries, sourceFiles, openReviews] = await Promise.all([
      db.select({ id: deliveriesTable.id }).from(deliveriesTable)
        .where(eq(deliveriesTable.gmailMessageId, gmailMessageId)),
      db.select({ id: deliverySourceFilesTable.id }).from(deliverySourceFilesTable)
        .where(eq(deliverySourceFilesTable.gmailMessageId, gmailMessageId)),
      db.select({ id: reviewItemsTable.id }).from(reviewItemsTable)
        .where(and(
          eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE),
          eq(reviewItemsTable.idempotencyKey, gmailMessageId),
          eq(reviewItemsTable.status, "Open"),
        )),
    ]);
    assert.equal(deliveries.length, 1);
    assert.equal(sourceFiles.length, 1);
    assert.equal(openReviews.length, 0);
    assert.equal(attachmentDownloads, 1);
    assert.equal(outboundEmails, 0);
  } finally {
    delete stageOneGmailReplyScanDependencies.beforeCandidateLock;
    releaseScanner?.();
    Object.assign(gmailReplyRouteDependencies, originalRouteDependencies);
    await cleanup(f);
  }
});

test("review APIs redact Gmail identifiers and matching internals", async () => {
  const f = await fixture();
  try {
    const review = await createReviewItem({
      reviewType: STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE,
      idempotencyKey: `MSG-PRIVATE-${randomUUID()}`,
      relatedRecordType: "records_request",
      relatedRecordId: f.requestId,
      summary: "Private Gmail metadata",
      proposedData: {
        custodian: "Safe Custodian",
        requestId: f.requestId,
        senderEmail: "records@example.gov",
        gmailMessageId: "hidden-message",
        gmailThreadId: "hidden-thread",
        matchedRequestIds: ["hidden-request"],
        matchReasons: ["hidden-rule"],
        requiresExplicitRequestSelection: true,
      },
    });
    f.reviewIds.add(review.id);
    for (const path of [
      `/review-items?reviewType=${STAGE_ONE_GMAIL_REPLY_REVIEW_TYPE}`,
      `/review-items/${review.id}`,
    ]) {
      const response = await api(path);
      assert.equal(response.status, 200);
      const payload = await response.json() as {
        idempotencyKey: string;
        proposedData?: Record<string, unknown>;
      } | Array<{
        idempotencyKey: string;
        proposedData?: Record<string, unknown>;
      }>;
      const item = Array.isArray(payload)
        ? payload.find((entry) => entry.proposedData?.requestId === f.requestId)
        : payload;
      const data = item?.proposedData;
      assert.equal(data?.custodian, "Safe Custodian");
      assert.equal(item?.idempotencyKey, `redacted:${review.id}`);
      for (const key of [
        "gmailMessageId",
        "gmailThreadId",
        "matchedRequestIds",
        "matchReasons",
        "requiresExplicitRequestSelection",
      ]) {
        assert.equal(key in (data ?? {}), false);
      }
    }
  } finally {
    await cleanup(f);
  }
});