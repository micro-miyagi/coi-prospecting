import assert from "node:assert/strict";
import test, { after } from "node:test";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { eq, inArray } from "drizzle-orm";
import {
  coiRecordsTable,
  commercialRiskProfileCoiRecordsTable,
  commercialRiskProfilePolicyCoiRecordsTable,
  commercialRiskProfilePolicySourceReferenceLocationsTable,
  commercialRiskProfilePolicySourceReferencesTable,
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

const companyIds: string[] = [];
const fixtureIds = {
  publicEntity: `TEST-${randomUUID()}`,
  recordsRequest: `TEST-${randomUUID()}`,
  delivery: `TEST-${randomUUID()}`,
  sourceFiles: [`TEST-${randomUUID()}`, `TEST-${randomUUID()}`],
  returnedBusinessRecord: `TEST-${randomUUID()}`,
  coiRecord: `TEST-${randomUUID()}`,
};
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
    .delete(commercialRiskProfilePolicySourceReferenceLocationsTable)
    .where(
      inArray(
        commercialRiskProfilePolicySourceReferenceLocationsTable.sourceReferenceId,
        db
          .select({ id: commercialRiskProfilePolicySourceReferencesTable.id })
          .from(commercialRiskProfilePolicySourceReferencesTable)
          .where(
            inArray(
              commercialRiskProfilePolicySourceReferencesTable.sourceFileId,
              fixtureIds.sourceFiles,
            ),
          ),
      ),
    );
  await db
    .delete(commercialRiskProfilePolicySourceReferencesTable)
    .where(
      inArray(
        commercialRiskProfilePolicySourceReferencesTable.sourceFileId,
        fixtureIds.sourceFiles,
      ),
    );
  await db
    .delete(companiesTable)
    .where(inArray(companiesTable.id, companyIds));
  await db
    .delete(coiRecordsTable)
    .where(eq(coiRecordsTable.id, fixtureIds.coiRecord));
  await db
    .delete(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, fixtureIds.returnedBusinessRecord));
  await db
    .delete(deliverySourceFilesTable)
    .where(inArray(deliverySourceFilesTable.id, fixtureIds.sourceFiles));
  await db
    .delete(deliveriesTable)
    .where(eq(deliveriesTable.id, fixtureIds.delivery));
  await db
    .delete(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, fixtureIds.recordsRequest));
  await db
    .delete(publicEntitiesTable)
    .where(eq(publicEntitiesTable.id, fixtureIds.publicEntity));
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
});

test("Policy Record Source References enforce connected COIs and persist repeatable locations", async () => {
  const companyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId);
  await db.insert(companiesTable).values({
    id: companyId,
    legalName: "Policy Source Reference API Test",
  });

  const profileResponse = await api("/commercial-risk-profiles", {
    method: "POST",
    body: JSON.stringify({ companyId }),
  });
  assert.equal(profileResponse.status, 201);
  const profile = (await profileResponse.json()) as { id: string };

  const policyResponse = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records`,
    {
      method: "POST",
      body: JSON.stringify({
        coverage: "General liability",
        carrier: "  Example Carrier  ",
        deductibleAmounts: [],
      }),
    },
  );
  assert.equal(policyResponse.status, 201);
  const policyProfile = (await policyResponse.json()) as {
    insuranceInformation: { policyRecords: Array<{ id: string }> };
  };
  const policyRecordId = policyProfile.insuranceInformation.policyRecords[0].id;

  await db.insert(publicEntitiesTable).values({
    id: fixtureIds.publicEntity,
    officialName: "Source Reference Test Entity",
    entityType: "Municipality",
    city: "New York",
    state: "NY",
  });
  await db.insert(recordsRequestsTable).values({
    id: fixtureIds.recordsRequest,
    publicEntityId: fixtureIds.publicEntity,
    state: "NY",
    sequenceNumber: 900001,
    shortTitle: "Source Reference fixtures",
    stage: "Sent",
    status: "Open",
    requestText: "Fixture",
  });
  await db.insert(deliveriesTable).values({
    id: fixtureIds.delivery,
    recordsRequestId: fixtureIds.recordsRequest,
    dateReceived: "2026-08-31",
    deliveryType: "Records produced",
    deliveryMethod: "Email",
    shortSummary: "Fixture delivery",
  });
  await db.insert(deliverySourceFilesTable).values(
    fixtureIds.sourceFiles.map((id, index) => ({
      id,
      deliveryId: fixtureIds.delivery,
      objectPath: `test/source-reference-${index}-${randomUUID()}`,
      originalFilename: `policy-${index + 1}.pdf`,
      contentType: "application/pdf",
      sizeBytes: 100,
      sha256: `${id}-sha`,
      storageGeneration: "1",
    })),
  );
  await db.insert(returnedBusinessRecordsTable).values({
    id: fixtureIds.returnedBusinessRecord,
    publicEntityId: fixtureIds.publicEntity,
    recordsRequestId: fixtureIds.recordsRequest,
    deliveryId: fixtureIds.delivery,
    sourceFileId: fixtureIds.sourceFiles[0],
    companyId,
    businessName: "Policy Source Reference Fixture",
  });
  await db.insert(coiRecordsTable).values({
    id: fixtureIds.coiRecord,
    returnedBusinessRecordId: fixtureIds.returnedBusinessRecord,
    sourceFileId: fixtureIds.sourceFiles[0],
    insuredName: "Policy Source Reference Fixture",
  });
  await db.insert(commercialRiskProfileCoiRecordsTable).values({
    profileId: profile.id,
    coiRecordId: fixtureIds.coiRecord,
  });
  await db.insert(commercialRiskProfilePolicyCoiRecordsTable).values({
    policyRecordId,
    coiRecordId: fixtureIds.coiRecord,
  });
  const invalidEnum = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/source-references`,
    {
      method: "POST",
      body: JSON.stringify({
        sourceFileId: fixtureIds.sourceFiles[0],
        mappedProfileField: "Unknown field",
        sourceLocations: ["Page 1"],
        originalValue: "GL",
        normalizedValue: "General liability",
        reviewStatus: "Extracted",
      }),
    },
  );
  assert.equal(invalidEnum.status, 400);

  const ineligibleFile = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/source-references`,
    {
      method: "POST",
      body: JSON.stringify({
        sourceFileId: fixtureIds.sourceFiles[1],
        mappedProfileField: "Coverage",
        sourceLocations: ["Page 1"],
        originalValue: "GL",
        normalizedValue: "General liability",
        reviewStatus: "Extracted",
      }),
    },
  );
  assert.equal(ineligibleFile.status, 400);

  const create = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/source-references`,
    {
      method: "POST",
      body: JSON.stringify({
        sourceFileId: ` ${fixtureIds.sourceFiles[0]} `,
        mappedProfileField: "Coverage",
        sourceLocations: [" Page 1 ", " Declarations table, row 4 "],
        originalValue: " GL ",
        normalizedValue: " General liability ",
        reviewStatus: "Extracted",
      }),
    },
  );
  const createBody = await create.text();
  assert.equal(create.status, 201, createBody);
  const createdProfile = JSON.parse(createBody) as {
    insuranceInformation: {
      policyRecords: Array<{
        id: string;
        sourceReferences: Array<{
          id: string;
          sourceFileId: string;
          sourceLocations: string[];
        }>;
      }>;
    };
  };
  const references =
    createdProfile.insuranceInformation.policyRecords[0].sourceReferences;
  assert.equal(references.length, 1);
  assert.equal(references[0].sourceFileId, fixtureIds.sourceFiles[0]);
  assert.deepEqual(references[0].sourceLocations, [
    "Page 1",
    "Declarations table, row 4",
  ]);
  const sourceReferenceId = references[0].id;

  const storedLocations = await db
    .select()
    .from(commercialRiskProfilePolicySourceReferenceLocationsTable)
    .where(
      eq(
        commercialRiskProfilePolicySourceReferenceLocationsTable.sourceReferenceId,
        sourceReferenceId,
      ),
    );
  assert.equal(storedLocations.length, 2);

  await assert.rejects(
    db
      .delete(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, fixtureIds.sourceFiles[0])),
  );

  const update = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/source-references/${sourceReferenceId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        sourceFileId: fixtureIds.sourceFiles[0],
        mappedProfileField: "Policy Number",
        sourceLocations: ["Page 3"],
        originalValue: "POL-123",
        normalizedValue: "POL-123",
        reviewStatus: "Verified",
      }),
    },
  );
  assert.equal(update.status, 200);
  const updatedProfile = (await update.json()) as typeof createdProfile;
  assert.deepEqual(
    updatedProfile.insuranceInformation.policyRecords[0].sourceReferences[0]
      .sourceLocations,
    ["Page 3"],
  );

  const crossPolicyDelete = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/POL-999999/source-references/${sourceReferenceId}`,
    { method: "DELETE" },
  );
  assert.equal(crossPolicyDelete.status, 404);

  const remove = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/source-references/${sourceReferenceId}`,
    { method: "DELETE" },
  );
  assert.equal(remove.status, 200);
  const listed = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/source-references`,
  );
  assert.equal(listed.status, 200);
  assert.deepEqual(await listed.json(), []);
});