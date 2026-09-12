import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  reviewItemsTable,
  stageOneGmailSendSettingsTable,
} from "@workspace/db";
import type {
  Stage1RecordsRequestBatchPreview,
  AutomaticStage1RecordsRequestBatchResult,
} from "@workspace/api-zod";
import { PreviewStage1RecordsRequestBatchBody } from "@workspace/api-zod";
import app from "../app";
import {
  buildStage1RequestText,
  AutomaticDraftCrashSimulationError,
  automaticStageOneDependencies,
  stageOneRequestConflictMessage,
  validateStage1BatchInput,
} from "../lib/stage-one-records-requests";
import { GmailDraftError, gmailDraftOperations } from "../lib/gmailDrafts";
import { stageOneGmailReplyScanDependencies } from "../lib/stage-one-gmail-reply-scan";
import { STAGE_ONE_GMAIL_SEND_DEFAULTS } from "../lib/stage-one-gmail-send";
import {
  runDefaultStageOneBackgroundPass,
  runStageOneGmailPreparationWorkerOnce,
  runStageOneGmailWorkerOnce,
} from "../worker";

const entityIds = new Set<string>();
const server = app.listen(0);
const address = server.address() as AddressInfo;
const baseUrl = `http://127.0.0.1:${address.port}/api`;
const originalGmailOperations = { ...gmailDraftOperations };
const originalReplyScanDependencies = { ...stageOneGmailReplyScanDependencies };
let draftNumber = 0;
let fakeSendCount = 0;
let fakeIndexBuildCount = 0;
let observedCommittedAutomationRequest = false;
const fakeThreadsByDraft = new Map<string, string>();

before(() => {
  Object.assign(stageOneGmailReplyScanDependencies, {
    getConnectedAddress: async () => "isolated-test@example.invalid",
    readStrongCandidates: async () => [],
    readFallbackCandidates: async () => [],
  });
  gmailDraftOperations.create = async (input) => {
    const requestId = input.subject.split(" — ")[0];
    const [request] = await db
      .select({ startedAt: recordsRequestsTable.stageOneAutomationStartedAt })
      .from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, requestId));
    observedCommittedAutomationRequest ||= Boolean(request?.startedAt);
    draftNumber += 1;
    const draftId = `TEST-DRAFT-${draftNumber}`;
    const threadId = `TEST-THREAD-${draftNumber}`;
    fakeThreadsByDraft.set(draftId, threadId);
    return { draftId, threadId };
  };
  gmailDraftOperations.update = async (draftId) => ({
    draftId,
    threadId: fakeThreadsByDraft.get(draftId) ?? `TEST-THREAD-${draftId}`,
  });
  gmailDraftOperations.delete = async () => {};
  gmailDraftOperations.findDraftByCorrelation = async () => [];
  gmailDraftOperations.buildCorrelationIndex = async () => {
    fakeIndexBuildCount += 1;
    const matches = new Map<string, Array<{ draftId: string; threadId: string }>>();
    const key = (input: { to: string; subject: string }) =>
      `${input.to.toLowerCase()}\0${input.subject}`;
    return {
      find: (input) => [...(matches.get(key(input)) ?? [])],
      add: (input, draft) => {
        matches.set(key(input), [...(matches.get(key(input)) ?? []), draft]);
      },
    };
  };
  gmailDraftOperations.findSent = async () => null;
  gmailDraftOperations.findSentByCorrelation = async () => ({ kind: "absent" });
  gmailDraftOperations.send = async (draftId) => {
    fakeSendCount += 1;
    return {
      messageId: `TEST-SENT-${draftId}`,
      threadId: fakeThreadsByDraft.get(draftId) ?? `TEST-THREAD-${draftId}`,
      sentAt: new Date(),
    };
  };
});

async function api(
  path: string,
  body: unknown,
  method: "POST" | "PATCH" = "POST",
) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function individualRequestInput(
  publicEntityId: string,
  recordsStartDate: string,
  recordsEndDate: string,
) {
  return {
    publicEntityId,
    shortTitle: "Test vendor request",
    stage: "Stage 1",
    status: "Draft",
    requestText: "Test request text",
    recipientEmail: "records@example.gov",
    portalUrl: null,
    recordsStartDate,
    recordsEndDate,
    dateSent: null,
    externalCaseNumber: null,
    nextAction: null,
    followUpDate: null,
    notes: null,
  };
}

async function createEntity({
  state = "OH",
  email = "records@example.gov",
  portalUrl = null,
}: {
  state?: string;
  email?: string | null;
  portalUrl?: string | null;
} = {}) {
  const id = `TEST-PE-${randomUUID()}`;
  entityIds.add(id);
  const [entity] = await db
    .insert(publicEntitiesTable)
    .values({
      id,
      officialName: `Test School District ${randomUUID()}`,
      entityType: "School District",
      state,
      publicRecordsEmail: email,
      publicRecordsPortalUrl: portalUrl,
    })
    .returning();
  return entity;
}

after(async () => {
  if (entityIds.size > 0) {
    const requests = await db
      .select({ id: recordsRequestsTable.id })
      .from(recordsRequestsTable)
      .where(inArray(recordsRequestsTable.publicEntityId, [...entityIds]));
    if (requests.length > 0) {
      await db
        .delete(processingJobsTable)
        .where(
          inArray(
            processingJobsTable.relatedRecordId,
            requests.map((request) => request.id),
          ),
        );
      await db
        .delete(reviewItemsTable)
        .where(
          inArray(
            reviewItemsTable.relatedRecordId,
            requests.map((request) => request.id),
          ),
        );
    }
    await db
      .delete(recordsRequestsTable)
      .where(
        inArray(recordsRequestsTable.publicEntityId, [...entityIds]),
      );
    await db
      .delete(publicEntitiesTable)
      .where(inArray(publicEntitiesTable.id, [...entityIds]));
  }
  Object.assign(gmailDraftOperations, originalGmailOperations);
  Object.assign(stageOneGmailReplyScanDependencies, originalReplyScanDependencies);
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
});

test("Stage 1 request text uses the fixed Ohio template and readable dates", () => {
  assert.equal(
    buildStage1RequestText(
      "Franklin Test School District",
      "2025-01-01",
      "2025-03-31",
    ),
    `Hello,

Pursuant to Ohio Revised Code §149.43, please provide an electronic copy of an existing report, list, index, or database export that identifies all vendors or payees with financial activity involving Franklin Test School District from January 1, 2025 through March 31, 2025.

The record(s) must include:

1. Vendor/payee name
2. Vendor/payee ID, number, or code

If available, please provide the record in CSV or Excel format.

If this request cannot be fulfilled as stated, pursuant to Ohio Revised Code §149.43(B)(2), please explain how the relevant records are kept so that I may revise the request accordingly.

Thank you for your time.`,
  );
});

test("batch validation allows 545 IDs and rejects more than 1,000", () => {
  const dates = {
    recordsStartDate: "2025-01-01",
    recordsEndDate: "2025-12-31",
  };
  const allowed = {
    publicEntityIds: Array.from({ length: 545 }, (_, index) => `PE-${index}`),
    ...dates,
  };
  assert.equal(
    PreviewStage1RecordsRequestBatchBody.safeParse(allowed).success,
    true,
  );
  assert.doesNotThrow(() => validateStage1BatchInput(allowed));

  const tooLarge = {
    publicEntityIds: Array.from(
      { length: 1001 },
      (_, index) => `PE-${index}`,
    ),
    ...dates,
  };
  assert.equal(
    PreviewStage1RecordsRequestBatchBody.safeParse(tooLarge).success,
    false,
  );
  assert.throws(
    () => validateStage1BatchInput(tooLarge),
    /more than 1,000 public entities/,
  );
});

test("invalid batch input and missing confirmation return separate errors", async () => {
  const dates = {
    recordsStartDate: "2025-01-01",
    recordsEndDate: "2025-12-31",
  };
  const missingConfirmation = await api("/records-requests/stage-1-batch", {
    publicEntityIds: ["PE-NOT-LOADED"],
    ...dates,
  });
  assert.equal(missingConfirmation.status, 400);
  assert.deepEqual(await missingConfirmation.json(), {
    error: "Valid confirmation is required.",
  });

  const invalidInput = await api("/records-requests/stage-1-batch", {
    publicEntityIds: [],
    ...dates,
    confirmed: true,
  });
  assert.equal(invalidInput.status, 400);
  const invalidError = (await invalidInput.json()) as { error: string };
  assert.match(invalidError.error, /publicEntityIds/);
  assert.notEqual(invalidError.error, "Valid confirmation is required.");
});

test("individual creation returns 409 for a duplicate Stage 1 entity and date range", async () => {
  const entity = await createEntity();
  const input = individualRequestInput(
    entity.id,
    "2025-01-01",
    "2025-12-31",
  );
  const first = await api("/records-requests", input);
  assert.equal(first.status, 201);

  const duplicate = await api("/records-requests", {
    ...input,
    shortTitle: "Duplicate should not be created",
  });
  assert.equal(duplicate.status, 409);
  assert.deepEqual(await duplicate.json(), {
    error: stageOneRequestConflictMessage,
  });

  const requests = await db
    .select({ shortTitle: recordsRequestsTable.shortTitle })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.publicEntityId, entity.id));
  assert.deepEqual(requests, [{ shortTitle: input.shortTitle }]);
});

test("individual editing returns 409 and leaves the existing request unchanged", async () => {
  const entity = await createEntity();
  const firstInput = individualRequestInput(
    entity.id,
    "2024-01-01",
    "2024-12-31",
  );
  const secondInput = individualRequestInput(
    entity.id,
    "2025-01-01",
    "2025-12-31",
  );
  const first = await api("/records-requests", firstInput);
  assert.equal(first.status, 201);
  const second = await api("/records-requests", {
    ...secondInput,
    shortTitle: "Request that remains unchanged",
  });
  assert.equal(second.status, 201);
  const secondRequest = (await second.json()) as { id: string };

  const conflict = await api(
    `/records-requests/${secondRequest.id}`,
    {
      recordsStartDate: firstInput.recordsStartDate,
      recordsEndDate: firstInput.recordsEndDate,
    },
    "PATCH",
  );
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), {
    error: stageOneRequestConflictMessage,
  });

  const [unchanged] = await db
    .select({
      shortTitle: recordsRequestsTable.shortTitle,
      recordsStartDate: recordsRequestsTable.recordsStartDate,
      recordsEndDate: recordsRequestsTable.recordsEndDate,
    })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, secondRequest.id));
  assert.deepEqual(unchanged, {
    shortTitle: "Request that remains unchanged",
    recordsStartDate: secondInput.recordsStartDate,
    recordsEndDate: secondInput.recordsEndDate,
  });
});

test("recurring full worker prepares and sends confirmed isolated records with fake Gmail", async () => {
  const emailOnly = await createEntity();
  const bothChannels = await createEntity({
    email: "finance@example.gov",
    portalUrl: "https://records.example.gov/portal",
  });
  const input = {
    publicEntityIds: [emailOnly.id, bothChannels.id],
    recordsStartDate: "2024-07-01",
    recordsEndDate: "2025-06-30",
  };

  const previewResponse = await api(
    "/records-requests/stage-1-batch/preview",
    input,
  );
  assert.equal(previewResponse.status, 200);
  const preview =
    (await previewResponse.json()) as Stage1RecordsRequestBatchPreview;
  assert.equal(preview.selectedCount, 2);
  assert.equal(preview.readyCount, 2);
  assert.equal(preview.skippedCount, 0);
  assert.deepEqual(
    preview.entities.map((entity) => entity.status),
    ["ready", "ready"],
  );

  const beforeCreate = await db
    .select({ id: recordsRequestsTable.id })
    .from(recordsRequestsTable)
    .where(inArray(recordsRequestsTable.publicEntityId, input.publicEntityIds));
  assert.equal(beforeCreate.length, 0);
  // This test checks preservation of established settings. A fresh isolated
  // database has no singleton until bootstrap; initialize safe defaults here
  // rather than accidentally relying on a previously executed test suite.
  await db.insert(stageOneGmailSendSettingsTable)
    .values({ id: STAGE_ONE_GMAIL_SEND_DEFAULTS.id })
    .onConflictDoNothing();
  const [engineSettingsBefore] = await db.select()
    .from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_DEFAULTS.id));

  const createResponse = await api("/records-requests/stage-1-automatic", {
    ...input,
    confirmed: true,
  });
  assert.equal(createResponse.status, 201);
  const result =
    (await createResponse.json()) as AutomaticStage1RecordsRequestBatchResult;
  assert.equal(result.createdCount, 2);
  assert.equal(observedCommittedAutomationRequest, false);
  assert.equal(result.skippedCount, 0);
  assert.equal(result.createdRequestIds.length, 2);
  assert.equal(new Set(result.createdRequestIds).size, 2);
  for (const id of result.createdRequestIds) {
    assert.match(id, /^OH-PRR-\d{6}$/);
  }

  let created = await db
    .select()
    .from(recordsRequestsTable)
    .where(inArray(recordsRequestsTable.publicEntityId, input.publicEntityIds));
  assert.equal(created.length, 2);
  for (const request of created) {
    assert.equal(request.state, "OH");
    assert.equal(request.shortTitle, "Vendor/payee list");
    assert.equal(request.stage, "Stage 1");
    assert.equal(request.status, "Draft");
    assert.equal(request.recordsStartDate, input.recordsStartDate);
    assert.equal(request.recordsEndDate, input.recordsEndDate);
    assert.equal(request.dateSent, null);
    assert.equal(request.nextAction, "Prepare automatic Gmail draft");
    assert.equal(request.followUpDate, null);
    assert.equal(request.gmailDraftId, null);
  }
  assert.equal(
    created.find((request) => request.publicEntityId === bothChannels.id)
      ?.portalUrl,
    bothChannels.publicRecordsPortalUrl,
  );

  const jobs = await db
    .select()
    .from(processingJobsTable)
    .where(
      inArray(
        processingJobsTable.relatedRecordId,
        result.createdRequestIds,
      ),
    );
  assert.equal(jobs.length, 2);
  assert.ok(jobs.every((job) => job.jobType === "stage-one.gmail.prepare"));
  assert.ok(result.items.every((item) => item.status === "scheduled"));
  const indexBuildsBeforePreparation = fakeIndexBuildCount;
  const sendCountBefore = fakeSendCount;
  const isolatedSettings = {
    paused: false,
    dailyLimit: 1000,
    sendingDays: [
      "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
    ],
    windowStart: "00:00",
    windowEnd: "23:59",
    minimumSpacingMinutes: 0,
  };
  const fullPass = await runDefaultStageOneBackgroundPass({
    testRequestIds: result.createdRequestIds,
    testIsolation: { verifyExternalServicesIsolated: () => {} },
    settingsOverride: isolatedSettings,
    pauseQueue: async () => {},
  });
  assert.equal(fullPass.processed, 4);
  assert.equal(fakeIndexBuildCount - indexBuildsBeforePreparation, 1);
  assert.equal(observedCommittedAutomationRequest, true);
  assert.equal(fakeSendCount - sendCountBefore, 1);
  created = await db.select().from(recordsRequestsTable)
    .where(inArray(recordsRequestsTable.publicEntityId, input.publicEntityIds));
  assert.equal(created.filter((request) => request.status === "Sent").length, 1);
  assert.equal(
    created.filter((request) => request.status === "Ready to send").length,
    1,
  );
  const sendJobs = await db.select().from(processingJobsTable).where(
    inArray(processingJobsTable.relatedRecordId, result.createdRequestIds),
  );
  const [engineSettingsAfter] = await db.select()
    .from(stageOneGmailSendSettingsTable)
    .where(eq(stageOneGmailSendSettingsTable.id, STAGE_ONE_GMAIL_SEND_DEFAULTS.id));
  assert.equal(result.queuePaused, engineSettingsBefore?.paused ?? true);
  assert.deepEqual(engineSettingsAfter, engineSettingsBefore);
  const pausedPass = await runStageOneGmailWorkerOnce({
    jobIds: sendJobs.map((job) => job.id),
    testIsolation: { verifyExternalServicesIsolated: () => {} },
    settingsOverride: {
      paused: true,
      dailyLimit: 1000,
      sendingDays: [
        "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
      ],
      windowStart: "00:00",
      windowEnd: "23:59",
      minimumSpacingMinutes: 0,
    },
    pauseQueue: async () => {},
  });
  assert.equal(pausedPass.processed, 0);
  assert.equal(fakeSendCount - sendCountBefore, 1);
  for (const job of sendJobs.filter((job) => job.jobType !== "stage-one.gmail.prepare")) {
    await runStageOneGmailWorkerOnce({
      jobIds: [job.id],
      testIsolation: {
        verifyExternalServicesIsolated: () => {
          assert.notEqual(gmailDraftOperations.send, originalGmailOperations.send);
        },
      },
      settingsOverride: {
        paused: false,
        dailyLimit: 1000,
        sendingDays: [
          "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
        ],
        windowStart: "00:00",
        windowEnd: "23:59",
        minimumSpacingMinutes: 0,
      },
      pauseQueue: async () => {},
    });
    await runStageOneGmailWorkerOnce({
      jobIds: [job.id],
      testIsolation: { verifyExternalServicesIsolated: () => {} },
      settingsOverride: {
        paused: false,
        dailyLimit: 1000,
        sendingDays: [
          "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
        ],
        windowStart: "00:00",
        windowEnd: "23:59",
        minimumSpacingMinutes: 0,
      },
      pauseQueue: async () => {},
    });
  }
  assert.equal(fakeSendCount - sendCountBefore, 2);

  const secondResponse = await api("/records-requests/stage-1-automatic", {
    ...input,
    confirmed: true,
  });
  assert.equal(secondResponse.status, 201);
  const second =
    (await secondResponse.json()) as AutomaticStage1RecordsRequestBatchResult;
  assert.equal(second.createdCount, 0);
  assert.equal(second.skippedCount, 2);
  assert.equal(second.createdRequestIds.length, 0);
});

test("an ineligible selected entity is blocked while an eligible item continues", async () => {
  const valid = await createEntity();
  const portalOnly = await createEntity({
    email: null,
    portalUrl: "https://records.example.gov/manual",
  });
  const response = await api("/records-requests/stage-1-automatic", {
    publicEntityIds: [valid.id, portalOnly.id],
    recordsStartDate: "2025-01-01",
    recordsEndDate: "2025-12-31",
    confirmed: true,
  });
  assert.equal(response.status, 201);
  const result = (await response.json()) as AutomaticStage1RecordsRequestBatchResult;
  assert.equal(result.queuedCount, 1);
  assert.equal(result.blockedCount, 1);
  assert.equal(
    result.items.find((item) => item.publicEntityId === portalOnly.id)?.status,
    "blocked",
  );

  const requests = await db
    .select({ id: recordsRequestsTable.id })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.publicEntityId, valid.id));
  assert.equal(requests.length, 1);
});

test("an unexpired preparation lease defers without consuming attempts and resumes normally", async () => {
  const entity = await createEntity();
  const originalLeaseTtl = automaticStageOneDependencies.preparationLeaseTtlMs;
  automaticStageOneDependencies.preparationLeaseTtlMs = 500;
  try {
    const response = await api("/records-requests/stage-1-automatic", {
      publicEntityIds: [entity.id],
      recordsStartDate: "2026-01-01",
      recordsEndDate: "2026-12-31",
      confirmed: true,
    });
    const result = await response.json() as AutomaticStage1RecordsRequestBatchResult;
    const requestId = result.items[0]?.requestId;
    assert.ok(requestId);
    const [job] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.relatedRecordId, requestId!));
    await db.update(recordsRequestsTable).set({
      stageOneAutomationPreparingAt: new Date(),
      stageOneAutomationPreparationOwner: "interrupted-worker",
    }).where(eq(recordsRequestsTable.id, requestId!));

    await runStageOneGmailPreparationWorkerOnce({
      jobIds: [job!.id],
      testIsolation: { verifyExternalServicesIsolated: () => {} },
    });
    const [deferred] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, job!.id));
    assert.equal(deferred?.status, "Pending");
    assert.equal(deferred?.attemptCount, 0);

    await new Promise((resolve) => setTimeout(resolve, 550));
    const resumed = await runStageOneGmailPreparationWorkerOnce({
      jobIds: [job!.id],
      testIsolation: { verifyExternalServicesIsolated: () => {} },
    });
    assert.equal(resumed.processed, 1);
    const [request] = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, requestId!));
    assert.match(request?.gmailDraftId ?? "", /^TEST-DRAFT-/);
    const jobs = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.relatedRecordId, requestId!));
    assert.equal(jobs.filter((item) => item.jobType === "stage-one.gmail.prepare").length, 1);
    assert.equal(jobs.filter((item) => item.jobType === "stage-one.gmail.send").length, 1);
  } finally {
    automaticStageOneDependencies.preparationLeaseTtlMs = originalLeaseTtl;
  }
});

test("an expired preparation claim is recovered safely after a delayed Gmail operation", async () => {
  const entity = await createEntity();
  const originalCreate = gmailDraftOperations.create;
  gmailDraftOperations.create = async (input) => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    return originalCreate(input);
  };
  try {
    const response = await api("/records-requests/stage-1-automatic", {
      publicEntityIds: [entity.id],
      recordsStartDate: "2027-01-01",
      recordsEndDate: "2027-12-31",
      confirmed: true,
    });
    const result = await response.json() as AutomaticStage1RecordsRequestBatchResult;
    const requestId = result.items[0]?.requestId;
    const [job] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.relatedRecordId, requestId!));
    await runStageOneGmailPreparationWorkerOnce({
      jobIds: [job!.id],
      claimLengthMs: 10,
      testIsolation: { verifyExternalServicesIsolated: () => {} },
    });
    const [expired] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, job!.id));
    assert.equal(expired?.status, "Running");
    await new Promise((resolve) => setTimeout(resolve, 15));
    const recovered = await runStageOneGmailPreparationWorkerOnce({
      jobIds: [job!.id],
      testIsolation: { verifyExternalServicesIsolated: () => {} },
    });
    assert.equal(recovered.processed, 1);
    const [completed] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.id, job!.id));
    assert.equal(completed?.status, "Completed");
    const jobs = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.relatedRecordId, requestId!));
    assert.equal(jobs.filter((item) => item.jobType === "stage-one.gmail.send").length, 1);
  } finally {
    gmailDraftOperations.create = originalCreate;
  }
});

test("an ambiguous fake Gmail create preserves the automation-owned request and creates one review item", async () => {
  const entity = await createEntity();
  const fakeCreate = gmailDraftOperations.create;
  gmailDraftOperations.create = async () => {
    throw new GmailDraftError("simulated timeout", 504);
  };
  try {
    const response = await api("/records-requests/stage-1-automatic", {
      publicEntityIds: [entity.id],
      recordsStartDate: "2022-01-01",
      recordsEndDate: "2022-12-31",
      confirmed: true,
    });
    assert.equal(response.status, 201);
    const result = await response.json() as AutomaticStage1RecordsRequestBatchResult;
    assert.equal(result.items[0]?.status, "scheduled");
    const requestId = result.items[0]?.requestId;
    assert.ok(requestId);
    const [preparationJob] = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.relatedRecordId, requestId!));
    await runStageOneGmailPreparationWorkerOnce({
      jobIds: [preparationJob!.id],
      testIsolation: { verifyExternalServicesIsolated: () => {} },
      retryDelayMs: 1,
    });
    const [request] = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, requestId!));
    assert.ok(request?.stageOneAutomationStartedAt);
    assert.ok(request?.stageOneAutomationAttentionAt);
    const reviews = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.relatedRecordId, requestId!));
    assert.equal(reviews.length, 1);
  } finally {
    gmailDraftOperations.create = fakeCreate;
  }
});

test("a stale crash lease reconciles an exact fake draft without a second create", async () => {
  const entity = await createEntity();
  const fakeCreate = gmailDraftOperations.create;
  const fakeFind = gmailDraftOperations.findDraftByCorrelation;
  const fakeBuild = gmailDraftOperations.buildCorrelationIndex;
  const originalCrashHook =
    automaticStageOneDependencies.afterDraftCreateBeforePersistence;
  const createdDuringCrash: Array<{ draftId: string; threadId: string }> = [];
  gmailDraftOperations.create = async (input) => {
    const created = await fakeCreate(input);
    createdDuringCrash.push(created);
    return created;
  };
  automaticStageOneDependencies.afterDraftCreateBeforePersistence = async () => {
    throw new AutomaticDraftCrashSimulationError("simulated process crash");
  };
  const body = {
    publicEntityIds: [entity.id],
    recordsStartDate: "2021-01-01",
    recordsEndDate: "2021-12-31",
    confirmed: true as const,
  };
  const first = await api("/records-requests/stage-1-automatic", body);
  const firstResult = await first.json() as AutomaticStage1RecordsRequestBatchResult;
  const requestId = firstResult.items[0]?.requestId;
  assert.ok(requestId);
  const [preparationJob] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.relatedRecordId, requestId!));
  await runStageOneGmailPreparationWorkerOnce({
    jobIds: [preparationJob!.id],
    testIsolation: { verifyExternalServicesIsolated: () => {} },
    retryDelayMs: 60_000,
  });
  assert.equal(createdDuringCrash.length, 1);
  const recoveredDraftId = createdDuringCrash[0]!.draftId;
  const recoveredThreadId = createdDuringCrash[0]!.threadId;
  await db.update(recordsRequestsTable).set({
    stageOneAutomationPreparingAt: new Date(Date.now() - 16 * 60 * 1000),
  }).where(eq(recordsRequestsTable.id, requestId!));
  let secondCreateCount = 0;
  gmailDraftOperations.create = async () => {
    secondCreateCount += 1;
    return fakeCreate({ to: "", subject: "", body: "" });
  };
  gmailDraftOperations.buildCorrelationIndex = async () => ({
    find: () => [{ draftId: recoveredDraftId, threadId: recoveredThreadId }],
    add: () => {},
  });
  automaticStageOneDependencies.afterDraftCreateBeforePersistence =
    originalCrashHook;
  try {
    await db.update(processingJobsTable).set({ runAt: new Date(0) })
      .where(eq(processingJobsTable.id, preparationJob!.id));
    const retryResult = await runStageOneGmailPreparationWorkerOnce({
      jobIds: [preparationJob!.id],
      testIsolation: { verifyExternalServicesIsolated: () => {} },
    });
    assert.equal(retryResult.processed, 1);
    assert.equal(secondCreateCount, 0);
    const jobs = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.relatedRecordId, requestId!));
    assert.equal(jobs.length, 2);
    assert.equal(
      jobs.filter((job) => job.jobType === "stage-one.gmail.prepare").length,
      1,
    );
    assert.equal(
      jobs.filter((job) => job.jobType === "stage-one.gmail.send").length,
      1,
    );
  } finally {
    gmailDraftOperations.create = fakeCreate;
    gmailDraftOperations.findDraftByCorrelation = fakeFind;
    gmailDraftOperations.buildCorrelationIndex = fakeBuild;
    automaticStageOneDependencies.afterDraftCreateBeforePersistence =
      originalCrashHook;
  }
});

test("a reconciliation that loses its lease ownership makes zero Gmail creates", async () => {
  const entity = await createEntity();
  const fakeCreate = gmailDraftOperations.create;
  const fakeFind = gmailDraftOperations.findDraftByCorrelation;
  let createCount = 0;
  gmailDraftOperations.create = async (input) => {
    createCount += 1;
    return fakeCreate(input);
  };
  gmailDraftOperations.findDraftByCorrelation = async (input) => {
    const requestId = input.subject.split(" — ")[0]!;
    await db.update(recordsRequestsTable).set({
      stageOneAutomationPreparationOwner: "replacement-owner",
      stageOneAutomationPreparingAt: new Date(),
    }).where(eq(recordsRequestsTable.id, requestId));
    return [];
  };
  try {
    const response = await api("/records-requests/stage-1-automatic", {
      publicEntityIds: [entity.id],
      recordsStartDate: "2020-01-01",
      recordsEndDate: "2020-12-31",
      confirmed: true,
    });
    assert.equal(response.status, 201);
    const result = await response.json() as AutomaticStage1RecordsRequestBatchResult;
    assert.equal(result.items[0]?.status, "scheduled");
    assert.equal(createCount, 0);
  } finally {
    gmailDraftOperations.create = fakeCreate;
    gmailDraftOperations.findDraftByCorrelation = fakeFind;
  }
});

test("an invalid date range creates no requests", async () => {
  const entity = await createEntity();
  const response = await api("/records-requests/stage-1-automatic", {
    publicEntityIds: [entity.id],
    recordsStartDate: "2025-12-31",
    recordsEndDate: "2025-01-01",
    confirmed: true,
  });
  assert.equal(response.status, 400);

  const requests = await db
    .select({ id: recordsRequestsTable.id })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.publicEntityId, entity.id));
  assert.equal(requests.length, 0);
});

test("concurrent confirmed batches create one logical Stage 1 request", async () => {
  const entity = await createEntity();
  const draftsBefore = draftNumber;
  const body = {
    publicEntityIds: [entity.id],
    recordsStartDate: "2023-01-01",
    recordsEndDate: "2023-12-31",
    confirmed: true,
  };
  const [firstResponse, secondResponse] = await Promise.all([
    api("/records-requests/stage-1-automatic", body),
    api("/records-requests/stage-1-automatic", body),
  ]);
  assert.equal(firstResponse.status, 201);
  assert.equal(secondResponse.status, 201);
  const [first, second] = (await Promise.all([
    firstResponse.json(),
    secondResponse.json(),
  ])) as [AutomaticStage1RecordsRequestBatchResult, AutomaticStage1RecordsRequestBatchResult];
  assert.equal(first.createdCount + second.createdCount, 1);
  assert.equal(first.skippedCount + second.skippedCount, 0);
  assert.equal(first.scheduledCount + second.scheduledCount, 2);

  const requests = await db
    .select({ id: recordsRequestsTable.id })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.publicEntityId, entity.id));
  assert.equal(requests.length, 1);
  assert.equal(draftNumber - draftsBefore, 0);
  const jobs = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.relatedRecordId, requests[0]!.id));
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.jobType, "stage-one.gmail.prepare");
});