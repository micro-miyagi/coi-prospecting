import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import {
  companyBusinessClassificationRecordsTable,
  companiesTable,
  db,
} from "@workspace/db";
import { randomUUID } from "node:crypto";

export async function backfillCompanyBusinessClassificationRecords(): Promise<number> {
  const classificationCode =
    sql<string | null>`nullif(btrim(${companiesTable.naicsCode}), '')`;
  const classificationDescription =
    sql<string | null>`nullif(btrim(${companiesTable.naicsDescription}), '')`;

  const legacyCompanies = await db
    .select({
      companyId: companiesTable.id,
      classificationCode,
      classificationDescription,
    })
    .from(companiesTable)
    .where(
      or(
        and(
          isNotNull(companiesTable.naicsCode),
          sql`btrim(${companiesTable.naicsCode}) <> ''`,
        ),
        and(
          isNotNull(companiesTable.naicsDescription),
          sql`btrim(${companiesTable.naicsDescription}) <> ''`,
        ),
      ),
    );

  let inserted = 0;
  for (const company of legacyCompanies) {
    const [existing] = await db
      .select({ id: companyBusinessClassificationRecordsTable.id })
      .from(companyBusinessClassificationRecordsTable)
      .where(
        and(
          eq(
            companyBusinessClassificationRecordsTable.companyId,
            company.companyId,
          ),
          eq(
            companyBusinessClassificationRecordsTable.classificationSystem,
            "NAICS",
          ),
          company.classificationCode === null
            ? isNull(
                companyBusinessClassificationRecordsTable.classificationCode,
              )
            : eq(
                companyBusinessClassificationRecordsTable.classificationCode,
                company.classificationCode,
              ),
          company.classificationDescription === null
            ? isNull(
                companyBusinessClassificationRecordsTable.classificationDescription,
              )
            : eq(
                companyBusinessClassificationRecordsTable.classificationDescription,
                company.classificationDescription,
              ),
        ),
      )
      .limit(1);

    if (existing) continue;

    await db.insert(companyBusinessClassificationRecordsTable).values({
      id: randomUUID(),
      companyId: company.companyId,
      classificationSystem: "NAICS",
      classificationCode: company.classificationCode,
      classificationDescription: company.classificationDescription,
    });
    inserted += 1;
  }

  return inserted;
}