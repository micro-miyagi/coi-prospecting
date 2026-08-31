import { asc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  companyAddressRecordsTable,
  companiesTable,
  db,
} from "@workspace/db";

function normalize(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export async function backfillCompanyAddressRecords(): Promise<number> {
  const legacyCompanies = await db
    .select({
      companyId: companiesTable.id,
      streetAddress: companiesTable.streetAddress,
      city: companiesTable.city,
      state: companiesTable.state,
      zipCode: companiesTable.zipCode,
    })
    .from(companiesTable)
    .where(sql`
      nullif(btrim(${companiesTable.streetAddress}), '') is not null
      or nullif(btrim(${companiesTable.city}), '') is not null
      or nullif(btrim(${companiesTable.state}), '') is not null
      or nullif(btrim(${companiesTable.zipCode}), '') is not null
    `)
    .orderBy(asc(companiesTable.id));

  let inserted = 0;
  for (const company of legacyCompanies) {
    const addressLine1 = normalize(company.streetAddress);
    const city = normalize(company.city);
    const state = normalize(company.state)?.toUpperCase() ?? null;
    const zipCode = normalize(company.zipCode);
    const existing = await db
      .select({
        addressType: companyAddressRecordsTable.addressType,
        addressLine1: companyAddressRecordsTable.addressLine1,
        addressLine2: companyAddressRecordsTable.addressLine2,
        city: companyAddressRecordsTable.city,
        state: companyAddressRecordsTable.state,
        zipCode: companyAddressRecordsTable.zipCode,
        country: companyAddressRecordsTable.country,
      })
      .from(companyAddressRecordsTable)
      .where(eq(companyAddressRecordsTable.companyId, company.companyId));

    if (
      existing.some(
        (address) =>
          address.addressType === null &&
          address.addressLine1 === addressLine1 &&
          address.addressLine2 === null &&
          address.city === city &&
          address.state === state &&
          address.zipCode === zipCode &&
          address.country === null,
      )
    ) {
      continue;
    }

    await db.insert(companyAddressRecordsTable).values({
      id: randomUUID(),
      companyId: company.companyId,
      addressType: null,
      addressLine1,
      addressLine2: null,
      city,
      state,
      zipCode,
      country: null,
    });
    inserted += 1;
  }

  return inserted;
}