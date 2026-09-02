import assert from "node:assert/strict";
import test, { after } from "node:test";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  publicEntitiesTable,
  recordsRequestsTable,
} from "@workspace/db";
import type {
  Stage1RecordsRequestBatchPreview,
  Stage1RecordsRequestBatchResult,
} from "@workspace/api-zod";
import { PreviewStage1RecordsRequestBatchBody } from "@workspace/api-zod";
import app from "../app";
import {
  buildStage1RequestText,
  stageOneRequestConflictMessage,
  validateStage1BatchInput,
} from "../lib/stage-one-records-requests";

const entityIds = new Set<string>();
const server = app.listen(0);
const address = server.address() as AddressInfo;
const baseUrl = `http://127.0.0.1:${address.port}/api`;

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
    await db
      .delete(recordsRequestsTable)
      .where(
        inArray(recordsRequestsTable.publicEntityId, [...entityIds]),
      );
    await db
      .delete(publicEntitiesTable)
      .where(inArray(publicEntitiesTable.id, [...entityIds]));
  }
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

test("preview writes nothing and confirmed creation copies fixed fields with permanent IDs", async () => {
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

  const createResponse = await api("/records-requests/stage-1-batch", {
    ...input,
    confirmed: true,
  });
  assert.equal(createResponse.status, 201);
  const result =
    (await createResponse.json()) as Stage1RecordsRequestBatchResult;
  assert.equal(result.createdCount, 2);
  assert.equal(result.skippedCount, 0);
  assert.equal(result.createdRequestIds.length, 2);
  assert.equal(new Set(result.createdRequestIds).size, 2);
  for (const id of result.createdRequestIds) {
    assert.match(id, /^OH-PRR-\d{6}$/);
  }

  const created = await db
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
    assert.equal(request.nextAction, "Create Gmail draft");
    assert.equal(request.followUpDate, null);
    assert.equal(request.gmailDraftId, null);
    assert.equal(request.gmailThreadId, null);
    assert.equal(request.gmailDraftCreatedAt, null);
  }
  assert.equal(
    created.find((request) => request.publicEntityId === bothChannels.id)
      ?.portalUrl,
    bothChannels.publicRecordsPortalUrl,
  );

  const secondResponse = await api("/records-requests/stage-1-batch", {
    ...input,
    confirmed: true,
  });
  assert.equal(secondResponse.status, 201);
  const second =
    (await secondResponse.json()) as Stage1RecordsRequestBatchResult;
  assert.equal(second.createdCount, 0);
  assert.equal(second.skippedCount, 2);
  assert.equal(second.createdRequestIds.length, 0);
});

test("an ineligible selected entity rejects the whole confirmed batch", async () => {
  const valid = await createEntity();
  const portalOnly = await createEntity({
    email: null,
    portalUrl: "https://records.example.gov/manual",
  });
  const response = await api("/records-requests/stage-1-batch", {
    publicEntityIds: [valid.id, portalOnly.id],
    recordsStartDate: "2025-01-01",
    recordsEndDate: "2025-12-31",
    confirmed: true,
  });
  assert.equal(response.status, 400);

  const requests = await db
    .select({ id: recordsRequestsTable.id })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.publicEntityId, valid.id));
  assert.equal(requests.length, 0);
});

test("an invalid date range creates no requests", async () => {
  const entity = await createEntity();
  const response = await api("/records-requests/stage-1-batch", {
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
  const body = {
    publicEntityIds: [entity.id],
    recordsStartDate: "2023-01-01",
    recordsEndDate: "2023-12-31",
    confirmed: true,
  };
  const [firstResponse, secondResponse] = await Promise.all([
    api("/records-requests/stage-1-batch", body),
    api("/records-requests/stage-1-batch", body),
  ]);
  assert.equal(firstResponse.status, 201);
  assert.equal(secondResponse.status, 201);
  const [first, second] = (await Promise.all([
    firstResponse.json(),
    secondResponse.json(),
  ])) as [Stage1RecordsRequestBatchResult, Stage1RecordsRequestBatchResult];
  assert.equal(first.createdCount + second.createdCount, 1);
  assert.equal(first.skippedCount + second.skippedCount, 1);

  const requests = await db
    .select({ id: recordsRequestsTable.id })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.publicEntityId, entity.id));
  assert.equal(requests.length, 1);
});