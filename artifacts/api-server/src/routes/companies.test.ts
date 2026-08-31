import assert from "node:assert/strict";
import test, { after } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import {
  db,
  companyAddressRecordsTable,
  companyBusinessClassificationRecordsTable,
  companyAlternateNamesTable,
  companiesTable,
  pool,
} from "@workspace/db";
import type {
  Company,
  CompanyAlternateName,
  CompanyAddressRecord,
  CompanyBusinessClassificationRecord,
} from "@workspace/api-zod";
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
      .delete(companyAddressRecordsTable)
      .where(inArray(companyAddressRecordsTable.companyId, companyIds));
    await db
      .delete(companyBusinessClassificationRecordsTable)
      .where(
        inArray(companyBusinessClassificationRecordsTable.companyId, companyIds),
      );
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

test("company-scoped business classification CRUD preserves values and enforces ownership", async () => {
  const companyId = `TEST-${randomUUID()}`;
  const otherCompanyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId, otherCompanyId);

  await db.insert(companiesTable).values([
    {
      id: companyId,
      legalName: "Business Classification API Test",
      naicsCode: "  541330  ",
      naicsDescription: "  Legacy Engineering Services  ",
    },
    {
      id: otherCompanyId,
      legalName: "Other Classification Company",
    },
  ]);

  const missingCompany = await api(
    `/companies/TEST-${randomUUID()}/business-classifications`,
    {
      method: "POST",
      body: JSON.stringify({
        classificationSystem: "NAICS",
        classificationCode: "023620",
      }),
    },
  );
  assert.equal(missingCompany.status, 404);

  const unsupportedSystem = await api(
    `/companies/${companyId}/business-classifications`,
    {
      method: "POST",
      body: JSON.stringify({
        classificationSystem: "SIC",
        classificationCode: "1521",
      }),
    },
  );
  assert.equal(unsupportedSystem.status, 400);

  const blankCreate = await api(
    `/companies/${companyId}/business-classifications`,
    {
      method: "POST",
      body: JSON.stringify({
        classificationSystem: "NAICS",
        classificationCode: "  ",
        classificationDescription: "",
      }),
    },
  );
  assert.equal(blankCreate.status, 400);

  const codeCreate = await api(
    `/companies/${companyId}/business-classifications`,
    {
      method: "POST",
      body: JSON.stringify({
        classificationSystem: "NAICS",
        classificationCode: "  023620  ",
        classificationDescription: " ",
      }),
    },
  );
  assert.equal(codeCreate.status, 201);
  const withCode = (await codeCreate.json()) as Company;
  assert.equal(withCode.businessClassifications.length, 1);
  assert.equal(
    withCode.businessClassifications[0].classificationSystem,
    "NAICS",
  );
  assert.equal(withCode.businessClassifications[0].classificationCode, "023620");
  assert.equal(
    withCode.businessClassifications[0].classificationDescription,
    null,
  );
  const classificationId = withCode.businessClassifications[0].id;

  const descriptionCreate = await api(
    `/companies/${companyId}/business-classifications`,
    {
      method: "POST",
      body: JSON.stringify({
        classificationSystem: "NAICS",
        classificationDescription: "  Specialty Trade Contractors, Inc.  ",
      }),
    },
  );
  assert.equal(descriptionCreate.status, 201);
  const withDescription = (await descriptionCreate.json()) as Company;
  assert.equal(withDescription.businessClassifications.length, 2);
  assert.equal(
    withDescription.businessClassifications[1].classificationCode,
    null,
  );
  assert.equal(
    withDescription.businessClassifications[1].classificationDescription,
    "Specialty Trade Contractors, Inc.",
  );

  const list = await api(
    `/companies/${companyId}/business-classifications`,
  );
  assert.equal(list.status, 200);
  assert.equal(
    ((await list.json()) as CompanyBusinessClassificationRecord[]).length,
    2,
  );
  const otherList = await api(
    `/companies/${otherCompanyId}/business-classifications`,
  );
  assert.equal(otherList.status, 200);
  assert.deepEqual(await otherList.json(), []);

  const crossCompanyUpdate = await api(
    `/companies/${otherCompanyId}/business-classifications/${classificationId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        classificationSystem: "NAICS",
        classificationDescription: "Wrong owner",
      }),
    },
  );
  assert.equal(crossCompanyUpdate.status, 404);

  const update = await api(
    `/companies/${companyId}/business-classifications/${classificationId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        classificationSystem: "NAICS",
        classificationCode: "",
        classificationDescription: "  Edited Description & Detail  ",
      }),
    },
  );
  assert.equal(update.status, 200);
  const updatedCompany = (await update.json()) as Company;
  const updated = updatedCompany.businessClassifications.find(
    (classification) => classification.id === classificationId,
  );
  assert.ok(updated);
  assert.equal(updated.companyId, companyId);
  assert.equal(updated.classificationCode, null);
  assert.equal(
    updated.classificationDescription,
    "Edited Description & Detail",
  );

  const legacyWrite = await api(`/companies/${companyId}`, {
    method: "PATCH",
    body: JSON.stringify({ naicsCode: "999999" }),
  });
  assert.equal(legacyWrite.status, 400);

  const crossCompanyDelete = await api(
    `/companies/${otherCompanyId}/business-classifications/${classificationId}`,
    { method: "DELETE" },
  );
  assert.equal(crossCompanyDelete.status, 404);

  const remove = await api(
    `/companies/${companyId}/business-classifications/${classificationId}`,
    { method: "DELETE" },
  );
  assert.equal(remove.status, 200);
  const afterDelete = (await remove.json()) as Company;
  assert.equal(afterDelete.businessClassifications.length, 1);
  assert.equal(
    afterDelete.businessClassifications[0].classificationDescription,
    "Specialty Trade Contractors, Inc.",
  );

  const [preservedCompany] = await db
    .select({
      naicsCode: companiesTable.naicsCode,
      naicsDescription: companiesTable.naicsDescription,
    })
    .from(companiesTable)
    .where(eq(companiesTable.id, companyId));
  assert.deepEqual(preservedCompany, {
    naicsCode: "  541330  ",
    naicsDescription: "  Legacy Engineering Services  ",
  });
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

test("company-scoped address CRUD normalizes values and enforces ownership", async () => {
  const companyId = `TEST-${randomUUID()}`;
  const otherCompanyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId, otherCompanyId);
  await db.insert(companiesTable).values([
    {
      id: companyId,
      legalName: "Address API Test",
      streetAddress: "Legacy Street",
      city: "Legacy City",
      state: "OR",
      zipCode: "97000",
    },
    { id: otherCompanyId, legalName: "Other Address Company" },
  ]);

  const invalidType = await api(`/companies/${companyId}/addresses`, {
    method: "POST",
    body: JSON.stringify({
      addressType: "Primary",
      addressLine1: "1 Main Street",
      city: "Greenwich",
      state: "CT",
      zipCode: "06830",
    }),
  });
  assert.equal(invalidType.status, 400);

  const typeOnly = await api(`/companies/${companyId}/addresses`, {
    method: "POST",
    body: JSON.stringify({
      addressType: "Business",
    }),
  });
  assert.equal(typeOnly.status, 400);

  const blank = await api(`/companies/${companyId}/addresses`, {
    method: "POST",
    body: JSON.stringify({
      addressLine1: " ",
      addressLine2: " ",
      city: " ",
      state: " ",
      zipCode: " ",
      country: " ",
    }),
  });
  assert.equal(blank.status, 400);

  const create = await api(`/companies/${companyId}/addresses`, {
    method: "POST",
    body: JSON.stringify({
      addressType: "Business",
      addressLine2: "  Floor 2  ",
      city: "  Greenwich  ",
      state: "ct",
      country: "",
    }),
  });
  assert.equal(create.status, 201);
  const withFirstAddress = (await create.json()) as Company;
  assert.equal(withFirstAddress.addresses.length, 1);
  assert.deepEqual(
    {
      addressType: withFirstAddress.addresses[0].addressType,
      addressLine1: withFirstAddress.addresses[0].addressLine1,
      addressLine2: withFirstAddress.addresses[0].addressLine2,
      city: withFirstAddress.addresses[0].city,
      state: withFirstAddress.addresses[0].state,
      zipCode: withFirstAddress.addresses[0].zipCode,
      country: withFirstAddress.addresses[0].country,
    },
    {
      addressType: "Business",
      addressLine1: null,
      addressLine2: "Floor 2",
      city: "Greenwich",
      state: "CT",
      zipCode: null,
      country: null,
    },
  );
  const addressId = withFirstAddress.addresses[0].id;

  const second = await api(`/companies/${companyId}/addresses`, {
    method: "POST",
    body: JSON.stringify({
      addressType: "Mailing",
      addressLine1: "PO Box 14",
      city: "Stamford",
      state: "CT",
      zipCode: "06901",
      country: "USA",
    }),
  });
  assert.equal(second.status, 201);
  assert.equal(((await second.json()) as Company).addresses.length, 2);

  const list = await api(`/companies/${companyId}/addresses`);
  assert.equal(list.status, 200);
  assert.equal(((await list.json()) as CompanyAddressRecord[]).length, 2);

  const crossCompanyUpdate = await api(
    `/companies/${otherCompanyId}/addresses/${addressId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        addressLine1: "Wrong Owner",
        city: "Portland",
        state: "OR",
        zipCode: "97205",
      }),
    },
  );
  assert.equal(crossCompanyUpdate.status, 404);

  const update = await api(`/companies/${companyId}/addresses/${addressId}`, {
    method: "PATCH",
    body: JSON.stringify({
      addressType: "Insured",
      addressLine1: null,
      addressLine2: null,
      city: "Greenwich",
      state: "ny",
      zipCode: "00501",
      country: "  USA  ",
    }),
  });
  assert.equal(update.status, 200);
  const updated = ((await update.json()) as Company).addresses.find(
    (address) => address.id === addressId,
  );
  assert.ok(updated);
  assert.equal(updated.addressLine1, null);
  assert.equal(updated.addressLine2, null);
  assert.equal(updated.state, "NY");
  assert.equal(updated.zipCode, "00501");
  assert.equal(updated.country, "USA");

  const legacyWrite = await api(`/companies/${companyId}`, {
    method: "PATCH",
    body: JSON.stringify({ streetAddress: "Must Not Change" }),
  });
  assert.equal(legacyWrite.status, 400);

  const crossCompanyDelete = await api(
    `/companies/${otherCompanyId}/addresses/${addressId}`,
    { method: "DELETE" },
  );
  assert.equal(crossCompanyDelete.status, 404);

  const remove = await api(`/companies/${companyId}/addresses/${addressId}`, {
    method: "DELETE",
  });
  assert.equal(remove.status, 200);
  assert.equal(((await remove.json()) as Company).addresses.length, 1);

  const [preservedLegacy] = await db
    .select({
      streetAddress: companiesTable.streetAddress,
      city: companiesTable.city,
      state: companiesTable.state,
      zipCode: companiesTable.zipCode,
    })
    .from(companiesTable)
    .where(eq(companiesTable.id, companyId));
  assert.deepEqual(preservedLegacy, {
    streetAddress: "Legacy Street",
    city: "Legacy City",
    state: "OR",
    zipCode: "97000",
  });
});