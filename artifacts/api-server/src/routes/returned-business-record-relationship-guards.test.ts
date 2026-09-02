import assert from "node:assert/strict";
import test, { after } from "node:test";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { eq, inArray } from "drizzle-orm";
import {
  coiRecordsTable,
  commercialRiskProfileCoiRecordsTable,
  commercialRiskProfileReturnedBusinessRecordsTable,
  commercialRiskProfilesTable,
  companiesTable,
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  pool,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
} from "@workspace/db";
import app from "../app";

const ids = {
  company: `TEST-${randomUUID()}`,
  otherCompany: `TEST-${randomUUID()}`,
  publicEntity: `TEST-${randomUUID()}`,
  otherPublicEntity: `TEST-${randomUUID()}`,
  request: `TEST-${randomUUID()}`,
  delivery: `TEST-${randomUUID()}`,
  otherDelivery: `TEST-${randomUUID()}`,
  sourceFile: `TEST-${randomUUID()}`,
  compatibleSourceFile: `TEST-${randomUUID()}`,
  incompatibleSourceFile: `TEST-${randomUUID()}`,
  dependentRecord: `TEST-${randomUUID()}`,
  dependencyFreeRecord: `TEST-${randomUUID()}`,
  coi: `TEST-${randomUUID()}`,
};

let profileId: string;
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

after(async () => {
  await db
    .delete(commercialRiskProfileReturnedBusinessRecordsTable)
    .where(
      eq(
        commercialRiskProfileReturnedBusinessRecordsTable.returnedBusinessRecordId,
        ids.dependentRecord,
      ),
    );
  await db
    .delete(commercialRiskProfileCoiRecordsTable)
    .where(eq(commercialRiskProfileCoiRecordsTable.coiRecordId, ids.coi));
  await db
    .delete(coiRecordsTable)
    .where(eq(coiRecordsTable.id, ids.coi));
  await db
    .delete(returnedBusinessRecordsTable)
    .where(
      inArray(returnedBusinessRecordsTable.id, [
        ids.dependentRecord,
        ids.dependencyFreeRecord,
      ]),
    );
  await db
    .delete(deliverySourceFilesTable)
    .where(
      inArray(deliverySourceFilesTable.id, [
        ids.sourceFile,
        ids.compatibleSourceFile,
        ids.incompatibleSourceFile,
      ]),
    );
  await db
    .delete(deliveriesTable)
    .where(
      inArray(deliveriesTable.id, [ids.delivery, ids.otherDelivery]),
    );
  await db
    .delete(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, ids.request));
  await db
    .delete(publicEntitiesTable)
    .where(
      inArray(publicEntitiesTable.id, [
        ids.publicEntity,
        ids.otherPublicEntity,
      ]),
    );
  await db
    .delete(commercialRiskProfilesTable)
    .where(eq(commercialRiskProfilesTable.id, profileId ?? ""));
  await db
    .delete(companiesTable)
    .where(
      inArray(companiesTable.id, [ids.company, ids.otherCompany]),
    );
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
});

test("Returned Business Record relationship changes preserve dependent state", async () => {
  await db.insert(companiesTable).values([
    { id: ids.company, legalName: "Returned Record Guard Company" },
    { id: ids.otherCompany, legalName: "Other Guard Company" },
  ]);
  await db.insert(publicEntitiesTable).values({
    id: ids.publicEntity,
    officialName: "Returned Record Guard Entity",
    entityType: "Municipality",
    city: "New York",
    state: "NY",
  });
  await db.insert(publicEntitiesTable).values({
    id: ids.otherPublicEntity,
    officialName: "Other Returned Record Guard Entity",
    entityType: "Municipality",
    city: "Albany",
    state: "NY",
  });
  await db.insert(recordsRequestsTable).values({
    id: ids.request,
    publicEntityId: ids.publicEntity,
    state: "NY",
    sequenceNumber:
      Number.parseInt(randomUUID().replaceAll("-", "").slice(0, 8), 16) %
      1_000_000,
    shortTitle: "Returned Record Guard Request",
    stage: "Sent",
    status: "Open",
    requestText: "Fixture",
  });
  await db.insert(deliveriesTable).values([
    {
      id: ids.delivery,
      recordsRequestId: ids.request,
      dateReceived: "2026-08-31",
      deliveryType: "Records produced",
      deliveryMethod: "Email",
      shortSummary: "Primary delivery",
    },
    {
      id: ids.otherDelivery,
      recordsRequestId: ids.request,
      dateReceived: "2026-08-31",
      deliveryType: "Partial production",
      deliveryMethod: "Portal",
      shortSummary: "Incompatible delivery",
    },
  ]);
  await db.insert(deliverySourceFilesTable).values([
    {
      id: ids.sourceFile,
      deliveryId: ids.delivery,
      objectPath: `test/${randomUUID()}`,
      originalFilename: "primary.pdf",
      contentType: "application/pdf",
      sizeBytes: 100,
      sha256: `${ids.sourceFile}-sha`,
      storageGeneration: "1",
    },
    {
      id: ids.compatibleSourceFile,
      deliveryId: ids.delivery,
      objectPath: `test/${randomUUID()}`,
      originalFilename: "compatible.pdf",
      contentType: "application/pdf",
      sizeBytes: 100,
      sha256: `${ids.compatibleSourceFile}-sha`,
      storageGeneration: "1",
    },
    {
      id: ids.incompatibleSourceFile,
      deliveryId: ids.otherDelivery,
      objectPath: `test/${randomUUID()}`,
      originalFilename: "incompatible.pdf",
      contentType: "application/pdf",
      sizeBytes: 100,
      sha256: `${ids.incompatibleSourceFile}-sha`,
      storageGeneration: "1",
    },
  ]);
  await db.insert(returnedBusinessRecordsTable).values([
    {
      id: ids.dependentRecord,
      publicEntityId: ids.publicEntity,
      recordsRequestId: ids.request,
      deliveryId: ids.delivery,
      sourceFileId: ids.sourceFile,
      companyId: null,
      businessName: "Dependent Returned Record",
      sourceLocation: "Page 4",
      notes: "Preserve this state",
    },
    {
      id: ids.dependencyFreeRecord,
      publicEntityId: ids.publicEntity,
      recordsRequestId: ids.request,
      deliveryId: ids.delivery,
      sourceFileId: ids.sourceFile,
      companyId: null,
      businessName: "Dependency-Free Returned Record",
    },
  ]);

  const profileResponse = await api("/commercial-risk-profiles", {
    method: "POST",
    body: JSON.stringify({ companyId: ids.company }),
  });
  assert.equal(profileResponse.status, 201);
  profileId = ((await profileResponse.json()) as { id: string }).id;

  await db.insert(coiRecordsTable).values({
    id: ids.coi,
    returnedBusinessRecordId: ids.dependentRecord,
    sourceFileId: ids.sourceFile,
    insuredName: "Dependent Insured",
    sourceLocation: "Page 4",
  });
  await db.insert(commercialRiskProfileCoiRecordsTable).values({
    profileId,
    coiRecordId: ids.coi,
  });
  await db.insert(commercialRiskProfileReturnedBusinessRecordsTable).values({
    profileId,
    returnedBusinessRecordId: ids.dependentRecord,
  });

  const beforeRequestReassignment = await db
    .select()
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, ids.request));
  const beforeReassignmentRecord = await db
    .select()
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, ids.dependentRecord));
  const beforeReassignmentCoi = await db
    .select()
    .from(coiRecordsTable)
    .where(eq(coiRecordsTable.id, ids.coi));
  const rejectedRequestReassignment = await api(
    `/records-requests/${ids.request}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        publicEntityId: ids.otherPublicEntity,
        shortTitle: "Must remain immutable",
      }),
    },
  );
  assert.equal(rejectedRequestReassignment.status, 400);
  assert.match(
    ((await rejectedRequestReassignment.json()) as { error: string }).error,
    /Public entity cannot be changed/,
  );
  assert.deepEqual(
    await db
      .select()
      .from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, ids.request)),
    beforeRequestReassignment,
  );
  assert.deepEqual(
    await db
      .select()
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.id, ids.dependentRecord)),
    beforeReassignmentRecord,
  );
  assert.deepEqual(
    await db
      .select()
      .from(coiRecordsTable)
      .where(eq(coiRecordsTable.id, ids.coi)),
    beforeReassignmentCoi,
  );

  const beforeCompanyGuard = await db
    .select()
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, ids.dependentRecord));
  const rejectedConnection = await api(
    `/companies/${ids.otherCompany}/returned-business-records`,
    {
      method: "POST",
      body: JSON.stringify({ returnedBusinessRecordId: ids.dependentRecord }),
    },
  );
  assert.equal(rejectedConnection.status, 409);
  assert.match(
    ((await rejectedConnection.json()) as { error: string }).error,
    /Company must remain connected/,
  );
  assert.deepEqual(
    await db
      .select()
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.id, ids.dependentRecord)),
    beforeCompanyGuard,
  );

  const validConnection = await api(
    `/companies/${ids.company}/returned-business-records`,
    {
      method: "POST",
      body: JSON.stringify({ returnedBusinessRecordId: ids.dependentRecord }),
    },
  );
  assert.equal(validConnection.status, 200);

  const beforeDisconnect = await db
    .select()
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, ids.dependentRecord));
  const rejectedDisconnect = await api(
    `/companies/${ids.company}/returned-business-records/${ids.dependentRecord}`,
    { method: "DELETE" },
  );
  assert.equal(rejectedDisconnect.status, 409);
  assert.match(
    ((await rejectedDisconnect.json()) as { error: string }).error,
    /Company must remain connected/,
  );
  assert.deepEqual(
    await db
      .select()
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.id, ids.dependentRecord)),
    beforeDisconnect,
  );

  const freeConnection = await api(
    `/companies/${ids.otherCompany}/returned-business-records`,
    {
      method: "POST",
      body: JSON.stringify({
        returnedBusinessRecordId: ids.dependencyFreeRecord,
      }),
    },
  );
  assert.equal(freeConnection.status, 200);
  const freeDisconnect = await api(
    `/companies/${ids.otherCompany}/returned-business-records/${ids.dependencyFreeRecord}`,
    { method: "DELETE" },
  );
  assert.equal(freeDisconnect.status, 200);

  const beforeEvidenceGuard = await db
    .select()
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, ids.dependentRecord));
  const incompatibleEvidence = await api(
    `/returned-business-records/${ids.dependentRecord}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        deliveryId: ids.otherDelivery,
        sourceFileId: ids.incompatibleSourceFile,
        sourceLocation: "Must remain Page 4",
      }),
    },
  );
  assert.equal(incompatibleEvidence.status, 409);
  assert.match(
    ((await incompatibleEvidence.json()) as { error: string }).error,
    /compatible with every dependent COI/,
  );
  assert.deepEqual(
    await db
      .select()
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.id, ids.dependentRecord)),
    beforeEvidenceGuard,
  );

  const compatibleEvidence = await api(
    `/returned-business-records/${ids.dependentRecord}`,
    {
      method: "PATCH",
      body: JSON.stringify({ sourceFileId: ids.compatibleSourceFile }),
    },
  );
  assert.equal(compatibleEvidence.status, 200);
  const compatibleRecord = (await compatibleEvidence.json()) as {
    sourceFileId: string;
    deliveryId: string;
    sourceLocation: string;
  };
  assert.equal(compatibleRecord.sourceFileId, ids.compatibleSourceFile);
  assert.equal(compatibleRecord.deliveryId, ids.delivery);
  assert.equal(compatibleRecord.sourceLocation, "Page 4");

  const linkedCoi = await db
    .select()
    .from(coiRecordsTable)
    .where(eq(coiRecordsTable.id, ids.coi));
  assert.equal(linkedCoi[0].sourceFileId, ids.sourceFile);
  assert.equal(linkedCoi[0].sourceLocation, "Page 4");
});