import { asc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  companyContactEmailsTable,
  companyContactPhonesTable,
  companyContactRecordsTable,
  companiesTable,
  db,
} from "@workspace/db";

function normalize(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export async function backfillCompanyContactRecords(): Promise<number> {
  const legacyCompanies = await db
    .select({
      companyId: companiesTable.id,
      companyRepresentative: companiesTable.contactName,
      phone: companiesTable.phone,
      email: companiesTable.email,
    })
    .from(companiesTable)
    .where(
      sql`
      nullif(btrim(${companiesTable.contactName}), '') is not null
      or nullif(btrim(${companiesTable.phone}), '') is not null
      or nullif(btrim(${companiesTable.email}), '') is not null
    `,
    )
    .orderBy(asc(companiesTable.id));

  let inserted = 0;
  for (const company of legacyCompanies) {
    const companyRepresentative = normalize(company.companyRepresentative);
    const phone = normalize(company.phone);
    const email = normalize(company.email);
    const didInsert = await db.transaction(async (tx) => {
      const lockedCompany = await tx.execute(sql`
        select id
        from ${companiesTable}
        where ${companiesTable.id} = ${company.companyId}
        for update
      `);
      if (lockedCompany.rowCount !== 1) return false;
      const existingContacts = await tx
        .select({
          id: companyContactRecordsTable.id,
          companyRepresentative:
            companyContactRecordsTable.companyRepresentative,
          representativeTitle: companyContactRecordsTable.representativeTitle,
        })
        .from(companyContactRecordsTable)
        .where(eq(companyContactRecordsTable.companyId, company.companyId));

      for (const contact of existingContacts) {
        if (
          contact.companyRepresentative !== companyRepresentative ||
          contact.representativeTitle !== null
        ) {
          continue;
        }
        const [phones, emails] = await Promise.all([
          tx
            .select({ value: companyContactPhonesTable.value })
            .from(companyContactPhonesTable)
            .where(eq(companyContactPhonesTable.contactRecordId, contact.id)),
          tx
            .select({ value: companyContactEmailsTable.value })
            .from(companyContactEmailsTable)
            .where(eq(companyContactEmailsTable.contactRecordId, contact.id)),
        ]);
        if (
          (!phone || phones.some((value) => value.value === phone)) &&
          (!email || emails.some((value) => value.value === email))
        ) {
          return false;
        }
      }

      const contactRecordId = randomUUID();
      await tx.insert(companyContactRecordsTable).values({
        id: contactRecordId,
        companyId: company.companyId,
        companyRepresentative,
        representativeTitle: null,
      });
      if (phone) {
        await tx.insert(companyContactPhonesTable).values({
          id: randomUUID(),
          contactRecordId,
          value: phone,
        });
      }
      if (email) {
        await tx.insert(companyContactEmailsTable).values({
          id: randomUUID(),
          contactRecordId,
          value: email,
        });
      }
      return true;
    });
    if (didInsert) inserted += 1;
  }

  return inserted;
}
