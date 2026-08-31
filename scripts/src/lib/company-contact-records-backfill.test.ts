import assert from "node:assert/strict";
import test, { after } from "node:test";
import { inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  companyContactEmailsTable,
  companyContactPhonesTable,
  companyContactRecordsTable,
  companiesTable,
  db,
  pool,
} from "@workspace/db";
import { backfillCompanyContactRecords } from "./company-contact-records-backfill";

const companyIds: string[] = [];

after(async () => {
  if (companyIds.length > 0) {
    await db
      .delete(companiesTable)
      .where(inArray(companiesTable.id, companyIds));
  }
  await pool.end();
});

test("backfills legacy Company contact values once without changing legacy columns", async () => {
  const companyId = `TEST-${randomUUID()}`;
  const existingCompanyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId, existingCompanyId);
  await db.insert(companiesTable).values([
    {
      id: companyId,
      legalName: "Contact Backfill Test",
      contactName: "  Morgan Reyes  ",
      phone: "  +1 (203) 555-0101 ext. 4  ",
      email: "  Morgan.Reyes+ops@example.com  ",
    },
    {
      id: existingCompanyId,
      legalName: "Existing Contact Backfill Test",
      contactName: null,
      phone: "  203.555.0119  ",
      email: null,
    },
  ]);
  const existingContactId = randomUUID();
  await db.insert(companyContactRecordsTable).values({
    id: existingContactId,
    companyId: existingCompanyId,
    companyRepresentative: null,
    representativeTitle: null,
  });
  await db.insert(companyContactPhonesTable).values({
    id: randomUUID(),
    contactRecordId: existingContactId,
    value: "203.555.0119",
  });

  const concurrentResults = await Promise.all([
    backfillCompanyContactRecords(),
    backfillCompanyContactRecords(),
  ]);
  assert.equal(
    concurrentResults.reduce((total, value) => total + value, 0),
    1,
  );
  assert.equal(await backfillCompanyContactRecords(), 0);

  const contacts = await db
    .select()
    .from(companyContactRecordsTable)
    .where(inArray(companyContactRecordsTable.companyId, companyIds));
  assert.equal(contacts.length, 2);
  const contact = contacts.find((value) => value.companyId === companyId);
  assert.ok(contact);
  assert.equal(contact.companyRepresentative, "Morgan Reyes");
  assert.equal(contact.representativeTitle, null);

  const phones = await db
    .select()
    .from(companyContactPhonesTable)
    .where(
      inArray(
        companyContactPhonesTable.contactRecordId,
        contacts.map((value) => value.id),
      ),
    );
  const emails = await db
    .select()
    .from(companyContactEmailsTable)
    .where(
      inArray(
        companyContactEmailsTable.contactRecordId,
        contacts.map((value) => value.id),
      ),
    );
  assert.deepEqual(
    phones.map(({ contactRecordId, value }) => ({ contactRecordId, value })),
    [
      { contactRecordId: existingContactId, value: "203.555.0119" },
      { contactRecordId: contact.id, value: "+1 (203) 555-0101 ext. 4" },
    ],
  );
  assert.deepEqual(
    emails.map(({ contactRecordId, value }) => ({ contactRecordId, value })),
    [{ contactRecordId: contact.id, value: "Morgan.Reyes+ops@example.com" }],
  );

  const companies = await db
    .select({
      id: companiesTable.id,
      contactName: companiesTable.contactName,
      phone: companiesTable.phone,
      email: companiesTable.email,
    })
    .from(companiesTable)
    .where(inArray(companiesTable.id, companyIds));
  const legacy = companies.find((value) => value.id === companyId);
  assert.deepEqual(legacy, {
    id: companyId,
    contactName: "  Morgan Reyes  ",
    phone: "  +1 (203) 555-0101 ext. 4  ",
    email: "  Morgan.Reyes+ops@example.com  ",
  });
});

test("database rejects blank Phone and Email child values", async () => {
  const companyId = `TEST-${randomUUID()}`;
  companyIds.push(companyId);
  await db.insert(companiesTable).values({
    id: companyId,
    legalName: "Contact Value Constraint Test",
  });
  const contactRecordId = randomUUID();
  await db.insert(companyContactRecordsTable).values({
    id: contactRecordId,
    companyId,
  });

  await assert.rejects(
    db.insert(companyContactPhonesTable).values({
      id: randomUUID(),
      contactRecordId,
      value: " ",
    }),
  );
  await assert.rejects(
    db.insert(companyContactEmailsTable).values({
      id: randomUUID(),
      contactRecordId,
      value: "",
    }),
  );
});
