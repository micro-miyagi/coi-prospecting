import { asc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  companiesTable,
  companyWebsitesTable,
  db,
} from "@workspace/db";

function normalize(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function isValidWebsiteUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export async function backfillCompanyWebsites(): Promise<number> {
  const legacyCompanies = await db
    .select({
      companyId: companiesTable.id,
      website: companiesTable.website,
    })
    .from(companiesTable)
    .where(sql`nullif(btrim(${companiesTable.website}), '') is not null`)
    .orderBy(asc(companiesTable.id));

  const normalizedCompanies = legacyCompanies.map((company) => ({
    companyId: company.companyId,
    website: normalize(company.website),
  }));
  const invalid = normalizedCompanies.find(
    (company) =>
      company.website !== null && !isValidWebsiteUrl(company.website),
  );
  if (invalid) {
    throw new Error(
      `Cannot backfill invalid legacy Website for Company ${invalid.companyId}`,
    );
  }

  let inserted = 0;
  for (const company of normalizedCompanies) {
    const website = company.website;
    if (!website) continue;
    const didInsert = await db.transaction(async (tx) => {
      const lockedCompany = await tx.execute(sql`
        select id
        from ${companiesTable}
        where ${companiesTable.id} = ${company.companyId}
        for update
      `);
      if (lockedCompany.rowCount !== 1) return false;
      const existing = await tx
        .select({ url: companyWebsitesTable.url })
        .from(companyWebsitesTable)
        .where(eq(companyWebsitesTable.companyId, company.companyId));
      if (existing.some((value) => value.url === website)) return false;
      await tx.insert(companyWebsitesTable).values({
        id: randomUUID(),
        companyId: company.companyId,
        url: website,
      });
      return true;
    });
    if (didInsert) inserted += 1;
  }
  return inserted;
}