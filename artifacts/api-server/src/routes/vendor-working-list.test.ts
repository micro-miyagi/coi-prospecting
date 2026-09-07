import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  companiesTable,
  db,
  pool,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
} from "@workspace/db";
import type { VendorWorkingListItem } from "@workspace/api-zod";
import app from "../app";

const suffix = randomUUID();
const companyId = `TEST-COM-${suffix}`;
const emptyCompanyId = `TEST-COM-EMPTY-${suffix}`;
const entityId = `TEST-ENT-${suffix}`;
const requestId = `TEST-REQ-${suffix}`;
const linkedIds = [`TEST-RBR-A-${suffix}`, `TEST-RBR-B-${suffix}`];
const unlinkedId = `TEST-RBR-C-${suffix}`;
const server = app.listen(0);
const address = server.address() as AddressInfo;
const baseUrl = `http://127.0.0.1:${address.port}/api`;

async function api(path: string, init?: RequestInit) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

before(async () => {
  await db.insert(publicEntitiesTable).values({
    id: entityId,
    officialName: `Working List District ${suffix}`,
    entityType: "School District",
    state: "OH",
  });
  await db.insert(recordsRequestsTable).values({
    id: requestId,
    publicEntityId: entityId,
    state: "OH",
    sequenceNumber: Math.floor(Math.random() * 1_000_000_000),
    shortTitle: "Stage 2 working list test",
    stage: "Stage 2",
    status: "Draft",
    requestText: "Test",
  });
  await db.insert(companiesTable).values([
    {
      id: companyId,
      legalName: `Explicitly Linked Vendor ${suffix}`,
    },
    {
      id: emptyCompanyId,
      legalName: `Zero Evidence Vendor ${suffix}`,
    },
  ]);
  await db.insert(returnedBusinessRecordsTable).values([
    {
      id: linkedIds[0],
      publicEntityId: entityId,
      recordsRequestId: requestId,
      companyId,
      businessName: "Same Name Is Not The Grouping Key",
      vendorNumber: "A-1",
    },
    {
      id: linkedIds[1],
      publicEntityId: entityId,
      recordsRequestId: requestId,
      companyId,
      businessName: "Different Returned Name",
      vendorNumber: "B-2",
    },
    {
      id: unlinkedId,
      publicEntityId: entityId,
      recordsRequestId: requestId,
      businessName: "Same Name Is Not The Grouping Key",
      vendorNumber: "C-3",
    },
  ]);
});

after(async () => {
  await db
    .delete(returnedBusinessRecordsTable)
    .where(inArray(returnedBusinessRecordsTable.id, [...linkedIds, unlinkedId]));
  await db
    .delete(companiesTable)
    .where(inArray(companiesTable.id, [companyId, emptyCompanyId]));
  await db
    .delete(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, requestId));
  await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, entityId));
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await pool.end();
});

test("working list groups only explicit links and keeps unlinked records clickable", async () => {
  const response = await api("/companies/working-list");
  assert.equal(response.status, 200);
  const items = (await response.json()) as VendorWorkingListItem[];
  const company = items.find((item) => item.id === companyId);
  assert.equal(company?.kind, "company");
  assert.deepEqual(
    company?.returnedBusinessRecords.map((record) => record.id).sort(),
    [...linkedIds].sort(),
  );
  const unlinked = items.find((item) => item.id === unlinkedId);
  assert.equal(unlinked?.kind, "returnedBusinessRecord");
  assert.equal(unlinked?.company, null);
  assert.equal(unlinked?.returnedBusinessRecords[0].id, unlinkedId);
  assert.equal(items.some((item) => item.id === emptyCompanyId), true);
});

test("exclude and restore persist without deleting, unlinking, or changing Stage 2 state", async () => {
  const exclude = await api(`/returned-business-records/${linkedIds[0]}`, {
    method: "PATCH",
    body: JSON.stringify({ excludedAt: new Date().toISOString() }),
  });
  assert.equal(exclude.status, 200);

  const active = (await (
    await api("/companies/working-list")
  ).json()) as VendorWorkingListItem[];
  const activeCompany = active.find((item) => item.id === companyId);
  assert.deepEqual(
    activeCompany?.returnedBusinessRecords.map((record) => record.id),
    [linkedIds[1]],
  );
  const excluded = (await (
    await api("/companies/working-list?excluded=true")
  ).json()) as VendorWorkingListItem[];
  assert.deepEqual(
    excluded.find((item) => item.id === companyId)?.returnedBusinessRecords.map(
      (record) => record.id,
    ),
    [linkedIds[0]],
  );
  const [stored] = await db
    .select({
      companyId: returnedBusinessRecordsTable.companyId,
      vendorNumber: returnedBusinessRecordsTable.vendorNumber,
      excludedAt: returnedBusinessRecordsTable.excludedAt,
    })
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, linkedIds[0]));
  assert.equal(stored.companyId, companyId);
  assert.equal(stored.vendorNumber, "A-1");
  assert.ok(stored.excludedAt);
  const [request] = await db
    .select({ stage: recordsRequestsTable.stage, status: recordsRequestsTable.status })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, requestId));
  assert.deepEqual(request, { stage: "Stage 2", status: "Draft" });

  const restore = await api(`/returned-business-records/${linkedIds[0]}`, {
    method: "PATCH",
    body: JSON.stringify({ excludedAt: null }),
  });
  assert.equal(restore.status, 200);
  const restored = (await restore.json()) as { excludedAt: string | null };
  assert.equal(restored.excludedAt, null);
});

test("company exclusion hides and restores an entire group without changing links or Stage 2", async () => {
  const exclude = await api(`/companies/${companyId}`, {
    method: "PATCH",
    body: JSON.stringify({ excludedAt: new Date().toISOString() }),
  });
  assert.equal(exclude.status, 200);

  const active = (await (
    await api("/companies/working-list")
  ).json()) as VendorWorkingListItem[];
  assert.equal(active.some((item) => item.id === companyId), false);
  const excluded = (await (
    await api("/companies/working-list?excluded=true")
  ).json()) as VendorWorkingListItem[];
  const excludedCompany = excluded.find((item) => item.id === companyId);
  assert.equal(excludedCompany?.company?.excludedAt === null, false);
  assert.deepEqual(
    excludedCompany?.returnedBusinessRecords.map((record) => record.id).sort(),
    [...linkedIds].sort(),
  );

  const emptyExclude = await api(`/companies/${emptyCompanyId}`, {
    method: "PATCH",
    body: JSON.stringify({ excludedAt: new Date().toISOString() }),
  });
  assert.equal(emptyExclude.status, 200);
  const excludedWithEmpty = (await (
    await api("/companies/working-list?excluded=true")
  ).json()) as VendorWorkingListItem[];
  assert.equal(
    excludedWithEmpty.some(
      (item) =>
        item.id === emptyCompanyId &&
        item.returnedBusinessRecords.length === 0,
    ),
    true,
  );

  const [stored] = await db
    .select({
      excludedAt: companiesTable.excludedAt,
      companyId: returnedBusinessRecordsTable.companyId,
    })
    .from(companiesTable)
    .leftJoin(
      returnedBusinessRecordsTable,
      eq(returnedBusinessRecordsTable.companyId, companiesTable.id),
    )
    .where(eq(companiesTable.id, companyId));
  assert.ok(stored.excludedAt);
  assert.equal(stored.companyId, companyId);

  const restore = await api(`/companies/${companyId}`, {
    method: "PATCH",
    body: JSON.stringify({ excludedAt: null }),
  });
  assert.equal(restore.status, 200);
  const restored = (await restore.json()) as { excludedAt: string | null };
  assert.equal(restored.excludedAt, null);
});