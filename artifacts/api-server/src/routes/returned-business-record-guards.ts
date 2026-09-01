import { eq, inArray } from "drizzle-orm";
import {
  coiRecordsTable,
  commercialRiskProfileCoiRecordsTable,
  commercialRiskProfileInsuranceInformationTable,
  commercialRiskProfilePolicyCoiRecordsTable,
  commercialRiskProfilePolicyRecordsTable,
  commercialRiskProfileReturnedBusinessRecordsTable,
  commercialRiskProfilesTable,
  db,
  deliverySourceFilesTable,
} from "@workspace/db";

type QueryExecutor = Pick<typeof db, "select">;

export const returnedBusinessRecordCompanyConflictMessage =
  "Returned Business Record Company must remain connected to every dependent profile and COI.";

export const returnedBusinessRecordEvidenceConflictMessage =
  "Returned Business Record evidence must remain compatible with every dependent COI.";

type CompanyConflicts = {
  profileIds: string[];
  coiIds: string[];
};

export async function findReturnedBusinessRecordCompanyConflicts(
  executor: QueryExecutor,
  returnedBusinessRecordId: string,
  candidateCompanyId: string | null,
): Promise<CompanyConflicts> {
  const childCois = await executor
    .select({ id: coiRecordsTable.id })
    .from(coiRecordsTable)
    .where(eq(coiRecordsTable.returnedBusinessRecordId, returnedBusinessRecordId));
  const coiIds = childCois.map((coi) => coi.id);

  const [profileRecordLinks, directCoiProfileLinks, policyCoiProfileLinks] =
    await Promise.all([
      executor
        .select({
          profileId: commercialRiskProfileReturnedBusinessRecordsTable.profileId,
          companyId: commercialRiskProfilesTable.companyId,
        })
        .from(commercialRiskProfileReturnedBusinessRecordsTable)
        .innerJoin(
          commercialRiskProfilesTable,
          eq(
            commercialRiskProfileReturnedBusinessRecordsTable.profileId,
            commercialRiskProfilesTable.id,
          ),
        )
        .where(
          eq(
            commercialRiskProfileReturnedBusinessRecordsTable.returnedBusinessRecordId,
            returnedBusinessRecordId,
          ),
        ),
      coiIds.length === 0
        ? Promise.resolve([])
        : executor
            .select({
              profileId: commercialRiskProfileCoiRecordsTable.profileId,
              companyId: commercialRiskProfilesTable.companyId,
            })
            .from(commercialRiskProfileCoiRecordsTable)
            .innerJoin(
              commercialRiskProfilesTable,
              eq(
                commercialRiskProfileCoiRecordsTable.profileId,
                commercialRiskProfilesTable.id,
              ),
            )
            .where(
              inArray(
                commercialRiskProfileCoiRecordsTable.coiRecordId,
                coiIds,
              ),
            ),
      coiIds.length === 0
        ? Promise.resolve([])
        : executor
            .select({
              profileId: commercialRiskProfileInsuranceInformationTable.profileId,
              companyId: commercialRiskProfilesTable.companyId,
            })
            .from(commercialRiskProfilePolicyCoiRecordsTable)
            .innerJoin(
              coiRecordsTable,
              eq(
                commercialRiskProfilePolicyCoiRecordsTable.coiRecordId,
                coiRecordsTable.id,
              ),
            )
            .innerJoin(
              commercialRiskProfilePolicyRecordsTable,
              eq(
                commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
                commercialRiskProfilePolicyRecordsTable.id,
              ),
            )
            .innerJoin(
              commercialRiskProfileInsuranceInformationTable,
              eq(
                commercialRiskProfilePolicyRecordsTable.insuranceInformationId,
                commercialRiskProfileInsuranceInformationTable.id,
              ),
            )
            .innerJoin(
              commercialRiskProfilesTable,
              eq(
                commercialRiskProfileInsuranceInformationTable.profileId,
                commercialRiskProfilesTable.id,
              ),
            )
            .where(
              inArray(
                commercialRiskProfilePolicyCoiRecordsTable.coiRecordId,
                coiIds,
              ),
            ),
    ]);

  const conflictingProfileIds = new Set<string>();
  for (const link of [
    ...profileRecordLinks,
    ...directCoiProfileLinks,
    ...policyCoiProfileLinks,
  ]) {
    if (candidateCompanyId === null || link.companyId !== candidateCompanyId) {
      conflictingProfileIds.add(link.profileId);
    }
  }

  return {
    profileIds: [...conflictingProfileIds],
    coiIds: candidateCompanyId === null ? coiIds : [],
  };
}

export function returnedBusinessRecordCompanyConflictDetails(
  conflicts: CompanyConflicts,
) {
  const details = [
    ...conflicts.profileIds.map((id) => `Profile ${id}`),
    ...conflicts.coiIds.map((id) => `COI ${id}`),
  ];
  return details.length > 0
    ? `${returnedBusinessRecordCompanyConflictMessage} Affected dependencies: ${details.join(", ")}.`
    : returnedBusinessRecordCompanyConflictMessage;
}

export async function findInvalidatedCoiIdsAfterReturnedBusinessRecordEvidenceChange(
  executor: QueryExecutor,
  returnedBusinessRecordId: string,
  candidateDeliveryId: string | null,
  candidateSourceFileId: string | null,
) {
  const childCois = await executor
    .select({
      id: coiRecordsTable.id,
      sourceFileId: coiRecordsTable.sourceFileId,
    })
    .from(coiRecordsTable)
    .where(eq(coiRecordsTable.returnedBusinessRecordId, returnedBusinessRecordId));
  if (childCois.length === 0) return [];

  const sourceFiles = await executor
    .select({
      id: deliverySourceFilesTable.id,
      deliveryId: deliverySourceFilesTable.deliveryId,
    })
    .from(deliverySourceFilesTable)
    .where(
      inArray(
        deliverySourceFilesTable.id,
        childCois.map((coi) => coi.sourceFileId),
      ),
    );
  const deliveryBySourceFile = new Map(
    sourceFiles.map((sourceFile) => [sourceFile.id, sourceFile.deliveryId]),
  );

  return childCois
    .filter((coi) => {
      if (candidateDeliveryId !== null) {
        return deliveryBySourceFile.get(coi.sourceFileId) !== candidateDeliveryId;
      }
      return (
        candidateSourceFileId === null ||
        coi.sourceFileId !== candidateSourceFileId
      );
    })
    .map((coi) => coi.id);
}

export function returnedBusinessRecordEvidenceConflictDetails(coiIds: string[]) {
  return `${returnedBusinessRecordEvidenceConflictMessage} Affected COI${coiIds.length === 1 ? "" : "s"}: ${coiIds.join(", ")}.`;
}