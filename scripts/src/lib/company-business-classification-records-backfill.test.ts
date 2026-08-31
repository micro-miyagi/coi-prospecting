import assert from "node:assert/strict";
import test, { after } from "node:test";
import { eq, inArray } from "drizzle-orm";
import {
  companyBusinessClassificationRecordsTable,
  companiesTable,
  db,
  pool,
} from "@workspace/db";
import { randomUUID } from "node:crypto";
import { backfillCompanyBusinessClassificationRecords } from "./company-business-classification-records-backfill";

const companyIds: string[] = [];

after(async () => {
  if (companyIds.length > 0) {
    await db
      .delete(companyBusinessClassificationRecordsTable)
      .where(
        inArray(companyBusinessClassificationRecordsTable.companyId, companyIds),
      );
    await db.delete(companiesTable).where(inArray(companiesTable.id, companyIds));
  }
  await pool.end();
});

test("backfills one trimmed legacy classification once without changing legacy fields", async () => {
  const companyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId);

  await db.insert(companiesTable).values({
    id: companyId,
    legalName: "Classification Backfill Test Company",
    naicsCode: "  023620  ",
    naicsDescription: "  Commercial & Institutional Construction, LLC  ",
  });

  assert.equal(await backfillCompanyBusinessClassificationRecords(), 1);
  assert.equal(await backfillCompanyBusinessClassificationRecords(), 0);

  const records = await db
    .select({
      companyId: companyBusinessClassificationRecordsTable.companyId,
      classificationSystem:
        companyBusinessClassificationRecordsTable.classificationSystem,
      classificationCode:
        companyBusinessClassificationRecordsTable.classificationCode,
      classificationDescription:
        companyBusinessClassificationRecordsTable.classificationDescription,
    })
    .from(companyBusinessClassificationRecordsTable)
    .where(
      eq(companyBusinessClassificationRecordsTable.companyId, companyId),
    );
  assert.deepEqual(records, [
    {
      companyId,
      classificationSystem: "NAICS",
      classificationCode: "023620",
      classificationDescription: "Commercial & Institutional Construction, LLC",
    },
  ]);

  const [legacyCompany] = await db
    .select({
      naicsCode: companiesTable.naicsCode,
      naicsDescription: companiesTable.naicsDescription,
    })
    .from(companiesTable)
    .where(eq(companiesTable.id, companyId));
  assert.deepEqual(legacyCompany, {
    naicsCode: "  023620  ",
    naicsDescription: "  Commercial & Institutional Construction, LLC  ",
  });
});

test("database rejects unapproved systems and records with no value", async () => {
  const companyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId);
  await db.insert(companiesTable).values({
    id: companyId,
    legalName: "Classification Constraint Test Company",
  });

  await assert.rejects(
    db.insert(companyBusinessClassificationRecordsTable).values({
      id: randomUUID(),
      companyId,
      classificationSystem: "SIC",
      classificationCode: "1521",
      classificationDescription: null,
    }),
  );
  await assert.rejects(
    db.insert(companyBusinessClassificationRecordsTable).values({
      id: randomUUID(),
      companyId,
      classificationSystem: "NAICS",
      classificationCode: null,
      classificationDescription: "  ",
    }),
  );
});