import { and, eq, inArray } from "drizzle-orm";
import {
  coiRecordsTable,
  commercialRiskProfileCoiRecordsTable,
  commercialRiskProfileInsuranceInformationTable,
  commercialRiskProfilePolicyCoiRecordsTable,
  commercialRiskProfilePolicyRecordsTable,
  commercialRiskProfilePolicySourceReferencesTable,
  commercialRiskProfilesTable,
  db,
  returnedBusinessRecordsTable,
} from "@workspace/db";

type QueryExecutor = Pick<typeof db, "select">;

export const sourceReferenceChangeRequiredMessage =
  "Source Reference must be changed or deleted first.";

export const coiScopeConflictMessage =
  "COI must remain connected to the same Company and profile.";

type PolicyFieldValues = {
  coverage: string;
  carrier: string;
  carrierIdentifier: string | null;
  policyNumber: string | null;
  effectiveDate: string | null;
  expirationDate: string | null;
  policyFormBasis: string | null;
};

export function sourceReferenceConflictMessage(ids: string[]) {
  return `${sourceReferenceChangeRequiredMessage} Affected Source Reference${ids.length === 1 ? "" : "s"}: ${ids.join(", ")}.`;
}

export async function findInvalidatedSourceReferencesAfterPolicyFieldChange(
  executor: QueryExecutor,
  policyRecordId: string,
  current: PolicyFieldValues,
  candidate: PolicyFieldValues,
) {
  const changedFields = new Set<string>();
  if (current.coverage !== candidate.coverage) changedFields.add("Coverage");
  if (current.carrier !== candidate.carrier) changedFields.add("Carrier");
  if (current.carrierIdentifier !== candidate.carrierIdentifier) {
    changedFields.add("Carrier Identifier");
  }
  if (current.policyNumber !== candidate.policyNumber) {
    changedFields.add("Policy Number");
  }
  if (current.effectiveDate !== candidate.effectiveDate) {
    changedFields.add("Effective Date");
  }
  if (current.expirationDate !== candidate.expirationDate) {
    changedFields.add("X-Date");
  }
  if (current.policyFormBasis !== candidate.policyFormBasis) {
    changedFields.add("Policy Form / Basis");
  }
  if (changedFields.size === 0) return [];

  const references = await executor
    .select({
      id: commercialRiskProfilePolicySourceReferencesTable.id,
      mappedProfileField:
        commercialRiskProfilePolicySourceReferencesTable.mappedProfileField,
    })
    .from(commercialRiskProfilePolicySourceReferencesTable)
    .where(
      eq(
        commercialRiskProfilePolicySourceReferencesTable.policyRecordId,
        policyRecordId,
      ),
    );

  return references
    .filter((reference) => changedFields.has(reference.mappedProfileField))
    .map((reference) => reference.id);
}

async function sourceReferenceIdsForPolicies(
  executor: QueryExecutor,
  policyRecordIds: string[],
) {
  if (policyRecordIds.length === 0) return [];

  const references = await executor
    .select({
      id: commercialRiskProfilePolicySourceReferencesTable.id,
      policyRecordId:
        commercialRiskProfilePolicySourceReferencesTable.policyRecordId,
      sourceFileId:
        commercialRiskProfilePolicySourceReferencesTable.sourceFileId,
    })
    .from(commercialRiskProfilePolicySourceReferencesTable)
    .where(
      inArray(
        commercialRiskProfilePolicySourceReferencesTable.policyRecordId,
        policyRecordIds,
      ),
    );
  return references;
}

async function policyRecordIdsForCoi(
  executor: QueryExecutor,
  coiRecordId: string,
) {
  const policyLinks = await executor
    .select({
      policyRecordId: commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
    })
    .from(commercialRiskProfilePolicyCoiRecordsTable)
    .where(
      eq(commercialRiskProfilePolicyCoiRecordsTable.coiRecordId, coiRecordId),
    );
  return policyLinks.map((link) => link.policyRecordId);
}

export async function findInvalidatedSourceReferencesAfterPolicyCoiRemoval(
  executor: QueryExecutor,
  policyRecordIds: string[],
  coiRecordId: string,
) {
  const references = await sourceReferenceIdsForPolicies(
    executor,
    policyRecordIds,
  );
  if (references.length === 0) return [];

  const supportingRows = await executor
    .select({
      policyRecordId: commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
      coiRecordId: commercialRiskProfilePolicyCoiRecordsTable.coiRecordId,
      sourceFileId: coiRecordsTable.sourceFileId,
    })
    .from(commercialRiskProfilePolicyCoiRecordsTable)
    .innerJoin(
      coiRecordsTable,
      eq(
        commercialRiskProfilePolicyCoiRecordsTable.coiRecordId,
        coiRecordsTable.id,
      ),
    )
    .where(
      inArray(
        commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
        policyRecordIds,
      ),
    );

  const targetFilesByPolicy = new Map<string, Set<string>>();
  const supportedFilesByPolicy = new Map<string, Set<string>>();
  for (const row of supportingRows) {
    if (row.coiRecordId === coiRecordId) {
      const targetFiles =
        targetFilesByPolicy.get(row.policyRecordId) ?? new Set<string>();
      targetFiles.add(row.sourceFileId);
      targetFilesByPolicy.set(row.policyRecordId, targetFiles);
      continue;
    }
    const files =
      supportedFilesByPolicy.get(row.policyRecordId) ?? new Set<string>();
    files.add(row.sourceFileId);
    supportedFilesByPolicy.set(row.policyRecordId, files);
  }

  return references
    .filter(
      (reference) =>
        targetFilesByPolicy
          .get(reference.policyRecordId)
          ?.has(reference.sourceFileId) &&
        !supportedFilesByPolicy
          .get(reference.policyRecordId)
          ?.has(reference.sourceFileId),
    )
    .map((reference) => reference.id);
}

export async function findInvalidatedSourceReferencesAfterCoiSourceFileChange(
  executor: QueryExecutor,
  coiRecordId: string,
  candidateSourceFileId: string,
) {
  const policyRecordIds = await policyRecordIdsForCoi(executor, coiRecordId);
  const references = await sourceReferenceIdsForPolicies(
    executor,
    policyRecordIds,
  );
  if (references.length === 0) return [];

  const supportingRows = await executor
    .select({
      policyRecordId: commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
      coiRecordId: commercialRiskProfilePolicyCoiRecordsTable.coiRecordId,
      sourceFileId: coiRecordsTable.sourceFileId,
    })
    .from(commercialRiskProfilePolicyCoiRecordsTable)
    .innerJoin(
      coiRecordsTable,
      eq(
        commercialRiskProfilePolicyCoiRecordsTable.coiRecordId,
        coiRecordsTable.id,
      ),
    )
    .where(
      inArray(
        commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
        policyRecordIds,
      ),
    );

  const targetFilesByPolicy = new Map<string, Set<string>>();
  const supportedFilesByPolicy = new Map<string, Set<string>>();
  for (const row of supportingRows) {
    if (row.coiRecordId === coiRecordId) {
      const targetFiles =
        targetFilesByPolicy.get(row.policyRecordId) ?? new Set<string>();
      targetFiles.add(row.sourceFileId);
      targetFilesByPolicy.set(row.policyRecordId, targetFiles);
    }
    const files =
      supportedFilesByPolicy.get(row.policyRecordId) ?? new Set<string>();
    files.add(
      row.coiRecordId === coiRecordId
        ? candidateSourceFileId
        : row.sourceFileId,
    );
    supportedFilesByPolicy.set(row.policyRecordId, files);
  }

  return references
    .filter(
      (reference) =>
        targetFilesByPolicy
          .get(reference.policyRecordId)
          ?.has(reference.sourceFileId) &&
        !supportedFilesByPolicy
          .get(reference.policyRecordId)
          ?.has(reference.sourceFileId),
    )
    .map((reference) => reference.id);
}

export async function findInvalidatedSourceReferencesAfterCoiScopeChange(
  executor: QueryExecutor,
  coiRecordId: string,
) {
  const policyRecordIds = await policyRecordIdsForCoi(executor, coiRecordId);
  return findInvalidatedSourceReferencesAfterPolicyCoiRemoval(
    executor,
    policyRecordIds,
    coiRecordId,
  );
}

export async function findCoiScopeConflict(
  executor: QueryExecutor,
  coiRecordId: string,
  returnedBusinessRecordId: string,
) {
  const [returnedBusinessRecord] = await executor
    .select({
      companyId: returnedBusinessRecordsTable.companyId,
    })
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, returnedBusinessRecordId));

  if (!returnedBusinessRecord) return undefined;

  const profileLinks = await executor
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
    .where(eq(commercialRiskProfileCoiRecordsTable.coiRecordId, coiRecordId));

  const policyLinks = await executor
    .select({
      profileId: commercialRiskProfileInsuranceInformationTable.profileId,
      companyId: commercialRiskProfilesTable.companyId,
    })
    .from(commercialRiskProfilePolicyCoiRecordsTable)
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
      eq(commercialRiskProfilePolicyCoiRecordsTable.coiRecordId, coiRecordId),
    );

  const profileCompanyIds = new Map<string, string>();
  for (const link of [...profileLinks, ...policyLinks]) {
    profileCompanyIds.set(link.profileId, link.companyId);
  }

  if (
    [...profileCompanyIds.values()].some(
      (companyId) => companyId !== returnedBusinessRecord.companyId,
    )
  ) {
    return coiScopeConflictMessage;
  }

  const directlyLinkedProfileIds = new Set(
    profileLinks.map((link) => link.profileId),
  );
  if (
    policyLinks.some((link) => !directlyLinkedProfileIds.has(link.profileId))
  ) {
    return coiScopeConflictMessage;
  }

  return undefined;
}
