import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import test, { after } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  reviewItemsTable,
  stageOneGmailSendSettingsTable,
  type RecordsRequest,
} from "@workspace/db";
import app from "../app";
import {
  type ConfirmedSentGmailMessage,
  GmailDraftError,
  gmailDraftOperations,
  type GmailDraftOperations,
} from "../lib/gmailDrafts";
import {
  sendStageOneGmailJob,
  MAX_MISSING_DRAFT_RECOVERIES,
  STAGE_ONE_GMAIL_SEND_JOB_TYPE,
  STAGE_ONE_GMAIL_SEND_DEFAULTS,
  StageOneGmailSendError,
  stageOneGmailSendDependencies,
} from "../lib/stage-one-gmail-send";
import { claimNextJob, enqueueJob } from "../jobs/queue";
import {
  requireWorkerTestIsolation,
  runStageOneGmailPreparationWorkerOnce,
  runStageOneGmailWorkerOnce,
  type WorkerTestIsolation,
} from "../worker";
import { recordsRequestGmailDraftDependencies } from "./records-requests";

type DraftInput = Parameters<GmailDraftOperations["create"]>[0];

class FakeGmailDraftAdapter implements GmailDraftOperations {
  readonly createdInputs: DraftInput[] = [];
  readonly updatedInputs: Array<{ draftId: string; input: DraftInput }> = [];
  readonly deletedDraftIds: string[] = [];
  readonly sentDraftIds: string[] = [];
  readonly findSentInputs: Array<{
    threadId: string;
    input: { to: string; subject: string };
  }> = [];
  readonly broadFindSentInputs: Array<{ to: string; subject: string }> = [];
  nextDraftId = "fake-draft-1";
  nextThreadId = "fake-thread-1";
  createDelayMs = 0;
  createError: Error | null = null;
  updateError: Error | null = null;
  findSentError: Error | null = null;
  sendError: Error | null = null;
  sendErrorAfterSending: Error | null = null;
  sendDelayMs = 0;
  sentMessage: ConfirmedSentGmailMessage | null = null;
  broadSentMessage: ConfirmedSentGmailMessage | null = null;
  broadUncertainReason: string | null = null;
  broadFindSentError: Error | null = null;
  nextSentMessage: ConfirmedSentGmailMessage = {
    messageId: `fake-sent-message-${randomUUID()}`,
    threadId: "fake-thread-1",
    sentAt: new Date("2026-09-03T14:30:00.000Z"),
  };

  create = async (input: DraftInput) => {
    this.createdInputs.push(input);
    if (this.createDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.createDelayMs));
    }
    if (this.createError) throw this.createError;
    return {
      draftId: this.nextDraftId,
      threadId: this.nextThreadId,
    };
  };

  update = async (draftId: string, input: DraftInput) => {
    this.updatedInputs.push({ draftId, input });
    if (this.updateError) throw this.updateError;
    return {
      draftId,
      threadId: this.nextThreadId,
    };
  };

  delete = async (draftId: string) => {
    this.deletedDraftIds.push(draftId);
  };

  findSent = async (
    threadId: string,
    input: { to: string; subject: string },
  ) => {
    this.findSentInputs.push({ threadId, input });
    if (this.findSentError) throw this.findSentError;
    return this.sentMessage;
  };

  findSentByCorrelation = async (input: { to: string; subject: string }) => {
    this.broadFindSentInputs.push(input);
    if (this.broadFindSentError) throw this.broadFindSentError;
    if (this.broadUncertainReason) {
      return { kind: "uncertain" as const, reason: this.broadUncertainReason };
    }
    return this.broadSentMessage
      ? { kind: "confirmed" as const, message: this.broadSentMessage }
      : { kind: "absent" as const };
  };

  findDraftByCorrelation = async () => [];
  buildCorrelationIndex = async () => ({
    find: () => [],
    add: () => {},
  });

  send = async (draftId: string) => {
    this.sentDraftIds.push(draftId);
    if (this.sendDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.sendDelayMs));
    }
    if (this.sendError) throw this.sendError;
    this.sentMessage = this.nextSentMessage;
    if (this.sendErrorAfterSending) throw this.sendErrorAfterSending;
    return this.nextSentMessage;
  };
}

const originalGmailOperations = { ...gmailDraftOperations };
const originalGmailDraftReader = recordsRequestGmailDraftDependencies.read;
const originalAfterSendBeforePersistence =
  stageOneGmailSendDependencies.afterSendBeforePersistence;
const originalAfterSendTransactionCommit =
  stageOneGmailSendDependencies.afterSendTransactionCommit;
const entityIds = new Set<string>();
const requestIds = new Set<string>();
const jobIds = new Set<string>();
const server = app.listen(0);
const address = server.address() as AddressInfo;
const baseUrl = `http://127.0.0.1:${address.port}/api`;
let sequenceNumber = 1_500_000_000;
let activeFake: FakeGmailDraftAdapter | null = null;

requireWorkerTestIsolation();

function installFakeGmail(fake: GmailDraftOperations) {
  activeFake = fake as FakeGmailDraftAdapter;
  gmailDraftOperations.create = fake.create;
  gmailDraftOperations.update = fake.update;
  gmailDraftOperations.delete = fake.delete;
  gmailDraftOperations.findSent = fake.findSent;
  gmailDraftOperations.findSentByCorrelation = fake.findSentByCorrelation;
  gmailDraftOperations.send = fake.send;
  gmailDraftOperations.findDraftByCorrelation = fake.findDraftByCorrelation;
  gmailDraftOperations.buildCorrelationIndex = fake.buildCorrelationIndex;
}

function verifyFakeGmailInstalled() {
  if (
    !activeFake ||
    gmailDraftOperations.create !== activeFake.create ||
    gmailDraftOperations.update !== activeFake.update ||
    gmailDraftOperations.delete !== activeFake.delete ||
    gmailDraftOperations.findSent !== activeFake.findSent ||
    gmailDraftOperations.findSentByCorrelation !== activeFake.findSentByCorrelation ||
    gmailDraftOperations.send !== activeFake.send ||
    gmailDraftOperations.findDraftByCorrelation !== activeFake.findDraftByCorrelation ||
    gmailDraftOperations.buildCorrelationIndex !== activeFake.buildCorrelationIndex
  ) {
    throw new Error("Gmail tests require the complete fake Gmail adapter.");
  }
}

const workerTestIsolation: WorkerTestIsolation = {
  verifyExternalServicesIsolated: verifyFakeGmailInstalled,
};

async function createRequest(
  overrides: Partial<RecordsRequest> = {},
): Promise<RecordsRequest> {
  const entityId = `TEST-PE-${randomUUID()}`;
  entityIds.add(entityId);
  await db.insert(publicEntitiesTable).values({
    id: entityId,
    officialName: `Gmail Draft Test Entity ${randomUUID()}`,
    entityType: "School District",
    state: "OH",
    publicRecordsEmail: "records@example.gov",
  });

  const requestId = `TEST-RR-${randomUUID()}`;
  requestIds.add(requestId);
  const [request] = await db
    .insert(recordsRequestsTable)
    .values({
      id: requestId,
      publicEntityId: entityId,
      state: "OH",
      sequenceNumber: sequenceNumber++,
      shortTitle: "Vendor activity records",
      stage: "Stage 1",
      status: "Draft",
      requestText: "Please provide the requested vendor activity records.",
      recipientEmail: "records@example.gov",
      recordsStartDate: "2025-01-01",
      recordsEndDate: "2025-12-31",
      ...overrides,
    })
    .returning();
  return request;
}

async function createDraft(requestId: string, createOnly = true) {
  verifyFakeGmailInstalled();
  return fetch(`${baseUrl}/records-requests/${requestId}/gmail-draft`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ createOnly }),
  });
}

async function approveDraft(requestId: string) {
  verifyFakeGmailInstalled();
  return fetch(`${baseUrl}/records-requests/${requestId}/gmail-draft/approve`, {
    method: "POST",
  });
}

async function sendDraft(requestId: string) {
  verifyFakeGmailInstalled();
  const request = await readRequest(requestId);
  const sentCountBefore = activeFake?.sentDraftIds.length ?? 0;
  try {
    const result = await sendStageOneGmailJob(requestId);
    const saved = await readRequest(requestId);
    return new TestResponse(200, {
      action: (activeFake?.sentDraftIds.length ?? 0) === sentCountBefore
        ? "reconciled"
        : "sent",
      sentMessageId: result.sentMessageId,
      threadId: saved.gmailThreadId,
      dateSent: saved.dateSent,
    });
  } catch (error) {
    const saved = await readRequest(requestId);
    if (error instanceof StageOneGmailSendError) {
      const status = saved.status === "Draft" || error.requiresReview ? 409 : 409;
      return new TestResponse(status, {
        error: error.message.includes("uncertain")
          ? "Gmail may have sent this email. Check Gmail Sent before trying again."
          : error.message,
      });
    }
    throw error;
  }
}

class TestResponse {
  constructor(
    readonly status: number,
    private readonly payload: unknown,
  ) {}

  async json() {
    return this.payload;
  }
}

async function updateRequest(requestId: string, data: Record<string, unknown>) {
  return fetch(`${baseUrl}/records-requests/${requestId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

async function readRequest(requestId: string) {
  const [request] = await db
    .select()
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, requestId))
    .limit(1);
  assert.ok(request);
  return request;
}

after(async () => {
  Object.assign(gmailDraftOperations, originalGmailOperations);
  recordsRequestGmailDraftDependencies.read = originalGmailDraftReader;
  stageOneGmailSendDependencies.afterSendBeforePersistence =
    originalAfterSendBeforePersistence;
  stageOneGmailSendDependencies.afterSendTransactionCommit =
    originalAfterSendTransactionCommit;
  if (jobIds.size > 0) {
    await db
      .delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.processingJobId, [...jobIds]));
    await db
      .delete(processingJobsTable)
      .where(inArray(processingJobsTable.id, [...jobIds]));
  }
  if (requestIds.size > 0) {
    await db
      .delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.relatedRecordId, [...requestIds]));
    await db
      .delete(processingJobsTable)
      .where(inArray(processingJobsTable.relatedRecordId, [...requestIds]));
    await db
      .delete(recordsRequestsTable)
      .where(inArray(recordsRequestsTable.id, [...requestIds]));
  }
  if (entityIds.size > 0) {
    await db
      .delete(publicEntitiesTable)
      .where(inArray(publicEntitiesTable.id, [...entityIds]));
  }
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
});

test("creates an exact unsent Gmail draft and preserves request status", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const request = await createRequest();

  const response = await createDraft(request.id);
  assert.equal(response.status, 201);
  const result = await response.json() as {
    action: string;
    draftId: string;
  };
  assert.equal(result.action, "created");
  assert.equal(result.draftId, "fake-draft-1");
  assert.deepEqual(fake.createdInputs, [
    {
      to: "records@example.gov",
      subject: `${request.id} — Vendor activity records`,
      body: "Please provide the requested vendor activity records.",
    },
  ]);
  assert.equal(fake.updatedInputs.length, 0);
  assert.equal(fake.deletedDraftIds.length, 0);

  const saved = await readRequest(request.id);
  assert.equal(saved.gmailDraftId, "fake-draft-1");
  assert.equal(saved.gmailThreadId, "fake-thread-1");
  assert.ok(saved.gmailDraftCreatedAt);
  assert.equal(saved.status, "Draft");
  assert.equal(saved.dateSent, null);
  assert.equal(saved.nextAction, "Review Gmail draft");
});

test("updating an approved draft returns the request to Draft", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.nextThreadId = "updated-thread";
  installFakeGmail(fake);
  const createdAt = new Date("2026-09-01T12:00:00.000Z");
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "existing-draft",
    gmailThreadId: "existing-thread",
    gmailDraftCreatedAt: createdAt,
  });

  const response = await createDraft(request.id, false);
  assert.equal(response.status, 201);
  const result = await response.json() as {
    action: string;
  };
  assert.equal(result.action, "updated");
  assert.equal(fake.createdInputs.length, 0);
  assert.deepEqual(fake.updatedInputs, [
    {
      draftId: "existing-draft",
      input: {
        to: "records@example.gov",
        subject: `${request.id} — Vendor activity records`,
        body: "Please provide the requested vendor activity records.",
      },
    },
  ]);

  const saved = await readRequest(request.id);
  assert.equal(saved.gmailDraftId, "existing-draft");
  assert.equal(saved.gmailThreadId, "updated-thread");
  assert.deepEqual(saved.gmailDraftCreatedAt, createdAt);
  assert.equal(saved.status, "Draft");
  assert.equal(saved.dateSent, null);
  assert.equal(saved.nextAction, "Review Gmail draft");
});

test("approves an existing draft by updating Gmail without sending", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const request = await createRequest({
    gmailDraftId: "approval-draft",
    gmailThreadId: "approval-thread",
    gmailDraftCreatedAt: new Date("2026-09-01T12:00:00.000Z"),
  });

  const response = await approveDraft(request.id);
  assert.equal(response.status, 200);
  const result = await response.json() as {
    action: string;
    draftId: string;
  };
  assert.equal(result.action, "approved");
  assert.equal(result.draftId, "approval-draft");
  assert.deepEqual(fake.updatedInputs, [
    {
      draftId: "approval-draft",
      input: {
        to: "records@example.gov",
        subject: `${request.id} — Vendor activity records`,
        body: "Please provide the requested vendor activity records.",
      },
    },
  ]);
  assert.equal(fake.sentDraftIds.length, 0);

  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Ready to send");
  assert.equal(saved.nextAction, "Send Gmail draft");
  assert.equal(saved.dateSent, null);
});

test("changing approved email content requires approval again", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const scenarios = [
    { shortTitle: "Updated title" },
    { requestText: "Updated complete request text." },
    { recipientEmail: "updated@example.gov" },
  ];

  for (const changes of scenarios) {
    const request = await createRequest({
      status: "Ready to send",
      gmailDraftId: `approved-draft-${randomUUID()}`,
      gmailThreadId: `approved-thread-${randomUUID()}`,
      gmailDraftCreatedAt: new Date("2026-09-01T12:00:00.000Z"),
      nextAction: "Send Gmail draft",
    });
    const response = await updateRequest(request.id, changes);
    assert.equal(response.status, 200);
    const saved = await readRequest(request.id);
    assert.equal(saved.status, "Draft");
    assert.equal(saved.nextAction, "Review Gmail draft");
  }
});

test("manual status editing cannot bypass Gmail approval or sending", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const request = await createRequest({
    gmailDraftId: "protected-draft",
    gmailThreadId: "protected-thread",
    gmailDraftCreatedAt: new Date("2026-09-01T12:00:00.000Z"),
  });

  const ready = await updateRequest(request.id, { status: "Ready to send" });
  assert.equal(ready.status, 400);
  const sent = await updateRequest(request.id, { status: "Sent" });
  assert.equal(sent.status, 400);
  const dated = await updateRequest(request.id, { dateSent: "2026-09-03" });
  assert.equal(dated.status, 400);

  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Draft");
  assert.equal(saved.dateSent, null);
});

test("rejects ineligible, sent, dated-sent, and invalid-recipient requests before Gmail", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const requests = await Promise.all([
    createRequest({ stage: "Stage 2" }),
    createRequest({ status: "Sent", dateSent: "2026-09-01" }),
    createRequest({ status: "Draft", dateSent: "2026-09-01" }),
    createRequest({ recipientEmail: "not-an-email" }),
  ]);

  const responses = [];
  for (const request of requests) {
    responses.push(await createDraft(request.id));
  }
  assert.deepEqual(
    responses.map((response) => response.status),
    [400, 400, 400, 400],
  );
  assert.equal(fake.createdInputs.length, 0);
  assert.equal(fake.updatedInputs.length, 0);
  assert.equal(fake.deletedDraftIds.length, 0);
});

test("concurrent create-only calls create one draft and never update it", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.createDelayMs = 75;
  installFakeGmail(fake);
  const request = await createRequest();

  const [first, second] = await Promise.all([
    createDraft(request.id),
    createDraft(request.id),
  ]);
  assert.deepEqual(
    [first.status, second.status].sort(),
    [201, 409],
  );
  assert.equal(fake.createdInputs.length, 1);
  assert.equal(fake.updatedInputs.length, 0);

  const saved = await readRequest(request.id);
  assert.equal(saved.gmailDraftId, "fake-draft-1");
  assert.equal(saved.status, "Draft");
  assert.equal(saved.dateSent, null);
});

test("deletes a newly created Gmail draft when database persistence fails", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.nextDraftId = "invalid\0draft-id";
  installFakeGmail(fake);
  const request = await createRequest();

  const response = await createDraft(request.id);
  assert.equal(response.status, 502);
  assert.equal(fake.createdInputs.length, 1);
  assert.deepEqual(fake.deletedDraftIds, ["invalid\0draft-id"]);

  const saved = await readRequest(request.id);
  assert.equal(saved.gmailDraftId, null);
  assert.equal(saved.gmailThreadId, null);
  assert.equal(saved.gmailDraftCreatedAt, null);
  assert.equal(saved.nextAction, null);
  assert.equal(saved.status, "Draft");
  assert.equal(saved.dateSent, null);
});

test("does not persist or delete when Gmail creation itself fails", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.createError = new GmailDraftError("Fake Gmail failure", 503);
  installFakeGmail(fake);
  const request = await createRequest();

  const response = await createDraft(request.id);
  assert.equal(response.status, 502);
  assert.equal(fake.createdInputs.length, 1);
  assert.equal(fake.deletedDraftIds.length, 0);

  const saved = await readRequest(request.id);
  assert.equal(saved.gmailDraftId, null);
  assert.equal(saved.gmailThreadId, null);
  assert.equal(saved.nextAction, null);
});

test("keeps the Gmail draft when a post-commit read fails", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const request = await createRequest();
  recordsRequestGmailDraftDependencies.read = async () => {
    throw new Error("Simulated post-commit read failure");
  };

  const response = await createDraft(request.id);
  assert.equal(response.status, 502);
  assert.equal(fake.createdInputs.length, 1);
  assert.equal(fake.deletedDraftIds.length, 0);

  recordsRequestGmailDraftDependencies.read = originalGmailDraftReader;
  const saved = await readRequest(request.id);
  assert.equal(saved.gmailDraftId, "fake-draft-1");
  assert.equal(saved.gmailThreadId, "fake-thread-1");
  assert.ok(saved.gmailDraftCreatedAt);
  assert.equal(saved.status, "Draft");
  assert.equal(saved.dateSent, null);
  assert.equal(saved.nextAction, "Review Gmail draft");
});

test("controlled worker sends the approved draft exactly once", async () => {
  const fake = new FakeGmailDraftAdapter();
  const createdAt = new Date("2026-09-01T12:00:00.000Z");
  fake.nextThreadId = "refreshed-send-thread";
  fake.nextSentMessage = {
    messageId: `sent-${randomUUID()}`,
    threadId: "confirmed-send-thread",
    sentAt: new Date("2026-09-04T03:30:00.000Z"),
  };
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "exact-approved-draft",
    gmailThreadId: "approved-thread",
    gmailDraftCreatedAt: createdAt,
    nextAction: "Send Gmail draft",
  });

  const response = await sendDraft(request.id);
  assert.equal(response.status, 200);
  const result = await response.json() as {
    action: string;
    sentMessageId: string;
    threadId: string;
    dateSent: string;
  };
  assert.equal(result.action, "sent");
  assert.equal(result.sentMessageId, fake.nextSentMessage.messageId);
  assert.equal(result.threadId, "confirmed-send-thread");
  assert.equal(result.dateSent, "2026-09-03");
  assert.deepEqual(fake.sentDraftIds, ["exact-approved-draft"]);
  assert.deepEqual(fake.findSentInputs[0], {
    threadId: "approved-thread",
    input: {
      to: "records@example.gov",
      subject: `${request.id} — Vendor activity records`,
      body: "Please provide the requested vendor activity records.",
    },
  });
  assert.deepEqual(fake.updatedInputs, [
    {
      draftId: "exact-approved-draft",
      input: {
        to: "records@example.gov",
        subject: `${request.id} — Vendor activity records`,
        body: "Please provide the requested vendor activity records.",
      },
    },
  ]);

  const saved = await readRequest(request.id);
  assert.equal(saved.gmailSentMessageId, fake.nextSentMessage.messageId);
  assert.deepEqual(saved.gmailSentAt, fake.nextSentMessage.sentAt);
  assert.equal(saved.gmailThreadId, "confirmed-send-thread");
  assert.equal(saved.gmailDraftId, null);
  assert.deepEqual(saved.gmailDraftCreatedAt, createdAt);
  assert.equal(saved.dateSent, "2026-09-03");
  assert.equal(saved.status, "Sent");
  assert.equal(saved.nextAction, "Monitor for response");
});

test("shared send service enforces Stage 1 eligibility before Gmail", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const requests = await Promise.all([
    createRequest({
      stage: "Stage 2",
      status: "Ready to send",
      gmailDraftId: "stage-two-draft",
      gmailThreadId: "stage-two-thread",
    }),
    createRequest({
      status: "Draft",
      gmailDraftId: "unapproved-draft",
      gmailThreadId: "unapproved-thread",
    }),
    createRequest({
      status: "Ready to send",
      gmailDraftId: null,
      gmailThreadId: null,
    }),
    createRequest({
      status: "Ready to send",
      gmailDraftId: "dated-draft",
      gmailThreadId: "dated-thread",
      dateSent: "2026-09-01",
    }),
  ]);

  const responses = [];
  for (const request of requests) responses.push(await sendDraft(request.id));
  assert.deepEqual(
    responses.map((response) => response.status),
    [409, 409, 409, 409],
  );
  assert.equal(fake.sentDraftIds.length, 0);
});

test("worker reconciles Gmail Sent before sending", async () => {
  const fake = new FakeGmailDraftAdapter();
  const createdAt = new Date("2026-09-01T10:00:00.000Z");
  fake.sentMessage = {
    messageId: `already-sent-${randomUUID()}`,
    threadId: "existing-thread",
    sentAt: new Date("2026-09-03T14:00:00.000Z"),
  };
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "consumed-draft",
    gmailThreadId: "existing-thread",
    gmailDraftCreatedAt: createdAt,
  });

  const response = await sendDraft(request.id);
  assert.equal(response.status, 200);
  const result = await response.json() as { sentMessageId: string };
  assert.equal(result.sentMessageId, fake.sentMessage.messageId);
  assert.equal(fake.updatedInputs.length, 0);
  assert.equal(fake.sentDraftIds.length, 0);

  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Sent");
  assert.equal(saved.gmailSentMessageId, fake.sentMessage.messageId);
  assert.equal(saved.gmailDraftId, null);
  assert.deepEqual(saved.gmailDraftCreatedAt, createdAt);
});

test("simultaneous controlled workers result in one confirmed Gmail send", async () => {
  const fake = new FakeGmailDraftAdapter();
  const createdAt = new Date("2026-09-02T18:00:00.000Z");
  fake.sendDelayMs = 75;
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "concurrent-send-draft",
    gmailThreadId: "fake-thread-1",
    gmailDraftCreatedAt: createdAt,
  });

  const jobs = await Promise.all([
    enqueueJob({
      jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
      idempotencyKey: `${request.id}:worker-a`,
      relatedRecordType: "records_request",
      relatedRecordId: request.id,
    }),
    enqueueJob({
      jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
      idempotencyKey: `${request.id}:worker-b`,
      relatedRecordType: "records_request",
      relatedRecordId: request.id,
    }),
  ]);
  for (const job of jobs) jobIds.add(job.id);
  const unrelatedPendingRequest = await createRequest({
    status: "Ready to send",
    gmailDraftId: "concurrent-unrelated-pending",
  });
  const unrelatedExpiredRequest = await createRequest({
    status: "Ready to send",
    gmailDraftId: "concurrent-unrelated-expired",
  });
  const runAt = new Date("2026-09-01T00:00:00.000Z");
  const [unrelatedPendingJob, unrelatedExpiredJob] = await Promise.all([
    enqueueJob({
      jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
      idempotencyKey: `${unrelatedPendingRequest.id}:unrelated-pending`,
      relatedRecordType: "records_request",
      relatedRecordId: unrelatedPendingRequest.id,
      runAt,
    }),
    enqueueJob({
      jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
      idempotencyKey: `${unrelatedExpiredRequest.id}:unrelated-expired`,
      relatedRecordType: "records_request",
      relatedRecordId: unrelatedExpiredRequest.id,
      runAt,
    }),
  ]);
  jobIds.add(unrelatedPendingJob.id);
  jobIds.add(unrelatedExpiredJob.id);
  const claimedExpired = await claimNextJob("concurrent-unrelated-owner", {
    jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
    jobIds: [unrelatedExpiredJob.id],
    now: runAt,
    claimLengthMs: 1_000,
  });
  assert.equal(claimedExpired?.id, unrelatedExpiredJob.id);
  const unrelatedJobsBefore = await db.select().from(processingJobsTable)
    .where(inArray(processingJobsTable.id, [
      unrelatedPendingJob.id,
      unrelatedExpiredJob.id,
    ]));
  const [settingsBefore] = await db.select().from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_DEFAULTS.id));
  const isolatedSettings = {
    ...STAGE_ONE_GMAIL_SEND_DEFAULTS,
    paused: false,
    dailyLimit: 1_000_000,
    sendingDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    windowStart: "00:00",
    windowEnd: "23:59",
    minimumSpacingMinutes: 0,
  };
  const run = (workerId: string, jobId: string) =>
    runStageOneGmailWorkerOnce({
      workerId,
      jobIds: [jobId],
      testIsolation: workerTestIsolation,
      settingsOverride: isolatedSettings,
      pauseQueue: async () => {
        throw new Error("The isolated worker must not pause shared settings.");
      },
    });
  const [first, second] = await Promise.all([
    run("worker-a", jobs[0]!.id),
    run("worker-b", jobs[1]!.id),
  ]);
  assert.deepEqual(
    [first.processed, second.processed].sort(),
    [0, 1],
  );
  assert.equal(fake.sentDraftIds.length, 1);
  const savedJobs = await db.select().from(processingJobsTable)
    .where(inArray(processingJobsTable.id, jobs.map((job) => job.id)));
  assert.equal(savedJobs.filter((job) => job.status === "Completed").length, 1);
  assert.equal(savedJobs.filter((job) => job.status === "Pending").length, 1);

  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Sent");
  assert.equal(saved.gmailSentMessageId, fake.nextSentMessage.messageId);
  assert.equal(saved.gmailDraftId, null);
  assert.deepEqual(saved.gmailDraftCreatedAt, createdAt);
  const unrelatedJobsAfter = await db.select().from(processingJobsTable)
    .where(inArray(processingJobsTable.id, [
      unrelatedPendingJob.id,
      unrelatedExpiredJob.id,
    ]));
  const [settingsAfter] = await db.select().from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_DEFAULTS.id));
  assert.deepEqual(unrelatedJobsAfter, unrelatedJobsBefore);
  assert.deepEqual(settingsAfter, settingsBefore);
  assert.equal(
    (await readRequest(unrelatedPendingRequest.id)).status,
    "Ready to send",
  );
  assert.equal(
    (await readRequest(unrelatedExpiredRequest.id)).status,
    "Ready to send",
  );
});

test("uncertain Gmail results remain unresolved for review", async () => {
  const fake = new FakeGmailDraftAdapter();
  const createdAt = new Date("2026-09-02T17:00:00.000Z");
  fake.sendError = new GmailDraftError("Connection failed before send", 503);
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "error-after-send-draft",
    gmailThreadId: "fake-thread-1",
    gmailDraftCreatedAt: createdAt,
  });

  const [job] = await Promise.all([
    enqueueJob({
      jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
      idempotencyKey: `${request.id}:uncertain`,
      relatedRecordType: "records_request",
      relatedRecordId: request.id,
    }),
  ]);
  jobIds.add(job.id);
  const [settingsBefore] = await db.select().from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_DEFAULTS.id));
  const isolatedSettings = {
    ...STAGE_ONE_GMAIL_SEND_DEFAULTS,
    paused: false,
    sendingDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    windowStart: "00:00",
    windowEnd: "23:59",
    minimumSpacingMinutes: 0,
  };
  let pauseCalls = 0;

  const result = await runStageOneGmailWorkerOnce({
    workerId: "uncertain-worker",
    jobIds: [job.id],
    testIsolation: workerTestIsolation,
    settingsOverride: isolatedSettings,
    pauseQueue: async () => {
      pauseCalls += 1;
    },
  });
  assert.equal(result.processed, 1);
  assert.equal(fake.sentDraftIds.length, 1);
  assert.equal(pauseCalls, 1);

  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Ready to send");
  assert.equal(saved.gmailSentMessageId, null);
  assert.equal(saved.gmailSentAt, null);
  assert.equal(saved.dateSent, null);
  const [savedJob] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, job.id));
  assert.equal(savedJob.status, "Failed");
  assert.equal(savedJob.attemptCount, 1);
  const reviews = await db.select().from(reviewItemsTable).where(and(
    eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_SEND_JOB_TYPE),
    eq(reviewItemsTable.relatedRecordId, request.id),
  ));
  assert.equal(reviews.length, 1);
  const [pausedSettings] = await db.select().from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_DEFAULTS.id));
  assert.deepEqual(pausedSettings, settingsBefore);
  const secondRun = await runStageOneGmailWorkerOnce({
    workerId: "uncertain-worker-retry",
    jobIds: [job.id],
    testIsolation: workerTestIsolation,
    settingsOverride: { ...isolatedSettings, paused: true },
    pauseQueue: async () => {
      pauseCalls += 1;
    },
  });
  assert.equal(secondRun.processed, 0);
  const [afterRetry] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, job.id));
  assert.equal(afterRetry.attemptCount, 1);
});

test("Gmail worker test guard fails before claims or shared settings access", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "guarded-draft",
    gmailThreadId: "guarded-thread",
  });
  const job = await enqueueJob({
    jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
    idempotencyKey: `${request.id}:guarded`,
    relatedRecordType: "records_request",
    relatedRecordId: request.id,
  });
  jobIds.add(job.id);
  const [jobBefore] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, job.id));
  const [settingsBefore] = await db.select().from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_DEFAULTS.id));
  const isolatedSettings = {
    ...STAGE_ONE_GMAIL_SEND_DEFAULTS,
    paused: false,
    sendingDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    windowStart: "00:00",
    windowEnd: "23:59",
    minimumSpacingMinutes: 0,
  };

  await assert.rejects(
    () => runStageOneGmailWorkerOnce({
      workerId: "missing-isolation-worker",
    }),
    /isolation setup is required/,
  );
  Object.assign(gmailDraftOperations, originalGmailOperations);
  await assert.rejects(
    () => runStageOneGmailWorkerOnce({
      workerId: "missing-fake-worker",
      jobIds: [job.id],
      testIsolation: workerTestIsolation,
      settingsOverride: isolatedSettings,
      pauseQueue: async () => {
        throw new Error("The pause override must not run.");
      },
    }),
    /complete fake Gmail adapter/,
  );
  installFakeGmail(fake);
  await assert.rejects(
    () => runStageOneGmailWorkerOnce({
      workerId: "missing-scope-worker",
      testIsolation: workerTestIsolation,
      settingsOverride: isolatedSettings,
      pauseQueue: async () => {
        throw new Error("The pause override must not run.");
      },
    }),
    /requires explicit job IDs/,
  );
  await assert.rejects(
    () => runStageOneGmailWorkerOnce({
      workerId: "missing-settings-worker",
      jobIds: [job.id],
      testIsolation: workerTestIsolation,
    }),
    /requires settings and pause overrides/,
  );

  const [jobAfter] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, job.id));
  const [settingsAfter] = await db.select().from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_DEFAULTS.id));
  assert.deepEqual(jobAfter, jobBefore);
  assert.deepEqual(settingsAfter, settingsBefore);
  assert.equal(fake.findSentInputs.length, 0);
  assert.equal(fake.sentDraftIds.length, 0);
});

test("Gmail worker scope leaves unrelated pending and expired jobs unchanged", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.nextSentMessage = {
    messageId: `scoped-send-${randomUUID()}`,
    threadId: "scoped-send-thread",
    sentAt: new Date("2026-09-04T14:30:00.000Z"),
  };
  installFakeGmail(fake);
  const targetRequest = await createRequest({
    status: "Ready to send",
    gmailDraftId: "scoped-target-draft",
    gmailThreadId: "scoped-target-thread",
  });
  const pendingRequest = await createRequest({
    status: "Ready to send",
    gmailDraftId: "unrelated-pending-draft",
    gmailThreadId: "unrelated-pending-thread",
  });
  const expiredRequest = await createRequest({
    status: "Ready to send",
    gmailDraftId: "unrelated-expired-draft",
    gmailThreadId: "unrelated-expired-thread",
  });
  const runAt = new Date("2026-09-01T00:00:00.000Z");
  const [targetJob, pendingJob, expiredJob] = await Promise.all([
    enqueueJob({
      jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
      idempotencyKey: `${targetRequest.id}:scoped-target`,
      relatedRecordType: "records_request",
      relatedRecordId: targetRequest.id,
      runAt,
    }),
    enqueueJob({
      jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
      idempotencyKey: `${pendingRequest.id}:unrelated-pending`,
      relatedRecordType: "records_request",
      relatedRecordId: pendingRequest.id,
      runAt,
    }),
    enqueueJob({
      jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
      idempotencyKey: `${expiredRequest.id}:unrelated-expired`,
      relatedRecordType: "records_request",
      relatedRecordId: expiredRequest.id,
      runAt,
    }),
  ]);
  for (const queuedJob of [targetJob, pendingJob, expiredJob]) {
    jobIds.add(queuedJob.id);
  }
  const claimedExpired = await claimNextJob("unrelated-expired-owner", {
    jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
    jobIds: [expiredJob.id],
    now: runAt,
    claimLengthMs: 1_000,
  });
  assert.equal(claimedExpired?.id, expiredJob.id);

  const [settingsBefore] = await db.select().from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_DEFAULTS.id));
  const result = await runStageOneGmailWorkerOnce({
    workerId: "scoped-gmail-worker",
    jobIds: [targetJob.id],
    testIsolation: workerTestIsolation,
    settingsOverride: {
      ...STAGE_ONE_GMAIL_SEND_DEFAULTS,
      paused: false,
      sendingDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
      windowStart: "00:00",
      windowEnd: "23:59",
      minimumSpacingMinutes: 0,
    },
    pauseQueue: async () => {
      throw new Error("A successful scoped send must not pause the queue.");
    },
  });
  assert.equal(result.processed, 1);
  assert.deepEqual(fake.sentDraftIds, ["scoped-target-draft"]);

  const savedJobs = await db.select().from(processingJobsTable)
    .where(inArray(processingJobsTable.id, [targetJob.id, pendingJob.id, expiredJob.id]));
  assert.equal(savedJobs.find((saved) => saved.id === targetJob.id)?.status, "Completed");
  const savedPending = savedJobs.find((saved) => saved.id === pendingJob.id);
  assert.equal(savedPending?.status, "Pending");
  assert.equal(savedPending?.attemptCount, 0);
  const savedExpired = savedJobs.find((saved) => saved.id === expiredJob.id);
  assert.equal(savedExpired?.status, "Running");
  assert.equal(savedExpired?.claimedBy, "unrelated-expired-owner");
  assert.equal(savedExpired?.attemptCount, 1);

  const [settingsAfter] = await db.select().from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_DEFAULTS.id));
  assert.deepEqual(settingsAfter, settingsBefore);
  assert.equal((await readRequest(pendingRequest.id)).status, "Ready to send");
  assert.equal((await readRequest(expiredRequest.id)).status, "Ready to send");
});

test("send persistence uncertainty reconciles Gmail Sent", async () => {
  const fake = new FakeGmailDraftAdapter();
  const createdAt = new Date("2026-09-02T16:00:00.000Z");
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "post-send-persistence-draft",
    gmailThreadId: "fake-thread-1",
    gmailDraftCreatedAt: createdAt,
  });
  stageOneGmailSendDependencies.afterSendBeforePersistence = async () => {
    throw new Error("Simulated post-send persistence failure");
  };

  const response = await sendDraft(request.id);
  stageOneGmailSendDependencies.afterSendBeforePersistence =
    originalAfterSendBeforePersistence;

  assert.equal(response.status, 200);
  const result = await response.json() as { action: string };
  assert.equal(result.action, "sent");
  assert.equal(fake.sentDraftIds.length, 1);

  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Sent");
  assert.equal(saved.gmailSentMessageId, fake.nextSentMessage.messageId);
  assert.equal(saved.gmailDraftId, null);
  assert.deepEqual(saved.gmailDraftCreatedAt, createdAt);
});

test("post-commit persistence uncertainty reconciles Gmail Sent", async () => {
  const fake = new FakeGmailDraftAdapter();
  const createdAt = new Date("2026-09-02T15:00:00.000Z");
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "commit-uncertain-draft",
    gmailThreadId: "fake-thread-1",
    gmailDraftCreatedAt: createdAt,
  });
  stageOneGmailSendDependencies.afterSendTransactionCommit = async () => {
    throw new Error("Simulated lost commit acknowledgement");
  };

  const response = await sendDraft(request.id);
  stageOneGmailSendDependencies.afterSendTransactionCommit =
    originalAfterSendTransactionCommit;

  assert.equal(response.status, 200);
  const result = await response.json() as { action: string };
  assert.equal(result.action, "sent");
  assert.deepEqual(fake.sentDraftIds, ["commit-uncertain-draft"]);

  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Sent");
  assert.equal(saved.gmailSentMessageId, fake.nextSentMessage.messageId);
  assert.equal(saved.gmailDraftId, null);
  assert.deepEqual(saved.gmailDraftCreatedAt, createdAt);
});

test("pre-send Gmail uncertainty does not claim delivery", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.sendError = new GmailDraftError("Uncertain Gmail failure", 503);
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "uncertain-draft",
    gmailThreadId: "fake-thread-1",
    nextAction: "Send Gmail draft",
  });

  const response = await sendDraft(request.id);
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "Gmail may have sent this email. Check Gmail Sent before trying again.",
  });
  assert.deepEqual(fake.sentDraftIds, ["uncertain-draft"]);
  assert.equal(fake.createdInputs.length, 0);

  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Ready to send");
  assert.equal(saved.gmailDraftId, "uncertain-draft");
  assert.equal(saved.gmailSentMessageId, null);
  assert.equal(saved.dateSent, null);
});

test("missing Gmail drafts are not replaced without automatic authorization", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.updateError = new GmailDraftError("Draft not found", 404);
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "missing-draft",
    gmailThreadId: "missing-thread",
    gmailDraftCreatedAt: new Date("2026-09-01T12:00:00.000Z"),
    nextAction: "Send Gmail draft",
  });

  const response = await sendDraft(request.id);
  assert.equal(response.status, 409);
  assert.equal(fake.sentDraftIds.length, 0);
  assert.equal(fake.createdInputs.length, 0);

  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Ready to send");
  assert.equal(saved.gmailDraftId, "missing-draft");
  assert.equal(saved.gmailThreadId, "missing-thread");
  assert.equal(saved.nextAction, "Send Gmail draft");
});

test("missing Gmail threads and drafts remain unchanged without automatic authorization", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.findSentError = new GmailDraftError("Thread not found", 404);
  fake.updateError = new GmailDraftError("Draft not found", 404);
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "missing-draft-and-thread",
    gmailThreadId: "missing-thread",
    gmailDraftCreatedAt: new Date("2026-09-01T12:00:00.000Z"),
    nextAction: "Send Gmail draft",
  });

  const response = await sendDraft(request.id);
  assert.equal(response.status, 409);
  assert.equal(fake.findSentInputs.length, 1);
  assert.equal(fake.updatedInputs.length, 1);
  assert.equal(fake.sentDraftIds.length, 0);
  assert.equal(fake.createdInputs.length, 0);

  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Ready to send");
  assert.equal(saved.gmailDraftId, "missing-draft-and-thread");
  assert.equal(saved.gmailThreadId, "missing-thread");
  assert.equal(saved.nextAction, "Send Gmail draft");
});

test("authorized missing unsent draft is re-prepared once through the durable workflow", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.updateError = new GmailDraftError("Draft not found", 404);
  installFakeGmail(fake);
  const unrelated = await createRequest({ notes: "must remain unchanged" });
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "authorized-missing-draft",
    gmailThreadId: "authorized-missing-thread",
    gmailDraftCreatedAt: new Date("2026-09-01T12:00:00.000Z"),
    stageOneAutomationStartedAt: new Date("2026-09-01T11:00:00.000Z"),
    nextAction: "Send Gmail draft",
  });
  const settingsBefore = await db.select().from(stageOneGmailSendSettingsTable);

  const outcomes = await Promise.allSettled([
    sendStageOneGmailJob(request.id),
    sendStageOneGmailJob(request.id),
  ]);
  assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
  assert.equal(fake.sentDraftIds.length, 0);
  assert.equal(fake.broadFindSentInputs.length, 1);

  const preparationJobs = await db.select().from(processingJobsTable).where(and(
    eq(processingJobsTable.jobType, "stage-one.gmail.prepare"),
    eq(processingJobsTable.relatedRecordId, request.id),
  ));
  assert.equal(preparationJobs.length, 1, "concurrent recovery must queue one replacement");
  let saved = await readRequest(request.id);
  assert.equal(saved.status, "Draft");
  assert.equal(saved.gmailDraftId, null);
  assert.equal(saved.nextAction, "Prepare replacement Gmail draft");

  fake.updateError = null;
  await runStageOneGmailPreparationWorkerOnce({
    jobIds: [preparationJobs[0]!.id],
    testIsolation: workerTestIsolation,
    workerId: `TEST-RECOVERY-PREP-${randomUUID()}`,
  });
  saved = await readRequest(request.id);
  assert.equal(saved.status, "Ready to send");
  assert.equal(saved.gmailDraftId, fake.nextDraftId);
  assert.equal(fake.createdInputs.length, 1);
  assert.equal(fake.sentDraftIds.length, 0, "preparation never sends");

  const [replacementSendJob] = await db.select().from(processingJobsTable).where(and(
    eq(processingJobsTable.jobType, STAGE_ONE_GMAIL_SEND_JOB_TYPE),
    eq(processingJobsTable.relatedRecordId, request.id),
  ));
  assert.ok(replacementSendJob);
  const workerOptions = {
    jobIds: [replacementSendJob.id],
    testIsolation: workerTestIsolation,
    settingsOverride: {
      paused: false,
      dailyLimit: 1000,
      sendingDays: [],
      windowStart: "00:00",
      windowEnd: "23:59",
      minimumSpacingMinutes: 0,
    },
    pauseQueue: async () => {},
  };
  await runStageOneGmailWorkerOnce(workerOptions);
  await runStageOneGmailWorkerOnce(workerOptions);
  assert.equal(fake.createdInputs.length, 1, "repeated processing does not duplicate drafts");
  assert.equal(fake.sentDraftIds.length, 1, "replacement send job is idempotent");
  assert.equal((await readRequest(request.id)).status, "Sent");
  assert.deepEqual(await db.select().from(stageOneGmailSendSettingsTable), settingsBefore);
  assert.equal((await readRequest(unrelated.id)).notes, "must remain unchanged");
});

test("missing-draft recovery preserves an active preparation lease", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.updateError = new GmailDraftError("Draft not found", 404);
  installFakeGmail(fake);
  const preparingAt = new Date();
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "leased-missing-draft",
    gmailThreadId: "leased-missing-thread",
    stageOneAutomationStartedAt: new Date(),
    stageOneAutomationPreparingAt: preparingAt,
    stageOneAutomationPreparationOwner: "ACTIVE-PREPARATION-OWNER",
  });

  await assert.rejects(
    sendStageOneGmailJob(request.id),
    (error: unknown) =>
      error instanceof StageOneGmailSendError && error.requiresReview,
  );
  const saved = await readRequest(request.id);
  assert.equal(saved.gmailDraftId, "leased-missing-draft");
  assert.deepEqual(saved.stageOneAutomationPreparingAt, preparingAt);
  assert.equal(saved.stageOneAutomationPreparationOwner, "ACTIVE-PREPARATION-OWNER");
  assert.equal(fake.updatedInputs.length, 0);
  assert.equal(fake.broadFindSentInputs.length, 0);
  assert.equal((await db.select().from(processingJobsTable).where(and(
    eq(processingJobsTable.jobType, "stage-one.gmail.prepare"),
    eq(processingJobsTable.relatedRecordId, request.id),
  ))).length, 0);
});

test("worker completes the obsolete send only after queuing its unique replacement preparation", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.updateError = new GmailDraftError("Draft not found", 404);
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "worker-missing-draft",
    gmailThreadId: "worker-missing-thread",
    stageOneAutomationStartedAt: new Date(),
  });
  const obsoleteSend = await enqueueJob({
    jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
    idempotencyKey: `TEST-MISSING-WORKER-${randomUUID()}`,
    relatedRecordType: "records_request",
    relatedRecordId: request.id,
  });
  jobIds.add(obsoleteSend.id);
  await runStageOneGmailWorkerOnce({
    jobIds: [obsoleteSend.id],
    testIsolation: workerTestIsolation,
    settingsOverride: {
      paused: false,
      dailyLimit: 1000,
      sendingDays: [],
      windowStart: "00:00",
      windowEnd: "23:59",
      minimumSpacingMinutes: 0,
    },
    pauseQueue: async () => {},
  });
  const [completed] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, obsoleteSend.id));
  assert.equal(completed?.status, "Completed");
  const replacements = await db.select().from(processingJobsTable).where(and(
    eq(processingJobsTable.jobType, "stage-one.gmail.prepare"),
    eq(processingJobsTable.relatedRecordId, request.id),
  ));
  assert.equal(replacements.length, 1);
  assert.equal(
    replacements[0]?.idempotencyKey,
    `${request.id}:missing-draft:worker-missing-draft`,
  );
  assert.equal(replacements[0]?.status, "Pending");
  assert.equal(fake.sentDraftIds.length, 0);
});

test("attention-marked automatic request cannot enqueue missing-draft recovery", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.updateError = new GmailDraftError("Draft not found", 404);
  installFakeGmail(fake);
  const attentionAt = new Date("2026-09-02T12:00:00.000Z");
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "attention-missing-draft",
    gmailThreadId: "attention-missing-thread",
    stageOneAutomationStartedAt: new Date(),
    stageOneAutomationAttentionAt: attentionAt,
    nextAction: "Review automatic Gmail draft outcome",
  });

  await assert.rejects(
    sendStageOneGmailJob(request.id),
    (error: unknown) =>
      error instanceof StageOneGmailSendError && error.requiresReview,
  );
  const saved = await readRequest(request.id);
  assert.deepEqual(saved.stageOneAutomationAttentionAt, attentionAt);
  assert.equal(saved.gmailDraftId, "attention-missing-draft");
  assert.equal(saved.nextAction, "Review automatic Gmail draft outcome");
  assert.equal(fake.updatedInputs.length, 0);
  assert.equal((await db.select().from(processingJobsTable).where(and(
    eq(processingJobsTable.jobType, "stage-one.gmail.prepare"),
    eq(processingJobsTable.relatedRecordId, request.id),
  ))).length, 0);
});

test("broad sent reconciliation records confirmed delivery without resend", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.updateError = new GmailDraftError("Draft not found", 404);
  fake.broadSentMessage = {
    messageId: `BROAD-SENT-${randomUUID()}`,
    threadId: `BROAD-THREAD-${randomUUID()}`,
    sentAt: new Date("2026-09-04T15:00:00.000Z"),
  };
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "sent-missing-draft",
    gmailThreadId: "sent-old-thread",
    stageOneAutomationStartedAt: new Date(),
  });

  await sendStageOneGmailJob(request.id);
  const saved = await readRequest(request.id);
  assert.equal(saved.status, "Sent");
  assert.equal(saved.gmailSentMessageId, fake.broadSentMessage.messageId);
  assert.equal(saved.gmailThreadId, fake.broadSentMessage.threadId);
  assert.equal(fake.sentDraftIds.length, 0);
  const recoveryJobs = await db.select().from(processingJobsTable).where(and(
    eq(processingJobsTable.jobType, "stage-one.gmail.prepare"),
    eq(processingJobsTable.relatedRecordId, request.id),
  ));
  assert.equal(recoveryJobs.length, 0);
});

test("plausible extra-recipient Sent evidence goes to review and pauses without sending", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.updateError = new GmailDraftError("Draft not found", 404);
  fake.broadUncertainReason =
    "A plausible sent message has the expected recipient and subject plus additional recipients.";
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "uncertain-missing-draft",
    gmailThreadId: "uncertain-missing-thread",
    stageOneAutomationStartedAt: new Date(),
  });
  const job = await enqueueJob({
    jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
    idempotencyKey: `TEST-MISSING-UNCERTAIN-${randomUUID()}`,
    relatedRecordType: "records_request",
    relatedRecordId: request.id,
  });
  jobIds.add(job.id);
  let pauses = 0;
  await runStageOneGmailWorkerOnce({
    jobIds: [job.id],
    testIsolation: workerTestIsolation,
    settingsOverride: {
      paused: false,
      dailyLimit: 1000,
      sendingDays: [],
      windowStart: "00:00",
      windowEnd: "23:59",
      minimumSpacingMinutes: 0,
    },
    pauseQueue: async () => { pauses += 1; },
  });
  assert.equal(pauses, 1);
  assert.equal(fake.sentDraftIds.length, 0);
  const reviews = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.processingJobId, job.id));
  assert.equal(reviews.length, 1);
  assert.equal((await readRequest(request.id)).gmailDraftId, "uncertain-missing-draft");
});

test("missing-draft automatic recovery is capped", async () => {
  const fake = new FakeGmailDraftAdapter();
  fake.updateError = new GmailDraftError("Draft not found", 404);
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "capped-missing-draft",
    gmailThreadId: "capped-missing-thread",
    stageOneAutomationStartedAt: new Date(),
  });
  for (let index = 0; index < MAX_MISSING_DRAFT_RECOVERIES; index += 1) {
    await enqueueJob({
      jobType: "stage-one.gmail.prepare",
      idempotencyKey: `${request.id}:prior-recovery:${index}`,
      relatedRecordType: "records_request",
      relatedRecordId: request.id,
      payload: { requestId: request.id, recoveryReason: "missing-draft" },
    });
  }
  await assert.rejects(
    sendStageOneGmailJob(request.id),
    (error: unknown) =>
      error instanceof StageOneGmailSendError &&
      error.requiresReview &&
      error.message.includes("after 3 automatic recoveries"),
  );
  assert.equal(fake.sentDraftIds.length, 0);
  assert.equal((await readRequest(request.id)).gmailDraftId, "capped-missing-draft");
});

test("existing sent evidence blocks edits and re-sends", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const sentAt = new Date("2026-09-03T14:30:00.000Z");
  const request = await createRequest({
    status: "Sent",
    gmailSentMessageId: `sent-lock-${randomUUID()}`,
    gmailSentAt: sentAt,
    gmailThreadId: "sent-lock-thread",
    dateSent: "2026-09-03",
  });

  const protectedChanges = [
    { status: "Draft" },
    { status: "Ready to send" },
    { dateSent: null },
    { dateSent: "2026-09-04" },
    { stage: "Stage 2" },
    { recipientEmail: "different@example.gov" },
    { shortTitle: "Changed title" },
    { requestText: "Changed request text" },
    { recordsStartDate: "2024-01-01" },
    { recordsEndDate: "2026-01-01" },
  ];
  for (const change of protectedChanges) {
    const response = await updateRequest(request.id, change);
    assert.equal(response.status, 409);
  }

  const allowed = await updateRequest(request.id, {
    notes: "Sent request note",
    followUpDate: "2026-09-10",
    nextAction: "Await response",
    externalCaseNumber: "CASE-123",
    portalUrl: "https://records.example.gov/case/123",
  });
  assert.equal(allowed.status, 200);

  const resend = await sendDraft(request.id);
  assert.equal(resend.status, 409);
  assert.equal(fake.sentDraftIds.length, 0);
  assert.equal(fake.updatedInputs.length, 0);

  const create = await createDraft(request.id, false);
  const approve = await approveDraft(request.id);
  assert.equal(create.status, 400);
  assert.equal(approve.status, 409);
  assert.equal(fake.createdInputs.length, 0);
});

test("incomplete sent evidence is fail-closed", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const request = await createRequest({
    status: "Ready to send",
    gmailDraftId: "inconsistent-sent-draft",
    gmailThreadId: "inconsistent-sent-thread",
    gmailSentMessageId: `incomplete-${randomUUID()}`,
    gmailSentAt: null,
    dateSent: null,
  });

  const update = await createDraft(request.id, false);
  const approve = await approveDraft(request.id);
  const send = await sendDraft(request.id);
  assert.equal(update.status, 400);
  assert.equal(approve.status, 409);
  assert.equal(send.status, 409);
  assert.equal(fake.createdInputs.length, 0);
  assert.equal(fake.updatedInputs.length, 0);
  assert.equal(fake.sentDraftIds.length, 0);
  assert.equal(fake.findSentInputs.length, 0);
});

test("contradictory sent evidence is fail-closed", async () => {
  const fake = new FakeGmailDraftAdapter();
  installFakeGmail(fake);
  const sentAt = new Date("2026-09-03T23:30:00.000Z");
  const contradictoryRequests = [
    await createRequest({
      status: "Sent",
      gmailSentMessageId: `date-mismatch-${randomUUID()}`,
      gmailSentAt: sentAt,
      gmailThreadId: "date-mismatch-thread",
      dateSent: "2026-09-02",
    }),
    await createRequest({
      status: "Sent",
      gmailDraftId: "stale-draft-after-send",
      gmailDraftCreatedAt: new Date("2026-09-03T20:00:00.000Z"),
      gmailSentMessageId: `stale-draft-${randomUUID()}`,
      gmailSentAt: sentAt,
      gmailThreadId: "stale-draft-thread",
      dateSent: "2026-09-03",
    }),
  ];

  for (const request of contradictoryRequests) {
    const response = await sendDraft(request.id);
    assert.equal(response.status, 409);
  }

  assert.equal(fake.findSentInputs.length, 0);
  assert.equal(fake.updatedInputs.length, 0);
  assert.equal(fake.sentDraftIds.length, 0);
});