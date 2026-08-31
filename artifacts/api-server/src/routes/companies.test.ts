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
  companyWebsitesTable,
  companiesTable,
  pool,
} from "@workspace/db";
import type {
  Company,
  CompanyAlternateName,
  CompanyAddressRecord,
  CompanyBusinessClassificationRecord,
  CompanyContactRecord,
  CompanyWebsite,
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
        inArray(
          companyBusinessClassificationRecordsTable.companyId,
          companyIds,
        ),
      );
    await db
      .delete(companyAlternateNamesTable)
      .where(inArray(companyAlternateNamesTable.companyId, companyIds));
    await db
      .delete(companiesTable)
      .where(inArray(companiesTable.id, companyIds));
  }
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
});

test("Company creation ignores legacy flat contact fields", async () => {
  const response = await api("/companies", {
    method: "POST",
    body: JSON.stringify({
      legalName: "Legacy Contact Create Test",
      contactName: "Must not be saved",
      phone: "Must not be saved",
      email: "must-not-be-saved@example.com",
    }),
  });
  assert.equal(response.status, 201);
  const created = (await response.json()) as Company;
  companyIds.push(created.id);
  assert.equal(created.contactName, null);
  assert.equal(created.phone, null);
  assert.equal(created.email, null);
  assert.equal(created.contacts.length, 0);

  const [stored] = await db
    .select({
      contactName: companiesTable.contactName,
      phone: companiesTable.phone,
      email: companiesTable.email,
    })
    .from(companiesTable)
    .where(eq(companiesTable.id, created.id));
  assert.deepEqual(stored, {
    contactName: null,
    phone: null,
    email: null,
  });
});

test("Company creation and update reject the legacy flat Website field", async () => {
  const response = await api("/companies", {
    method: "POST",
    body: JSON.stringify({
      legalName: "Legacy Website Create Test",
      website: "https://must-not-be-saved.example.com",
    }),
  });
  assert.equal(response.status, 400);

  const companyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId);
  await db.insert(companiesTable).values({
    id: companyId,
    legalName: "Legacy Website Update Test",
  });
  const update = await api(`/companies/${companyId}`, {
    method: "PATCH",
    body: JSON.stringify({
      notes: "Must not be saved with invalid input",
      website: "https://must-not-be-saved.example.com",
    }),
  });
  assert.equal(update.status, 400);
  const [stored] = await db
    .select({
      website: companiesTable.website,
      notes: companiesTable.notes,
    })
    .from(companiesTable)
    .where(eq(companiesTable.id, companyId));
  assert.deepEqual(stored, { website: null, notes: null });
});

test("Company create and update reject an empty request body", async () => {
  const createResponse = await api("/companies", { method: "POST" });
  assert.equal(createResponse.status, 400);
  assert.deepEqual(await createResponse.json(), {
    error: "Company request body is required",
  });

  const companyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId);
  await db.insert(companiesTable).values({
    id: companyId,
    legalName: "Empty Body Update Test",
  });
  const updateResponse = await api(`/companies/${companyId}`, {
    method: "PATCH",
  });
  assert.equal(updateResponse.status, 400);
  assert.deepEqual(await updateResponse.json(), {
    error: "Company request body is required",
  });
});

test("company-scoped Website CRUD validates values, preserves legacy data, and nests responses", async () => {
  const companyId = `TEST-${randomUUID()}`;
  const otherCompanyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId, otherCompanyId);
  await db.insert(companiesTable).values([
    {
      id: companyId,
      legalName: "Website API Test",
      website: "https://legacy-preserved.example.com",
    },
    {
      id: otherCompanyId,
      legalName: "Other Website Company",
    },
  ]);

  for (const url of ["", "   ", "not a URL", "javascript:alert(1)"]) {
    const invalid = await api(`/companies/${companyId}/websites`, {
      method: "POST",
      body: JSON.stringify({ url }),
    });
    assert.equal(invalid.status, 400);
  }
  const missingCompany = await api(
    `/companies/TEST-${randomUUID()}/websites`,
    {
      method: "POST",
      body: JSON.stringify({ url: "https://missing.example.com" }),
    },
  );
  assert.equal(missingCompany.status, 404);

  const firstCreate = await api(`/companies/${companyId}/websites`, {
    method: "POST",
    body: JSON.stringify({ url: "  https://one.example.com/path  " }),
  });
  assert.equal(firstCreate.status, 201);
  const firstCompany = (await firstCreate.json()) as Company;
  const first = firstCompany.websites.find(
    (website) => website.url === "https://one.example.com/path",
  );
  assert.ok(first);
  assert.match(
    first.id,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );

  const secondCreate = await api(`/companies/${companyId}/websites`, {
    method: "POST",
    body: JSON.stringify({ url: "https://two.example.com" }),
  });
  assert.equal(secondCreate.status, 201);
  const withTwo = (await secondCreate.json()) as Company;
  assert.equal(withTwo.websites.length, 2);
  const second = withTwo.websites.find(
    (website) => website.url === "https://two.example.com",
  );
  assert.ok(second);

  const listedResponse = await api(`/companies/${companyId}/websites`);
  assert.equal(listedResponse.status, 200);
  const listed = (await listedResponse.json()) as CompanyWebsite[];
  assert.deepEqual(
    listed.map((website) => website.id),
    withTwo.websites.map((website) => website.id),
  );

  const companyResponse = await api(`/companies/${companyId}`);
  assert.equal(companyResponse.status, 200);
  assert.equal(((await companyResponse.json()) as Company).websites.length, 2);
  const companiesResponse = await api("/companies");
  assert.equal(companiesResponse.status, 200);
  const listedCompany = ((await companiesResponse.json()) as Company[]).find(
    (company) => company.id === companyId,
  );
  assert.equal(listedCompany?.websites.length, 2);

  const profileResponse = await api("/commercial-risk-profiles", {
    method: "POST",
    body: JSON.stringify({ companyId }),
  });
  assert.equal(profileResponse.status, 201);
  const profile = (await profileResponse.json()) as { company: Company };
  assert.deepEqual(
    profile.company.websites.map((website) => website.id),
    withTwo.websites.map((website) => website.id),
  );

  const crossCompanyUpdate = await api(
    `/companies/${otherCompanyId}/websites/${first.id}`,
    {
      method: "PATCH",
      body: JSON.stringify({ url: "https://stolen.example.com" }),
    },
  );
  assert.equal(crossCompanyUpdate.status, 404);
  const invalidUpdate = await api(
    `/companies/${companyId}/websites/${first.id}`,
    {
      method: "PATCH",
      body: JSON.stringify({ url: "  " }),
    },
  );
  assert.equal(invalidUpdate.status, 400);

  const update = await api(
    `/companies/${companyId}/websites/${first.id}`,
    {
      method: "PATCH",
      body: JSON.stringify({ url: " https://updated.example.com " }),
    },
  );
  assert.equal(update.status, 200);
  const updated = (await update.json()) as Company;
  assert.equal(
    updated.websites.find((website) => website.id === first.id)?.url,
    "https://updated.example.com",
  );

  const crossCompanyDelete = await api(
    `/companies/${otherCompanyId}/websites/${second.id}`,
    { method: "DELETE" },
  );
  assert.equal(crossCompanyDelete.status, 404);
  const remove = await api(
    `/companies/${companyId}/websites/${second.id}`,
    { method: "DELETE" },
  );
  assert.equal(remove.status, 200);
  assert.equal(((await remove.json()) as Company).websites.length, 1);

  const [preservedLegacy] = await db
    .select({ website: companiesTable.website })
    .from(companiesTable)
    .where(eq(companiesTable.id, companyId));
  assert.equal(
    preservedLegacy.website,
    "https://legacy-preserved.example.com",
  );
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
  assert.equal(
    withCode.businessClassifications[0].classificationCode,
    "023620",
  );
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

  const list = await api(`/companies/${companyId}/business-classifications`);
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

test("company-scoped Contact CRUD stores repeatable values and enforces ownership", async () => {
  const companyId = `TEST-${randomUUID()}`;
  const otherCompanyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId, otherCompanyId);
  await db.insert(companiesTable).values([
    {
      id: companyId,
      legalName: "Contact API Test",
      contactName: "Legacy Representative",
      phone: "Legacy Phone",
      email: "Legacy Email",
    },
    {
      id: otherCompanyId,
      legalName: "Other Contact Company",
    },
  ]);

  const blank = await api(`/companies/${companyId}/contacts`, {
    method: "POST",
    body: JSON.stringify({
      companyRepresentative: " ",
      representativeTitle: "",
      phones: ["  "],
      emails: [],
    }),
  });
  assert.equal(blank.status, 400);

  const create = await api(`/companies/${companyId}/contacts`, {
    method: "POST",
    body: JSON.stringify({
      companyRepresentative: "  Jordan Lee  ",
      representativeTitle: "  Risk Manager  ",
      phones: ["  +1 (203) 555-0100 ext. 8  ", "  "],
      emails: ["  Jordan.Lee+insurance@example.com  "],
    }),
  });
  assert.equal(create.status, 201);
  const withContact = (await create.json()) as Company;
  assert.equal(withContact.contacts.length, 1);
  const contact = withContact.contacts[0];
  assert.equal(contact.companyRepresentative, "Jordan Lee");
  assert.equal(contact.representativeTitle, "Risk Manager");
  assert.deepEqual(
    contact.phones.map((value) => value.value),
    ["+1 (203) 555-0100 ext. 8"],
  );
  assert.deepEqual(
    contact.emails.map((value) => value.value),
    ["Jordan.Lee+insurance@example.com"],
  );

  const list = await api(`/companies/${companyId}/contacts`);
  assert.equal(list.status, 200);
  assert.equal(((await list.json()) as CompanyContactRecord[]).length, 1);

  const crossCompanyUpdate = await api(
    `/companies/${otherCompanyId}/contacts/${contact.id}`,
    {
      method: "PATCH",
      body: JSON.stringify({ representativeTitle: "Wrong owner" }),
    },
  );
  assert.equal(crossCompanyUpdate.status, 404);

  const update = await api(`/companies/${companyId}/contacts/${contact.id}`, {
    method: "PATCH",
    body: JSON.stringify({
      companyRepresentative: null,
      representativeTitle: "  Senior Risk Manager  ",
    }),
  });
  assert.equal(update.status, 200);
  const updatedContact = ((await update.json()) as Company).contacts[0];
  assert.equal(updatedContact.companyRepresentative, null);
  assert.equal(updatedContact.representativeTitle, "Senior Risk Manager");

  const addPhone = await api(
    `/companies/${companyId}/contacts/${contact.id}/phones`,
    {
      method: "POST",
      body: JSON.stringify({ value: "  x42 / 203.555.0199  " }),
    },
  );
  assert.equal(addPhone.status, 201);
  assert.deepEqual(
    ((await addPhone.json()) as Company).contacts[0].phones.map(
      (value) => value.value,
    ),
    ["+1 (203) 555-0100 ext. 8", "x42 / 203.555.0199"],
  );

  const addEmail = await api(
    `/companies/${companyId}/contacts/${contact.id}/emails`,
    {
      method: "POST",
      body: JSON.stringify({ value: "  dispatch@example  " }),
    },
  );
  assert.equal(addEmail.status, 201);
  const withExtraEmail = (await addEmail.json()) as Company;
  assert.deepEqual(
    withExtraEmail.contacts[0].emails.map((value) => value.value),
    ["Jordan.Lee+insurance@example.com", "dispatch@example"],
  );
  const secondEmailId = withExtraEmail.contacts[0].emails[1].id;

  const crossCompanyPhoneDelete = await api(
    `/companies/${otherCompanyId}/contacts/${contact.id}/phones/${contact.phones[0].id}`,
    { method: "DELETE" },
  );
  assert.equal(crossCompanyPhoneDelete.status, 404);

  const removeEmail = await api(
    `/companies/${companyId}/contacts/${contact.id}/emails/${secondEmailId}`,
    { method: "DELETE" },
  );
  assert.equal(removeEmail.status, 200);
  assert.equal(
    ((await removeEmail.json()) as Company).contacts[0].emails.length,
    1,
  );

  const phoneOnlyCreate = await api(`/companies/${companyId}/contacts`, {
    method: "POST",
    body: JSON.stringify({ phones: ["Phone only"] }),
  });
  assert.equal(phoneOnlyCreate.status, 201);
  const phoneOnlyContact = (
    (await phoneOnlyCreate.json()) as Company
  ).contacts.find((value) =>
    value.phones.some((phone) => phone.value === "Phone only"),
  );
  assert.ok(phoneOnlyContact);
  const rejectLastValueDelete = await api(
    `/companies/${companyId}/contacts/${phoneOnlyContact.id}/phones/${phoneOnlyContact.phones[0].id}`,
    { method: "DELETE" },
  );
  assert.equal(rejectLastValueDelete.status, 400);

  const concurrentCreate = await api(`/companies/${companyId}/contacts`, {
    method: "POST",
    body: JSON.stringify({
      phones: ["Concurrent Phone"],
      emails: ["Concurrent Email"],
    }),
  });
  assert.equal(concurrentCreate.status, 201);
  const concurrentContact = (
    (await concurrentCreate.json()) as Company
  ).contacts.find((value) =>
    value.phones.some((phone) => phone.value === "Concurrent Phone"),
  );
  assert.ok(concurrentContact);
  const concurrentDeletes = await Promise.all([
    api(
      `/companies/${companyId}/contacts/${concurrentContact.id}/phones/${concurrentContact.phones[0].id}`,
      { method: "DELETE" },
    ),
    api(
      `/companies/${companyId}/contacts/${concurrentContact.id}/emails/${concurrentContact.emails[0].id}`,
      { method: "DELETE" },
    ),
  ]);
  assert.deepEqual(
    concurrentDeletes.map((response) => response.status).sort(),
    [200, 400],
  );
  const afterConcurrentDeletes = (await (
    await api(`/companies/${companyId}/contacts`)
  ).json()) as CompanyContactRecord[];
  const protectedContact = afterConcurrentDeletes.find(
    (value) => value.id === concurrentContact.id,
  );
  assert.ok(protectedContact);
  assert.equal(
    protectedContact.phones.length + protectedContact.emails.length,
    1,
  );

  const updateRaceCreate = await api(`/companies/${companyId}/contacts`, {
    method: "POST",
    body: JSON.stringify({
      companyRepresentative: "Concurrent Representative",
      phones: ["Concurrent Update Phone"],
    }),
  });
  assert.equal(updateRaceCreate.status, 201);
  const updateRaceContact = (
    (await updateRaceCreate.json()) as Company
  ).contacts.find(
    (value) => value.companyRepresentative === "Concurrent Representative",
  );
  assert.ok(updateRaceContact);
  const updateRaceResults = await Promise.all([
    api(`/companies/${companyId}/contacts/${updateRaceContact.id}`, {
      method: "PATCH",
      body: JSON.stringify({ companyRepresentative: null }),
    }),
    api(
      `/companies/${companyId}/contacts/${updateRaceContact.id}/phones/${updateRaceContact.phones[0].id}`,
      { method: "DELETE" },
    ),
  ]);
  assert.deepEqual(
    updateRaceResults.map((response) => response.status).sort(),
    [200, 400],
  );
  const afterUpdateRace = (await (
    await api(`/companies/${companyId}/contacts`)
  ).json()) as CompanyContactRecord[];
  const validUpdateRaceContact = afterUpdateRace.find(
    (value) => value.id === updateRaceContact.id,
  );
  assert.ok(validUpdateRaceContact);
  assert.equal(
    Boolean(validUpdateRaceContact.companyRepresentative) ||
      validUpdateRaceContact.phones.length > 0,
    true,
  );

  const crossCompanyDelete = await api(
    `/companies/${otherCompanyId}/contacts/${contact.id}`,
    { method: "DELETE" },
  );
  assert.equal(crossCompanyDelete.status, 404);
  const remove = await api(`/companies/${companyId}/contacts/${contact.id}`, {
    method: "DELETE",
  });
  assert.equal(remove.status, 200);
  assert.equal(
    ((await remove.json()) as Company).contacts.some(
      (value) => value.id === contact.id,
    ),
    false,
  );

  const [preservedLegacy] = await db
    .select({
      contactName: companiesTable.contactName,
      phone: companiesTable.phone,
      email: companiesTable.email,
    })
    .from(companiesTable)
    .where(eq(companiesTable.id, companyId));
  assert.deepEqual(preservedLegacy, {
    contactName: "Legacy Representative",
    phone: "Legacy Phone",
    email: "Legacy Email",
  });
});
