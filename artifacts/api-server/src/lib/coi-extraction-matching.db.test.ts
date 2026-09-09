import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import {
  companiesTable,
  db,
  deliveriesTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
} from "@workspace/db";
import { deliveryCandidates } from "./coi-extraction";

test("Stage 2 COI matching is scoped to its exact originating Stage 1 request", async (context) => {
  const token = randomUUID();
  const entityId = `TEST-COI-ENTITY-${token}`;
  const stageOneId = `TEST-COI-ST1-${token}`;
  const stageTwoId = `TEST-COI-ST2-${token}`;
  const unrelatedId = `TEST-COI-OTHER-${token}`;
  const stageOneDeliveryId = `TEST-COI-ST1-DELIVERY-${token}`;
  const stageTwoDeliveryId = `TEST-COI-ST2-DELIVERY-${token}`;
  const companyIds = [
    `TEST-COI-COMPANY-${token}`,
    `TEST-COI-OTHER-COMPANY-${token}`,
  ];
  const recordIds = [
    `TEST-COI-VENDOR-${token}`,
    `TEST-COI-OTHER-VENDOR-${token}`,
  ];

  context.after(async () => {
    await db.delete(returnedBusinessRecordsTable)
      .where(inArray(returnedBusinessRecordsTable.id, recordIds));
    await db.delete(deliveriesTable)
      .where(inArray(deliveriesTable.id, [stageTwoDeliveryId, stageOneDeliveryId]));
    await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, stageTwoId));
    await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, unrelatedId));
    await db.delete(recordsRequestsTable).where(eq(recordsRequestsTable.id, stageOneId));
    await db.delete(companiesTable).where(inArray(companiesTable.id, companyIds));
    await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, entityId));
  });

  await db.insert(publicEntitiesTable).values({
    id: entityId,
    officialName: `TEST COI Entity ${token}`,
    entityType: "Test",
    state: `TEST-${token}`,
  });
  await db.insert(recordsRequestsTable).values([
    {
      id: stageOneId, publicEntityId: entityId, state: `TEST-${token}`, sequenceNumber: 1,
      shortTitle: "Synthetic Stage 1", stage: "Stage 1", status: "Open", requestText: "Synthetic",
    },
    {
      id: stageTwoId, publicEntityId: entityId, state: `TEST-${token}`, sequenceNumber: 2,
      shortTitle: "Synthetic Stage 2", stage: "Stage 2", status: "Open", requestText: "Synthetic",
      originatingStageOneRequestId: stageOneId,
    },
    {
      id: unrelatedId, publicEntityId: entityId, state: `TEST-${token}`, sequenceNumber: 3,
      shortTitle: "Synthetic unrelated", stage: "Stage 1", status: "Open", requestText: "Synthetic",
    },
  ]);
  await db.insert(deliveriesTable).values([
    {
      id: stageOneDeliveryId, recordsRequestId: stageOneId, dateReceived: "2026-01-01",
      deliveryType: "Records", deliveryMethod: "Email", shortSummary: "Synthetic Stage 1 delivery",
    },
    {
      id: stageTwoDeliveryId, recordsRequestId: stageTwoId, dateReceived: "2026-01-02",
      deliveryType: "Records", deliveryMethod: "Email", shortSummary: "Synthetic Stage 2 delivery",
    },
  ]);
  await db.insert(companiesTable).values([
    { id: companyIds[0]!, legalName: "TEST Eligible Vendor" },
    { id: companyIds[1]!, legalName: "TEST Unrelated Vendor" },
  ]);
  await db.insert(returnedBusinessRecordsTable).values([
    {
      id: recordIds[0]!, publicEntityId: entityId, recordsRequestId: stageOneId,
      deliveryId: stageOneDeliveryId, companyId: companyIds[0]!, businessName: "TEST Eligible Vendor",
    },
    {
      id: recordIds[1]!, publicEntityId: entityId, recordsRequestId: unrelatedId,
      companyId: companyIds[1]!, businessName: "TEST Unrelated Vendor",
    },
  ]);

  const candidates = await deliveryCandidates(stageTwoDeliveryId);
  assert.deepEqual(
    candidates.map((candidate) => candidate.returnedBusinessRecordId),
    [recordIds[0]],
  );
  assert.ok(!candidates.some(
    (candidate) => candidate.returnedBusinessRecordId === recordIds[1],
  ), "an unrelated request's returned business is not approval-eligible");
  assert.deepEqual(
    await deliveryCandidates(stageOneDeliveryId),
    [],
    "a delivery for a Stage 1 request is not eligible for Stage 2 COI matching",
  );

  try {
    await db.update(recordsRequestsTable)
      .set({ originatingStageOneRequestId: null })
      .where(eq(recordsRequestsTable.id, stageTwoId));
    assert.deepEqual(
      await deliveryCandidates(stageTwoDeliveryId),
      [],
      "a Stage 2 request without an explicit Stage 1 origin has no eligible Vendor",
    );

    await db.update(recordsRequestsTable)
      .set({ originatingStageOneRequestId: stageTwoId })
      .where(eq(recordsRequestsTable.id, stageTwoId));
    assert.deepEqual(
      await deliveryCandidates(stageTwoDeliveryId),
      [],
      "a Stage 2 request cannot use a non-Stage-1 origin",
    );
  } finally {
    await db.update(recordsRequestsTable)
      .set({ originatingStageOneRequestId: stageOneId })
      .where(eq(recordsRequestsTable.id, stageTwoId));
  }
});