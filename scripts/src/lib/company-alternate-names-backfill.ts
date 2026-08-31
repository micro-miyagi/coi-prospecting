import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db, companyAlternateNamesTable, companiesTable } from "@workspace/db";
import { randomUUID } from "node:crypto";

export async function backfillCompanyAlternateNames(): Promise<number> {
  const legacyName = sql<string>`btrim(${companiesTable.dbaName})`;

  const legacyCompanies = await db
    .select({
      companyId: companiesTable.id,
      legacyName,
    })
    .from(companiesTable)
    .where(
      and(
        isNotNull(companiesTable.dbaName),
        sql`btrim(${companiesTable.dbaName}) <> ''`,
      ),
    );

  let inserted = 0;
  for (const company of legacyCompanies) {
    const [existing] = await db
      .select({ id: companyAlternateNamesTable.id })
      .from(companyAlternateNamesTable)
      .where(
        and(
          eq(companyAlternateNamesTable.companyId, company.companyId),
          eq(companyAlternateNamesTable.name, company.legacyName),
        ),
      )
      .limit(1);

    if (existing) continue;

    await db.insert(companyAlternateNamesTable).values({
      id: randomUUID(),
      companyId: company.companyId,
      name: company.legacyName,
    });
    inserted += 1;
  }

  return inserted;
}