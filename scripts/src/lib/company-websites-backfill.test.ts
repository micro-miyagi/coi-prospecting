import assert from "node:assert/strict";
import test, { after } from "node:test";
import { inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  companiesTable,
  companyWebsitesTable,
  db,
  pool,
} from "@workspace/db";
import { backfillCompanyWebsites } from "./company-websites-backfill";

const companyIds: string[] = [];

after(async () => {
  if (companyIds.length > 0) {
    await db
      .delete(companiesTable)
      .where(inArray(companiesTable.id, companyIds));
  }
  await pool.end();
});

test("backfills trimmed legacy Company Websites once without changing the legacy column", async () => {
  const companyId = `TEST-${randomUUID()}`;
  const existingCompanyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId, existingCompanyId);
  await db.insert(companiesTable).values([
    {
      id: companyId,
      legalName: "Website Backfill Test",
      website: "  https://legacy.example.com/path  ",
    },
    {
      id: existingCompanyId,
      legalName: "Existing Website Backfill Test",
      website: " https://existing.example.com ",
    },
  ]);
  await db.insert(companyWebsitesTable).values({
    id: randomUUID(),
    companyId: existingCompanyId,
    url: "https://existing.example.com",
  });

  const concurrentResults = await Promise.all([
    backfillCompanyWebsites(),
    backfillCompanyWebsites(),
  ]);
  assert.equal(
    concurrentResults.reduce((total, value) => total + value, 0),
    1,
  );
  assert.equal(await backfillCompanyWebsites(), 0);

  const websites = await db
    .select()
    .from(companyWebsitesTable)
    .where(inArray(companyWebsitesTable.companyId, companyIds));
  assert.equal(websites.length, 2);
  assert.deepEqual(
    websites
      .map(({ companyId: id, url }) => ({ companyId: id, url }))
      .sort((a, b) => a.companyId.localeCompare(b.companyId)),
    [
      {
        companyId,
        url: "https://legacy.example.com/path",
      },
      {
        companyId: existingCompanyId,
        url: "https://existing.example.com",
      },
    ].sort((a, b) => a.companyId.localeCompare(b.companyId)),
  );

  const companies = await db
    .select({ id: companiesTable.id, website: companiesTable.website })
    .from(companiesTable)
    .where(inArray(companiesTable.id, companyIds));
  assert.equal(
    companies.find((company) => company.id === companyId)?.website,
    "  https://legacy.example.com/path  ",
  );
});

test("database rejects blank Company Website values", async () => {
  const companyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId);
  await db.insert(companiesTable).values({
    id: companyId,
    legalName: "Website Constraint Test",
  });
  await assert.rejects(
    db.insert(companyWebsitesTable).values({
      id: randomUUID(),
      companyId,
      url: " ",
    }),
  );
});

test("backfill fails before storing an invalid legacy Website", async () => {
  const companyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId);
  await db.insert(companiesTable).values({
    id: companyId,
    legalName: "Invalid Legacy Website Test",
    website: "javascript:alert(1)",
  });
  await assert.rejects(
    backfillCompanyWebsites(),
    new RegExp(`invalid legacy Website for Company ${companyId}`),
  );
  const websites = await db
    .select()
    .from(companyWebsitesTable)
    .where(inArray(companyWebsitesTable.companyId, [companyId]));
  assert.deepEqual(websites, []);
});