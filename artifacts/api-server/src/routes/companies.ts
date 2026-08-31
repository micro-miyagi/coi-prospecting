import { and, asc, eq, inArray, isNull } from "drizzle-orm";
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
  ListCompaniesResponse,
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
  UpdateCompanyParams,
  UpdateCompanyResponse,
} from "@workspace/api-zod";
import {
  coiRecordsTable,
  companyAddressRecordsTable,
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
  classificationSystem: companyBusinessClassificationRecordsTable.classificationSystem,
  classificationCode: companyBusinessClassificationRecordsTable.classificationCode,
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

function valuesFromInput(input: {
  legalName: string;
  streetAddress?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  contactName?: string | null;
  notes?: string | null;
}) {
  return {
    legalName: input.legalName.trim(),
    streetAddress: normalizeOptional(input.streetAddress),
    city: normalizeOptional(input.city),
    state: normalizeOptional(input.state)?.toUpperCase() ?? null,
    zipCode: normalizeOptional(input.zipCode),
    phone: normalizeOptional(input.phone),
    email: normalizeOptional(input.email),
    website: normalizeOptional(input.website),
    contactName: normalizeOptional(input.contactName),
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
  if (!addressLine1 && !addressLine2 && !city && !state && !zipCode && !country) {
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

function normalizeJoinedRecord<T extends { delivery?: unknown; sourceFile?: unknown }>(
  record: T,
) {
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

  const [alternateNames, businessClassifications, addresses, records] = await Promise.all([
    listAlternateNames(id),
    listBusinessClassifications(id),
    listAddresses(id),
    db
      .select(connectedRecordSelection)
      .from(returnedBusinessRecordsTable)
      .innerJoin(
        publicEntitiesTable,
        eq(returnedBusinessRecordsTable.publicEntityId, publicEntitiesTable.id),
      )
      .innerJoin(
        recordsRequestsTable,
        eq(returnedBusinessRecordsTable.recordsRequestId, recordsRequestsTable.id),
      )
      .leftJoin(
        deliveriesTable,
        eq(returnedBusinessRecordsTable.deliveryId, deliveriesTable.id),
      )
      .leftJoin(
        deliverySourceFilesTable,
        eq(returnedBusinessRecordsTable.sourceFileId, deliverySourceFilesTable.id),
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

router.get("/companies", async (_req, res): Promise<void> => {
  const [companies, linkedRecords, alternateNames, businessClassifications, addresses] =
    await Promise.all([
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

  res.json(
    ListCompaniesResponse.parse(
      companies.map((company) => ({
        ...company,
        alternateNames: namesByCompany.get(company.id) ?? [],
        businessClassifications: classificationsByCompany.get(company.id) ?? [],
        addresses: addressesByCompany.get(company.id) ?? [],
        returnedBusinessRecordCount: counts.get(company.id) ?? 0,
      })),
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

router.post("/companies", async (req, res): Promise<void> => {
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

router.get(
  "/companies/:id/addresses",
  async (req, res): Promise<void> => {
    const params = ListCompanyAddressesParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;
    res.json(ListCompanyAddressesResponse.parse(await listAddresses(params.data.id)));
  },
);

router.post(
  "/companies/:id/addresses",
  async (req, res): Promise<void> => {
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
        error: "At least one address field is required; state must be a two-letter code when provided",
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
  },
);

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
        error: "At least one address field is required; state must be a two-letter code when provided",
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
      res.status(404).json({ error: "Address record not found for this company" });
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
      res.status(404).json({ error: "Address record not found for this company" });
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
      res.status(404).json({ error: "Address record not found for this company" });
      return;
    }

    const company = await findCompanyOrRespond(params.data.id, res);
    if (!company) return;
    res.status(200).json(DeleteCompanyAddressResponse.parse(company));
  },
);

router.get(
  "/companies/:id/business-classifications",
  async (req, res): Promise<void> => {
    const params = ListCompanyBusinessClassificationsParams.safeParse(req.params);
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
    const params = CreateCompanyBusinessClassificationParams.safeParse(req.params);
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
    const params = UpdateCompanyBusinessClassificationParams.safeParse(req.params);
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
    const params = DeleteCompanyBusinessClassificationParams.safeParse(req.params);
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

  const candidate = { ...existing, ...parsed.data };
  if (!candidate.legalName.trim()) {
    res.status(400).json({ error: "Company name is required." });
    return;
  }

  await db
    .update(companiesTable)
    .set(valuesFromInput(candidate))
    .where(eq(companiesTable.id, params.data.id));

  const company = await findCompany(params.data.id);
  res.json(UpdateCompanyResponse.parse(company));
});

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
      res.status(404).json({ error: "Alternate name not found for this company" });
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
      res.status(404).json({ error: "Alternate name not found for this company" });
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
      res.status(404).json({ error: "Alternate name not found for this company" });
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
      res.status(404).json({ error: "Alternate name not found for this company" });
      return;
    }

    const updatedCompany = await findCompany(params.data.id);
    res.json(DeleteCompanyAlternateNameResponse.parse(updatedCompany));
  },
);

router.post(
  "/companies/:id/returned-business-records",
  async (req, res): Promise<void> => {
    const params = ConnectCompanyReturnedBusinessRecordParams.safeParse(req.params);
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

    const [record] = await db
      .select({
        id: returnedBusinessRecordsTable.id,
        companyId: returnedBusinessRecordsTable.companyId,
      })
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.id, parsed.data.returnedBusinessRecordId));
    if (!record) {
      res.status(404).json({ error: "Returned business record not found" });
      return;
    }
    if (record.companyId) {
      res.status(409).json({
        error: "Returned business record is already connected to a company",
      });
      return;
    }

    const [connected] = await db
      .update(returnedBusinessRecordsTable)
      .set({ companyId: params.data.id })
      .where(and(
        eq(returnedBusinessRecordsTable.id, parsed.data.returnedBusinessRecordId),
        isNull(returnedBusinessRecordsTable.companyId),
      ))
      .returning({ id: returnedBusinessRecordsTable.id });
    if (!connected) {
      res.status(409).json({
        error: "Returned business record is already connected to a company",
      });
      return;
    }

    const updatedCompany = await findCompany(params.data.id);
    res.json(ConnectCompanyReturnedBusinessRecordResponse.parse(updatedCompany));
  },
);

router.delete(
  "/companies/:id/returned-business-records/:returnedBusinessRecordId",
  async (req, res): Promise<void> => {
    const params = DisconnectCompanyReturnedBusinessRecordParams.safeParse(req.params);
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

    const [record] = await db
      .select({
        id: returnedBusinessRecordsTable.id,
        companyId: returnedBusinessRecordsTable.companyId,
      })
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.id, params.data.returnedBusinessRecordId));
    if (!record) {
      res.status(404).json({ error: "Returned business record not found" });
      return;
    }
    if (record.companyId !== params.data.id) {
      res.status(404).json({ error: "Returned business record is not connected to this company" });
      return;
    }

    const [disconnected] = await db
      .update(returnedBusinessRecordsTable)
      .set({ companyId: null })
      .where(and(
        eq(returnedBusinessRecordsTable.id, params.data.returnedBusinessRecordId),
        eq(returnedBusinessRecordsTable.companyId, params.data.id),
      ))
      .returning({
        id: returnedBusinessRecordsTable.id,
        companyId: returnedBusinessRecordsTable.companyId,
      });
    if (!disconnected) {
      res.status(404).json({ error: "Returned business record is no longer connected to this company" });
      return;
    }

    const updatedCompany = await findCompany(params.data.id);
    res.json(DisconnectCompanyReturnedBusinessRecordResponse.parse(updatedCompany));
  },
);

export default router;