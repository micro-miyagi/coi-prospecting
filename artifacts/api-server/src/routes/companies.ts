import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import { randomUUID } from "node:crypto";
import {
  ConnectCompanyReturnedBusinessRecordBody,
  ConnectCompanyReturnedBusinessRecordParams,
  ConnectCompanyReturnedBusinessRecordResponse,
  CreateCompanyBusinessClassificationResponse,
  CreateCompanyAddressBody,
  CreateCompanyAddressParams,
  CreateCompanyAddressResponse,
  CreateCompanyContactBody,
  CreateCompanyContactParams,
  CreateCompanyContactResponse,
  CreateCompanyWebsiteBody,
  CreateCompanyWebsiteParams,
  CreateCompanyWebsiteResponse,
  AddCompanyContactPhoneBody,
  AddCompanyContactPhoneParams,
  AddCompanyContactPhoneResponse,
  AddCompanyContactEmailBody,
  AddCompanyContactEmailParams,
  AddCompanyContactEmailResponse,
  CreateCompanyAlternateNameBody,
  CreateCompanyAlternateNameParams,
  CreateCompanyAlternateNameResponse,
  CreateCompanyBody,
  CreateCompanyResponse,
  CreateCompanyBusinessClassificationBody,
  CreateCompanyBusinessClassificationParams,
  DeleteCompanyBusinessClassificationParams,
  DeleteCompanyBusinessClassificationResponse,
  DeleteCompanyAddressParams,
  DeleteCompanyAddressResponse,
  DeleteCompanyContactParams,
  DeleteCompanyContactResponse,
  DeleteCompanyContactPhoneParams,
  DeleteCompanyContactPhoneResponse,
  DeleteCompanyContactEmailParams,
  DeleteCompanyContactEmailResponse,
  DeleteCompanyWebsiteParams,
  DeleteCompanyWebsiteResponse,
  DeleteCompanyAlternateNameParams,
  DeleteCompanyAlternateNameResponse,
  DisconnectCompanyReturnedBusinessRecordParams,
  DisconnectCompanyReturnedBusinessRecordResponse,
  GetCompanyParams,
  GetCompanyResponse,
  ListCompanyAlternateNamesParams,
  ListCompanyAlternateNamesResponse,
  ListCompanyBusinessClassificationsParams,
  ListCompanyBusinessClassificationsResponse,
  ListCompanyAddressesParams,
  ListCompanyAddressesResponse,
  ListCompanyContactsParams,
  ListCompanyContactsResponse,
  ListCompanyWebsitesParams,
  ListCompanyWebsitesResponse,
  ListCompaniesResponse,
  ListVendorWorkingListQueryParams,
  ListVendorWorkingListResponse,
  UpdateCompanyAlternateNameBody,
  UpdateCompanyAlternateNameParams,
  UpdateCompanyAlternateNameResponse,
  UpdateCompanyBody,
  UpdateCompanyBusinessClassificationBody,
  UpdateCompanyBusinessClassificationParams,
  UpdateCompanyBusinessClassificationResponse,
  UpdateCompanyAddressBody,
  UpdateCompanyAddressParams,
  UpdateCompanyAddressResponse,
  UpdateCompanyContactBody,
  UpdateCompanyContactParams,
  UpdateCompanyContactResponse,
  UpdateCompanyWebsiteBody,
  UpdateCompanyWebsiteParams,
  UpdateCompanyWebsiteResponse,
  UpdateCompanyParams,
  UpdateCompanyResponse,
} from "@workspace/api-zod";
import {
  coiRecordsTable,
  companyAddressRecordsTable,
  companyContactEmailsTable,
  companyContactPhonesTable,
  companyContactRecordsTable,
  companyWebsitesTable,
  companyBusinessClassificationRecordsTable,
  companyAlternateNamesTable,
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  companiesTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
} from "@workspace/db";
import {
  findReturnedBusinessRecordCompanyConflicts,
  returnedBusinessRecordCompanyConflictDetails,
} from "./returned-business-record-guards";
import {
  resolveBusinessIdentityReview,
  resumeDeferredCoiExtractionsForRequest,
} from "../lib/business-resolution";
import { refreshCoiExtractionReviewCandidatesForRequest } from "../lib/coi-extraction";

const router: IRouter = Router();

const companySummarySelection = {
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

const alternateNameSelection = {
  id: companyAlternateNamesTable.id,
  companyId: companyAlternateNamesTable.companyId,
  name: companyAlternateNamesTable.name,
  createdAt: companyAlternateNamesTable.createdAt,
  updatedAt: companyAlternateNamesTable.updatedAt,
};

const businessClassificationSelection = {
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

const connectedRecordSelection = {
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

const workingListRecordSelection = {
  id: returnedBusinessRecordsTable.id,
  businessName: returnedBusinessRecordsTable.businessName,
  vendorNumber: returnedBusinessRecordsTable.vendorNumber,
  companyId: returnedBusinessRecordsTable.companyId,
  excludedAt: returnedBusinessRecordsTable.excludedAt,
  publicEntity: {
    id: publicEntitiesTable.id,
    officialName: publicEntitiesTable.officialName,
    city: publicEntitiesTable.city,
    state: publicEntitiesTable.state,
  },
  recordsRequest: {
    id: recordsRequestsTable.id,
    shortTitle: recordsRequestsTable.shortTitle,
    state: recordsRequestsTable.state,
  },
};

function permanentId(): string {
  return `COM-${randomUUID().toUpperCase()}`;
}

function technicalId(): string {
  return randomUUID();
}

function normalizeOptional(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function normalizeWebsiteUrl(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return undefined;
    }
    return trimmed;
  } catch {
    return undefined;
  }
}

function valuesFromInput(input: {
  legalName: string;
  streetAddress?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  notes?: string | null;
}) {
  return {
    legalName: input.legalName.trim(),
    streetAddress: normalizeOptional(input.streetAddress),
    city: normalizeOptional(input.city),
    state: normalizeOptional(input.state)?.toUpperCase() ?? null,
    zipCode: normalizeOptional(input.zipCode),
    notes: normalizeOptional(input.notes),
  };
}

async function listAlternateNames(companyId: string) {
  return db
    .select(alternateNameSelection)
    .from(companyAlternateNamesTable)
    .where(eq(companyAlternateNamesTable.companyId, companyId))
    .orderBy(
      asc(companyAlternateNamesTable.createdAt),
      asc(companyAlternateNamesTable.name),
    );
}

async function listBusinessClassifications(companyId: string) {
  return db
    .select(businessClassificationSelection)
    .from(companyBusinessClassificationRecordsTable)
    .where(eq(companyBusinessClassificationRecordsTable.companyId, companyId))
    .orderBy(
      asc(companyBusinessClassificationRecordsTable.createdAt),
      asc(companyBusinessClassificationRecordsTable.classificationCode),
      asc(companyBusinessClassificationRecordsTable.classificationDescription),
    );
}

async function listAddresses(companyId: string) {
  return db
    .select(addressSelection)
    .from(companyAddressRecordsTable)
    .where(eq(companyAddressRecordsTable.companyId, companyId))
    .orderBy(
      asc(companyAddressRecordsTable.createdAt),
      asc(companyAddressRecordsTable.addressType),
      asc(companyAddressRecordsTable.addressLine1),
    );
}

type ContactRow = typeof companyContactRecordsTable.$inferSelect;
type ContactPhoneRow = typeof companyContactPhonesTable.$inferSelect;
type ContactEmailRow = typeof companyContactEmailsTable.$inferSelect;

function assembleContacts(
  contacts: ContactRow[],
  phones: ContactPhoneRow[],
  emails: ContactEmailRow[],
) {
  const phonesByContact = new Map<string, ContactPhoneRow[]>();
  for (const phone of phones) {
    const values = phonesByContact.get(phone.contactRecordId) ?? [];
    values.push(phone);
    phonesByContact.set(phone.contactRecordId, values);
  }
  const emailsByContact = new Map<string, ContactEmailRow[]>();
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

async function listContacts(companyId: string) {
  const [contacts, phones, emails] = await Promise.all([
    db
      .select(contactSelection)
      .from(companyContactRecordsTable)
      .where(eq(companyContactRecordsTable.companyId, companyId))
      .orderBy(
        asc(companyContactRecordsTable.createdAt),
        asc(companyContactRecordsTable.companyRepresentative),
        asc(companyContactRecordsTable.representativeTitle),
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
  return assembleContacts(contacts, phones, emails);
}

async function listWebsites(companyId: string) {
  return db
    .select(websiteSelection)
    .from(companyWebsitesTable)
    .where(eq(companyWebsitesTable.companyId, companyId))
    .orderBy(
      asc(companyWebsitesTable.createdAt),
      asc(companyWebsitesTable.url),
    );
}

function normalizedAddress(input: {
  addressType?: "Insured" | "Business" | "Mailing" | "Other" | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  country?: string | null;
}) {
  const addressLine1 = normalizeOptional(input.addressLine1);
  const addressLine2 = normalizeOptional(input.addressLine2);
  const city = normalizeOptional(input.city);
  const state = normalizeOptional(input.state)?.toUpperCase() ?? null;
  const zipCode = normalizeOptional(input.zipCode);
  const country = normalizeOptional(input.country);
  if (
    !addressLine1 &&
    !addressLine2 &&
    !city &&
    !state &&
    !zipCode &&
    !country
  ) {
    return undefined;
  }
  if (state && !/^[A-Z]{2}$/.test(state)) return undefined;
  return {
    addressType: input.addressType ?? null,
    addressLine1,
    addressLine2,
    city,
    state,
    zipCode,
    country,
  };
}

function normalizedBusinessClassification(input: {
  classificationSystem: "NAICS";
  classificationCode?: string | null;
  classificationDescription?: string | null;
}) {
  const classificationCode = normalizeOptional(input.classificationCode);
  const classificationDescription = normalizeOptional(
    input.classificationDescription,
  );
  if (!classificationCode && !classificationDescription) return undefined;
  return {
    classificationSystem: input.classificationSystem,
    classificationCode,
    classificationDescription,
  };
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

async function findCompany(id: string) {
  const [company] = await db
    .select(companySummarySelection)
    .from(companiesTable)
    .where(eq(companiesTable.id, id));
  if (!company) return undefined;

  const [
    alternateNames,
    businessClassifications,
    addresses,
    contacts,
    websites,
    records,
  ] = await Promise.all([
    listAlternateNames(id),
    listBusinessClassifications(id),
    listAddresses(id),
    listContacts(id),
    listWebsites(id),
    db
      .select(connectedRecordSelection)
      .from(returnedBusinessRecordsTable)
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
      .where(eq(returnedBusinessRecordsTable.companyId, id))
      .orderBy(
        asc(returnedBusinessRecordsTable.createdAt),
        asc(returnedBusinessRecordsTable.businessName),
      ),
  ]);

  const recordIds = records.map((record) => record.id);
  const coiRecords =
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

  const coiByRecord = new Map<string, typeof coiRecords>();
  for (const coiRecord of coiRecords) {
    const current = coiByRecord.get(coiRecord.returnedBusinessRecordId) ?? [];
    current.push(coiRecord);
    coiByRecord.set(coiRecord.returnedBusinessRecordId, current);
  }

  const returnedBusinessRecords = records.map((record) => ({
    ...normalizeJoinedRecord(record),
    companyId: record.companyId ?? id,
    coiRecords: (coiByRecord.get(record.id) ?? []).map(
      ({ returnedBusinessRecordId: _returnedBusinessRecordId, ...coiRecord }) =>
        coiRecord,
    ),
  }));

  return {
    ...company,
    alternateNames,
    businessClassifications,
    addresses,
    contacts,
    websites,
    returnedBusinessRecordCount: returnedBusinessRecords.length,
    returnedBusinessRecords,
  };
}

async function findCompanyOrRespond(id: string, res: Response) {
  const company = await findCompany(id);
  if (!company) {
    res.status(404).json({ error: "Company not found" });
    return undefined;
  }
  return company;
}

async function listCompanySummaries() {
  const [
    companies,
    linkedRecords,
    alternateNames,
    businessClassifications,
    addresses,
    contacts,
    websites,
  ] = await Promise.all([
    db
      .select(companySummarySelection)
      .from(companiesTable)
      .orderBy(asc(companiesTable.legalName)),
    db
      .select({ companyId: returnedBusinessRecordsTable.companyId })
      .from(returnedBusinessRecordsTable),
    db
      .select(alternateNameSelection)
      .from(companyAlternateNamesTable)
      .orderBy(
        asc(companyAlternateNamesTable.createdAt),
        asc(companyAlternateNamesTable.name),
      ),
    listBusinessClassificationsForAllCompanies(),
    listAddressesForAllCompanies(),
    listContactsForAllCompanies(),
    listWebsitesForAllCompanies(),
  ]);

  const counts = new Map<string, number>();
  for (const record of linkedRecords) {
    if (record.companyId) {
      counts.set(record.companyId, (counts.get(record.companyId) ?? 0) + 1);
    }
  }

  const namesByCompany = new Map<string, typeof alternateNames>();
  for (const alternateName of alternateNames) {
    const current = namesByCompany.get(alternateName.companyId) ?? [];
    current.push(alternateName);
    namesByCompany.set(alternateName.companyId, current);
  }
  const classificationsByCompany = new Map<
    string,
    (typeof businessClassifications)[number][]
  >();
  for (const classification of businessClassifications) {
    const current =
      classificationsByCompany.get(classification.companyId) ?? [];
    current.push(classification);
    classificationsByCompany.set(classification.companyId, current);
  }
  const addressesByCompany = new Map<string, (typeof addresses)[number][]>();
  for (const address of addresses) {
    const current = addressesByCompany.get(address.companyId) ?? [];
    current.push(address);
    addressesByCompany.set(address.companyId, current);
  }
  const contactsByCompany = new Map<string, (typeof contacts)[number][]>();
  for (const contact of contacts) {
    const current = contactsByCompany.get(contact.companyId) ?? [];
    current.push(contact);
    contactsByCompany.set(contact.companyId, current);
  }
  const websitesByCompany = new Map<string, (typeof websites)[number][]>();
  for (const website of websites) {
    const current = websitesByCompany.get(website.companyId) ?? [];
    current.push(website);
    websitesByCompany.set(website.companyId, current);
  }

  return companies.map((company) => ({
        ...company,
        alternateNames: namesByCompany.get(company.id) ?? [],
        businessClassifications: classificationsByCompany.get(company.id) ?? [],
        addresses: addressesByCompany.get(company.id) ?? [],
        contacts: contactsByCompany.get(company.id) ?? [],
        websites: websitesByCompany.get(company.id) ?? [],
        returnedBusinessRecordCount: counts.get(company.id) ?? 0,
      }));
}

router.get("/companies", async (_req, res): Promise<void> => {
  res.json(ListCompaniesResponse.parse(await listCompanySummaries()));
});

router.get("/companies/working-list", async (req, res): Promise<void> => {
  const query = ListVendorWorkingListQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const excluded = query.data.excluded ?? false;
  const [companies, records] = await Promise.all([
    listCompanySummaries(),
    db
      .select(workingListRecordSelection)
      .from(returnedBusinessRecordsTable)
      .innerJoin(
        publicEntitiesTable,
        eq(returnedBusinessRecordsTable.publicEntityId, publicEntitiesTable.id),
      )
      .innerJoin(
        recordsRequestsTable,
        eq(returnedBusinessRecordsTable.recordsRequestId, recordsRequestsTable.id),
      )
      .where(
        excluded
          ? sql`true`
          : isNull(returnedBusinessRecordsTable.excludedAt),
      )
      .orderBy(
        asc(returnedBusinessRecordsTable.businessName),
        asc(returnedBusinessRecordsTable.createdAt),
      ),
  ]);

  const recordsByCompany = new Map<string, typeof records>();
  const unlinked = [];
  for (const record of records) {
    if (record.companyId) {
      const current = recordsByCompany.get(record.companyId) ?? [];
      current.push(record);
      recordsByCompany.set(record.companyId, current);
    } else {
      unlinked.push(record);
    }
  }
  const companyItems = companies
    .filter((company) =>
      excluded
        ? company.excludedAt !== null ||
          (recordsByCompany.get(company.id) ?? []).some(
            (record) => record.excludedAt !== null,
          )
        : company.excludedAt === null,
    )
    .map((company) => ({
      kind: "company" as const,
      id: company.id,
      displayName: company.legalName,
      company,
      returnedBusinessRecords: excluded
        ? company.excludedAt
          ? recordsByCompany.get(company.id) ?? []
          : (recordsByCompany.get(company.id) ?? []).filter(
              (record) => record.excludedAt !== null,
            )
        : recordsByCompany.get(company.id) ?? [],
    }));
  const unlinkedItems = unlinked
    .filter((record) => (excluded ? record.excludedAt !== null : true))
    .map((record) => ({
    kind: "returnedBusinessRecord" as const,
    id: record.id,
    displayName: record.businessName,
    company: null,
    returnedBusinessRecords: [record],
    }));
  res.json(
    ListVendorWorkingListResponse.parse(
      [...companyItems, ...unlinkedItems].sort((a, b) =>
        a.displayName.localeCompare(b.displayName),
      ),
    ),
  );
});

async function listBusinessClassificationsForAllCompanies() {
  return db
    .select(businessClassificationSelection)
    .from(companyBusinessClassificationRecordsTable)
    .orderBy(
      asc(companyBusinessClassificationRecordsTable.createdAt),
      asc(companyBusinessClassificationRecordsTable.classificationCode),
      asc(companyBusinessClassificationRecordsTable.classificationDescription),
    );
}

async function listAddressesForAllCompanies() {
  return db
    .select(addressSelection)
    .from(companyAddressRecordsTable)
    .orderBy(
      asc(companyAddressRecordsTable.createdAt),
      asc(companyAddressRecordsTable.addressType),
      asc(companyAddressRecordsTable.addressLine1),
    );
}

async function listContactsForAllCompanies() {
  const [contacts, phones, emails] = await Promise.all([
    db
      .select(contactSelection)
      .from(companyContactRecordsTable)
      .orderBy(
        asc(companyContactRecordsTable.createdAt),
        asc(companyContactRecordsTable.companyRepresentative),
        asc(companyContactRecordsTable.representativeTitle),
      ),
    db
      .select(contactPhoneSelection)
      .from(companyContactPhonesTable)
      .orderBy(
        asc(companyContactPhonesTable.createdAt),
        asc(companyContactPhonesTable.value),
      ),
    db
      .select(contactEmailSelection)
      .from(companyContactEmailsTable)
      .orderBy(
        asc(companyContactEmailsTable.createdAt),
        asc(companyContactEmailsTable.value),
      ),
  ]);
  return assembleContacts(contacts, phones, emails);
}

async function listWebsitesForAllCompanies() {
  return db
    .select(websiteSelection)
    .from(companyWebsitesTable)
    .orderBy(
      asc(companyWebsitesTable.createdAt),
      asc(companyWebsitesTable.url),
    );
}

function hasEmptyRequestBody(body: unknown): boolean {
  return (
    body === undefined ||
    body === null ||
    (typeof body === "object" &&
      !Array.isArray(body) &&
      Object.keys(body).length === 0)
  );
}

router.post("/companies", async (req, res): Promise<void> => {
  if (hasEmptyRequestBody(req.body)) {
    res.status(400).json({ error: "Company request body is required" });
    return;
  }
  if (Object.prototype.hasOwnProperty.call(req.body, "website")) {
    res.status(400).json({
      error: "Website values must be managed through Company Websites",
    });
    return;
  }
  const parsed = CreateCompanyBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!parsed.data.legalName.trim()) {
    res.status(400).json({ error: "Company name is required." });
    return;
  }

  const [created] = await db
    .insert(companiesTable)
    .values({ id: permanentId(), ...valuesFromInput(parsed.data) })
    .returning({ id: companiesTable.id });

  const company = await findCompany(created.id);
  res.status(201).json(CreateCompanyResponse.parse(company));
});

router.get("/companies/:id", async (req, res): Promise<void> => {
  const params = GetCompanyParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const company = await findCompanyOrRespond(params.data.id, res);
  if (!company) return;
  res.json(GetCompanyResponse.parse(company));
});

router.get("/companies/:id/addresses", async (req, res): Promise<void> => {
  const params = ListCompanyAddressesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const company = await findCompanyOrRespond(params.data.id, res);
  if (!company) return;
  res.json(
    ListCompanyAddressesResponse.parse(await listAddresses(params.data.id)),
  );
});

router.post("/companies/:id/addresses", async (req, res): Promise<void> => {
  const params = CreateCompanyAddressParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = CreateCompanyAddressBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const address = normalizedAddress(parsed.data);
  if (!address) {
    res.status(400).json({
      error:
        "At least one address field is required; state must be a two-letter code when provided",
    });
    return;
  }
  const company = await findCompanyOrRespond(params.data.id, res);
  if (!company) return;

  await db.insert(companyAddressRecordsTable).values({
    id: technicalId(),
    companyId: params.data.id,
    ...address,
  });
  const updatedCompany = await findCompany(params.data.id);
  res.status(201).json(CreateCompanyAddressResponse.parse(updatedCompany));
});

router.patch(
  "/companies/:id/addresses/:addressId",
  async (req, res): Promise<void> => {
    const params = UpdateCompanyAddressParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = UpdateCompanyAddressBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const address = normalizedAddress(parsed.data);
    if (!address) {
      res.status(400).json({
        error:
          "At least one address field is required; state must be a two-letter code when provided",
      });
      return;
    }

    const [existing] = await db
      .select({
        id: companyAddressRecordsTable.id,
        companyId: companyAddressRecordsTable.companyId,
      })
      .from(companyAddressRecordsTable)
      .where(eq(companyAddressRecordsTable.id, params.data.addressId));
    if (!existing || existing.companyId !== params.data.id) {
      res
        .status(404)
        .json({ error: "Address record not found for this company" });
      return;
    }

    const [updated] = await db
      .update(companyAddressRecordsTable)
      .set(address)
      .where(
        and(
          eq(companyAddressRecordsTable.id, params.data.addressId),
          eq(companyAddressRecordsTable.companyId, params.data.id),
        ),
      )
      .returning({ id: companyAddressRecordsTable.id });
    if (!updated) {
      res
        .status(404)
        .json({ error: "Address record not found for this company" });
      return;
    }

    const updatedCompany = await findCompany(params.data.id);
    res.status(200).json(UpdateCompanyAddressResponse.parse(updatedCompany));
  },
);

router.delete(
  "/companies/:id/addresses/:addressId",
  async (req, res): Promise<void> => {
    const params = DeleteCompanyAddressParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [deleted] = await db
      .delete(companyAddressRecordsTable)
      .where(
        and(
          eq(companyAddressRecordsTable.id, params.data.addressId),
          eq(companyAddressRecordsTable.companyId, params.data.id),
        ),
      )
      .returning({ id: companyAddressRecordsTable.id });
    if (!deleted) {
      res
        .status(404)
        .json({ error: "Address record not found for this company" });
      return;
    }

    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;
    res.status(200).json(DeleteCompanyAddressResponse.parse(company));
  },
);

function normalizedContactValues(values: string[] | undefined): string[] {
  return (values ?? [])
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

async function findOwnedContact(companyId: string, contactId: string) {
  const contacts = await listContacts(companyId);
  return contacts.find((contact) => contact.id === contactId);
}

router.get("/companies/:id/contacts", async (req, res): Promise<void> => {
  const params = ListCompanyContactsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const company = await findCompanyOrRespond(params.data.id, res);
  if (!company) return;
  res.json(
    ListCompanyContactsResponse.parse(await listContacts(params.data.id)),
  );
});

router.post("/companies/:id/contacts", async (req, res): Promise<void> => {
  const params = CreateCompanyContactParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = CreateCompanyContactBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const companyRepresentative = normalizeOptional(
    parsed.data.companyRepresentative,
  );
  const representativeTitle = normalizeOptional(
    parsed.data.representativeTitle,
  );
  const phones = normalizedContactValues(parsed.data.phones);
  const emails = normalizedContactValues(parsed.data.emails);
  if (
    !companyRepresentative &&
    !representativeTitle &&
    !phones.length &&
    !emails.length
  ) {
    res.status(400).json({ error: "At least one contact value is required" });
    return;
  }
  const company = await findCompanyOrRespond(params.data.id, res);
  if (!company) return;

  const contactId = technicalId();
  await db.transaction(async (tx) => {
    await tx.insert(companyContactRecordsTable).values({
      id: contactId,
      companyId: params.data.id,
      companyRepresentative,
      representativeTitle,
    });
    if (phones.length > 0) {
      await tx.insert(companyContactPhonesTable).values(
        phones.map((value) => ({
          id: technicalId(),
          contactRecordId: contactId,
          value,
        })),
      );
    }
    if (emails.length > 0) {
      await tx.insert(companyContactEmailsTable).values(
        emails.map((value) => ({
          id: technicalId(),
          contactRecordId: contactId,
          value,
        })),
      );
    }
  });

  const updatedCompany = await findCompany(params.data.id);
  res.status(201).json(CreateCompanyContactResponse.parse(updatedCompany));
});

router.patch(
  "/companies/:id/contacts/:contactId",
  async (req, res): Promise<void> => {
    const params = UpdateCompanyContactParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = UpdateCompanyContactBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    if (
      parsed.data.companyRepresentative === undefined &&
      parsed.data.representativeTitle === undefined
    ) {
      res.status(400).json({ error: "At least one field is required" });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const locked = await tx.execute(sql`
        select company_representative, representative_title
        from ${companyContactRecordsTable}
        where ${companyContactRecordsTable.id} = ${params.data.contactId}
          and ${companyContactRecordsTable.companyId} = ${params.data.id}
        for update
      `);
      if (locked.rowCount !== 1) return "not-found" as const;
      const row = locked.rows[0] as {
        company_representative: string | null;
        representative_title: string | null;
      };
      const companyRepresentative =
        parsed.data.companyRepresentative === undefined
          ? row.company_representative
          : normalizeOptional(parsed.data.companyRepresentative);
      const representativeTitle =
        parsed.data.representativeTitle === undefined
          ? row.representative_title
          : normalizeOptional(parsed.data.representativeTitle);
      if (!companyRepresentative && !representativeTitle) {
        const [phoneCount, emailCount] = await Promise.all([
          tx
            .select({ count: sql<number>`count(*)::int` })
            .from(companyContactPhonesTable)
            .where(
              eq(
                companyContactPhonesTable.contactRecordId,
                params.data.contactId,
              ),
            ),
          tx
            .select({ count: sql<number>`count(*)::int` })
            .from(companyContactEmailsTable)
            .where(
              eq(
                companyContactEmailsTable.contactRecordId,
                params.data.contactId,
              ),
            ),
        ]);
        if (phoneCount[0].count === 0 && emailCount[0].count === 0) {
          return "blank" as const;
        }
      }
      await tx
        .update(companyContactRecordsTable)
        .set({ companyRepresentative, representativeTitle })
        .where(
          and(
            eq(companyContactRecordsTable.id, params.data.contactId),
            eq(companyContactRecordsTable.companyId, params.data.id),
          ),
        );
      return "updated" as const;
    });
    if (result === "not-found") {
      res
        .status(404)
        .json({ error: "Contact record not found for this company" });
      return;
    }
    if (result === "blank") {
      res.status(400).json({ error: "At least one contact value is required" });
      return;
    }
    const updatedCompany = await findCompany(params.data.id);
    res.status(200).json(UpdateCompanyContactResponse.parse(updatedCompany));
  },
);

router.delete(
  "/companies/:id/contacts/:contactId",
  async (req, res): Promise<void> => {
    const params = DeleteCompanyContactParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [deleted] = await db
      .delete(companyContactRecordsTable)
      .where(
        and(
          eq(companyContactRecordsTable.id, params.data.contactId),
          eq(companyContactRecordsTable.companyId, params.data.id),
        ),
      )
      .returning({ id: companyContactRecordsTable.id });
    if (!deleted) {
      res
        .status(404)
        .json({ error: "Contact record not found for this company" });
      return;
    }
    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;
    res.status(200).json(DeleteCompanyContactResponse.parse(company));
  },
);

router.post(
  "/companies/:id/contacts/:contactId/phones",
  async (req, res): Promise<void> => {
    const params = AddCompanyContactPhoneParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = AddCompanyContactPhoneBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const value = parsed.data.value.trim();
    if (!value) {
      res.status(400).json({ error: "Phone value is required" });
      return;
    }
    const contact = await findOwnedContact(
      params.data.id,
      params.data.contactId,
    );
    if (!contact) {
      res
        .status(404)
        .json({ error: "Contact record not found for this company" });
      return;
    }
    await db.insert(companyContactPhonesTable).values({
      id: technicalId(),
      contactRecordId: contact.id,
      value,
    });
    const company = await findCompany(params.data.id);
    res.status(201).json(AddCompanyContactPhoneResponse.parse(company));
  },
);

router.delete(
  "/companies/:id/contacts/:contactId/phones/:phoneId",
  async (req, res): Promise<void> => {
    const params = DeleteCompanyContactPhoneParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const locked = await tx.execute(sql`
        select company_representative, representative_title
        from ${companyContactRecordsTable}
        where ${companyContactRecordsTable.id} = ${params.data.contactId}
          and ${companyContactRecordsTable.companyId} = ${params.data.id}
        for update
      `);
      if (locked.rowCount !== 1) return "not-found" as const;
      const [phone, phoneCount, emailCount] = await Promise.all([
        tx
          .select({ id: companyContactPhonesTable.id })
          .from(companyContactPhonesTable)
          .where(
            and(
              eq(companyContactPhonesTable.id, params.data.phoneId),
              eq(
                companyContactPhonesTable.contactRecordId,
                params.data.contactId,
              ),
            ),
          ),
        tx
          .select({ count: sql<number>`count(*)::int` })
          .from(companyContactPhonesTable)
          .where(
            eq(
              companyContactPhonesTable.contactRecordId,
              params.data.contactId,
            ),
          ),
        tx
          .select({ count: sql<number>`count(*)::int` })
          .from(companyContactEmailsTable)
          .where(
            eq(
              companyContactEmailsTable.contactRecordId,
              params.data.contactId,
            ),
          ),
      ]);
      if (!phone[0]) return "not-found" as const;
      const row = locked.rows[0] as {
        company_representative: string | null;
        representative_title: string | null;
      };
      if (
        !row.company_representative &&
        !row.representative_title &&
        phoneCount[0].count === 1 &&
        emailCount[0].count === 0
      ) {
        return "blank" as const;
      }
      await tx
        .delete(companyContactPhonesTable)
        .where(
          and(
            eq(companyContactPhonesTable.id, params.data.phoneId),
            eq(
              companyContactPhonesTable.contactRecordId,
              params.data.contactId,
            ),
          ),
        );
      return "deleted" as const;
    });
    if (result === "not-found") {
      res
        .status(404)
        .json({ error: "Phone value not found for this company contact" });
      return;
    }
    if (result === "blank") {
      res
        .status(400)
        .json({ error: "A contact record cannot be completely blank" });
      return;
    }
    const company = await findCompany(params.data.id);
    res.status(200).json(DeleteCompanyContactPhoneResponse.parse(company));
  },
);

router.post(
  "/companies/:id/contacts/:contactId/emails",
  async (req, res): Promise<void> => {
    const params = AddCompanyContactEmailParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = AddCompanyContactEmailBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const value = parsed.data.value.trim();
    if (!value) {
      res.status(400).json({ error: "Email value is required" });
      return;
    }
    const contact = await findOwnedContact(
      params.data.id,
      params.data.contactId,
    );
    if (!contact) {
      res
        .status(404)
        .json({ error: "Contact record not found for this company" });
      return;
    }
    await db.insert(companyContactEmailsTable).values({
      id: technicalId(),
      contactRecordId: contact.id,
      value,
    });
    const company = await findCompany(params.data.id);
    res.status(201).json(AddCompanyContactEmailResponse.parse(company));
  },
);

router.delete(
  "/companies/:id/contacts/:contactId/emails/:emailId",
  async (req, res): Promise<void> => {
    const params = DeleteCompanyContactEmailParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const locked = await tx.execute(sql`
        select company_representative, representative_title
        from ${companyContactRecordsTable}
        where ${companyContactRecordsTable.id} = ${params.data.contactId}
          and ${companyContactRecordsTable.companyId} = ${params.data.id}
        for update
      `);
      if (locked.rowCount !== 1) return "not-found" as const;
      const [email, phoneCount, emailCount] = await Promise.all([
        tx
          .select({ id: companyContactEmailsTable.id })
          .from(companyContactEmailsTable)
          .where(
            and(
              eq(companyContactEmailsTable.id, params.data.emailId),
              eq(
                companyContactEmailsTable.contactRecordId,
                params.data.contactId,
              ),
            ),
          ),
        tx
          .select({ count: sql<number>`count(*)::int` })
          .from(companyContactPhonesTable)
          .where(
            eq(
              companyContactPhonesTable.contactRecordId,
              params.data.contactId,
            ),
          ),
        tx
          .select({ count: sql<number>`count(*)::int` })
          .from(companyContactEmailsTable)
          .where(
            eq(
              companyContactEmailsTable.contactRecordId,
              params.data.contactId,
            ),
          ),
      ]);
      if (!email[0]) return "not-found" as const;
      const row = locked.rows[0] as {
        company_representative: string | null;
        representative_title: string | null;
      };
      if (
        !row.company_representative &&
        !row.representative_title &&
        emailCount[0].count === 1 &&
        phoneCount[0].count === 0
      ) {
        return "blank" as const;
      }
      await tx
        .delete(companyContactEmailsTable)
        .where(
          and(
            eq(companyContactEmailsTable.id, params.data.emailId),
            eq(
              companyContactEmailsTable.contactRecordId,
              params.data.contactId,
            ),
          ),
        );
      return "deleted" as const;
    });
    if (result === "not-found") {
      res
        .status(404)
        .json({ error: "Email value not found for this company contact" });
      return;
    }
    if (result === "blank") {
      res
        .status(400)
        .json({ error: "A contact record cannot be completely blank" });
      return;
    }
    const company = await findCompany(params.data.id);
    res.status(200).json(DeleteCompanyContactEmailResponse.parse(company));
  },
);

router.get(
  "/companies/:id/business-classifications",
  async (req, res): Promise<void> => {
    const params = ListCompanyBusinessClassificationsParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [company] = await db
      .select({ id: companiesTable.id })
      .from(companiesTable)
      .where(eq(companiesTable.id, params.data.id));
    if (!company) {
      res.status(404).json({ error: "Company not found" });
      return;
    }

    const classifications = await listBusinessClassifications(params.data.id);
    res.json(ListCompanyBusinessClassificationsResponse.parse(classifications));
  },
);

router.post(
  "/companies/:id/business-classifications",
  async (req, res): Promise<void> => {
    const params = CreateCompanyBusinessClassificationParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = CreateCompanyBusinessClassificationBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const classification = normalizedBusinessClassification(parsed.data);
    if (!classification) {
      res.status(400).json({
        error: "Classification code or description is required",
      });
      return;
    }

    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;

    await db.insert(companyBusinessClassificationRecordsTable).values({
      id: technicalId(),
      companyId: params.data.id,
      ...classification,
    });

    const updatedCompany = await findCompany(params.data.id);
    res
      .status(201)
      .json(CreateCompanyBusinessClassificationResponse.parse(updatedCompany));
  },
);

router.patch(
  "/companies/:id/business-classifications/:businessClassificationId",
  async (req, res): Promise<void> => {
    const params = UpdateCompanyBusinessClassificationParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = UpdateCompanyBusinessClassificationBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const classification = normalizedBusinessClassification(parsed.data);
    if (!classification) {
      res.status(400).json({
        error: "Classification code or description is required",
      });
      return;
    }

    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;

    const [existing] = await db
      .select({
        id: companyBusinessClassificationRecordsTable.id,
        companyId: companyBusinessClassificationRecordsTable.companyId,
      })
      .from(companyBusinessClassificationRecordsTable)
      .where(
        eq(
          companyBusinessClassificationRecordsTable.id,
          params.data.businessClassificationId,
        ),
      );
    if (!existing || existing.companyId !== params.data.id) {
      res.status(404).json({
        error: "Business classification not found for this company",
      });
      return;
    }

    const [updated] = await db
      .update(companyBusinessClassificationRecordsTable)
      .set(classification)
      .where(
        and(
          eq(
            companyBusinessClassificationRecordsTable.id,
            params.data.businessClassificationId,
          ),
          eq(
            companyBusinessClassificationRecordsTable.companyId,
            params.data.id,
          ),
        ),
      )
      .returning({ id: companyBusinessClassificationRecordsTable.id });
    if (!updated) {
      res.status(404).json({
        error: "Business classification not found for this company",
      });
      return;
    }

    const updatedCompany = await findCompany(params.data.id);
    res
      .status(200)
      .json(UpdateCompanyBusinessClassificationResponse.parse(updatedCompany));
  },
);

router.delete(
  "/companies/:id/business-classifications/:businessClassificationId",
  async (req, res): Promise<void> => {
    const params = DeleteCompanyBusinessClassificationParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;

    const [deleted] = await db
      .delete(companyBusinessClassificationRecordsTable)
      .where(
        and(
          eq(
            companyBusinessClassificationRecordsTable.id,
            params.data.businessClassificationId,
          ),
          eq(
            companyBusinessClassificationRecordsTable.companyId,
            params.data.id,
          ),
        ),
      )
      .returning({ id: companyBusinessClassificationRecordsTable.id });
    if (!deleted) {
      res.status(404).json({
        error: "Business classification not found for this company",
      });
      return;
    }

    const updatedCompany = await findCompany(params.data.id);
    res
      .status(200)
      .json(DeleteCompanyBusinessClassificationResponse.parse(updatedCompany));
  },
);

router.patch("/companies/:id", async (req, res): Promise<void> => {
  const params = UpdateCompanyParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (hasEmptyRequestBody(req.body)) {
    res.status(400).json({ error: "Company request body is required" });
    return;
  }
  if (Object.prototype.hasOwnProperty.call(req.body, "website")) {
    res.status(400).json({
      error: "Website values must be managed through Company Websites",
    });
    return;
  }
  const parsed = UpdateCompanyBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: "At least one field is required" });
    return;
  }

  const [existing] = await db
    .select()
    .from(companiesTable)
    .where(eq(companiesTable.id, params.data.id));
  if (!existing) {
    res.status(404).json({ error: "Company not found" });
    return;
  }

  const legalName = parsed.data.legalName?.trim() ?? existing.legalName;
  if (!legalName) {
    res.status(400).json({ error: "Company name is required." });
    return;
  }

  const updates: {
    legalName?: string;
    notes?: string | null;
    excludedAt?: Date | null;
  } = {};
  if (parsed.data.legalName !== undefined) updates.legalName = legalName;
  if (parsed.data.notes !== undefined) {
    updates.notes = normalizeOptional(parsed.data.notes);
  }
  if (parsed.data.excludedAt !== undefined) {
    updates.excludedAt =
      parsed.data.excludedAt === null ? null : new Date(parsed.data.excludedAt);
  }
  await db
    .update(companiesTable)
    .set(updates)
    .where(eq(companiesTable.id, params.data.id));

  const company = await findCompany(params.data.id);
  res.json(UpdateCompanyResponse.parse(company));
});

router.get(
  "/companies/:id/websites",
  async (req, res): Promise<void> => {
    const params = ListCompanyWebsitesParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;
    res.json(ListCompanyWebsitesResponse.parse(company.websites));
  },
);

router.post(
  "/companies/:id/websites",
  async (req, res): Promise<void> => {
    const params = CreateCompanyWebsiteParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = CreateCompanyWebsiteBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const url = normalizeWebsiteUrl(parsed.data.url);
    if (!url) {
      res.status(400).json({ error: "A valid Website URL is required" });
      return;
    }
    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;
    await db.insert(companyWebsitesTable).values({
      id: technicalId(),
      companyId: company.id,
      url,
    });
    const updatedCompany = await findCompany(params.data.id);
    res.status(201).json(CreateCompanyWebsiteResponse.parse(updatedCompany));
  },
);

router.patch(
  "/companies/:id/websites/:websiteId",
  async (req, res): Promise<void> => {
    const params = UpdateCompanyWebsiteParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = UpdateCompanyWebsiteBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    if (parsed.data.url === undefined) {
      res.status(400).json({ error: "Website URL is required" });
      return;
    }
    const url = normalizeWebsiteUrl(parsed.data.url);
    if (!url) {
      res.status(400).json({ error: "A valid Website URL is required" });
      return;
    }
    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;
    const [updated] = await db
      .update(companyWebsitesTable)
      .set({ url })
      .where(
        and(
          eq(companyWebsitesTable.id, params.data.websiteId),
          eq(companyWebsitesTable.companyId, params.data.id),
        ),
      )
      .returning({ id: companyWebsitesTable.id });
    if (!updated) {
      res
        .status(404)
        .json({ error: "Website value not found for this company" });
      return;
    }
    const updatedCompany = await findCompany(params.data.id);
    res.json(UpdateCompanyWebsiteResponse.parse(updatedCompany));
  },
);

router.delete(
  "/companies/:id/websites/:websiteId",
  async (req, res): Promise<void> => {
    const params = DeleteCompanyWebsiteParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;
    const [deleted] = await db
      .delete(companyWebsitesTable)
      .where(
        and(
          eq(companyWebsitesTable.id, params.data.websiteId),
          eq(companyWebsitesTable.companyId, params.data.id),
        ),
      )
      .returning({ id: companyWebsitesTable.id });
    if (!deleted) {
      res
        .status(404)
        .json({ error: "Website value not found for this company" });
      return;
    }
    const updatedCompany = await findCompany(params.data.id);
    res.json(DeleteCompanyWebsiteResponse.parse(updatedCompany));
  },
);

router.get(
  "/companies/:id/alternate-names",
  async (req, res): Promise<void> => {
    const params = ListCompanyAlternateNamesParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [company] = await db
      .select({ id: companiesTable.id })
      .from(companiesTable)
      .where(eq(companiesTable.id, params.data.id));
    if (!company) {
      res.status(404).json({ error: "Company not found" });
      return;
    }

    const alternateNames = await listAlternateNames(params.data.id);
    res.json(ListCompanyAlternateNamesResponse.parse(alternateNames));
  },
);

router.post(
  "/companies/:id/alternate-names",
  async (req, res): Promise<void> => {
    const params = CreateCompanyAlternateNameParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = CreateCompanyAlternateNameBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const name = parsed.data.name.trim();
    if (!name) {
      res.status(400).json({ error: "Alternate name is required" });
      return;
    }

    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;

    await db.insert(companyAlternateNamesTable).values({
      id: technicalId(),
      companyId: params.data.id,
      name,
    });

    const updatedCompany = await findCompany(params.data.id);
    res
      .status(201)
      .json(CreateCompanyAlternateNameResponse.parse(updatedCompany));
  },
);

router.patch(
  "/companies/:id/alternate-names/:alternateNameId",
  async (req, res): Promise<void> => {
    const params = UpdateCompanyAlternateNameParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = UpdateCompanyAlternateNameBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    if (parsed.data.name === undefined) {
      res.status(400).json({ error: "Alternate name is required" });
      return;
    }
    const name = parsed.data.name.trim();
    if (!name) {
      res.status(400).json({ error: "Alternate name is required" });
      return;
    }

    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;

    const [alternateName] = await db
      .select({
        id: companyAlternateNamesTable.id,
        companyId: companyAlternateNamesTable.companyId,
      })
      .from(companyAlternateNamesTable)
      .where(eq(companyAlternateNamesTable.id, params.data.alternateNameId));
    if (!alternateName || alternateName.companyId !== params.data.id) {
      res
        .status(404)
        .json({ error: "Alternate name not found for this company" });
      return;
    }

    const [updated] = await db
      .update(companyAlternateNamesTable)
      .set({ name })
      .where(
        and(
          eq(companyAlternateNamesTable.id, params.data.alternateNameId),
          eq(companyAlternateNamesTable.companyId, params.data.id),
        ),
      )
      .returning({ id: companyAlternateNamesTable.id });
    if (!updated) {
      res
        .status(404)
        .json({ error: "Alternate name not found for this company" });
      return;
    }

    const updatedCompany = await findCompany(params.data.id);
    res.json(UpdateCompanyAlternateNameResponse.parse(updatedCompany));
  },
);

router.delete(
  "/companies/:id/alternate-names/:alternateNameId",
  async (req, res): Promise<void> => {
    const params = DeleteCompanyAlternateNameParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;

    const [alternateName] = await db
      .select({
        id: companyAlternateNamesTable.id,
        companyId: companyAlternateNamesTable.companyId,
      })
      .from(companyAlternateNamesTable)
      .where(eq(companyAlternateNamesTable.id, params.data.alternateNameId));
    if (!alternateName || alternateName.companyId !== params.data.id) {
      res
        .status(404)
        .json({ error: "Alternate name not found for this company" });
      return;
    }

    const [deleted] = await db
      .delete(companyAlternateNamesTable)
      .where(
        and(
          eq(companyAlternateNamesTable.id, params.data.alternateNameId),
          eq(companyAlternateNamesTable.companyId, params.data.id),
        ),
      )
      .returning({ id: companyAlternateNamesTable.id });
    if (!deleted) {
      res
        .status(404)
        .json({ error: "Alternate name not found for this company" });
      return;
    }

    const updatedCompany = await findCompany(params.data.id);
    res.json(DeleteCompanyAlternateNameResponse.parse(updatedCompany));
  },
);

router.post(
  "/companies/:id/returned-business-records",
  async (req, res): Promise<void> => {
    const params = ConnectCompanyReturnedBusinessRecordParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = ConnectCompanyReturnedBusinessRecordBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const company = await findCompany(params.data.id);
    if (!company) {
      res.status(404).json({ error: "Company not found" });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [record] = await tx
        .select({
          id: returnedBusinessRecordsTable.id,
          companyId: returnedBusinessRecordsTable.companyId,
          recordsRequestId: returnedBusinessRecordsTable.recordsRequestId,
        })
        .from(returnedBusinessRecordsTable)
        .where(
          eq(
            returnedBusinessRecordsTable.id,
            parsed.data.returnedBusinessRecordId,
          ),
        )
        .for("update", { of: returnedBusinessRecordsTable });
      if (!record) return { kind: "not-found" as const };
      if (record.companyId) {
        return { kind: "already-connected" as const };
      }

      const conflicts = await findReturnedBusinessRecordCompanyConflicts(
        tx,
        record.id,
        params.data.id,
      );
      if (conflicts.profileIds.length > 0 || conflicts.coiIds.length > 0) {
        return {
          kind: "conflict" as const,
          error: returnedBusinessRecordCompanyConflictDetails(conflicts),
        };
      }

      const [connected] = await tx
        .update(returnedBusinessRecordsTable)
        .set({ companyId: params.data.id })
        .where(
          and(
            eq(
              returnedBusinessRecordsTable.id,
              parsed.data.returnedBusinessRecordId,
            ),
            isNull(returnedBusinessRecordsTable.companyId),
          ),
        )
        .returning({ id: returnedBusinessRecordsTable.id });
      if (connected) {
        await resolveBusinessIdentityReview(record.id, params.data.id, tx);
      }
      return connected
        ? { kind: "connected" as const, recordsRequestId: record.recordsRequestId }
        : { kind: "already-connected" as const };
    });
    if (result.kind === "not-found") {
      res.status(404).json({ error: "Returned business record not found" });
      return;
    }
    if (result.kind === "already-connected") {
      res.status(409).json({
        error: "Returned business record is already connected to a company",
      });
      return;
    }
    if (result.kind === "conflict") {
      res.status(409).json({ error: result.error });
      return;
    }
    await refreshCoiExtractionReviewCandidatesForRequest(result.recordsRequestId);
    await resumeDeferredCoiExtractionsForRequest(result.recordsRequestId);

    const updatedCompany = await findCompany(params.data.id);
    res.json(
      ConnectCompanyReturnedBusinessRecordResponse.parse(updatedCompany),
    );
  },
);

router.delete(
  "/companies/:id/returned-business-records/:returnedBusinessRecordId",
  async (req, res): Promise<void> => {
    const params = DisconnectCompanyReturnedBusinessRecordParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [company] = await db
      .select({ id: companiesTable.id })
      .from(companiesTable)
      .where(eq(companiesTable.id, params.data.id));
    if (!company) {
      res.status(404).json({ error: "Company not found" });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [record] = await tx
        .select({
          id: returnedBusinessRecordsTable.id,
          companyId: returnedBusinessRecordsTable.companyId,
        })
        .from(returnedBusinessRecordsTable)
        .where(
          eq(
            returnedBusinessRecordsTable.id,
            params.data.returnedBusinessRecordId,
          ),
        );
      if (!record) return { kind: "not-found" as const };
      if (record.companyId !== params.data.id) {
        return { kind: "not-connected" as const };
      }

      const conflicts = await findReturnedBusinessRecordCompanyConflicts(
        tx,
        record.id,
        null,
      );
      if (conflicts.profileIds.length > 0 || conflicts.coiIds.length > 0) {
        return {
          kind: "conflict" as const,
          error: returnedBusinessRecordCompanyConflictDetails(conflicts),
        };
      }

      const [disconnected] = await tx
        .update(returnedBusinessRecordsTable)
        .set({ companyId: null })
        .where(
          and(
            eq(
              returnedBusinessRecordsTable.id,
              params.data.returnedBusinessRecordId,
            ),
            eq(returnedBusinessRecordsTable.companyId, params.data.id),
          ),
        )
        .returning({
          id: returnedBusinessRecordsTable.id,
          companyId: returnedBusinessRecordsTable.companyId,
        });
      return disconnected
        ? { kind: "disconnected" as const }
        : { kind: "not-connected" as const };
    });
    if (result.kind === "not-found") {
      res.status(404).json({ error: "Returned business record not found" });
      return;
    }
    if (result.kind === "not-connected") {
      res.status(404).json({
        error: "Returned business record is not connected to this company",
      });
      return;
    }
    if (result.kind === "conflict") {
      res.status(409).json({ error: result.error });
      return;
    }

    const updatedCompany = await findCompany(params.data.id);
    res.json(
      DisconnectCompanyReturnedBusinessRecordResponse.parse(updatedCompany),
    );
  },
);

export default router;
