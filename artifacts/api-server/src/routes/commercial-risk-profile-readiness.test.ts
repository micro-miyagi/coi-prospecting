import assert from "node:assert/strict";
import test, { after } from "node:test";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { eq, inArray } from "drizzle-orm";
import {
  coiRecordsTable,
  commercialRiskProfileCoiRecordsTable,
  commercialRiskProfilePolicyCoiRecordsTable,
  commercialRiskProfilePolicyRecordsTable,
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
  recordsRequest: `TEST-${randomUUID()}`,
  otherRecordsRequest: `TEST-${randomUUID()}`,
  delivery: `TEST-${randomUUID()}`,
  otherDelivery: `TEST-${randomUUID()}`,
  sourceFile: `TEST-${randomUUID()}`,
  otherSourceFile: `TEST-${randomUUID()}`,
  returnedBusinessRecord: `TEST-${randomUUID()}`,
  otherReturnedBusinessRecord: `TEST-${randomUUID()}`,
  coiRecord: `TEST-${randomUUID()}`,
  otherCoiRecord: `TEST-${randomUUID()}`,
};
const policyIds: string[] = [];
const profileIds: string[] = [];

let server = app.listen(0);
let address = server.address() as AddressInfo;
let baseUrl = `http://127.0.0.1:${address.port}/api`;

async function api(path: string, init?: RequestInit) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
}

async function closeServer() {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function profileReadiness(profileId: string) {
  const response = await api(`/commercial-risk-profiles/${profileId}`);
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    profileStatus: string;
    dataAsOfDate: string | null;
    publicationReadiness: {
      isReady: boolean;
      missingRequirements: string[];
    };
    insuranceInformation: {
      policyRecords: Array<{
        id: string;
        expirationDate: string | null;
        coiRecords: unknown[];
        sourceReferences: unknown[];
      }>;
    } | null;
  };
  return body;
}

async function createPolicy(
  profileId: string,
  expirationDate: string | null = null,
) {
  const response = await api(
    `/commercial-risk-profiles/${profileId}/policy-records`,
    {
      method: "POST",
      body: JSON.stringify({
        coverage: "General liability",
        carrier: "Readiness Test Carrier",
        expirationDate,
        deductibleAmounts: [],
      }),
    },
  );
  assert.equal(response.status, 201);
  const body = (await response.json()) as {
    insuranceInformation: { policyRecords: Array<{ id: string }> };
  };
  const [policy] = body.insuranceInformation.policyRecords;
  assert.ok(policy);
  policyIds.push(policy.id);
  return policy.id;
}

after(async () => {
  await db
    .delete(commercialRiskProfilePolicyCoiRecordsTable)
    .where(inArray(commercialRiskProfilePolicyCoiRecordsTable.policyRecordId, policyIds));
  await db
    .delete(commercialRiskProfileCoiRecordsTable)
    .where(inArray(commercialRiskProfileCoiRecordsTable.profileId, profileIds));
  await db
    .delete(commercialRiskProfilePolicyRecordsTable)
    .where(inArray(commercialRiskProfilePolicyRecordsTable.id, policyIds));
  await db
    .delete(commercialRiskProfilesTable)
    .where(inArray(commercialRiskProfilesTable.id, profileIds));
  await db
    .delete(coiRecordsTable)
    .where(inArray(coiRecordsTable.id, [ids.coiRecord, ids.otherCoiRecord]));
  await db
    .delete(returnedBusinessRecordsTable)
    .where(
      inArray(returnedBusinessRecordsTable.id, [
        ids.returnedBusinessRecord,
        ids.otherReturnedBusinessRecord,
      ]),
    );
  await db
    .delete(deliverySourceFilesTable)
    .where(inArray(deliverySourceFilesTable.id, [ids.sourceFile, ids.otherSourceFile]));
  await db
    .delete(deliveriesTable)
    .where(inArray(deliveriesTable.id, [ids.delivery, ids.otherDelivery]));
  await db
    .delete(recordsRequestsTable)
    .where(
      inArray(recordsRequestsTable.id, [
        ids.recordsRequest,
        ids.otherRecordsRequest,
      ]),
    );
  await db
    .delete(publicEntitiesTable)
    .where(
      inArray(publicEntitiesTable.id, [
        ids.publicEntity,
        ids.otherPublicEntity,
      ]),
    );
  await db
    .delete(companiesTable)
    .where(inArray(companiesTable.id, [ids.company, ids.otherCompany]));
  await closeServer();
  await pool.end();
});

test("calculates publication readiness from current profile evidence", async () => {
  await db.insert(companiesTable).values([
    { id: ids.company, legalName: "Readiness Test Company" },
    { id: ids.otherCompany, legalName: "Other Readiness Test Company" },
  ]);

  const profileResponse = await api("/commercial-risk-profiles", {
    method: "POST",
    body: JSON.stringify({ companyId: ids.company }),
  });
  assert.equal(profileResponse.status, 201);
  const profile = (await profileResponse.json()) as { id: string };
  profileIds.push(profile.id);

  const otherProfileResponse = await api("/commercial-risk-profiles", {
    method: "POST",
    body: JSON.stringify({ companyId: ids.otherCompany }),
  });
  assert.equal(otherProfileResponse.status, 201);
  const otherProfile = (await otherProfileResponse.json()) as { id: string };
  profileIds.push(otherProfile.id);

  const draft = await profileReadiness(profile.id);
  assert.equal(draft.profileStatus, "Draft");
  assert.equal(draft.publicationReadiness.isReady, false);
  assert.deepEqual(draft.publicationReadiness.missingRequirements, [
    "Profile status must be Current",
    "Data As-of Date is required",
    "At least one Policy Record is required",
    "At least one Policy Record must have an X-Date",
  ]);

  await createPolicy(profile.id);
  const incomplete = await profileReadiness(profile.id);
  assert.deepEqual(incomplete.publicationReadiness.missingRequirements, [
    "Profile status must be Current",
    "Data As-of Date is required",
    "At least one Policy Record must have an X-Date",
    "Every Policy Record must be connected to at least one COI Record",
  ]);

  await db
    .update(commercialRiskProfilePolicyRecordsTable)
    .set({ expirationDate: "2027-01-01" })
    .where(eq(commercialRiskProfilePolicyRecordsTable.id, policyIds[0]));

  await db.insert(publicEntitiesTable).values([
    {
      id: ids.publicEntity,
      officialName: "Readiness Test Entity",
      entityType: "Municipality",
      city: "New York",
      state: "NY",
    },
    {
      id: ids.otherPublicEntity,
      officialName: "Other Readiness Test Entity",
      entityType: "Municipality",
      city: "Albany",
      state: "NY",
    },
  ]);
  await db.insert(recordsRequestsTable).values([
    {
      id: ids.recordsRequest,
      publicEntityId: ids.publicEntity,
      state: "NY",
      sequenceNumber: 910001,
      shortTitle: "Readiness Test Request",
      stage: "Sent",
      status: "Open",
      requestText: "Readiness fixture",
    },
    {
      id: ids.otherRecordsRequest,
      publicEntityId: ids.otherPublicEntity,
      state: "NY",
      sequenceNumber: 910002,
      shortTitle: "Other Readiness Test Request",
      stage: "Sent",
      status: "Open",
      requestText: "Other readiness fixture",
    },
  ]);
  await db.insert(deliveriesTable).values([
    {
      id: ids.delivery,
      recordsRequestId: ids.recordsRequest,
      dateReceived: "2026-08-31",
      deliveryType: "Records produced",
      deliveryMethod: "Email",
      shortSummary: "Readiness test delivery",
    },
    {
      id: ids.otherDelivery,
      recordsRequestId: ids.otherRecordsRequest,
      dateReceived: "2026-08-31",
      deliveryType: "Records produced",
      deliveryMethod: "Email",
      shortSummary: "Other readiness test delivery",
    },
  ]);
  await db.insert(deliverySourceFilesTable).values([
    {
      id: ids.sourceFile,
      deliveryId: ids.delivery,
      objectPath: `test/readiness-${randomUUID()}`,
      originalFilename: "readiness.pdf",
      contentType: "application/pdf",
      sizeBytes: 100,
      sha256: `${ids.sourceFile}-sha`,
      storageGeneration: "1",
    },
    {
      id: ids.otherSourceFile,
      deliveryId: ids.otherDelivery,
      objectPath: `test/other-readiness-${randomUUID()}`,
      originalFilename: "other-readiness.pdf",
      contentType: "application/pdf",
      sizeBytes: 100,
      sha256: `${ids.otherSourceFile}-sha`,
      storageGeneration: "1",
    },
  ]);
  await db.insert(returnedBusinessRecordsTable).values([
    {
      id: ids.returnedBusinessRecord,
      publicEntityId: ids.publicEntity,
      recordsRequestId: ids.recordsRequest,
      deliveryId: ids.delivery,
      sourceFileId: ids.sourceFile,
      companyId: ids.company,
      businessName: "Readiness Test Returned Record",
    },
    {
      id: ids.otherReturnedBusinessRecord,
      publicEntityId: ids.otherPublicEntity,
      recordsRequestId: ids.otherRecordsRequest,
      deliveryId: ids.otherDelivery,
      sourceFileId: ids.otherSourceFile,
      companyId: ids.otherCompany,
      businessName: "Other Readiness Test Returned Record",
    },
  ]);
  await db.insert(coiRecordsTable).values([
    {
      id: ids.coiRecord,
      returnedBusinessRecordId: ids.returnedBusinessRecord,
      sourceFileId: ids.sourceFile,
      insuredName: "Readiness Test Insured",
    },
    {
      id: ids.otherCoiRecord,
      returnedBusinessRecordId: ids.otherReturnedBusinessRecord,
      sourceFileId: ids.otherSourceFile,
      insuredName: "Other Readiness Test Insured",
    },
  ]);
  await db.insert(commercialRiskProfileCoiRecordsTable).values({
    profileId: otherProfile.id,
    coiRecordId: ids.otherCoiRecord,
  });
  await db.insert(commercialRiskProfilePolicyCoiRecordsTable).values({
    policyRecordId: policyIds[0],
    coiRecordId: ids.otherCoiRecord,
  });

  const currentWithoutValidCoiResponse = await api(
    `/commercial-risk-profiles/${profile.id}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        profileStatus: "Current",
        dataAsOfDate: "2026-08-31",
      }),
    },
  );
  assert.equal(currentWithoutValidCoiResponse.status, 200);
  const currentWithoutValidCoi = await profileReadiness(profile.id);
  assert.equal(currentWithoutValidCoi.profileStatus, "Current");
  assert.equal(currentWithoutValidCoi.dataAsOfDate?.slice(0, 10), "2026-08-31");
  assert.deepEqual(
    currentWithoutValidCoi.publicationReadiness.missingRequirements,
    ["Every Policy Record must be connected to at least one COI Record"],
  );

  await db.insert(commercialRiskProfileCoiRecordsTable).values({
    profileId: profile.id,
    coiRecordId: ids.coiRecord,
  });
  await db.insert(commercialRiskProfilePolicyCoiRecordsTable).values({
    policyRecordId: policyIds[0],
    coiRecordId: ids.coiRecord,
  });

  const ready = await profileReadiness(profile.id);
  assert.equal(ready.publicationReadiness.isReady, true);
  assert.deepEqual(ready.publicationReadiness.missingRequirements, []);
  assert.equal(ready.insuranceInformation?.policyRecords[0]?.sourceReferences.length, 0);

  const missingDataDateResponse = await api(
    `/commercial-risk-profiles/${profile.id}`,
    {
      method: "PATCH",
      body: JSON.stringify({ dataAsOfDate: null }),
    },
  );
  assert.equal(missingDataDateResponse.status, 200);
  const missingDataDate = await profileReadiness(profile.id);
  assert.deepEqual(missingDataDate.publicationReadiness.missingRequirements, [
    "Data As-of Date is required",
  ]);

  await db
    .update(commercialRiskProfilePolicyRecordsTable)
    .set({ expirationDate: null })
    .where(eq(commercialRiskProfilePolicyRecordsTable.id, policyIds[0]));
  const missingXDate = await profileReadiness(profile.id);
  assert.deepEqual(missingXDate.publicationReadiness.missingRequirements, [
    "Data As-of Date is required",
    "At least one Policy Record must have an X-Date",
  ]);

  await db
    .update(commercialRiskProfilePolicyRecordsTable)
    .set({ expirationDate: "2027-01-01" })
    .where(eq(commercialRiskProfilePolicyRecordsTable.id, policyIds[0]));
  await createPolicy(profile.id, "2028-01-01");
  const missingSecondPolicyCoi = await profileReadiness(profile.id);
  assert.deepEqual(
    missingSecondPolicyCoi.publicationReadiness.missingRequirements,
    [
      "Data As-of Date is required",
      "Every Policy Record must be connected to at least one COI Record",
    ],
  );

  const unchangedStatusResponse = await api(
    `/commercial-risk-profiles/${profile.id}`,
    {
      method: "PATCH",
      body: JSON.stringify({ dataAsOfDate: "2026-08-31" }),
    },
  );
  assert.equal(unchangedStatusResponse.status, 200);
  const restored = await profileReadiness(profile.id);
  assert.equal(restored.profileStatus, "Current");
  assert.equal(restored.publicationReadiness.isReady, false);
  assert.deepEqual(restored.publicationReadiness.missingRequirements, [
    "Every Policy Record must be connected to at least one COI Record",
  ]);
});