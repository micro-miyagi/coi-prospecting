import assert from "node:assert/strict";
import test, { after } from "node:test";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { and, eq, inArray } from "drizzle-orm";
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
import {
  coiScopeConflictMessage,
  sourceReferenceChangeRequiredMessage,
} from "./policy-source-reference-guards";

const companyIds: string[] = [];
const fixtureIds = {
  publicEntity: `TEST-${randomUUID()}`,
  otherPublicEntity: `TEST-${randomUUID()}`,
  recordsRequest: `TEST-${randomUUID()}`,
  otherRecordsRequest: `TEST-${randomUUID()}`,
  delivery: `TEST-${randomUUID()}`,
  otherDelivery: `TEST-${randomUUID()}`,
  sourceFiles: [`TEST-${randomUUID()}`, `TEST-${randomUUID()}`],
  otherSourceFile: `TEST-${randomUUID()}`,
  returnedBusinessRecord: `TEST-${randomUUID()}`,
  otherReturnedBusinessRecord: `TEST-${randomUUID()}`,
  coiRecord: `TEST-${randomUUID()}`,
  supportingCoiRecord: `TEST-${randomUUID()}`,
};
let server = app.listen(0);
let address = server.address() as AddressInfo;
let baseUrl = `http://127.0.0.1:${address.port}/api`;

type SourceReferenceSnapshot = {
  policyRecordId: string;
  sourceReferenceId: string;
  sourceFileId: string;
  mappedProfileField: string;
  originalValue: string;
  normalizedValue: string;
  reviewStatus: string;
  sourceLocations: string[];
};

type ProfileWithSourceReferences = {
  insuranceInformation: {
    policyRecords: Array<{
      id: string;
      sourceReferences: Array<{
        id: string;
        policyRecordId: string;
        sourceFileId: string;
        mappedProfileField: string;
        originalValue: string;
        normalizedValue: string;
        reviewStatus: string;
        sourceLocations: string[];
      }>;
    }>;
  };
};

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

async function restartServer() {
  await closeServer();
  server = app.listen(0);
  address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}/api`;
}

function sourceReferenceSnapshot(
  profile: ProfileWithSourceReferences,
  policyRecordId: string,
): SourceReferenceSnapshot {
  const policyRecord = profile.insuranceInformation.policyRecords.find(
    (record) => record.id === policyRecordId,
  );
  assert.ok(policyRecord);
  assert.equal(policyRecord.sourceReferences.length, 1);
  const [reference] = policyRecord.sourceReferences;
  return {
    policyRecordId,
    sourceReferenceId: reference.id,
    sourceFileId: reference.sourceFileId,
    mappedProfileField: reference.mappedProfileField,
    originalValue: reference.originalValue,
    normalizedValue: reference.normalizedValue,
    reviewStatus: reference.reviewStatus,
    sourceLocations: reference.sourceLocations,
  };
}

after(async () => {
  const sourceFileIds = [...fixtureIds.sourceFiles, fixtureIds.otherSourceFile];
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
              sourceFileIds,
            ),
          ),
      ),
    );
  await db
    .delete(commercialRiskProfilePolicySourceReferencesTable)
    .where(
      inArray(
        commercialRiskProfilePolicySourceReferencesTable.sourceFileId,
        sourceFileIds,
      ),
    );
  await db.delete(companiesTable).where(inArray(companiesTable.id, companyIds));
  await db
    .delete(coiRecordsTable)
    .where(
      inArray(coiRecordsTable.id, [
        fixtureIds.coiRecord,
        fixtureIds.supportingCoiRecord,
      ]),
    );
  await db
    .delete(returnedBusinessRecordsTable)
    .where(
      inArray(returnedBusinessRecordsTable.id, [
        fixtureIds.returnedBusinessRecord,
        fixtureIds.otherReturnedBusinessRecord,
      ]),
    );
  await db
    .delete(deliverySourceFilesTable)
    .where(inArray(deliverySourceFilesTable.id, sourceFileIds));
  await db
    .delete(deliveriesTable)
    .where(
      inArray(deliveriesTable.id, [
        fixtureIds.delivery,
        fixtureIds.otherDelivery,
      ]),
    );
  await db
    .delete(recordsRequestsTable)
    .where(
      inArray(recordsRequestsTable.id, [
        fixtureIds.recordsRequest,
        fixtureIds.otherRecordsRequest,
      ]),
    );
  await db
    .delete(publicEntitiesTable)
    .where(
      inArray(publicEntitiesTable.id, [
        fixtureIds.publicEntity,
        fixtureIds.otherPublicEntity,
      ]),
    );
  await closeServer();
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

  const otherCompanyId = `TEST-${randomUUID()}`;
  companyIds.push(otherCompanyId);
  await db.insert(companiesTable).values({
    id: otherCompanyId,
    legalName: "Other Policy Source Reference Company",
  });
  const otherProfileResponse = await api("/commercial-risk-profiles", {
    method: "POST",
    body: JSON.stringify({ companyId: otherCompanyId }),
  });
  assert.equal(otherProfileResponse.status, 201);
  const otherProfile = (await otherProfileResponse.json()) as { id: string };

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
  await db.insert(publicEntitiesTable).values({
    id: fixtureIds.otherPublicEntity,
    officialName: "Other Source Reference Test Entity",
    entityType: "Municipality",
    city: "Albany",
    state: "NY",
  });
  await db.insert(recordsRequestsTable).values({
    id: fixtureIds.otherRecordsRequest,
    publicEntityId: fixtureIds.otherPublicEntity,
    state: "NY",
    sequenceNumber: 900002,
    shortTitle: "Other Source Reference fixtures",
    stage: "Sent",
    status: "Open",
    requestText: "Other fixture",
  });
  await db.insert(deliveriesTable).values({
    id: fixtureIds.otherDelivery,
    recordsRequestId: fixtureIds.otherRecordsRequest,
    dateReceived: "2026-08-31",
    deliveryType: "Records produced",
    deliveryMethod: "Email",
    shortSummary: "Other fixture delivery",
  });
  await db.insert(deliverySourceFilesTable).values({
    id: fixtureIds.otherSourceFile,
    deliveryId: fixtureIds.otherDelivery,
    objectPath: `test/source-reference-other-${randomUUID()}`,
    originalFilename: "other-policy.pdf",
    contentType: "application/pdf",
    sizeBytes: 100,
    sha256: `${fixtureIds.otherSourceFile}-sha`,
    storageGeneration: "1",
  });
  await db.insert(returnedBusinessRecordsTable).values({
    id: fixtureIds.returnedBusinessRecord,
    publicEntityId: fixtureIds.publicEntity,
    recordsRequestId: fixtureIds.recordsRequest,
    deliveryId: fixtureIds.delivery,
    sourceFileId: fixtureIds.sourceFiles[0],
    companyId,
    businessName: "Policy Source Reference Fixture",
  });
  await db.insert(returnedBusinessRecordsTable).values({
    id: fixtureIds.otherReturnedBusinessRecord,
    publicEntityId: fixtureIds.otherPublicEntity,
    recordsRequestId: fixtureIds.otherRecordsRequest,
    deliveryId: fixtureIds.otherDelivery,
    sourceFileId: fixtureIds.otherSourceFile,
    companyId: otherCompanyId,
    businessName: "Other Policy Source Reference Fixture",
  });
  const linkOtherRecord = await api(
    `/commercial-risk-profiles/${otherProfile.id}/returned-business-records`,
    {
      method: "POST",
      body: JSON.stringify({
        returnedBusinessRecordId: fixtureIds.otherReturnedBusinessRecord,
      }),
    },
  );
  assert.equal(linkOtherRecord.status, 200);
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
  const createdProfile = JSON.parse(createBody) as ProfileWithSourceReferences;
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
  const updatedProfile = (await update.json()) as ProfileWithSourceReferences;
  assert.deepEqual(
    updatedProfile.insuranceInformation.policyRecords[0].sourceReferences[0]
      .sourceLocations,
    ["Page 3"],
  );

  const beforeRestartResponse = await api(
    `/commercial-risk-profiles/${profile.id}`,
  );
  assert.equal(beforeRestartResponse.status, 200);
  const beforeRestart = sourceReferenceSnapshot(
    (await beforeRestartResponse.json()) as ProfileWithSourceReferences,
    policyRecordId,
  );
  assert.deepEqual(beforeRestart, {
    policyRecordId,
    sourceReferenceId,
    sourceFileId: fixtureIds.sourceFiles[0],
    mappedProfileField: "Policy Number",
    originalValue: "POL-123",
    normalizedValue: "POL-123",
    reviewStatus: "Verified",
    sourceLocations: ["Page 3"],
  });

  await restartServer();

  const afterRestartResponse = await api(
    `/commercial-risk-profiles/${profile.id}`,
  );
  assert.equal(afterRestartResponse.status, 200);
  const afterRestart = sourceReferenceSnapshot(
    (await afterRestartResponse.json()) as ProfileWithSourceReferences,
    policyRecordId,
  );
  assert.deepEqual(afterRestart, beforeRestart);
  console.log(
    `restart-persistence ${JSON.stringify({ before: beforeRestart, after: afterRestart })}`,
  );

  const crossPolicyDelete = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/POL-999999/source-references/${sourceReferenceId}`,
    { method: "DELETE" },
  );
  assert.equal(crossPolicyDelete.status, 404);

  const policyUnlink = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/coi-records/${fixtureIds.coiRecord}`,
    { method: "DELETE" },
  );
  assert.equal(policyUnlink.status, 409);
  assert.match(
    ((await policyUnlink.json()) as { error: string }).error,
    new RegExp(`^${sourceReferenceChangeRequiredMessage}`),
  );

  const profileUnlink = await api(
    `/commercial-risk-profiles/${profile.id}/coi-records/${fixtureIds.coiRecord}`,
    { method: "DELETE" },
  );
  assert.equal(profileUnlink.status, 409);
  assert.match(
    ((await profileUnlink.json()) as { error: string }).error,
    new RegExp(`^${sourceReferenceChangeRequiredMessage}`),
  );

  const sourceFileChange = await api(`/coi-records/${fixtureIds.coiRecord}`, {
    method: "PATCH",
    body: JSON.stringify({ sourceFileId: fixtureIds.sourceFiles[1] }),
  });
  assert.equal(sourceFileChange.status, 409);
  assert.match(
    ((await sourceFileChange.json()) as { error: string }).error,
    new RegExp(`^${sourceReferenceChangeRequiredMessage}`),
  );

  const [policyLinkAfterRejection] = await db
    .select()
    .from(commercialRiskProfilePolicyCoiRecordsTable)
    .where(
      and(
        eq(
          commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
          policyRecordId,
        ),
        eq(
          commercialRiskProfilePolicyCoiRecordsTable.coiRecordId,
          fixtureIds.coiRecord,
        ),
      ),
    );
  assert.ok(policyLinkAfterRejection);
  const [profileLinkAfterRejection] = await db
    .select()
    .from(commercialRiskProfileCoiRecordsTable)
    .where(
      and(
        eq(commercialRiskProfileCoiRecordsTable.profileId, profile.id),
        eq(
          commercialRiskProfileCoiRecordsTable.coiRecordId,
          fixtureIds.coiRecord,
        ),
      ),
    );
  assert.ok(profileLinkAfterRejection);
  const [coiAfterRejection] = await db
    .select()
    .from(coiRecordsTable)
    .where(eq(coiRecordsTable.id, fixtureIds.coiRecord));
  assert.equal(coiAfterRejection.sourceFileId, fixtureIds.sourceFiles[0]);

  const profileAfterRejectionsResponse = await api(
    `/commercial-risk-profiles/${profile.id}`,
  );
  assert.equal(profileAfterRejectionsResponse.status, 200);
  assert.deepEqual(
    sourceReferenceSnapshot(
      (await profileAfterRejectionsResponse.json()) as ProfileWithSourceReferences,
      policyRecordId,
    ),
    beforeRestart,
  );

  await db.insert(coiRecordsTable).values({
    id: fixtureIds.supportingCoiRecord,
    returnedBusinessRecordId: fixtureIds.returnedBusinessRecord,
    sourceFileId: fixtureIds.sourceFiles[0],
    insuredName: "Supporting Policy Source Reference Fixture",
  });
  await db.insert(commercialRiskProfileCoiRecordsTable).values({
    profileId: profile.id,
    coiRecordId: fixtureIds.supportingCoiRecord,
  });
  await db.insert(commercialRiskProfilePolicyCoiRecordsTable).values({
    policyRecordId,
    coiRecordId: fixtureIds.supportingCoiRecord,
  });

  const allowedPolicyUnlink = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/coi-records/${fixtureIds.coiRecord}`,
    { method: "DELETE" },
  );
  assert.equal(allowedPolicyUnlink.status, 200);
  const allowedProfileUnlink = await api(
    `/commercial-risk-profiles/${profile.id}/coi-records/${fixtureIds.coiRecord}`,
    { method: "DELETE" },
  );
  assert.equal(allowedProfileUnlink.status, 200);

  const profileAfterAllowedUnlinksResponse = await api(
    `/commercial-risk-profiles/${profile.id}`,
  );
  assert.equal(profileAfterAllowedUnlinksResponse.status, 200);
  assert.deepEqual(
    sourceReferenceSnapshot(
      (await profileAfterAllowedUnlinksResponse.json()) as ProfileWithSourceReferences,
      policyRecordId,
    ),
    beforeRestart,
  );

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

  const basePolicyUpdate = {
    coverage: "General liability",
    carrier: "Example Carrier",
    carrierIdentifier: null,
    policyNumber: null,
    effectiveDate: null,
    expirationDate: null,
    policyFormBasis: null,
    deductibleAmounts: [],
  };
  const coverageReferenceResponse = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/source-references`,
    {
      method: "POST",
      body: JSON.stringify({
        sourceFileId: fixtureIds.sourceFiles[0],
        mappedProfileField: "Coverage",
        sourceLocations: ["Page 1"],
        originalValue: "GL",
        normalizedValue: "General liability",
        reviewStatus: "Verified",
      }),
    },
  );
  assert.equal(coverageReferenceResponse.status, 201);
  const coverageReferenceProfile =
    (await coverageReferenceResponse.json()) as ProfileWithSourceReferences;
  const coverageReferenceId =
    coverageReferenceProfile.insuranceInformation.policyRecords
      .find((record) => record.id === policyRecordId)
      ?.sourceReferences.find(
        (reference) => reference.mappedProfileField === "Coverage",
      )?.id;
  assert.ok(coverageReferenceId);

  const unrelatedFieldUpdate = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        ...basePolicyUpdate,
        carrier: "Changed Carrier",
      }),
    },
  );
  assert.equal(unrelatedFieldUpdate.status, 200);

  const remainingPolicyFields = [
    ["Carrier", "Carrier", "Changed Carrier", "Another Carrier"],
    ["Carrier Identifier", "NAIC", null, "NAIC-123"],
    ["Policy Number", "POL-123", null, "POL-123"],
    ["Effective Date", "2026-01-01", null, "2026-01-01"],
    ["X-Date", "2027-01-01", null, "2027-01-01"],
    ["Policy Form / Basis", "Occurrence", null, "Occurrence"],
  ] as const;
  const referenceIdsByField = new Map<string, string>([
    ["Coverage", coverageReferenceId],
  ]);
  for (const [mappedProfileField, originalValue] of remainingPolicyFields) {
    const referenceResponse = await api(
      `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/source-references`,
      {
        method: "POST",
        body: JSON.stringify({
          sourceFileId: fixtureIds.sourceFiles[0],
          mappedProfileField,
          sourceLocations: ["Page 2"],
          originalValue,
          normalizedValue: originalValue,
          reviewStatus: "Extracted",
        }),
      },
    );
    assert.equal(referenceResponse.status, 201);
    const referenceProfile =
      (await referenceResponse.json()) as ProfileWithSourceReferences;
    const referenceId =
      referenceProfile.insuranceInformation.policyRecords
        .find((record) => record.id === policyRecordId)
        ?.sourceReferences.find(
          (reference) => reference.mappedProfileField === mappedProfileField,
        )?.id;
    assert.ok(referenceId);
    referenceIdsByField.set(mappedProfileField, referenceId);
  }

  const currentPolicyUpdate = {
    ...basePolicyUpdate,
    carrier: "Changed Carrier",
  };
  const changesByField = [
    ["Coverage", { coverage: "Commercial auto" }],
    ["Carrier", { carrier: "Another Carrier" }],
    ["Carrier Identifier", { carrierIdentifier: "NAIC-123" }],
    ["Policy Number", { policyNumber: "POL-123" }],
    ["Effective Date", { effectiveDate: "2026-01-01" }],
    ["X-Date", { expirationDate: "2027-01-01" }],
    ["Policy Form / Basis", { policyFormBasis: "Occurrence" }],
  ] as const;
  for (const [mappedProfileField, change] of changesByField) {
    const conflict = await api(
      `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ ...currentPolicyUpdate, ...change }),
      },
    );
    assert.equal(conflict.status, 409);
    assert.equal(
      ((await conflict.json()) as { error: string }).error,
      `${sourceReferenceChangeRequiredMessage} Affected Source Reference: ${referenceIdsByField.get(mappedProfileField)}.`,
    );
  }

  const unchangedWithDeductible = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        ...currentPolicyUpdate,
        deductibleAmounts: [1000],
      }),
    },
  );
  assert.equal(unchangedWithDeductible.status, 200);
  const persistedReferencesResponse = await api(
    `/commercial-risk-profiles/${profile.id}`,
  );
  assert.equal(persistedReferencesResponse.status, 200);
  const persistedReferences =
    (await persistedReferencesResponse.json()) as ProfileWithSourceReferences;
  const persistedPolicy = persistedReferences.insuranceInformation.policyRecords
    .find((record) => record.id === policyRecordId);
  assert.ok(persistedPolicy);
  assert.equal(persistedPolicy.sourceReferences.length, 7);
  assert.deepEqual(
    persistedPolicy.sourceReferences.map(
      (reference) => reference.mappedProfileField,
    ).sort(),
    [
      "Coverage",
      "Policy Number",
      "Carrier",
      "Effective Date",
      "X-Date",
      "Policy Form / Basis",
      "Carrier Identifier",
    ].sort(),
  );
  assert.equal(
    persistedPolicy.sourceReferences.find(
      (reference) => reference.mappedProfileField === "Coverage",
    )?.reviewStatus,
    "Verified",
  );

  const limitCreate = await api(
    `/commercial-risk-profiles/${profile.id}/policy-records/${policyRecordId}/limit-records`,
    {
      method: "POST",
      body: JSON.stringify({
        limitType: "Each occurrence",
        limitAmount: 1000000,
        statedLimitValue: null,
        currency: "USD",
      }),
    },
  );
  assert.equal(limitCreate.status, 201);

  const createdReferenceIds = [...referenceIdsByField.values()];
  await db
    .delete(commercialRiskProfilePolicySourceReferenceLocationsTable)
    .where(
      inArray(
        commercialRiskProfilePolicySourceReferenceLocationsTable.sourceReferenceId,
        createdReferenceIds,
      ),
    );
  await db
    .delete(commercialRiskProfilePolicySourceReferencesTable)
    .where(
      inArray(
        commercialRiskProfilePolicySourceReferencesTable.id,
        createdReferenceIds,
      ),
    );

  const validSourceFileChange = await api(
    `/coi-records/${fixtureIds.coiRecord}`,
    {
      method: "PATCH",
      body: JSON.stringify({ sourceFileId: fixtureIds.sourceFiles[1] }),
    },
  );
  assert.equal(validSourceFileChange.status, 200);

  const crossScopeChange = await api(
    `/coi-records/${fixtureIds.supportingCoiRecord}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        returnedBusinessRecordId: fixtureIds.otherReturnedBusinessRecord,
        sourceFileId: fixtureIds.otherSourceFile,
      }),
    },
  );
  assert.equal(crossScopeChange.status, 409);
  assert.equal(
    ((await crossScopeChange.json()) as { error: string }).error,
    coiScopeConflictMessage,
  );

  const [coiAfterCrossScopeRejection] = await db
    .select()
    .from(coiRecordsTable)
    .where(eq(coiRecordsTable.id, fixtureIds.supportingCoiRecord));
  assert.equal(
    coiAfterCrossScopeRejection.returnedBusinessRecordId,
    fixtureIds.returnedBusinessRecord,
  );
  assert.equal(
    coiAfterCrossScopeRejection.sourceFileId,
    fixtureIds.sourceFiles[0],
  );
});
