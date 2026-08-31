import assert from "node:assert/strict";
import test, { after } from "node:test";
import { inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  companyAddressRecordsTable,
  companiesTable,
  db,
  pool,
} from "@workspace/db";
import { backfillCompanyAddressRecords } from "./company-address-records-backfill";

const companyIds: string[] = [];

after(async () => {
  if (companyIds.length > 0) {
    await db
      .delete(companyAddressRecordsTable)
      .where(inArray(companyAddressRecordsTable.companyId, companyIds));
    await db.delete(companiesTable).where(inArray(companiesTable.id, companyIds));
  }
  await pool.end();
});

test("backfills partial legacy addresses once without changing legacy columns", async () => {
  const companyId = `TEST-${randomUUID()}`;
  const existingCompanyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId, existingCompanyId);
  await db.insert(companiesTable).values([
    {
      id: companyId,
      legalName: "Address Backfill Test",
      streetAddress: "  7 Birch Lane  ",
      city: null,
      state: "  ct  ",
      zipCode: "  06830  ",
    },
    {
      id: existingCompanyId,
      legalName: "Existing Address Test",
      city: "Portland",
    },
  ]);
  await db.insert(companyAddressRecordsTable).values({
    id: randomUUID(),
    companyId: existingCompanyId,
    addressType: null,
    addressLine1: null,
    addressLine2: null,
    city: "Portland",
    state: null,
    zipCode: null,
    country: null,
  });

  assert.equal(await backfillCompanyAddressRecords(), 1);
  assert.equal(await backfillCompanyAddressRecords(), 0);

  const addresses = await db
    .select()
    .from(companyAddressRecordsTable)
    .where(inArray(companyAddressRecordsTable.companyId, companyIds));
  assert.equal(addresses.length, 2);
  const address = addresses.find((value) => value.companyId === companyId);
  assert.ok(address);
  assert.equal(address.addressLine1, "7 Birch Lane");
  assert.equal(address.city, null);
  assert.equal(address.state, "CT");
  assert.equal(address.zipCode, "06830");
  assert.equal(address.addressType, null);
  assert.equal(address.addressLine2, null);
  assert.equal(address.country, null);

  const [company] = await db
    .select()
    .from(companiesTable)
    .where(inArray(companiesTable.id, [companyId]));
  assert.equal(company.streetAddress, "  7 Birch Lane  ");
  assert.equal(company.state, "  ct  ");
  assert.equal(company.zipCode, "  06830  ");
});

test("database rejects invalid address types and records without address values", async () => {
  const companyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId);
  await db.insert(companiesTable).values({
    id: companyId,
    legalName: "Address Constraint Test",
  });

  await assert.rejects(
    db.insert(companyAddressRecordsTable).values({
      id: randomUUID(),
      companyId,
      addressType: "Primary",
      addressLine1: "1 Main Street",
    }),
  );
  await assert.rejects(
    db.insert(companyAddressRecordsTable).values({
      id: randomUUID(),
      companyId,
      addressType: "Other",
      addressLine1: " ",
      addressLine2: null,
      city: null,
      state: null,
      zipCode: null,
      country: null,
    }),
  );
});