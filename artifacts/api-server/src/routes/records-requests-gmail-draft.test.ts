import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import test, { after } from "node:test";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  publicEntitiesTable,
  recordsRequestsTable,
  type RecordsRequest,
} from "@workspace/db";
import app from "../app";
import {
  GmailDraftError,
  gmailDraftOperations,
  type GmailDraftOperations,
} from "../lib/gmailDrafts";
import { recordsRequestGmailDraftDependencies } from "./records-requests";

type DraftInput = Parameters<GmailDraftOperations["create"]>[0];

class FakeGmailDraftAdapter implements GmailDraftOperations {
  readonly createdInputs: DraftInput[] = [];
  readonly updatedInputs: Array<{ draftId: string; input: DraftInput }> = [];
  readonly deletedDraftIds: string[] = [];
  nextDraftId = "fake-draft-1";
  nextThreadId = "fake-thread-1";
  createDelayMs = 0;
  createError: Error | null = null;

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
    return {
      draftId,
      threadId: this.nextThreadId,
    };
  };

  delete = async (draftId: string) => {
    this.deletedDraftIds.push(draftId);
  };
}

const originalGmailOperations = { ...gmailDraftOperations };
const originalGmailDraftReader = recordsRequestGmailDraftDependencies.read;
const entityIds = new Set<string>();
const server = app.listen(0);
const address = server.address() as AddressInfo;
const baseUrl = `http://127.0.0.1:${address.port}/api`;
let sequenceNumber = 1_500_000_000;

function installFakeGmail(fake: GmailDraftOperations) {
  gmailDraftOperations.create = fake.create;
  gmailDraftOperations.update = fake.update;
  gmailDraftOperations.delete = fake.delete;
}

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
  return fetch(`${baseUrl}/records-requests/${requestId}/gmail-draft`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ createOnly }),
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
  if (entityIds.size > 0) {
    await db
      .delete(recordsRequestsTable)
      .where(inArray(recordsRequestsTable.publicEntityId, [...entityIds]));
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

test("allows Ready to send and updates an existing draft without creating another", async () => {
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
  assert.equal(saved.status, "Ready to send");
  assert.equal(saved.dateSent, null);
  assert.equal(saved.nextAction, "Review Gmail draft");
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