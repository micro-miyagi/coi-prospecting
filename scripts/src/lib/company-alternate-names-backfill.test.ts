import assert from "node:assert/strict";
import test, { after } from "node:test";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  companyAlternateNamesTable,
  companiesTable,
  pool,
} from "@workspace/db";
import { randomUUID } from "node:crypto";
import { backfillCompanyAlternateNames } from "./company-alternate-names-backfill";

const companyIds: string[] = [];

after(async () => {
  if (companyIds.length > 0) {
    await db
      .delete(companyAlternateNamesTable)
      .where(inArray(companyAlternateNamesTable.companyId, companyIds));
    await db.delete(companiesTable).where(inArray(companiesTable.id, companyIds));
  }
  await pool.end();
});

test("backfills trimmed legacy DBA values once without changing legacy data", async () => {
  const companyId = `TEST-${randomUUID()}`;
  const existingCompanyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId, existingCompanyId);

  await db.insert(companiesTable).values([
    {
      id: companyId,
      legalName: "Backfill Test Company",
      dbaName: "  Exact Legacy Name, LLC  ",
    },
    {
      id: existingCompanyId,
      legalName: "Existing Alternate Name Company",
      dbaName: "Already Copied",
    },
  ]);
  await db.insert(companyAlternateNamesTable).values({
    id: randomUUID(),
    companyId: existingCompanyId,
    name: "Already Copied",
  });

  assert.equal(await backfillCompanyAlternateNames(), 1);
  assert.equal(await backfillCompanyAlternateNames(), 0);

  const names = await db
    .select({ companyId: companyAlternateNamesTable.companyId, name: companyAlternateNamesTable.name })
    .from(companyAlternateNamesTable)
    .where(inArray(companyAlternateNamesTable.companyId, companyIds));
  assert.deepEqual(
    names.sort((left, right) => left.companyId.localeCompare(right.companyId)),
    [
      { companyId, name: "Exact Legacy Name, LLC" },
      { companyId: existingCompanyId, name: "Already Copied" },
    ].sort((left, right) => left.companyId.localeCompare(right.companyId)),
  );

  const [legacyCompany] = await db
    .select({ dbaName: companiesTable.dbaName })
    .from(companiesTable)
    .where(eq(companiesTable.id, companyId));
  assert.equal(legacyCompany.dbaName, "  Exact Legacy Name, LLC  ");
});