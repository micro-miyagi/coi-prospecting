import assert from "node:assert/strict";
import test, { after } from "node:test";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { AddressInfo } from "node:net";
import {
  db,
  pool,
  publicEntitiesTable,
  recordsRequestsTable,
  reviewItemsTable,
} from "@workspace/db";
import type {
  PublicEntity,
  PublicEntityImportReport,
  PublicEntityImportResult,
} from "@workspace/api-zod";
import app from "../app";

const entityIds = new Set<string>();
const reviewItemIds = new Set<string>();
const server = app.listen(0);
const address = server.address() as AddressInfo;
const baseUrl = `http://127.0.0.1:${address.port}/api`;

async function api(path: string, init?: RequestInit) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
}

async function preview(csv: string): Promise<{
  response: Response;
  report: PublicEntityImportReport;
}> {
  const response = await api("/public-entities/import/preview", {
    method: "POST",
    body: JSON.stringify({ csv }),
  });
  return { response, report: (await response.json()) as PublicEntityImportReport };
}

async function importCsv(
  csv: string,
  confirmed = true,
): Promise<{ response: Response; result: PublicEntityImportResult | { report: PublicEntityImportReport } }> {
  const response = await api("/public-entities/import", {
    method: "POST",
    body: JSON.stringify({ csv, confirmed }),
  });
  return { response, result: (await response.json()) as PublicEntityImportResult };
}

function rememberEntity(entity: PublicEntity) {
  entityIds.add(entity.id);
  return entity;
}

after(async () => {
  if (reviewItemIds.size > 0) {
    await db
      .delete(reviewItemsTable)
      .where(inArray(reviewItemsTable.id, [...reviewItemIds]));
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

test("manual public entities require state and a valid request channel", async () => {
  const emailOnlyResponse = await api("/public-entities", {
    method: "POST",
    body: JSON.stringify({
      officialName: `Email District ${randomUUID()}`,
      entityType: "School District",
      state: "ny",
      publicRecordsEmail: "records@example.gov",
    }),
  });
  assert.equal(emailOnlyResponse.status, 201);
  const emailOnly = rememberEntity((await emailOnlyResponse.json()) as PublicEntity);
  assert.equal(emailOnly.city, null);
  assert.equal(emailOnly.publicRecordsPortalUrl, null);
  assert.equal(emailOnly.state, "NY");

  const portalOnlyResponse = await api("/public-entities", {
    method: "POST",
    body: JSON.stringify({
      officialName: `Portal District ${randomUUID()}`,
      entityType: "School District",
      state: "CT",
      publicRecordsPortalUrl: "https://records.example.gov/portal",
    }),
  });
  assert.equal(portalOnlyResponse.status, 201);
  const portalOnly = rememberEntity((await portalOnlyResponse.json()) as PublicEntity);
  assert.equal(portalOnly.publicRecordsPortalUrl, "https://records.example.gov/portal");

  const bothResponse = await api("/public-entities", {
    method: "POST",
    body: JSON.stringify({
      officialName: `Both District ${randomUUID()}`,
      entityType: "School District",
      state: "MA",
      city: "Boston",
      publicRecordsEmail: "records@example.gov",
      publicRecordsPortalUrl: "https://records.example.gov/both",
    }),
  });
  assert.equal(bothResponse.status, 201);
  const both = rememberEntity((await bothResponse.json()) as PublicEntity);

  const missingState = await api("/public-entities", {
    method: "POST",
    body: JSON.stringify({
      officialName: "Missing State District",
      entityType: "School District",
      publicRecordsEmail: "records@example.gov",
    }),
  });
  assert.equal(missingState.status, 400);

  const missingChannel = await api("/public-entities", {
    method: "POST",
    body: JSON.stringify({
      officialName: "Missing Channel District",
      entityType: "School District",
      state: "NY",
    }),
  });
  assert.equal(missingChannel.status, 400);

  const invalidEmailWithPortal = await api("/public-entities", {
    method: "POST",
    body: JSON.stringify({
      officialName: "Invalid Email District",
      entityType: "School District",
      state: "NY",
      publicRecordsEmail: "not-an-email",
      publicRecordsPortalUrl: "https://records.example.gov/valid",
    }),
  });
  assert.equal(invalidEmailWithPortal.status, 400);

  const invalidPortalWithEmail = await api("/public-entities", {
    method: "POST",
    body: JSON.stringify({
      officialName: "Invalid Portal District",
      entityType: "School District",
      state: "NY",
      publicRecordsEmail: "records@example.gov",
      publicRecordsPortalUrl: "not-a-url",
    }),
  });
  assert.equal(invalidPortalWithEmail.status, 400);

  const duplicate = await api("/public-entities", {
    method: "POST",
    body: JSON.stringify({
      officialName: `  ${emailOnly.officialName.toUpperCase()}  `,
      entityType: "Different Type",
      state: "ny",
      publicRecordsEmail: "other@example.gov",
    }),
  });
  assert.equal(duplicate.status, 409);
  assert.deepEqual(await duplicate.json(), {
    error: "A public entity with this official name and state already exists.",
  });

  const duplicateUpdate = await api(`/public-entities/${both.id}`, {
    method: "PATCH",
    body: JSON.stringify({
      officialName: ` ${emailOnly.officialName.toUpperCase()} `,
      state: "ny",
    }),
  });
  assert.equal(duplicateUpdate.status, 409);
  assert.deepEqual(await duplicateUpdate.json(), {
    error: "A public entity with this official name and state already exists.",
  });

  const update = await api(`/public-entities/${both.id}`, {
    method: "PATCH",
    body: JSON.stringify({
      city: null,
      publicRecordsPortalUrl: "https://records.example.gov/updated",
    }),
  });
  assert.equal(update.status, 200);
  const updated = (await update.json()) as PublicEntity;
  assert.equal(updated.city, null);
  assert.equal(updated.publicRecordsEmail, "records@example.gov");
  assert.equal(updated.publicRecordsPortalUrl, "https://records.example.gov/updated");

  const invalidUpdate = await api(`/public-entities/${portalOnly.id}`, {
    method: "PATCH",
    body: JSON.stringify({
      publicRecordsPortalUrl: null,
    }),
  });
  assert.equal(invalidUpdate.status, 400);
});

test("CSV preview handles BOM, quoting, CRLF, blank lines, extra columns, and duplicates", async () => {
  const firstName = `Alpha District ${randomUUID()}`;
  const csv = [
    `\uFEFFofficialName,entityType,state,city,website,publicRecordsContactName,publicRecordsEmail,publicRecordsPortalUrl,ignoredColumn`,
    `"${firstName}",School District,ny,,https://alpha.example.gov,,records@alpha.example.gov,,ignored`,
    `"North, Regional District",School District,ct,"Line one\r\nLine two",,,,https://north.example.gov/portal,ignored`,
    `Both District ${randomUUID()},School District,ma,Boston,,,records@both.example.gov,https://both.example.gov/portal,ignored`,
    `"  ${firstName.toUpperCase()}  ",School District,NY,Albany,,,duplicate@alpha.example.gov,,ignored`,
    "",
    "",
  ].join("\r\n");

  const { response, report } = await preview(csv);
  assert.equal(response.status, 200);
  assert.deepEqual(report.ignoredColumns, ["ignoredColumn"]);
  assert.equal(report.rows.length, 4);
  assert.deepEqual(report.counts, {
    readyToImport: 3,
    alreadyExists: 0,
    duplicateInCsv: 1,
    invalid: 0,
  });
  assert.equal(report.canImport, true);
  assert.equal(report.rows[1]?.officialName, "North, Regional District");
  assert.equal(report.rows[1]?.city, "Line one\r\nLine two");
  assert.equal(report.rows[3]?.status, "duplicate_in_csv");

  const imported = await importCsv(csv);
  assert.equal(imported.response.status, 201);
  const result = imported.result as PublicEntityImportResult;
  assert.equal(result.createdCount, 3);
  assert.equal(result.skippedCount, 1);
  assert.equal(result.reviewItemCount, 1);
  for (const id of result.createdEntityIds) entityIds.add(id);
  for (const id of result.reviewItemIds) reviewItemIds.add(id);

  const [portalEntity] = await db
    .select()
    .from(publicEntitiesTable)
    .where(eq(publicEntitiesTable.officialName, "North, Regional District"));
  assert.ok(portalEntity);
  assert.equal(portalEntity.city, "Line one\r\nLine two");
  assert.equal(portalEntity.publicRecordsEmail, null);
  assert.equal(portalEntity.publicRecordsPortalUrl, "https://north.example.gov/portal");
  const [portalReviewItem] = await db
    .select()
    .from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, portalEntity.id));
  assert.ok(portalReviewItem);
  assert.equal(portalReviewItem.status, "Open");
  assert.match(portalReviewItem.summary, /Manual portal handling/);
  assert.equal(
    (portalReviewItem.proposedData as { publicRecordsPortalUrl: string })
      .publicRecordsPortalUrl,
    "https://north.example.gov/portal",
  );
});

test("existing entities are skipped without being overwritten", async () => {
  const name = `Existing District ${randomUUID()}`;
  const id = `TEST-${randomUUID()}`;
  entityIds.add(id);
  await db.insert(publicEntitiesTable).values({
    id,
    officialName: name,
    entityType: "Original Type",
    city: "Original City",
    state: "NY",
    publicRecordsEmail: "original@example.gov",
  });

  const csv = [
    "officialName,entityType,state,city,publicRecordsEmail",
    `  ${name.toUpperCase()}  ,Changed Type,ny,Changed City,changed@example.gov`,
    `New District ${randomUUID()},School District,NY,,new@example.gov`,
  ].join("\n");
  const { report } = await preview(csv);
  assert.equal(report.rows[0]?.status, "already_exists");
  assert.equal(report.counts.alreadyExists, 1);

  const imported = await importCsv(csv);
  assert.equal(imported.response.status, 201);
  const result = imported.result as PublicEntityImportResult;
  assert.equal(result.createdCount, 1);
  assert.equal(result.skippedCount, 1);
  for (const createdId of result.createdEntityIds) entityIds.add(createdId);

  const [stored] = await db
    .select()
    .from(publicEntitiesTable)
    .where(eq(publicEntitiesTable.id, id));
  assert.deepEqual(
    {
      officialName: stored?.officialName,
      entityType: stored?.entityType,
      city: stored?.city,
      publicRecordsEmail: stored?.publicRecordsEmail,
    },
    {
      officialName: name,
      entityType: "Original Type",
      city: "Original City",
      publicRecordsEmail: "original@example.gov",
    },
  );
});

test("invalid CSV batches are blocked atomically", async () => {
  const validName = `Atomic Valid District ${randomUUID()}`;
  const csv = [
    "officialName,entityType,state,city,publicRecordsEmail",
    `${validName},School District,NY,,valid@example.gov`,
    `Invalid District ${randomUUID()},School District,NY,,not-an-email`,
  ].join("\n");

  const { report } = await preview(csv);
  assert.equal(report.counts.readyToImport, 1);
  assert.equal(report.counts.invalid, 1);
  assert.equal(report.canImport, false);

  const imported = await importCsv(csv);
  assert.equal(imported.response.status, 400);
  const failure = imported.result as { report: PublicEntityImportReport };
  assert.equal(failure.report.counts.invalid, 1);

  const stored = await db
    .select()
    .from(publicEntitiesTable)
    .where(eq(publicEntitiesTable.officialName, validName));
  assert.equal(stored.length, 0);
});

test("repeated and concurrent portal-only imports create one entity and one Open Review Item", async () => {
  const name = `Concurrent Portal District ${randomUUID()}`;
  const csv = [
    "officialName,entityType,state,city,publicRecordsPortalUrl",
    `${name},School District,NY,,https://records.example.gov/concurrent`,
  ].join("\n");

  const [first, second] = await Promise.all([importCsv(csv), importCsv(csv)]);
  assert.equal(first.response.status, 201);
  assert.equal(second.response.status, 201);
  const firstResult = first.result as PublicEntityImportResult;
  const secondResult = second.result as PublicEntityImportResult;
  assert.equal(firstResult.createdCount + secondResult.createdCount, 1);
  assert.equal(firstResult.reviewItemCount + secondResult.reviewItemCount, 1);
  for (const result of [firstResult, secondResult]) {
    for (const id of result.createdEntityIds) entityIds.add(id);
    for (const id of result.reviewItemIds) reviewItemIds.add(id);
  }

  const entities = await db
    .select()
    .from(publicEntitiesTable)
    .where(eq(publicEntitiesTable.officialName, name));
  assert.equal(entities.length, 1);
  const reviewItems = await db
    .select()
    .from(reviewItemsTable)
    .where(
      and(
        eq(reviewItemsTable.relatedRecordType, "Public Entity"),
        eq(reviewItemsTable.relatedRecordId, entities[0]!.id),
      ),
    );
  assert.equal(reviewItems.length, 1);
  assert.equal(reviewItems[0]?.status, "Open");

  const repeated = await importCsv(csv);
  assert.equal(repeated.response.status, 201);
  assert.equal((repeated.result as PublicEntityImportResult).createdCount, 0);
  assert.equal((repeated.result as PublicEntityImportResult).skippedCount, 1);
});

test("imports do not create records requests", async () => {
  const name = `No Request District ${randomUUID()}`;
  const csv = [
    "officialName,entityType,state,publicRecordsEmail",
    `${name},School District,NY,records@no-request.example.gov`,
  ].join("\n");
  const before = await db
    .select({ id: recordsRequestsTable.id })
    .from(recordsRequestsTable);
  const imported = await importCsv(csv);
  assert.equal(imported.response.status, 201);
  const result = imported.result as PublicEntityImportResult;
  for (const id of result.createdEntityIds) entityIds.add(id);
  const afterRequests = await db
    .select({ id: recordsRequestsTable.id })
    .from(recordsRequestsTable);
  assert.deepEqual(afterRequests, before);
});