import assert from "node:assert/strict";
import test, { after } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import {
  db,
  companyAlternateNamesTable,
  companiesTable,
  pool,
} from "@workspace/db";
import type { Company, CompanyAlternateName } from "@workspace/api-zod";
import app from "../app";

const companyIds: string[] = [];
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
  if (companyIds.length > 0) {
    await db
      .delete(companyAlternateNamesTable)
      .where(inArray(companyAlternateNamesTable.companyId, companyIds));
    await db.delete(companiesTable).where(inArray(companiesTable.id, companyIds));
  }
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
});

test("company-scoped alternate name CRUD trims values and enforces ownership", async () => {
  const companyId = `TEST-${randomUUID()}`;
  const otherCompanyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId, otherCompanyId);

  await db.insert(companiesTable).values([
    {
      id: companyId,
      legalName: "Alternate Name API Test",
      dbaName: "Legacy Name Preserved",
      notes: "Preserve this company data",
    },
    {
      id: otherCompanyId,
      legalName: "Other Company",
    },
  ]);

  const blankCreate = await api(`/companies/${companyId}/alternate-names`, {
    method: "POST",
    body: JSON.stringify({ name: "   " }),
  });
  assert.equal(blankCreate.status, 400);

  const create = await api(`/companies/${companyId}/alternate-names`, {
    method: "POST",
    body: JSON.stringify({ name: "  Exact Name & Co.  " }),
  });
  assert.equal(create.status, 201);
  const createdCompany = (await create.json()) as Company;
  assert.equal(createdCompany.alternateNames.length, 1);
  assert.equal(createdCompany.alternateNames[0].name, "Exact Name & Co.");
  assert.equal(createdCompany.dbaName, "Legacy Name Preserved");
  const alternateNameId = createdCompany.alternateNames[0].id as string;

  const list = await api(`/companies/${companyId}/alternate-names`);
  assert.equal(list.status, 200);
  assert.deepEqual(
    ((await list.json()) as CompanyAlternateName[]).map(
      (alternateName) => alternateName.name,
    ),
    ["Exact Name & Co."],
  );

  const crossCompanyUpdate = await api(
    `/companies/${otherCompanyId}/alternate-names/${alternateNameId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ name: "Wrong Owner" }),
    },
  );
  assert.equal(crossCompanyUpdate.status, 404);

  const blankUpdate = await api(
    `/companies/${companyId}/alternate-names/${alternateNameId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ name: "  " }),
    },
  );
  assert.equal(blankUpdate.status, 400);

  const update = await api(
    `/companies/${companyId}/alternate-names/${alternateNameId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ name: "  Renamed, Inc.  " }),
    },
  );
  assert.equal(update.status, 200);
  const updatedCompany = (await update.json()) as Company;
  assert.equal(updatedCompany.alternateNames[0].name, "Renamed, Inc.");

  const legacyWrite = await api(`/companies/${companyId}`, {
    method: "PATCH",
    body: JSON.stringify({ dbaName: "Must Not Change" }),
  });
  assert.equal(legacyWrite.status, 400);

  const crossCompanyDelete = await api(
    `/companies/${otherCompanyId}/alternate-names/${alternateNameId}`,
    { method: "DELETE" },
  );
  assert.equal(crossCompanyDelete.status, 404);

  const remove = await api(
    `/companies/${companyId}/alternate-names/${alternateNameId}`,
    { method: "DELETE" },
  );
  assert.equal(remove.status, 200);
  assert.deepEqual(((await remove.json()) as Company).alternateNames, []);

  const [preservedCompany] = await db
    .select({
      legalName: companiesTable.legalName,
      dbaName: companiesTable.dbaName,
      notes: companiesTable.notes,
    })
    .from(companiesTable)
    .where(eq(companiesTable.id, companyId));
  assert.deepEqual(preservedCompany, {
    legalName: "Alternate Name API Test",
    dbaName: "Legacy Name Preserved",
    notes: "Preserve this company data",
  });
});