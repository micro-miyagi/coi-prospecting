import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import { randomUUID } from "node:crypto";
import {
  CreateCommercialRiskProfileBody,
  CreateCommercialRiskProfileResponse,
  GetCommercialRiskProfileParams,
  GetCommercialRiskProfileResponse,
  LinkCommercialRiskProfileCoiRecordBody,
  LinkCommercialRiskProfileCoiRecordParams,
  LinkCommercialRiskProfileCoiRecordResponse,
  CreateCommercialRiskProfilePolicyRecordBody,
  CreateCommercialRiskProfilePolicyRecordParams,
  CreateCommercialRiskProfilePolicyRecordResponse,
  CreateCommercialRiskProfilePolicyLimitRecordBody,
  CreateCommercialRiskProfilePolicyLimitRecordParams,
  CreateCommercialRiskProfilePolicyLimitRecordResponse,
  CreateCommercialRiskProfilePolicySourceReferenceBody,
  CreateCommercialRiskProfilePolicySourceReferenceParams,
  CreateCommercialRiskProfilePolicySourceReferenceResponse,
  DeleteCommercialRiskProfilePolicyRecordParams,
  DeleteCommercialRiskProfilePolicyRecordResponse,
  DeleteCommercialRiskProfilePolicyLimitRecordParams,
  DeleteCommercialRiskProfilePolicyLimitRecordResponse,
  DeleteCommercialRiskProfilePolicySourceReferenceParams,
  DeleteCommercialRiskProfilePolicySourceReferenceResponse,
  LinkCommercialRiskProfilePolicyRecordCoiRecordBody,
  LinkCommercialRiskProfilePolicyRecordCoiRecordParams,
  LinkCommercialRiskProfilePolicyRecordCoiRecordResponse,
  LinkCommercialRiskProfileReturnedBusinessRecordBody,
  LinkCommercialRiskProfileReturnedBusinessRecordParams,
  LinkCommercialRiskProfileReturnedBusinessRecordResponse,
  ListCommercialRiskProfilesResponse,
  UnlinkCommercialRiskProfileCoiRecordParams,
  UnlinkCommercialRiskProfileCoiRecordResponse,
  UnlinkCommercialRiskProfilePolicyRecordCoiRecordParams,
  UnlinkCommercialRiskProfilePolicyRecordCoiRecordResponse,
  UnlinkCommercialRiskProfileReturnedBusinessRecordParams,
  UnlinkCommercialRiskProfileReturnedBusinessRecordResponse,
  UpsertCommercialRiskProfileInsuranceInformationBody,
  UpsertCommercialRiskProfileInsuranceInformationResponse,
  UpdateCommercialRiskProfilePolicyRecordBody,
  UpdateCommercialRiskProfilePolicyRecordParams,
  UpdateCommercialRiskProfilePolicyRecordResponse,
  UpdateCommercialRiskProfilePolicyLimitRecordBody,
  UpdateCommercialRiskProfilePolicyLimitRecordParams,
  UpdateCommercialRiskProfilePolicyLimitRecordResponse,
  UpdateCommercialRiskProfilePolicySourceReferenceBody,
  UpdateCommercialRiskProfilePolicySourceReferenceParams,
  UpdateCommercialRiskProfilePolicySourceReferenceResponse,
  UpdateCommercialRiskProfileBody,
  UpdateCommercialRiskProfileParams,
  UpdateCommercialRiskProfileResponse,
  ListCommercialRiskProfilePolicySourceReferencesParams,
  ListCommercialRiskProfilePolicySourceReferencesResponse,
} from "@workspace/api-zod";
import {
  coiRecordsTable,
  commercialRiskProfileInsuranceAgencyEmailsTable,
  commercialRiskProfileInsuranceAgencyPhonesTable,
  commercialRiskProfileInsuranceInformationTable,
  commercialRiskProfileInsuranceNamedInsuredsTable,
  commercialRiskProfileInsuranceProducerEmailsTable,
  commercialRiskProfileInsuranceProducerPhonesTable,
  commercialRiskProfileCoiRecordsTable,
  commercialRiskProfilePolicyCoiRecordsTable,
  commercialRiskProfilePolicyDeductiblesTable,
  commercialRiskProfilePolicyLimitIdCountersTable,
  commercialRiskProfilePolicyLimitRecordsTable,
  commercialRiskProfilePolicyRecordsTable,
  commercialRiskProfilePolicySourceReferenceLocationsTable,
  commercialRiskProfilePolicySourceReferencesTable,
  commercialRiskProfileReturnedBusinessRecordsTable,
  commercialRiskProfilesTable,
  companyAlternateNamesTable,
  companyAddressRecordsTable,
  companyBusinessClassificationRecordsTable,
  companyContactEmailsTable,
  companyContactPhonesTable,
  companyContactRecordsTable,
  companyWebsitesTable,
  companiesTable,
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
} from "@workspace/db";
import {
  findInvalidatedSourceReferencesAfterPolicyFieldChange,
  findInvalidatedSourceReferencesAfterPolicyCoiRemoval,
  sourceReferenceConflictMessage,
} from "./policy-source-reference-guards";

const router: IRouter = Router();

const companySelection = {
  id: companiesTable.id,
  legalName: companiesTable.legalName,
  dbaName: companiesTable.dbaName,
  streetAddress: companiesTable.streetAddress,
  city: companiesTable.city,
  state: companiesTable.state,
  zipCode: companiesTable.zipCode,
  phone: companiesTable.phone,
  email: companiesTable.email,
  website: companiesTable.website,
  contactName: companiesTable.contactName,
  naicsCode: companiesTable.naicsCode,
  naicsDescription: companiesTable.naicsDescription,
  notes: companiesTable.notes,
  excludedAt: companiesTable.excludedAt,
  createdAt: companiesTable.createdAt,
  updatedAt: companiesTable.updatedAt,
};

const addressSelection = {
  id: companyAddressRecordsTable.id,
  companyId: companyAddressRecordsTable.companyId,
  addressType: companyAddressRecordsTable.addressType,
  addressLine1: companyAddressRecordsTable.addressLine1,
  addressLine2: companyAddressRecordsTable.addressLine2,
  city: companyAddressRecordsTable.city,
  state: companyAddressRecordsTable.state,
  zipCode: companyAddressRecordsTable.zipCode,
  country: companyAddressRecordsTable.country,
  createdAt: companyAddressRecordsTable.createdAt,
  updatedAt: companyAddressRecordsTable.updatedAt,
};

const contactSelection = {
  id: companyContactRecordsTable.id,
  companyId: companyContactRecordsTable.companyId,
  companyRepresentative: companyContactRecordsTable.companyRepresentative,
  representativeTitle: companyContactRecordsTable.representativeTitle,
  createdAt: companyContactRecordsTable.createdAt,
  updatedAt: companyContactRecordsTable.updatedAt,
};

const contactPhoneSelection = {
  id: companyContactPhonesTable.id,
  contactRecordId: companyContactPhonesTable.contactRecordId,
  value: companyContactPhonesTable.value,
  createdAt: companyContactPhonesTable.createdAt,
  updatedAt: companyContactPhonesTable.updatedAt,
};

const contactEmailSelection = {
  id: companyContactEmailsTable.id,
  contactRecordId: companyContactEmailsTable.contactRecordId,
  value: companyContactEmailsTable.value,
  createdAt: companyContactEmailsTable.createdAt,
  updatedAt: companyContactEmailsTable.updatedAt,
};

const websiteSelection = {
  id: companyWebsitesTable.id,
  companyId: companyWebsitesTable.companyId,
  url: companyWebsitesTable.url,
  createdAt: companyWebsitesTable.createdAt,
  updatedAt: companyWebsitesTable.updatedAt,
};

async function listCompanyContacts(companyId: string) {
  const [contacts, phones, emails] = await Promise.all([
    db
      .select(contactSelection)
      .from(companyContactRecordsTable)
      .where(eq(companyContactRecordsTable.companyId, companyId))
      .orderBy(
        asc(companyContactRecordsTable.createdAt),
        asc(companyContactRecordsTable.companyRepresentative),
      ),
    db
      .select(contactPhoneSelection)
      .from(companyContactPhonesTable)
      .innerJoin(
        companyContactRecordsTable,
        eq(
          companyContactPhonesTable.contactRecordId,
          companyContactRecordsTable.id,
        ),
      )
      .where(eq(companyContactRecordsTable.companyId, companyId))
      .orderBy(
        asc(companyContactPhonesTable.createdAt),
        asc(companyContactPhonesTable.value),
      ),
    db
      .select(contactEmailSelection)
      .from(companyContactEmailsTable)
      .innerJoin(
        companyContactRecordsTable,
        eq(
          companyContactEmailsTable.contactRecordId,
          companyContactRecordsTable.id,
        ),
      )
      .where(eq(companyContactRecordsTable.companyId, companyId))
      .orderBy(
        asc(companyContactEmailsTable.createdAt),
        asc(companyContactEmailsTable.value),
      ),
  ]);
  const phonesByContact = new Map<string, typeof phones>();
  for (const phone of phones) {
    const values = phonesByContact.get(phone.contactRecordId) ?? [];
    values.push(phone);
    phonesByContact.set(phone.contactRecordId, values);
  }
  const emailsByContact = new Map<string, typeof emails>();
  for (const email of emails) {
    const values = emailsByContact.get(email.contactRecordId) ?? [];
    values.push(email);
    emailsByContact.set(email.contactRecordId, values);
  }
  return contacts.map((contact) => ({
    ...contact,
    phones: phonesByContact.get(contact.id) ?? [],
    emails: emailsByContact.get(contact.id) ?? [],
  }));
}

const returnedBusinessRecordSelection = {
  id: returnedBusinessRecordsTable.id,
  companyId: returnedBusinessRecordsTable.companyId,
  businessName: returnedBusinessRecordsTable.businessName,
  publicEntityId: returnedBusinessRecordsTable.publicEntityId,
  publicEntity: {
    id: publicEntitiesTable.id,
    officialName: publicEntitiesTable.officialName,
    city: publicEntitiesTable.city,
    state: publicEntitiesTable.state,
  },
  recordsRequestId: returnedBusinessRecordsTable.recordsRequestId,
  recordsRequest: {
    id: recordsRequestsTable.id,
    shortTitle: recordsRequestsTable.shortTitle,
    state: recordsRequestsTable.state,
  },
  deliveryId: returnedBusinessRecordsTable.deliveryId,
  delivery: {
    id: deliveriesTable.id,
    recordsRequestId: deliveriesTable.recordsRequestId,
    dateReceived: deliveriesTable.dateReceived,
    deliveryType: deliveriesTable.deliveryType,
    deliveryMethod: deliveriesTable.deliveryMethod,
    shortSummary: deliveriesTable.shortSummary,
  },
  sourceFileId: returnedBusinessRecordsTable.sourceFileId,
  sourceFile: {
    id: deliverySourceFilesTable.id,
    deliveryId: deliverySourceFilesTable.deliveryId,
    originalFilename: deliverySourceFilesTable.originalFilename,
    contentType: deliverySourceFilesTable.contentType,
    sizeBytes: deliverySourceFilesTable.sizeBytes,
    sha256: deliverySourceFilesTable.sha256,
    createdAt: deliverySourceFilesTable.createdAt,
  },
};

const coiRecordSelection = {
  id: coiRecordsTable.id,
  returnedBusinessRecordId: coiRecordsTable.returnedBusinessRecordId,
  returnedBusinessRecord: {
    id: returnedBusinessRecordsTable.id,
    businessName: returnedBusinessRecordsTable.businessName,
    publicEntityId: returnedBusinessRecordsTable.publicEntityId,
    recordsRequestId: returnedBusinessRecordsTable.recordsRequestId,
  },
  sourceFileId: coiRecordsTable.sourceFileId,
  sourceFile: {
    id: deliverySourceFilesTable.id,
    deliveryId: deliverySourceFilesTable.deliveryId,
    originalFilename: deliverySourceFilesTable.originalFilename,
    contentType: deliverySourceFilesTable.contentType,
    sizeBytes: deliverySourceFilesTable.sizeBytes,
    sha256: deliverySourceFilesTable.sha256,
    createdAt: deliverySourceFilesTable.createdAt,
  },
  insuredName: coiRecordsTable.insuredName,
  certificateHolder: coiRecordsTable.certificateHolder,
  certificateIssueDate: coiRecordsTable.certificateIssueDate,
  businessMatchMethod: coiRecordsTable.businessMatchMethod,
  sourceLocation: coiRecordsTable.sourceLocation,
  notes: coiRecordsTable.notes,
  createdAt: coiRecordsTable.createdAt,
  updatedAt: coiRecordsTable.updatedAt,
};

const policySourceReferenceSelection = {
  id: commercialRiskProfilePolicySourceReferencesTable.id,
  policyRecordId:
    commercialRiskProfilePolicySourceReferencesTable.policyRecordId,
  relatedInformationGroup:
    commercialRiskProfilePolicySourceReferencesTable.relatedInformationGroup,
  relatedRecordId:
    commercialRiskProfilePolicySourceReferencesTable.relatedRecordId,
  sourceFileId: commercialRiskProfilePolicySourceReferencesTable.sourceFileId,
  sourceFile: {
    id: deliverySourceFilesTable.id,
    deliveryId: deliverySourceFilesTable.deliveryId,
    originalFilename: deliverySourceFilesTable.originalFilename,
    contentType: deliverySourceFilesTable.contentType,
    sizeBytes: deliverySourceFilesTable.sizeBytes,
    sha256: deliverySourceFilesTable.sha256,
    notes: deliverySourceFilesTable.notes,
    createdAt: deliverySourceFilesTable.createdAt,
  },
  mappedProfileField:
    commercialRiskProfilePolicySourceReferencesTable.mappedProfileField,
  originalValue: commercialRiskProfilePolicySourceReferencesTable.originalValue,
  normalizedValue:
    commercialRiskProfilePolicySourceReferencesTable.normalizedValue,
  resolutionData: commercialRiskProfilePolicySourceReferencesTable.resolutionData,
  reviewStatus: commercialRiskProfilePolicySourceReferencesTable.reviewStatus,
  createdAt: commercialRiskProfilePolicySourceReferencesTable.createdAt,
  updatedAt: commercialRiskProfilePolicySourceReferencesTable.updatedAt,
};

function permanentId(): string {
  return `CRP-${randomUUID().toUpperCase()}`;
}

function policyRecordId(): string {
  const value =
    Number.parseInt(randomUUID().replaceAll("-", "").slice(0, 8), 16) %
    1_000_000;
  return `POL-${value.toString().padStart(6, "0")}`;
}

function normalizeOptional(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function normalizeLimitRecordInput(input: {
  limitType: string;
  limitAmount?: number | null;
  statedLimitValue?: string | null;
  currency?: string | null;
}) {
  if (input.limitType.trim().length === 0) {
    return { error: "Limit Type is required." } as const;
  }

  const limitAmount = input.limitAmount ?? null;
  const statedLimitValue = normalizeOptional(input.statedLimitValue);
  const currency = normalizeOptional(input.currency);
  const hasLimitAmount = limitAmount !== null;
  const hasStatedLimitValue = statedLimitValue !== null;

  if (hasLimitAmount === hasStatedLimitValue) {
    return {
      error: "Provide exactly one of Limit Amount or Stated Limit Value.",
    } as const;
  }
  if (hasLimitAmount && currency === null) {
    return {
      error: "Currency is required when Limit Amount is provided.",
    } as const;
  }
  if (hasStatedLimitValue && currency !== null) {
    return {
      error: "Currency must be blank when Stated Limit Value is provided.",
    } as const;
  }
  if (hasLimitAmount && !Number.isFinite(limitAmount)) {
    return { error: "Limit Amount must be a finite number." } as const;
  }

  return {
    limitType: input.limitType,
    limitAmount,
    statedLimitValue,
    currency,
  } as const;
}

function normalizeList(values: string[]): string[] {
  return values
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function normalizePolicySourceReferenceInput(input: {
  sourceFileId: string;
  mappedProfileField: string;
  sourceLocations: string[];
  originalValue: string;
  normalizedValue: string;
  reviewStatus: string;
}) {
  const sourceFileId = input.sourceFileId.trim();
  const sourceLocations = input.sourceLocations.map((value) => value.trim());
  const originalValue = input.originalValue.trim();
  const normalizedValue = input.normalizedValue.trim();

  if (!sourceFileId) return { error: "Source File is required." } as const;
  if (sourceLocations.some((value) => !value)) {
    return { error: "Source Locations cannot be blank." } as const;
  }
  if (!originalValue) return { error: "Original Value is required." } as const;
  if (!normalizedValue) {
    return { error: "Normalized Value is required." } as const;
  }

  return {
    sourceFileId,
    mappedProfileField: input.mappedProfileField,
    sourceLocations,
    originalValue,
    normalizedValue,
    reviewStatus: input.reviewStatus,
  } as const;
}

async function listPolicySourceReferences(policyIds: string[]) {
  if (policyIds.length === 0) return [];

  const references = await db
    .select(policySourceReferenceSelection)
    .from(commercialRiskProfilePolicySourceReferencesTable)
    .innerJoin(
      deliverySourceFilesTable,
      eq(
        commercialRiskProfilePolicySourceReferencesTable.sourceFileId,
        deliverySourceFilesTable.id,
      ),
    )
    .where(
      inArray(
        commercialRiskProfilePolicySourceReferencesTable.policyRecordId,
        policyIds,
      ),
    )
    .orderBy(asc(commercialRiskProfilePolicySourceReferencesTable.createdAt));
  if (references.length === 0) return [];

  const locations = await db
    .select()
    .from(commercialRiskProfilePolicySourceReferenceLocationsTable)
    .where(
      inArray(
        commercialRiskProfilePolicySourceReferenceLocationsTable.sourceReferenceId,
        references.map((reference) => reference.id),
      ),
    )
    .orderBy(
      asc(commercialRiskProfilePolicySourceReferenceLocationsTable.createdAt),
    );

  const locationsByReference = new Map<string, string[]>();
  for (const location of locations) {
    const values = locationsByReference.get(location.sourceReferenceId) ?? [];
    values.push(location.value);
    locationsByReference.set(location.sourceReferenceId, values);
  }

  return references.map((reference) => ({
    ...reference,
    sourceLocations: locationsByReference.get(reference.id) ?? [],
  }));
}

async function findPolicySourceReferenceForProfile(
  profileId: string,
  policyRecordIdValue: string,
  sourceReferenceId: string,
) {
  const [reference] = await db
    .select({
      id: commercialRiskProfilePolicySourceReferencesTable.id,
      policyRecordId:
        commercialRiskProfilePolicySourceReferencesTable.policyRecordId,
      sourceFileId:
        commercialRiskProfilePolicySourceReferencesTable.sourceFileId,
    })
    .from(commercialRiskProfilePolicySourceReferencesTable)
    .innerJoin(
      commercialRiskProfilePolicyRecordsTable,
      eq(
        commercialRiskProfilePolicySourceReferencesTable.policyRecordId,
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
    .where(
      and(
        eq(commercialRiskProfileInsuranceInformationTable.profileId, profileId),
        eq(
          commercialRiskProfilePolicySourceReferencesTable.policyRecordId,
          policyRecordIdValue,
        ),
        eq(
          commercialRiskProfilePolicySourceReferencesTable.id,
          sourceReferenceId,
        ),
      ),
    );
  return reference;
}

async function sourceFileIsConnectedToPolicyRecord(
  policyRecordId: string,
  sourceFileId: string,
) {
  const [sourceFile] = await db
    .select({ id: deliverySourceFilesTable.id })
    .from(commercialRiskProfilePolicyCoiRecordsTable)
    .innerJoin(
      coiRecordsTable,
      eq(
        commercialRiskProfilePolicyCoiRecordsTable.coiRecordId,
        coiRecordsTable.id,
      ),
    )
    .innerJoin(
      deliverySourceFilesTable,
      eq(coiRecordsTable.sourceFileId, deliverySourceFilesTable.id),
    )
    .where(
      and(
        eq(
          commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
          policyRecordId,
        ),
        eq(deliverySourceFilesTable.id, sourceFileId),
      ),
    );
  return Boolean(sourceFile);
}

function derivePolicyStatus(
  effectiveDate: string | null,
  expirationDate: string | null,
  dataAsOfDate: string | null,
): "Current" | "Expired" | "Future" | "Unknown" {
  if (!dataAsOfDate) return "Unknown";
  if (expirationDate && expirationDate < dataAsOfDate) return "Expired";
  if (effectiveDate && effectiveDate > dataAsOfDate) return "Future";
  if (
    effectiveDate &&
    expirationDate &&
    effectiveDate <= dataAsOfDate &&
    expirationDate >= dataAsOfDate
  ) {
    return "Current";
  }
  return "Unknown";
}

async function findInsuranceInformation(
  profileId: string,
  companyId: string,
  dataAsOfDate: string | null,
) {
  const [information] = await db
    .select({
      id: commercialRiskProfileInsuranceInformationTable.id,
      profileId: commercialRiskProfileInsuranceInformationTable.profileId,
      incumbentAgency:
        commercialRiskProfileInsuranceInformationTable.incumbentAgency,
      incumbentAgencyAddress:
        commercialRiskProfileInsuranceInformationTable.incumbentAgencyAddress,
      incumbentProducer:
        commercialRiskProfileInsuranceInformationTable.incumbentProducer,
      createdAt: commercialRiskProfileInsuranceInformationTable.createdAt,
      updatedAt: commercialRiskProfileInsuranceInformationTable.updatedAt,
    })
    .from(commercialRiskProfileInsuranceInformationTable)
    .where(
      eq(commercialRiskProfileInsuranceInformationTable.profileId, profileId),
    );

  if (!information) return null;

  const [
    namedInsureds,
    agencyPhoneNumbers,
    agencyEmailAddresses,
    producerPhoneNumbers,
    producerEmailAddresses,
    policyRecords,
  ] = await Promise.all([
    db
      .select({
        value:
          commercialRiskProfileInsuranceNamedInsuredsTable.namedInsuredAsShown,
      })
      .from(commercialRiskProfileInsuranceNamedInsuredsTable)
      .where(
        eq(
          commercialRiskProfileInsuranceNamedInsuredsTable.insuranceInformationId,
          information.id,
        ),
      )
      .orderBy(asc(commercialRiskProfileInsuranceNamedInsuredsTable.createdAt)),
    db
      .select({
        value: commercialRiskProfileInsuranceAgencyPhonesTable.phoneNumber,
      })
      .from(commercialRiskProfileInsuranceAgencyPhonesTable)
      .where(
        eq(
          commercialRiskProfileInsuranceAgencyPhonesTable.insuranceInformationId,
          information.id,
        ),
      )
      .orderBy(asc(commercialRiskProfileInsuranceAgencyPhonesTable.createdAt)),
    db
      .select({
        value: commercialRiskProfileInsuranceAgencyEmailsTable.emailAddress,
      })
      .from(commercialRiskProfileInsuranceAgencyEmailsTable)
      .where(
        eq(
          commercialRiskProfileInsuranceAgencyEmailsTable.insuranceInformationId,
          information.id,
        ),
      )
      .orderBy(asc(commercialRiskProfileInsuranceAgencyEmailsTable.createdAt)),
    db
      .select({
        value: commercialRiskProfileInsuranceProducerPhonesTable.phoneNumber,
      })
      .from(commercialRiskProfileInsuranceProducerPhonesTable)
      .where(
        eq(
          commercialRiskProfileInsuranceProducerPhonesTable.insuranceInformationId,
          information.id,
        ),
      )
      .orderBy(
        asc(commercialRiskProfileInsuranceProducerPhonesTable.createdAt),
      ),
    db
      .select({
        value: commercialRiskProfileInsuranceProducerEmailsTable.emailAddress,
      })
      .from(commercialRiskProfileInsuranceProducerEmailsTable)
      .where(
        eq(
          commercialRiskProfileInsuranceProducerEmailsTable.insuranceInformationId,
          information.id,
        ),
      )
      .orderBy(
        asc(commercialRiskProfileInsuranceProducerEmailsTable.createdAt),
      ),
    db
      .select()
      .from(commercialRiskProfilePolicyRecordsTable)
      .where(
        eq(
          commercialRiskProfilePolicyRecordsTable.insuranceInformationId,
          information.id,
        ),
      )
      .orderBy(asc(commercialRiskProfilePolicyRecordsTable.createdAt)),
  ]);

  const policyIds = policyRecords.map((record) => record.id);
  const [deductibles, policyCoiRecords, limitRecords, policySourceReferences] =
    await Promise.all([
      policyIds.length === 0
        ? []
        : db
            .select()
            .from(commercialRiskProfilePolicyDeductiblesTable)
            .where(
              inArray(
                commercialRiskProfilePolicyDeductiblesTable.policyRecordId,
                policyIds,
              ),
            )
            .orderBy(
              asc(commercialRiskProfilePolicyDeductiblesTable.createdAt),
            ),
      policyIds.length === 0
        ? []
        : db
            .select({
              policyRecordId:
                commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
              ...coiRecordSelection,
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
              returnedBusinessRecordsTable,
              eq(
                coiRecordsTable.returnedBusinessRecordId,
                returnedBusinessRecordsTable.id,
              ),
            )
            .innerJoin(
              commercialRiskProfileCoiRecordsTable,
              and(
                eq(
                  commercialRiskProfileCoiRecordsTable.coiRecordId,
                  coiRecordsTable.id,
                ),
                eq(
                  commercialRiskProfileCoiRecordsTable.profileId,
                  profileId,
                ),
              ),
            )
            .innerJoin(
              deliverySourceFilesTable,
              eq(coiRecordsTable.sourceFileId, deliverySourceFilesTable.id),
            )
            .where(
              and(
                inArray(
                  commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
                  policyIds,
                ),
                eq(returnedBusinessRecordsTable.companyId, companyId),
              ),
            )
            .orderBy(asc(commercialRiskProfilePolicyCoiRecordsTable.createdAt)),
      policyIds.length === 0
        ? []
        : db
            .select()
            .from(commercialRiskProfilePolicyLimitRecordsTable)
            .where(
              inArray(
                commercialRiskProfilePolicyLimitRecordsTable.policyRecordId,
                policyIds,
              ),
            )
            .orderBy(
              asc(commercialRiskProfilePolicyLimitRecordsTable.createdAt),
            ),
      listPolicySourceReferences(policyIds),
    ]);
  const deductiblesByPolicy = new Map<string, number[]>();
  for (const deductible of deductibles) {
    const values = deductiblesByPolicy.get(deductible.policyRecordId) ?? [];
    values.push(deductible.amount);
    deductiblesByPolicy.set(deductible.policyRecordId, values);
  }
  const coiByPolicy = new Map<string, typeof policyCoiRecords>();
  for (const linked of policyCoiRecords) {
    const values = coiByPolicy.get(linked.policyRecordId) ?? [];
    values.push(linked);
    coiByPolicy.set(linked.policyRecordId, values);
  }
  const limitsByPolicy = new Map<string, typeof limitRecords>();
  for (const limitRecord of limitRecords) {
    const values = limitsByPolicy.get(limitRecord.policyRecordId) ?? [];
    values.push(limitRecord);
    limitsByPolicy.set(limitRecord.policyRecordId, values);
  }
  const sourceReferencesByPolicy = new Map<
    string,
    (typeof policySourceReferences)[number][]
  >();
  for (const reference of policySourceReferences) {
    const values = sourceReferencesByPolicy.get(reference.policyRecordId) ?? [];
    values.push(reference);
    sourceReferencesByPolicy.set(reference.policyRecordId, values);
  }
  const policyRecordValues = policyRecords.map((record) => ({
    id: record.id,
    coverage: record.coverage,
    carrier: record.carrier,
    carrierIdentifier: record.carrierIdentifier,
    policyNumber: record.policyNumber,
    effectiveDate: record.effectiveDate,
    expirationDate: record.expirationDate,
    policyFormBasis: record.policyFormBasis,
    policyStatus: derivePolicyStatus(
      record.effectiveDate,
      record.expirationDate,
      dataAsOfDate,
    ),
    deductibleAmounts: deductiblesByPolicy.get(record.id) ?? [],
    limitRecords: limitsByPolicy.get(record.id) ?? [],
    sourceReferences: sourceReferencesByPolicy.get(record.id) ?? [],
    coiRecords: (coiByPolicy.get(record.id) ?? []).map(
      ({ policyRecordId: _policyRecordId, ...coiRecord }) => coiRecord,
    ),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }));

  return {
    ...information,
    namedInsureds: namedInsureds.map(({ value }) => value),
    agencyPhoneNumbers: agencyPhoneNumbers.map(({ value }) => value),
    agencyEmailAddresses: agencyEmailAddresses.map(({ value }) => value),
    producerPhoneNumbers: producerPhoneNumbers.map(({ value }) => value),
    producerEmailAddresses: producerEmailAddresses.map(({ value }) => value),
    policyRecords: policyRecordValues,
  };
}

function derivePublicationReadiness(
  profileStatus: string,
  dataAsOfDate: string | null,
  policyRecords: Array<{
    expirationDate: string | null;
    coiRecords: unknown[];
  }>,
) {
  const missingRequirements: string[] = [];
  if (profileStatus !== "Current") {
    missingRequirements.push("Profile status must be Current");
  }
  if (!dataAsOfDate) {
    missingRequirements.push("Data As-of Date is required");
  }
  if (policyRecords.length === 0) {
    missingRequirements.push("At least one Policy Record is required");
  }
  if (!policyRecords.some((record) => Boolean(record.expirationDate))) {
    missingRequirements.push("At least one Policy Record must have an X-Date");
  }
  if (policyRecords.some((record) => record.coiRecords.length === 0)) {
    missingRequirements.push(
      "Every Policy Record must be connected to at least one COI Record",
    );
  }

  return {
    isReady: missingRequirements.length === 0,
    missingRequirements,
  };
}

function normalizeDate(
  value: Date | string | null | undefined,
): string | null | undefined {
  if (value === undefined || value === null) return value;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value.slice(0, 10);
}

function normalizeJoinedRecord<
  T extends { delivery?: unknown; sourceFile?: unknown },
>(record: T) {
  const delivery =
    record.delivery &&
    typeof record.delivery === "object" &&
    "id" in record.delivery &&
    record.delivery.id
      ? record.delivery
      : null;
  const sourceFile =
    record.sourceFile &&
    typeof record.sourceFile === "object" &&
    "id" in record.sourceFile &&
    record.sourceFile.id
      ? record.sourceFile
      : null;
  return { ...record, delivery, sourceFile };
}

async function findProfile(id: string) {
  const [profile] = await db
    .select({
      id: commercialRiskProfilesTable.id,
      companyId: commercialRiskProfilesTable.companyId,
      profileVersion: commercialRiskProfilesTable.profileVersion,
      schemaVersion: commercialRiskProfilesTable.schemaVersion,
      profileStatus: commercialRiskProfilesTable.profileStatus,
      lastVerifiedDate: commercialRiskProfilesTable.lastVerifiedDate,
      dataAsOfDate: commercialRiskProfilesTable.dataAsOfDate,
      internalNotes: commercialRiskProfilesTable.internalNotes,
      createdAt: commercialRiskProfilesTable.createdAt,
      updatedAt: commercialRiskProfilesTable.updatedAt,
      company: companySelection,
    })
    .from(commercialRiskProfilesTable)
    .innerJoin(
      companiesTable,
      eq(commercialRiskProfilesTable.companyId, companiesTable.id),
    )
    .where(eq(commercialRiskProfilesTable.id, id));

  if (!profile) return undefined;

  const [
    companyRecords,
    alternateNames,
    businessClassifications,
    addresses,
    contacts,
    websites,
  ] = await Promise.all([
    db
      .select({ id: returnedBusinessRecordsTable.id })
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.companyId, profile.companyId)),
    db
      .select({
        id: companyAlternateNamesTable.id,
        companyId: companyAlternateNamesTable.companyId,
        name: companyAlternateNamesTable.name,
        createdAt: companyAlternateNamesTable.createdAt,
        updatedAt: companyAlternateNamesTable.updatedAt,
      })
      .from(companyAlternateNamesTable)
      .where(eq(companyAlternateNamesTable.companyId, profile.companyId))
      .orderBy(
        asc(companyAlternateNamesTable.createdAt),
        asc(companyAlternateNamesTable.name),
      ),
    db
      .select({
        id: companyBusinessClassificationRecordsTable.id,
        companyId: companyBusinessClassificationRecordsTable.companyId,
        classificationSystem:
          companyBusinessClassificationRecordsTable.classificationSystem,
        classificationCode:
          companyBusinessClassificationRecordsTable.classificationCode,
        classificationDescription:
          companyBusinessClassificationRecordsTable.classificationDescription,
        createdAt: companyBusinessClassificationRecordsTable.createdAt,
        updatedAt: companyBusinessClassificationRecordsTable.updatedAt,
      })
      .from(companyBusinessClassificationRecordsTable)
      .where(
        eq(
          companyBusinessClassificationRecordsTable.companyId,
          profile.companyId,
        ),
      )
      .orderBy(
        asc(companyBusinessClassificationRecordsTable.createdAt),
        asc(companyBusinessClassificationRecordsTable.classificationCode),
      ),
    db
      .select(addressSelection)
      .from(companyAddressRecordsTable)
      .where(eq(companyAddressRecordsTable.companyId, profile.companyId))
      .orderBy(
        asc(companyAddressRecordsTable.createdAt),
        asc(companyAddressRecordsTable.addressType),
        asc(companyAddressRecordsTable.addressLine1),
      ),
    listCompanyContacts(profile.companyId),
    db
      .select(websiteSelection)
      .from(companyWebsitesTable)
      .where(eq(companyWebsitesTable.companyId, profile.companyId))
      .orderBy(
        asc(companyWebsitesTable.createdAt),
        asc(companyWebsitesTable.url),
      ),
  ]);

  const records = await db
    .select(returnedBusinessRecordSelection)
    .from(commercialRiskProfileReturnedBusinessRecordsTable)
    .innerJoin(
      returnedBusinessRecordsTable,
      eq(
        commercialRiskProfileReturnedBusinessRecordsTable.returnedBusinessRecordId,
        returnedBusinessRecordsTable.id,
      ),
    )
    .innerJoin(
      publicEntitiesTable,
      eq(returnedBusinessRecordsTable.publicEntityId, publicEntitiesTable.id),
    )
    .innerJoin(
      recordsRequestsTable,
      eq(
        returnedBusinessRecordsTable.recordsRequestId,
        recordsRequestsTable.id,
      ),
    )
    .leftJoin(
      deliveriesTable,
      eq(returnedBusinessRecordsTable.deliveryId, deliveriesTable.id),
    )
    .leftJoin(
      deliverySourceFilesTable,
      eq(
        returnedBusinessRecordsTable.sourceFileId,
        deliverySourceFilesTable.id,
      ),
    )
    .where(eq(commercialRiskProfileReturnedBusinessRecordsTable.profileId, id))
    .orderBy(
      asc(commercialRiskProfileReturnedBusinessRecordsTable.createdAt),
      asc(returnedBusinessRecordsTable.businessName),
    );

  const recordIds = records.map((record) => record.id);
  const supportingCoiRecords =
    recordIds.length === 0
      ? []
      : await db
          .select({
            id: coiRecordsTable.id,
            returnedBusinessRecordId: coiRecordsTable.returnedBusinessRecordId,
            insuredName: coiRecordsTable.insuredName,
            sourceFileId: coiRecordsTable.sourceFileId,
            certificateIssueDate: coiRecordsTable.certificateIssueDate,
            sourceLocation: coiRecordsTable.sourceLocation,
          })
          .from(coiRecordsTable)
          .where(inArray(coiRecordsTable.returnedBusinessRecordId, recordIds))
          .orderBy(asc(coiRecordsTable.createdAt));

  const coiByRecord = new Map<string, typeof supportingCoiRecords>();
  for (const coiRecord of supportingCoiRecords) {
    const current = coiByRecord.get(coiRecord.returnedBusinessRecordId) ?? [];
    current.push(coiRecord);
    coiByRecord.set(coiRecord.returnedBusinessRecordId, current);
  }

  const returnedBusinessRecords = records.map((record) => ({
    ...normalizeJoinedRecord(record),
    companyId: record.companyId ?? profile.companyId,
    coiRecords: (coiByRecord.get(record.id) ?? []).map(
      ({ returnedBusinessRecordId: _returnedBusinessRecordId, ...coiRecord }) =>
        coiRecord,
    ),
  }));

  const coiRecords = await db
    .select(coiRecordSelection)
    .from(commercialRiskProfileCoiRecordsTable)
    .innerJoin(
      coiRecordsTable,
      eq(commercialRiskProfileCoiRecordsTable.coiRecordId, coiRecordsTable.id),
    )
    .innerJoin(
      returnedBusinessRecordsTable,
      eq(
        coiRecordsTable.returnedBusinessRecordId,
        returnedBusinessRecordsTable.id,
      ),
    )
    .innerJoin(
      deliverySourceFilesTable,
      eq(coiRecordsTable.sourceFileId, deliverySourceFilesTable.id),
    )
    .where(eq(commercialRiskProfileCoiRecordsTable.profileId, id))
    .orderBy(
      asc(commercialRiskProfileCoiRecordsTable.createdAt),
      asc(coiRecordsTable.insuredName),
    );

  const insuranceInformation = await findInsuranceInformation(
    id,
    profile.companyId,
    profile.dataAsOfDate,
  );
  const publicationReadiness = derivePublicationReadiness(
    profile.profileStatus,
    profile.dataAsOfDate,
    insuranceInformation?.policyRecords ?? [],
  );
  const { company: _company, ...profileFields } = profile;
  return {
    ...profileFields,
    publicationReadiness,
    companyName: profile.company.legalName,
    company: {
      ...profile.company,
      alternateNames,
      businessClassifications,
      addresses,
      contacts,
      websites,
      returnedBusinessRecordCount: companyRecords.length,
    },
    returnedBusinessRecords,
    coiRecords,
    insuranceInformation,
    returnedBusinessRecordCount: returnedBusinessRecords.length,
    coiRecordCount: coiRecords.length,
  };
}

async function findProfileOrRespond(id: string, res: Response) {
  const profile = await findProfile(id);
  if (!profile) {
    res.status(404).json({ error: "Commercial risk profile not found" });
    return undefined;
  }
  return profile;
}

async function findCompany(id: string) {
  const [company] = await db
    .select(companySelection)
    .from(companiesTable)
    .where(eq(companiesTable.id, id));
  return company;
}

async function findPolicyRecordForProfile(
  profileId: string,
  policyRecordIdValue: string,
) {
  const [record] = await db
    .select({
      id: commercialRiskProfilePolicyRecordsTable.id,
      insuranceInformationId:
        commercialRiskProfilePolicyRecordsTable.insuranceInformationId,
      companyId: commercialRiskProfilesTable.companyId,
      coverage: commercialRiskProfilePolicyRecordsTable.coverage,
      carrier: commercialRiskProfilePolicyRecordsTable.carrier,
      carrierIdentifier:
        commercialRiskProfilePolicyRecordsTable.carrierIdentifier,
      policyNumber: commercialRiskProfilePolicyRecordsTable.policyNumber,
      effectiveDate: commercialRiskProfilePolicyRecordsTable.effectiveDate,
      expirationDate: commercialRiskProfilePolicyRecordsTable.expirationDate,
      policyFormBasis: commercialRiskProfilePolicyRecordsTable.policyFormBasis,
    })
    .from(commercialRiskProfilePolicyRecordsTable)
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
      and(
        eq(commercialRiskProfilesTable.id, profileId),
        eq(commercialRiskProfilePolicyRecordsTable.id, policyRecordIdValue),
      ),
    );
  return record;
}

async function findPolicyLimitRecordForProfile(
  profileId: string,
  policyRecordIdValue: string,
  limitRecordIdValue: string,
) {
  const [record] = await db
    .select({
      id: commercialRiskProfilePolicyLimitRecordsTable.id,
      policyRecordId:
        commercialRiskProfilePolicyLimitRecordsTable.policyRecordId,
    })
    .from(commercialRiskProfilePolicyLimitRecordsTable)
    .innerJoin(
      commercialRiskProfilePolicyRecordsTable,
      eq(
        commercialRiskProfilePolicyLimitRecordsTable.policyRecordId,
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
      and(
        eq(commercialRiskProfilesTable.id, profileId),
        eq(commercialRiskProfilePolicyRecordsTable.id, policyRecordIdValue),
        eq(commercialRiskProfilePolicyLimitRecordsTable.id, limitRecordIdValue),
      ),
    );
  return record;
}

router.get("/commercial-risk-profiles", async (_req, res): Promise<void> => {
  const [profiles, returnedLinks, coiLinks] = await Promise.all([
    db
      .select({
        id: commercialRiskProfilesTable.id,
        companyId: commercialRiskProfilesTable.companyId,
        companyName: companiesTable.legalName,
        profileVersion: commercialRiskProfilesTable.profileVersion,
        schemaVersion: commercialRiskProfilesTable.schemaVersion,
        profileStatus: commercialRiskProfilesTable.profileStatus,
        lastVerifiedDate: commercialRiskProfilesTable.lastVerifiedDate,
        dataAsOfDate: commercialRiskProfilesTable.dataAsOfDate,
        internalNotes: commercialRiskProfilesTable.internalNotes,
        createdAt: commercialRiskProfilesTable.createdAt,
        updatedAt: commercialRiskProfilesTable.updatedAt,
      })
      .from(commercialRiskProfilesTable)
      .innerJoin(
        companiesTable,
        eq(commercialRiskProfilesTable.companyId, companiesTable.id),
      )
      .orderBy(
        desc(commercialRiskProfilesTable.updatedAt),
        asc(companiesTable.legalName),
      ),
    db
      .select({
        profileId: commercialRiskProfileReturnedBusinessRecordsTable.profileId,
      })
      .from(commercialRiskProfileReturnedBusinessRecordsTable),
    db
      .select({ profileId: commercialRiskProfileCoiRecordsTable.profileId })
      .from(commercialRiskProfileCoiRecordsTable),
  ]);

  const returnedCounts = new Map<string, number>();
  for (const link of returnedLinks) {
    returnedCounts.set(
      link.profileId,
      (returnedCounts.get(link.profileId) ?? 0) + 1,
    );
  }
  const coiCounts = new Map<string, number>();
  for (const link of coiLinks) {
    coiCounts.set(link.profileId, (coiCounts.get(link.profileId) ?? 0) + 1);
  }

  res.json(
    ListCommercialRiskProfilesResponse.parse(
      profiles.map((profile) => ({
        ...profile,
        returnedBusinessRecordCount: returnedCounts.get(profile.id) ?? 0,
        coiRecordCount: coiCounts.get(profile.id) ?? 0,
      })),
    ),
  );
});

router.post("/commercial-risk-profiles", async (req, res): Promise<void> => {
  const parsed = CreateCommercialRiskProfileBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const company = await findCompany(parsed.data.companyId);
  if (!company) {
    res.status(404).json({ error: "Company not found" });
    return;
  }

  const [existingProfile] = await db
    .select({ id: commercialRiskProfilesTable.id })
    .from(commercialRiskProfilesTable)
    .where(eq(commercialRiskProfilesTable.companyId, company.id));
  if (existingProfile) {
    res
      .status(409)
      .json({ error: "Company already has a commercial risk profile" });
    return;
  }

  const [created] = await db
    .insert(commercialRiskProfilesTable)
    .values({
      id: permanentId(),
      companyId: company.id,
      profileStatus: parsed.data.profileStatus ?? "Draft",
      lastVerifiedDate: normalizeDate(parsed.data.lastVerifiedDate) ?? null,
      dataAsOfDate: normalizeDate(parsed.data.dataAsOfDate) ?? null,
      internalNotes: normalizeOptional(parsed.data.internalNotes) ?? null,
    })
    .onConflictDoNothing({
      target: commercialRiskProfilesTable.companyId,
    })
    .returning({ id: commercialRiskProfilesTable.id });
  if (!created) {
    res
      .status(409)
      .json({ error: "Company already has a commercial risk profile" });
    return;
  }

  const profile = await findProfileOrRespond(created.id, res);
  if (!profile) return;
  res.status(201).json(CreateCommercialRiskProfileResponse.parse(profile));
});

router.get("/commercial-risk-profiles/:id", async (req, res): Promise<void> => {
  const params = GetCommercialRiskProfileParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const profile = await findProfileOrRespond(params.data.id, res);
  if (!profile) return;
  res.json(GetCommercialRiskProfileResponse.parse(profile));
});

router.patch(
  "/commercial-risk-profiles/:id",
  async (req, res): Promise<void> => {
    const params = UpdateCommercialRiskProfileParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = UpdateCommercialRiskProfileBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    if (Object.keys(parsed.data).length === 0) {
      res.status(400).json({ error: "At least one field is required" });
      return;
    }

    const [existing] = await db
      .select({ id: commercialRiskProfilesTable.id })
      .from(commercialRiskProfilesTable)
      .where(eq(commercialRiskProfilesTable.id, params.data.id));
    if (!existing) {
      res.status(404).json({ error: "Commercial risk profile not found" });
      return;
    }

    await db
      .update(commercialRiskProfilesTable)
      .set({
        ...(parsed.data.profileStatus === undefined
          ? {}
          : { profileStatus: parsed.data.profileStatus }),
        ...(parsed.data.lastVerifiedDate === undefined
          ? {}
          : {
              lastVerifiedDate:
                normalizeDate(parsed.data.lastVerifiedDate) ?? null,
            }),
        ...(parsed.data.dataAsOfDate === undefined
          ? {}
          : { dataAsOfDate: normalizeDate(parsed.data.dataAsOfDate) ?? null }),
        ...(parsed.data.internalNotes === undefined
          ? {}
          : { internalNotes: normalizeOptional(parsed.data.internalNotes) }),
      })
      .where(eq(commercialRiskProfilesTable.id, params.data.id));

    const profile = await findProfileOrRespond(params.data.id, res);
    if (!profile) return;
    res.json(UpdateCommercialRiskProfileResponse.parse(profile));
  },
);

router.put(
  "/commercial-risk-profiles/:id/insurance-information",
  async (req, res): Promise<void> => {
    const params = GetCommercialRiskProfileParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed =
      UpsertCommercialRiskProfileInsuranceInformationBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [profile] = await db
      .select({ id: commercialRiskProfilesTable.id })
      .from(commercialRiskProfilesTable)
      .where(eq(commercialRiskProfilesTable.id, params.data.id));
    if (!profile) {
      res.status(404).json({ error: "Commercial risk profile not found" });
      return;
    }

    const namedInsureds = normalizeList(parsed.data.namedInsureds);
    const agencyPhoneNumbers = normalizeList(parsed.data.agencyPhoneNumbers);
    const agencyEmailAddresses = normalizeList(
      parsed.data.agencyEmailAddresses,
    );
    const producerPhoneNumbers = normalizeList(
      parsed.data.producerPhoneNumbers,
    );
    const producerEmailAddresses = normalizeList(
      parsed.data.producerEmailAddresses,
    );

    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: commercialRiskProfileInsuranceInformationTable.id })
        .from(commercialRiskProfileInsuranceInformationTable)
        .where(
          eq(
            commercialRiskProfileInsuranceInformationTable.profileId,
            profile.id,
          ),
        );

      const id = existing?.id ?? `CRI-${randomUUID().toUpperCase()}`;
      if (existing) {
        await tx
          .update(commercialRiskProfileInsuranceInformationTable)
          .set({
            incumbentAgency: normalizeOptional(parsed.data.incumbentAgency),
            incumbentAgencyAddress: normalizeOptional(
              parsed.data.incumbentAgencyAddress,
            ),
            incumbentProducer: normalizeOptional(parsed.data.incumbentProducer),
          })
          .where(
            eq(commercialRiskProfileInsuranceInformationTable.id, existing.id),
          );
      } else {
        await tx.insert(commercialRiskProfileInsuranceInformationTable).values({
          id,
          profileId: profile.id,
          incumbentAgency: normalizeOptional(parsed.data.incumbentAgency),
          incumbentAgencyAddress: normalizeOptional(
            parsed.data.incumbentAgencyAddress,
          ),
          incumbentProducer: normalizeOptional(parsed.data.incumbentProducer),
        });
      }

      await tx
        .delete(commercialRiskProfileInsuranceNamedInsuredsTable)
        .where(
          eq(
            commercialRiskProfileInsuranceNamedInsuredsTable.insuranceInformationId,
            id,
          ),
        );
      await tx
        .delete(commercialRiskProfileInsuranceAgencyPhonesTable)
        .where(
          eq(
            commercialRiskProfileInsuranceAgencyPhonesTable.insuranceInformationId,
            id,
          ),
        );
      await tx
        .delete(commercialRiskProfileInsuranceAgencyEmailsTable)
        .where(
          eq(
            commercialRiskProfileInsuranceAgencyEmailsTable.insuranceInformationId,
            id,
          ),
        );
      await tx
        .delete(commercialRiskProfileInsuranceProducerPhonesTable)
        .where(
          eq(
            commercialRiskProfileInsuranceProducerPhonesTable.insuranceInformationId,
            id,
          ),
        );
      await tx
        .delete(commercialRiskProfileInsuranceProducerEmailsTable)
        .where(
          eq(
            commercialRiskProfileInsuranceProducerEmailsTable.insuranceInformationId,
            id,
          ),
        );

      if (namedInsureds.length > 0) {
        await tx
          .insert(commercialRiskProfileInsuranceNamedInsuredsTable)
          .values(
            namedInsureds.map((namedInsuredAsShown) => ({
              id: `CRI-${randomUUID().toUpperCase()}`,
              insuranceInformationId: id,
              namedInsuredAsShown,
            })),
          );
      }
      if (agencyPhoneNumbers.length > 0) {
        await tx.insert(commercialRiskProfileInsuranceAgencyPhonesTable).values(
          agencyPhoneNumbers.map((phoneNumber) => ({
            id: `CRI-${randomUUID().toUpperCase()}`,
            insuranceInformationId: id,
            phoneNumber,
          })),
        );
      }
      if (agencyEmailAddresses.length > 0) {
        await tx.insert(commercialRiskProfileInsuranceAgencyEmailsTable).values(
          agencyEmailAddresses.map((emailAddress) => ({
            id: `CRI-${randomUUID().toUpperCase()}`,
            insuranceInformationId: id,
            emailAddress,
          })),
        );
      }
      if (producerPhoneNumbers.length > 0) {
        await tx
          .insert(commercialRiskProfileInsuranceProducerPhonesTable)
          .values(
            producerPhoneNumbers.map((phoneNumber) => ({
              id: `CRI-${randomUUID().toUpperCase()}`,
              insuranceInformationId: id,
              phoneNumber,
            })),
          );
      }
      if (producerEmailAddresses.length > 0) {
        await tx
          .insert(commercialRiskProfileInsuranceProducerEmailsTable)
          .values(
            producerEmailAddresses.map((emailAddress) => ({
              id: `CRI-${randomUUID().toUpperCase()}`,
              insuranceInformationId: id,
              emailAddress,
            })),
          );
      }

      return id;
    });

    const updated = await findProfileOrRespond(profile.id, res);
    if (!updated) return;
    res.json(
      UpsertCommercialRiskProfileInsuranceInformationResponse.parse(updated),
    );
  },
);

router.post(
  "/commercial-risk-profiles/:id/policy-records",
  async (req, res): Promise<void> => {
    const params = CreateCommercialRiskProfilePolicyRecordParams.safeParse(
      req.params,
    );
    const parsed = CreateCommercialRiskProfilePolicyRecordBody.safeParse(
      req.body,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [profile] = await db
      .select({ id: commercialRiskProfilesTable.id })
      .from(commercialRiskProfilesTable)
      .where(eq(commercialRiskProfilesTable.id, params.data.id));
    if (!profile) {
      res.status(404).json({ error: "Commercial risk profile not found" });
      return;
    }

    await db.transaction(async (tx) => {
      const [existingInformation] = await tx
        .select({ id: commercialRiskProfileInsuranceInformationTable.id })
        .from(commercialRiskProfileInsuranceInformationTable)
        .where(
          eq(
            commercialRiskProfileInsuranceInformationTable.profileId,
            profile.id,
          ),
        );
      const insuranceInformationId =
        existingInformation?.id ?? `CRI-${randomUUID().toUpperCase()}`;
      if (!existingInformation) {
        await tx.insert(commercialRiskProfileInsuranceInformationTable).values({
          id: insuranceInformationId,
          profileId: profile.id,
        });
      }

      let createdId: string | undefined;
      for (let attempt = 0; attempt < 10 && !createdId; attempt += 1) {
        const candidate = policyRecordId();
        const [created] = await tx
          .insert(commercialRiskProfilePolicyRecordsTable)
          .values({
            id: candidate,
            insuranceInformationId,
            coverage: parsed.data.coverage,
            carrier: parsed.data.carrier.trim(),
            carrierIdentifier: normalizeOptional(parsed.data.carrierIdentifier),
            policyNumber: normalizeOptional(parsed.data.policyNumber),
            effectiveDate: normalizeDate(parsed.data.effectiveDate) ?? null,
            expirationDate: normalizeDate(parsed.data.expirationDate) ?? null,
            policyFormBasis: normalizeOptional(parsed.data.policyFormBasis),
          })
          .onConflictDoNothing()
          .returning({ id: commercialRiskProfilePolicyRecordsTable.id });
        createdId = created?.id;
      }
      if (!createdId) {
        throw new Error("Unable to generate a unique Policy Record ID");
      }
      if (parsed.data.deductibleAmounts.length > 0) {
        await tx.insert(commercialRiskProfilePolicyDeductiblesTable).values(
          parsed.data.deductibleAmounts.map((amount) => ({
            id: `DED-${randomUUID().toUpperCase()}`,
            policyRecordId: createdId,
            amount,
          })),
        );
      }
    });

    const updated = await findProfileOrRespond(profile.id, res);
    if (!updated) return;
    res
      .status(201)
      .json(CreateCommercialRiskProfilePolicyRecordResponse.parse(updated));
  },
);

router.patch(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId",
  async (req, res): Promise<void> => {
    const params = UpdateCommercialRiskProfilePolicyRecordParams.safeParse(
      req.params,
    );
    const parsed = UpdateCommercialRiskProfilePolicyRecordBody.safeParse(
      req.body,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const record = await findPolicyRecordForProfile(
      params.data.id,
      params.data.policyRecordId,
    );
    if (!record) {
      res
        .status(404)
        .json({ error: "Policy Record not found for this profile" });
      return;
    }

    const candidate = {
      coverage: parsed.data.coverage,
      carrier: parsed.data.carrier.trim(),
      carrierIdentifier: normalizeOptional(parsed.data.carrierIdentifier),
      policyNumber: normalizeOptional(parsed.data.policyNumber),
      effectiveDate: normalizeDate(parsed.data.effectiveDate) ?? null,
      expirationDate: normalizeDate(parsed.data.expirationDate) ?? null,
      policyFormBasis: normalizeOptional(parsed.data.policyFormBasis),
    };
    const sourceReferenceConflicts =
      await findInvalidatedSourceReferencesAfterPolicyFieldChange(
        db,
        record.id,
        {
          coverage: record.coverage,
          carrier: record.carrier,
          carrierIdentifier: record.carrierIdentifier,
          policyNumber: record.policyNumber,
          effectiveDate: record.effectiveDate,
          expirationDate: record.expirationDate,
          policyFormBasis: record.policyFormBasis,
        },
        candidate,
      );
    if (sourceReferenceConflicts.length > 0) {
      res.status(409).json({
        error: sourceReferenceConflictMessage(sourceReferenceConflicts),
      });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .update(commercialRiskProfilePolicyRecordsTable)
        .set({
          ...candidate,
        })
        .where(eq(commercialRiskProfilePolicyRecordsTable.id, record.id));
      await tx
        .delete(commercialRiskProfilePolicyDeductiblesTable)
        .where(
          eq(
            commercialRiskProfilePolicyDeductiblesTable.policyRecordId,
            record.id,
          ),
        );
      if (parsed.data.deductibleAmounts.length > 0) {
        await tx.insert(commercialRiskProfilePolicyDeductiblesTable).values(
          parsed.data.deductibleAmounts.map((amount) => ({
            id: `DED-${randomUUID().toUpperCase()}`,
            policyRecordId: record.id,
            amount,
          })),
        );
      }
    });

    const updated = await findProfileOrRespond(params.data.id, res);
    if (!updated) return;
    res.json(UpdateCommercialRiskProfilePolicyRecordResponse.parse(updated));
  },
);

router.delete(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId",
  async (req, res): Promise<void> => {
    const params = DeleteCommercialRiskProfilePolicyRecordParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const record = await findPolicyRecordForProfile(
      params.data.id,
      params.data.policyRecordId,
    );
    if (!record) {
      res
        .status(404)
        .json({ error: "Policy Record not found for this profile" });
      return;
    }
    await db
      .delete(commercialRiskProfilePolicyRecordsTable)
      .where(eq(commercialRiskProfilePolicyRecordsTable.id, record.id));
    const updated = await findProfileOrRespond(params.data.id, res);
    if (!updated) return;
    res.json(DeleteCommercialRiskProfilePolicyRecordResponse.parse(updated));
  },
);

router.get(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId/source-references",
  async (req, res): Promise<void> => {
    const params =
      ListCommercialRiskProfilePolicySourceReferencesParams.safeParse(
        req.params,
      );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const policyRecord = await findPolicyRecordForProfile(
      params.data.id,
      params.data.policyRecordId,
    );
    if (!policyRecord) {
      res
        .status(404)
        .json({ error: "Policy Record not found for this profile" });
      return;
    }

    const references = await listPolicySourceReferences([policyRecord.id]);
    res.json(
      ListCommercialRiskProfilePolicySourceReferencesResponse.parse(references),
    );
  },
);

router.post(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId/source-references",
  async (req, res): Promise<void> => {
    const params =
      CreateCommercialRiskProfilePolicySourceReferenceParams.safeParse(
        req.params,
      );
    const parsed =
      CreateCommercialRiskProfilePolicySourceReferenceBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const policyRecord = await findPolicyRecordForProfile(
      params.data.id,
      params.data.policyRecordId,
    );
    if (!policyRecord) {
      res
        .status(404)
        .json({ error: "Policy Record not found for this profile" });
      return;
    }

    const normalized = normalizePolicySourceReferenceInput(parsed.data);
    if ("error" in normalized) {
      res.status(400).json({ error: normalized.error });
      return;
    }

    const [sourceFile] = await db
      .select({ id: deliverySourceFilesTable.id })
      .from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, normalized.sourceFileId));
    if (!sourceFile) {
      res.status(404).json({ error: "Source file not found" });
      return;
    }
    if (
      !(await sourceFileIsConnectedToPolicyRecord(
        policyRecord.id,
        normalized.sourceFileId,
      ))
    ) {
      res.status(400).json({
        error:
          "Source file must belong to a COI connected to this Policy Record",
      });
      return;
    }

    const createdId = `SR-${randomUUID().toUpperCase()}`;
    await db.transaction(async (tx) => {
      await tx.insert(commercialRiskProfilePolicySourceReferencesTable).values({
        id: createdId,
        policyRecordId: policyRecord.id,
        sourceFileId: normalized.sourceFileId,
        relatedInformationGroup: "Insurance Information",
        relatedRecordId: policyRecord.id,
        mappedProfileField: normalized.mappedProfileField,
        originalValue: normalized.originalValue,
        normalizedValue: normalized.normalizedValue,
        reviewStatus: normalized.reviewStatus,
      });
      await tx
        .insert(commercialRiskProfilePolicySourceReferenceLocationsTable)
        .values(
          normalized.sourceLocations.map((value) => ({
            id: `SRL-${randomUUID().toUpperCase()}`,
            sourceReferenceId: createdId,
            value,
          })),
        );
    });

    const updated = await findProfileOrRespond(params.data.id, res);
    if (!updated) return;
    res
      .status(201)
      .json(
        CreateCommercialRiskProfilePolicySourceReferenceResponse.parse(updated),
      );
  },
);

router.patch(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId/source-references/:sourceReferenceId",
  async (req, res): Promise<void> => {
    const params =
      UpdateCommercialRiskProfilePolicySourceReferenceParams.safeParse(
        req.params,
      );
    const parsed =
      UpdateCommercialRiskProfilePolicySourceReferenceBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const reference = await findPolicySourceReferenceForProfile(
      params.data.id,
      params.data.policyRecordId,
      params.data.sourceReferenceId,
    );
    if (!reference) {
      res.status(404).json({
        error: "Source Reference not found for this Policy Record",
      });
      return;
    }

    const normalized = normalizePolicySourceReferenceInput(parsed.data);
    if ("error" in normalized) {
      res.status(400).json({ error: normalized.error });
      return;
    }

    const [sourceFile] = await db
      .select({ id: deliverySourceFilesTable.id })
      .from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, normalized.sourceFileId));
    if (!sourceFile) {
      res.status(404).json({ error: "Source file not found" });
      return;
    }
    if (
      !(await sourceFileIsConnectedToPolicyRecord(
        reference.policyRecordId,
        normalized.sourceFileId,
      ))
    ) {
      res.status(400).json({
        error:
          "Source file must belong to a COI connected to this Policy Record",
      });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .update(commercialRiskProfilePolicySourceReferencesTable)
        .set({
          sourceFileId: normalized.sourceFileId,
          mappedProfileField: normalized.mappedProfileField,
          originalValue: normalized.originalValue,
          normalizedValue: normalized.normalizedValue,
          reviewStatus: normalized.reviewStatus,
        })
        .where(
          eq(commercialRiskProfilePolicySourceReferencesTable.id, reference.id),
        );
      await tx
        .delete(commercialRiskProfilePolicySourceReferenceLocationsTable)
        .where(
          eq(
            commercialRiskProfilePolicySourceReferenceLocationsTable.sourceReferenceId,
            reference.id,
          ),
        );
      await tx
        .insert(commercialRiskProfilePolicySourceReferenceLocationsTable)
        .values(
          normalized.sourceLocations.map((value) => ({
            id: `SRL-${randomUUID().toUpperCase()}`,
            sourceReferenceId: reference.id,
            value,
          })),
        );
    });

    const updated = await findProfileOrRespond(params.data.id, res);
    if (!updated) return;
    res.json(
      UpdateCommercialRiskProfilePolicySourceReferenceResponse.parse(updated),
    );
  },
);

router.delete(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId/source-references/:sourceReferenceId",
  async (req, res): Promise<void> => {
    const params =
      DeleteCommercialRiskProfilePolicySourceReferenceParams.safeParse(
        req.params,
      );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const reference = await findPolicySourceReferenceForProfile(
      params.data.id,
      params.data.policyRecordId,
      params.data.sourceReferenceId,
    );
    if (!reference) {
      res.status(404).json({
        error: "Source Reference not found for this Policy Record",
      });
      return;
    }

    await db
      .delete(commercialRiskProfilePolicySourceReferencesTable)
      .where(
        eq(commercialRiskProfilePolicySourceReferencesTable.id, reference.id),
      );

    const updated = await findProfileOrRespond(params.data.id, res);
    if (!updated) return;
    res.json(
      DeleteCommercialRiskProfilePolicySourceReferenceResponse.parse(updated),
    );
  },
);

router.post(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId/limit-records",
  async (req, res): Promise<void> => {
    const params = CreateCommercialRiskProfilePolicyLimitRecordParams.safeParse(
      req.params,
    );
    const parsed = CreateCommercialRiskProfilePolicyLimitRecordBody.safeParse(
      req.body,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const normalized = normalizeLimitRecordInput(parsed.data);
    if ("error" in normalized) {
      res.status(400).json({ error: normalized.error });
      return;
    }

    const policyRecord = await findPolicyRecordForProfile(
      params.data.id,
      params.data.policyRecordId,
    );
    if (!policyRecord) {
      res
        .status(404)
        .json({ error: "Policy Record not found for this profile" });
      return;
    }

    const createdId = await db.transaction(async (tx) => {
      await tx
        .insert(commercialRiskProfilePolicyLimitIdCountersTable)
        .values({ key: "policy-limit-record", nextValue: 0 })
        .onConflictDoNothing();
      const [allocation] = await tx
        .update(commercialRiskProfilePolicyLimitIdCountersTable)
        .set({
          nextValue: sql`${commercialRiskProfilePolicyLimitIdCountersTable.nextValue} + 1`,
        })
        .where(
          and(
            eq(
              commercialRiskProfilePolicyLimitIdCountersTable.key,
              "policy-limit-record",
            ),
            sql`${commercialRiskProfilePolicyLimitIdCountersTable.nextValue} < 1000000`,
          ),
        )
        .returning({
          nextValue: commercialRiskProfilePolicyLimitIdCountersTable.nextValue,
        });
      if (!allocation) return undefined;

      const candidate = `LIMIT-${(allocation.nextValue - 1)
        .toString()
        .padStart(6, "0")}`;
      await tx.insert(commercialRiskProfilePolicyLimitRecordsTable).values({
        id: candidate,
        policyRecordId: policyRecord.id,
        limitType: normalized.limitType,
        limitAmount: normalized.limitAmount,
        statedLimitValue: normalized.statedLimitValue,
        currency: normalized.currency,
      });
      return candidate;
    });
    if (!createdId) {
      res.status(500).json({ error: "Limit Record ID space is exhausted" });
      return;
    }

    const updated = await findProfileOrRespond(params.data.id, res);
    if (!updated) return;
    res
      .status(201)
      .json(
        CreateCommercialRiskProfilePolicyLimitRecordResponse.parse(updated),
      );
  },
);

router.patch(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId/limit-records/:limitRecordId",
  async (req, res): Promise<void> => {
    const params = UpdateCommercialRiskProfilePolicyLimitRecordParams.safeParse(
      req.params,
    );
    const parsed = UpdateCommercialRiskProfilePolicyLimitRecordBody.safeParse(
      req.body,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const normalized = normalizeLimitRecordInput(parsed.data);
    if ("error" in normalized) {
      res.status(400).json({ error: normalized.error });
      return;
    }

    const record = await findPolicyLimitRecordForProfile(
      params.data.id,
      params.data.policyRecordId,
      params.data.limitRecordId,
    );
    if (!record) {
      res
        .status(404)
        .json({ error: "Limit Record not found for this Policy Record" });
      return;
    }

    await db
      .update(commercialRiskProfilePolicyLimitRecordsTable)
      .set({
        limitType: normalized.limitType,
        limitAmount: normalized.limitAmount,
        statedLimitValue: normalized.statedLimitValue,
        currency: normalized.currency,
      })
      .where(eq(commercialRiskProfilePolicyLimitRecordsTable.id, record.id));

    const updated = await findProfileOrRespond(params.data.id, res);
    if (!updated) return;
    res.json(
      UpdateCommercialRiskProfilePolicyLimitRecordResponse.parse(updated),
    );
  },
);

router.delete(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId/limit-records/:limitRecordId",
  async (req, res): Promise<void> => {
    const params = DeleteCommercialRiskProfilePolicyLimitRecordParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const record = await findPolicyLimitRecordForProfile(
      params.data.id,
      params.data.policyRecordId,
      params.data.limitRecordId,
    );
    if (!record) {
      res
        .status(404)
        .json({ error: "Limit Record not found for this Policy Record" });
      return;
    }

    await db
      .delete(commercialRiskProfilePolicyLimitRecordsTable)
      .where(eq(commercialRiskProfilePolicyLimitRecordsTable.id, record.id));

    const updated = await findProfileOrRespond(params.data.id, res);
    if (!updated) return;
    res.json(
      DeleteCommercialRiskProfilePolicyLimitRecordResponse.parse(updated),
    );
  },
);

router.post(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId/coi-records",
  async (req, res): Promise<void> => {
    const params =
      LinkCommercialRiskProfilePolicyRecordCoiRecordParams.safeParse(
        req.params,
      );
    const parsed = LinkCommercialRiskProfilePolicyRecordCoiRecordBody.safeParse(
      req.body,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const policyRecord = await findPolicyRecordForProfile(
      params.data.id,
      params.data.policyRecordId,
    );
    if (!policyRecord) {
      res
        .status(404)
        .json({ error: "Policy Record not found for this profile" });
      return;
    }
    const [coiRecord] = await db
      .select({
        id: coiRecordsTable.id,
        companyId: returnedBusinessRecordsTable.companyId,
        profileId: commercialRiskProfileCoiRecordsTable.profileId,
      })
      .from(coiRecordsTable)
      .innerJoin(
        returnedBusinessRecordsTable,
        eq(
          coiRecordsTable.returnedBusinessRecordId,
          returnedBusinessRecordsTable.id,
        ),
      )
      .leftJoin(
        commercialRiskProfileCoiRecordsTable,
        and(
          eq(
            commercialRiskProfileCoiRecordsTable.coiRecordId,
            coiRecordsTable.id,
          ),
          eq(commercialRiskProfileCoiRecordsTable.profileId, params.data.id),
        ),
      )
      .where(eq(coiRecordsTable.id, parsed.data.coiRecordId));
    if (!coiRecord) {
      res.status(404).json({ error: "COI record not found" });
      return;
    }
    if (
      coiRecord.companyId !== policyRecord.companyId ||
      coiRecord.profileId !== params.data.id
    ) {
      res.status(409).json({
        error:
          "COI record must belong to the profile company and be linked to the profile",
      });
      return;
    }
    const [created] = await db
      .insert(commercialRiskProfilePolicyCoiRecordsTable)
      .values({
        policyRecordId: policyRecord.id,
        coiRecordId: coiRecord.id,
      })
      .onConflictDoNothing()
      .returning({
        policyRecordId:
          commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
      });
    if (!created) {
      res.status(409).json({
        error: "COI record is already connected to this Policy Record",
      });
      return;
    }
    const updated = await findProfileOrRespond(params.data.id, res);
    if (!updated) return;
    res.json(
      LinkCommercialRiskProfilePolicyRecordCoiRecordResponse.parse(updated),
    );
  },
);

router.delete(
  "/commercial-risk-profiles/:id/policy-records/:policyRecordId/coi-records/:coiRecordId",
  async (req, res): Promise<void> => {
    const params =
      UnlinkCommercialRiskProfilePolicyRecordCoiRecordParams.safeParse(
        req.params,
      );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const policyRecord = await findPolicyRecordForProfile(
      params.data.id,
      params.data.policyRecordId,
    );
    if (!policyRecord) {
      res
        .status(404)
        .json({ error: "Policy Record not found for this profile" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const conflicts =
        await findInvalidatedSourceReferencesAfterPolicyCoiRemoval(
          tx,
          [policyRecord.id],
          params.data.coiRecordId,
        );
      if (conflicts.length > 0) {
        return { conflicts };
      }

      const [deleted] = await tx
        .delete(commercialRiskProfilePolicyCoiRecordsTable)
        .where(
          and(
            eq(
              commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
              policyRecord.id,
            ),
            eq(
              commercialRiskProfilePolicyCoiRecordsTable.coiRecordId,
              params.data.coiRecordId,
            ),
          ),
        )
        .returning({
          policyRecordId:
            commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
        });
      return { deleted };
    });
    if (result.conflicts) {
      res.status(409).json({
        error: sourceReferenceConflictMessage(result.conflicts),
      });
      return;
    }
    if (!result.deleted) {
      res.status(404).json({ error: "Policy Record COI connection not found" });
      return;
    }
    const updated = await findProfileOrRespond(params.data.id, res);
    if (!updated) return;
    res.json(
      UnlinkCommercialRiskProfilePolicyRecordCoiRecordResponse.parse(updated),
    );
  },
);

router.post(
  "/commercial-risk-profiles/:id/returned-business-records",
  async (req, res): Promise<void> => {
    const params =
      LinkCommercialRiskProfileReturnedBusinessRecordParams.safeParse(
        req.params,
      );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed =
      LinkCommercialRiskProfileReturnedBusinessRecordBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [profile] = await db
      .select({
        id: commercialRiskProfilesTable.id,
        companyId: commercialRiskProfilesTable.companyId,
      })
      .from(commercialRiskProfilesTable)
      .where(eq(commercialRiskProfilesTable.id, params.data.id));
    if (!profile) {
      res.status(404).json({ error: "Commercial risk profile not found" });
      return;
    }

    const [record] = await db
      .select({
        id: returnedBusinessRecordsTable.id,
        companyId: returnedBusinessRecordsTable.companyId,
      })
      .from(returnedBusinessRecordsTable)
      .where(
        eq(
          returnedBusinessRecordsTable.id,
          parsed.data.returnedBusinessRecordId,
        ),
      );
    if (!record) {
      res.status(404).json({ error: "Returned business record not found" });
      return;
    }
    if (record.companyId !== profile.companyId) {
      res.status(409).json({
        error: "Returned business record must belong to the profile company",
      });
      return;
    }

    const [created] = await db
      .insert(commercialRiskProfileReturnedBusinessRecordsTable)
      .values({
        profileId: profile.id,
        returnedBusinessRecordId: record.id,
      })
      .onConflictDoNothing()
      .returning({
        profileId: commercialRiskProfileReturnedBusinessRecordsTable.profileId,
      });
    if (!created) {
      res.status(409).json({
        error: "Returned business record is already linked to this profile",
      });
      return;
    }

    const updated = await findProfileOrRespond(profile.id, res);
    if (!updated) return;
    res.json(
      LinkCommercialRiskProfileReturnedBusinessRecordResponse.parse(updated),
    );
  },
);

router.delete(
  "/commercial-risk-profiles/:id/returned-business-records/:returnedBusinessRecordId",
  async (req, res): Promise<void> => {
    const params =
      UnlinkCommercialRiskProfileReturnedBusinessRecordParams.safeParse(
        req.params,
      );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [deleted] = await db
      .delete(commercialRiskProfileReturnedBusinessRecordsTable)
      .where(
        and(
          eq(
            commercialRiskProfileReturnedBusinessRecordsTable.profileId,
            params.data.id,
          ),
          eq(
            commercialRiskProfileReturnedBusinessRecordsTable.returnedBusinessRecordId,
            params.data.returnedBusinessRecordId,
          ),
        ),
      )
      .returning({
        profileId: commercialRiskProfileReturnedBusinessRecordsTable.profileId,
      });
    if (!deleted) {
      res
        .status(404)
        .json({ error: "Returned business record link not found" });
      return;
    }

    const profile = await findProfileOrRespond(deleted.profileId, res);
    if (!profile) return;
    res.json(
      UnlinkCommercialRiskProfileReturnedBusinessRecordResponse.parse(profile),
    );
  },
);

router.post(
  "/commercial-risk-profiles/:id/coi-records",
  async (req, res): Promise<void> => {
    const params = LinkCommercialRiskProfileCoiRecordParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = LinkCommercialRiskProfileCoiRecordBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [profile] = await db
      .select({
        id: commercialRiskProfilesTable.id,
        companyId: commercialRiskProfilesTable.companyId,
      })
      .from(commercialRiskProfilesTable)
      .where(eq(commercialRiskProfilesTable.id, params.data.id));
    if (!profile) {
      res.status(404).json({ error: "Commercial risk profile not found" });
      return;
    }

    const [record] = await db
      .select({
        id: coiRecordsTable.id,
        returnedBusinessRecordId: coiRecordsTable.returnedBusinessRecordId,
        companyId: returnedBusinessRecordsTable.companyId,
      })
      .from(coiRecordsTable)
      .innerJoin(
        returnedBusinessRecordsTable,
        eq(
          coiRecordsTable.returnedBusinessRecordId,
          returnedBusinessRecordsTable.id,
        ),
      )
      .where(eq(coiRecordsTable.id, parsed.data.coiRecordId));
    if (!record) {
      res.status(404).json({ error: "COI record not found" });
      return;
    }
    if (record.companyId !== profile.companyId) {
      res.status(409).json({
        error: "COI record must belong to the profile company",
      });
      return;
    }

    const [created] = await db
      .insert(commercialRiskProfileCoiRecordsTable)
      .values({ profileId: profile.id, coiRecordId: record.id })
      .onConflictDoNothing()
      .returning({
        profileId: commercialRiskProfileCoiRecordsTable.profileId,
      });
    if (!created) {
      res
        .status(409)
        .json({ error: "COI record is already linked to this profile" });
      return;
    }

    const updated = await findProfileOrRespond(profile.id, res);
    if (!updated) return;
    res.json(LinkCommercialRiskProfileCoiRecordResponse.parse(updated));
  },
);

router.delete(
  "/commercial-risk-profiles/:id/coi-records/:coiRecordId",
  async (req, res): Promise<void> => {
    const params = UnlinkCommercialRiskProfileCoiRecordParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [profileLink] = await tx
        .select({
          profileId: commercialRiskProfileCoiRecordsTable.profileId,
        })
        .from(commercialRiskProfileCoiRecordsTable)
        .where(
          and(
            eq(commercialRiskProfileCoiRecordsTable.profileId, params.data.id),
            eq(
              commercialRiskProfileCoiRecordsTable.coiRecordId,
              params.data.coiRecordId,
            ),
          ),
        );

      if (!profileLink) return { profileLink: undefined };

      const policyRecords = await tx
        .select({ id: commercialRiskProfilePolicyRecordsTable.id })
        .from(commercialRiskProfilePolicyRecordsTable)
        .innerJoin(
          commercialRiskProfileInsuranceInformationTable,
          eq(
            commercialRiskProfileInsuranceInformationTable.id,
            commercialRiskProfilePolicyRecordsTable.insuranceInformationId,
          ),
        )
        .where(
          eq(
            commercialRiskProfileInsuranceInformationTable.profileId,
            params.data.id,
          ),
        );

      const conflicts =
        await findInvalidatedSourceReferencesAfterPolicyCoiRemoval(
          tx,
          policyRecords.map((record) => record.id),
          params.data.coiRecordId,
        );
      if (conflicts.length > 0) {
        return { conflicts };
      }

      await tx
        .delete(commercialRiskProfileCoiRecordsTable)
        .where(
          and(
            eq(commercialRiskProfileCoiRecordsTable.profileId, params.data.id),
            eq(
              commercialRiskProfileCoiRecordsTable.coiRecordId,
              params.data.coiRecordId,
            ),
          ),
        );

      if (policyRecords.length > 0) {
        await tx.delete(commercialRiskProfilePolicyCoiRecordsTable).where(
          and(
            eq(
              commercialRiskProfilePolicyCoiRecordsTable.coiRecordId,
              params.data.coiRecordId,
            ),
            inArray(
              commercialRiskProfilePolicyCoiRecordsTable.policyRecordId,
              policyRecords.map((record) => record.id),
            ),
          ),
        );
      }

      return { profileLink };
    });
    if (result.conflicts) {
      res.status(409).json({
        error: sourceReferenceConflictMessage(result.conflicts),
      });
      return;
    }
    if (!result.profileLink) {
      res.status(404).json({ error: "COI record link not found" });
      return;
    }

    const profile = await findProfileOrRespond(
      result.profileLink.profileId,
      res,
    );
    if (!profile) return;
    res.json(UnlinkCommercialRiskProfileCoiRecordResponse.parse(profile));
  },
);

export default router;
