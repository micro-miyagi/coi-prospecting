import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { afterEach } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  coiRecordsTable,
  commercialRiskProfileCoiRecordsTable,
  commercialRiskProfileInsuranceInformationTable,
  commercialRiskProfileInsuranceNamedInsuredsTable,
  commercialRiskProfilePolicyCoiRecordsTable,
  commercialRiskProfilePolicyLimitRecordsTable,
  commercialRiskProfilePolicyRecordsTable,
  commercialRiskProfilePolicySourceReferenceLocationsTable,
  commercialRiskProfilePolicySourceReferencesTable,
  commercialRiskProfileReturnedBusinessRecordsTable,
  commercialRiskProfilesTable,
  companiesTable,
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  reviewItemsTable,
  type DeliverySourceFile,
} from "@workspace/db";
import {
  approveCoiExtractionReview,
  coiAiAccounting,
  coiExtractionAiMetadata,
  coiExtractionDependencies,
  COI_EXTRACTION_SCHEMA_VERSION,
  CoiExtractionReviewProposalSchema,
  enqueueCoiExtraction,
  extractCoi,
  processCoiExtractionJob,
  recheckCoiExtractionReview,
  refreshCoiExtractionReviewCandidatesForRequest,
  rejectCoiExtractionReview,
  resolveCoiInsurerAssociations,
  type CoiExtraction,
  type CoiCheckboxAudit,
} from "./coi-extraction";
import { runCoiExtractionWorkerOnce } from "../worker";
import { CoiPdfRendererUnavailableError } from "./coi-pdf-renderer";
import { ensureCoiRendererReady } from "./coi-pdf-renderer-readiness";
import { resolveReturnedBusinessRecord } from "./business-resolution";

interface Fixture {
  token: string;
  prefix: string;
  entityId: string;
  stageOneId: string;
  stageTwoId: string;
  laterStageTwoId: string;
  unrelatedId: string;
  stageOneDeliveryId: string;
  stageTwoDeliveryId: string;
  laterStageTwoDeliveryId: string;
  unrelatedDeliveryId: string;
  companyIds: string[];
  recordIds: string[];
  unrelatedCompanyId: string;
  unrelatedRecordId: string;
  sourceIds: string[];
}
const fixtures: Fixture[] = [];
const originalDependencies = { ...coiExtractionDependencies };
const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Page>>endobj\n%%EOF");

function extraction(
  insuredLegalName: string,
  overrides: Partial<CoiExtraction> = {},
): CoiExtraction {
  return {
    documentType: "coi",
    insuredLegalName,
    insuredDbas: [],
    insuredAddress: "TEST address",
    certificateHolder: "TEST holder",
    agencyName: "TEST agency",
    agencyAddress: "TEST agency address",
    producerName: "TEST producer",
    issueDate: "2026-02-01",
    insurers: ["TEST carrier"],
    policies: [{
      coverage: "TEST General Liability",
      carrier: "TEST Carrier, Inc.",
      carrierIdentifier: "TEST-NAIC",
      policyNumber: "TEST-POL-001",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: "Occurrence",
      limits: [{
        type: "TEST Each Occurrence",
        amount: 1000,
        statedValue: null,
        currency: "USD",
        evidence: { page: 1, text: "TEST limit evidence" },
      }],
      evidence: [{ page: 1, text: "☒ OCCUR TEST policy evidence" }],
    }],
    uncertainFields: [],
    evidence: [{ page: 1, text: "TEST certificate evidence" }],
    ...overrides,
  };
}

async function fixture(candidateCount = 1): Promise<Fixture> {
  const token = randomUUID();
  const prefix = `TEST-B16-${token}`;
  const entityId = `${prefix}-ENTITY`;
  const stageOneId = `${prefix}-STAGE1`;
  const stageTwoId = `${prefix}-STAGE2`;
  const laterStageTwoId = `${prefix}-STAGE2-LATER`;
  const unrelatedId = `${prefix}-UNRELATED`;
  const stageOneDeliveryId = `${prefix}-DELIVERY1`;
  const stageTwoDeliveryId = `${prefix}-DELIVERY2`;
  const laterStageTwoDeliveryId = `${prefix}-DELIVERY2-LATER`;
  const unrelatedDeliveryId = `${prefix}-DELIVERY-U`;
  const companyIds = Array.from(
    { length: candidateCount },
    (_, index) => `${prefix}-COMPANY-${index}`,
  );
  const recordIds = Array.from(
    { length: candidateCount },
    (_, index) => `${prefix}-VENDOR-${index}`,
  );
  const unrelatedCompanyId = `${prefix}-COMPANY-U`;
  const unrelatedRecordId = `${prefix}-VENDOR-U`;
  await db.insert(publicEntitiesTable).values({
    id: entityId,
    officialName: `${prefix} entity`,
    entityType: "TEST",
    state: prefix,
  });
  await db.insert(recordsRequestsTable).values([
    {
      id: stageOneId, publicEntityId: entityId, state: prefix, sequenceNumber: 1,
      shortTitle: `${prefix} stage one`, stage: "Stage 1", status: "Open",
      requestText: prefix,
    },
    {
      id: stageTwoId, publicEntityId: entityId, state: prefix, sequenceNumber: 2,
      shortTitle: `${prefix} stage two`, stage: "Stage 2", status: "Open",
      requestText: prefix, originatingStageOneRequestId: stageOneId,
    },
    {
      id: unrelatedId, publicEntityId: entityId, state: prefix, sequenceNumber: 3,
      shortTitle: `${prefix} unrelated`, stage: "Stage 1", status: "Open",
      requestText: prefix,
    },
    {
      id: laterStageTwoId, publicEntityId: entityId, state: prefix, sequenceNumber: 4,
      shortTitle: `${prefix} later stage two`, stage: "Stage 2", status: "Open",
      requestText: prefix, originatingStageOneRequestId: stageOneId,
    },
  ]);
  await db.insert(deliveriesTable).values([
    {
      id: stageOneDeliveryId, recordsRequestId: stageOneId,
      dateReceived: "2026-01-01", deliveryType: "TEST",
      deliveryMethod: "TEST", shortSummary: prefix,
    },
    {
      id: stageTwoDeliveryId, recordsRequestId: stageTwoId,
      dateReceived: "2026-01-02", deliveryType: "TEST",
      deliveryMethod: "TEST", shortSummary: prefix,
    },
    {
      id: unrelatedDeliveryId, recordsRequestId: unrelatedId,
      dateReceived: "2026-01-03", deliveryType: "TEST",
      deliveryMethod: "TEST", shortSummary: prefix,
    },
    {
      id: laterStageTwoDeliveryId, recordsRequestId: laterStageTwoId,
      dateReceived: "2026-01-04", deliveryType: "TEST",
      deliveryMethod: "TEST", shortSummary: prefix,
    },
  ]);
  await db.insert(companiesTable).values([
    ...companyIds.map((id) => ({ id, legalName: `${prefix} insured` })),
    { id: unrelatedCompanyId, legalName: `${prefix} unrelated insured` },
  ]);
  await db.insert(returnedBusinessRecordsTable).values([
    ...recordIds.map((id, index) => ({
      id, publicEntityId: entityId, recordsRequestId: stageOneId,
      deliveryId: stageOneDeliveryId, companyId: companyIds[index]!,
      businessName: `${prefix} insured`,
    })),
    {
      id: unrelatedRecordId, publicEntityId: entityId,
      recordsRequestId: unrelatedId, deliveryId: unrelatedDeliveryId,
      companyId: unrelatedCompanyId, businessName: `${prefix} unrelated insured`,
    },
  ]);
  const value = {
    token, prefix, entityId, stageOneId, stageTwoId, laterStageTwoId, unrelatedId,
    stageOneDeliveryId, stageTwoDeliveryId, laterStageTwoDeliveryId, unrelatedDeliveryId,
    companyIds, recordIds, unrelatedCompanyId, unrelatedRecordId,
    sourceIds: [] as string[],
  };
  fixtures.push(value);
  return value;
}

async function addSource(f: Fixture, suffix: string, deliveryId = f.stageTwoDeliveryId) {
  const source: typeof deliverySourceFilesTable.$inferInsert = {
    id: `${f.prefix}-SOURCE-${suffix}`,
    deliveryId,
    objectPath: `/${f.prefix}/${suffix}`,
    originalFilename: `${f.prefix}-${suffix}.pdf`,
    contentType: "application/pdf",
    sizeBytes: pdfBytes.byteLength,
    sha256: `${f.prefix}-SHA-${suffix}`,
    storageGeneration: `${f.prefix}-GEN-${suffix}`,
  };
  await db.insert(deliverySourceFilesTable).values(source);
  f.sourceIds.push(source.id);
  return source as DeliverySourceFile;
}

function installExtraction(source: DeliverySourceFile, value: CoiExtraction) {
  let calls = 0;
  coiExtractionDependencies.readSourceFile = async (id) => id === source.id
    ? { sourceFile: source, bytes: pdfBytes }
    : null;
  coiExtractionDependencies.reserveAndExtract = async () => {
    calls += 1;
    return {
      extraction: value,
      ai: coiExtractionAiMetadata({ inputTokens: 0, outputTokens: 0 }),
      aiAttempts: [],
    };
  };
  return () => calls;
}

function samePageMultipolicyExtraction(
  insuredLegalName: string,
  rows = ["Commercial General Liability row", "Automobile Liability row"],
) {
  const template = extraction(insuredLegalName).policies[0]!;
  const policies: CoiExtraction["policies"] = [
    {
      ...template,
      coverage: "Commercial General Liability",
      policyNumber: "TEST-GL-001",
      formBasis: "Additional Insured",
      evidence: [{ page: 1, text: `${rows[0]}; TEST-GL-001` }],
      limits: [{
        ...template.limits[0]!,
        evidence: { page: 1, text: `${rows[0]} limit` },
      }],
    },
    {
      ...template,
      coverage: "Automobile Liability",
      policyNumber: "TEST-AUTO-001",
      formBasis: "Additional Insured",
      evidence: [{ page: 1, text: `${rows[1]}: TEST-AUTO-001` }],
      limits: [{
        ...template.limits[0]!,
        type: "Combined Single Limit",
        evidence: { page: 1, text: `${rows[1]} limit` },
      }],
    },
  ];
  return extraction(insuredLegalName, { policies });
}

function singlePolicyGenericRowExtraction(insuredLegalName: string) {
  const value = samePageMultipolicyExtraction(insuredLegalName, ["policy row", "unused row"]);
  return { ...value, policies: [value.policies[0]!] };
}

function fullVisualPolicyAudit(
  value: CoiExtraction,
  policyRows: readonly string[],
  checkedAdditionalInsuredRows: readonly string[] = policyRows,
): CoiCheckboxAudit {
  return value.policies.flatMap((policy, policyIndex) => {
    const selections = /general liability/i.test(policy.coverage ?? "")
      ? [
          "Claims-Made", "Occurrence", "Policy Aggregate", "Project Aggregate",
          "Location Aggregate", "Additional Insured", "Waiver of Subrogation",
        ] as const
      : /auto(?:mobile)? liability/i.test(policy.coverage ?? "")
        ? [
            "Any Auto", "Owned Auto", "Scheduled Auto", "Hired Auto",
            "Non-Owned Auto", "Additional Insured", "Waiver of Subrogation",
          ] as const
        : [];
    const row = policyRows[policyIndex]!;
    const checkedRow = checkedAdditionalInsuredRows[policyIndex] ?? row;
    return selections.map((selection) => {
      const checked = selection === "Additional Insured";
      const evidenceRow = checked ? checkedRow : row;
      return {
        policyIndex,
        selection,
        state: checked ? "checked" as const : "not-present" as const,
        evidence: {
          page: 1,
          text: checked
            ? `Visible X aligned with ${selection} in ${evidenceRow}`
            : `${selection} is not present for ${evidenceRow}`,
          optionLabel: selection,
          mark: checked ? "X" as const : "blank" as const,
          markRelationship: checked ? "aligned-option" as const : "not-present" as const,
          policyRow: evidenceRow,
        },
      };
    });
  });
}

async function createApprovalReview(
  f: Fixture,
  suffix: string,
  value: CoiExtraction,
  checkboxAudit: CoiCheckboxAudit,
) {
  const source = await addSource(f, suffix);
  coiExtractionDependencies.readSourceFile = async (id) => id === source.id
    ? { sourceFile: source, bytes: pdfBytes }
    : null;
  coiExtractionDependencies.reserveAndExtract = async () => ({
    extraction: value,
    ai: coiExtractionAiMetadata({ inputTokens: 0, outputTokens: 0 }),
    aiAttempts: [],
    checkboxAudit,
    documentIssues: [],
    requiresDocumentReview: false,
  });
  const result = await processCoiExtractionJob(await enqueue(source));
  assert.ok("reviewRequired" in result && result.reviewRequired);
  const [review] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  assert.ok(review);
  return {
    source,
    review,
    proposal: CoiExtractionReviewProposalSchema.parse(review.proposedData),
  };
}

async function enqueue(source: DeliverySourceFile) {
  const job = await enqueueCoiExtraction(source);
  assert.ok(job, "PDF source must enqueue an extraction job");
  return job;
}

async function rowsFor(f: Fixture) {
  const profiles = await db.select().from(commercialRiskProfilesTable)
    .where(inArray(commercialRiskProfilesTable.companyId, [
      ...f.companyIds, f.unrelatedCompanyId,
    ]));
  const profileIds = profiles.map((row) => row.id);
  const insurance = profileIds.length
    ? await db.select().from(commercialRiskProfileInsuranceInformationTable)
      .where(inArray(commercialRiskProfileInsuranceInformationTable.profileId, profileIds))
    : [];
  const insuranceIds = insurance.map((row) => row.id);
  const policies = insuranceIds.length
    ? await db.select().from(commercialRiskProfilePolicyRecordsTable)
      .where(inArray(commercialRiskProfilePolicyRecordsTable.insuranceInformationId, insuranceIds))
    : [];
  return { profiles, insurance, policies };
}

afterEach(async () => {
  Object.assign(coiExtractionDependencies, originalDependencies);
  while (fixtures.length) {
    const f = fixtures.pop()!;
    const profiles = await db.select({ id: commercialRiskProfilesTable.id })
      .from(commercialRiskProfilesTable)
      .where(inArray(commercialRiskProfilesTable.companyId, [
        ...f.companyIds, f.unrelatedCompanyId,
      ]));
    if (profiles.length) {
      await db.delete(commercialRiskProfilesTable)
        .where(inArray(commercialRiskProfilesTable.id, profiles.map((row) => row.id)));
    }
    if (f.sourceIds.length) {
      await db.delete(reviewItemsTable)
        .where(inArray(reviewItemsTable.relatedRecordId, f.sourceIds));
      await db.delete(processingJobsTable)
        .where(inArray(processingJobsTable.relatedRecordId, f.sourceIds));
      await db.delete(deliverySourceFilesTable)
        .where(inArray(deliverySourceFilesTable.id, f.sourceIds));
    }
    await db.delete(returnedBusinessRecordsTable)
      .where(inArray(returnedBusinessRecordsTable.id, [
        ...f.recordIds, f.unrelatedRecordId,
      ]));
    await db.delete(deliveriesTable).where(inArray(deliveriesTable.id, [
      f.stageOneDeliveryId, f.stageTwoDeliveryId, f.laterStageTwoDeliveryId,
      f.unrelatedDeliveryId,
    ]));
    await db.delete(recordsRequestsTable).where(inArray(recordsRequestsTable.id, [
      f.stageTwoId, f.laterStageTwoId,
    ]));
    await db.delete(recordsRequestsTable).where(inArray(recordsRequestsTable.id, [
      f.stageOneId, f.unrelatedId,
    ]));
    await db.delete(companiesTable).where(inArray(companiesTable.id, [
      ...f.companyIds, f.unrelatedCompanyId,
    ]));
    await db.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, f.entityId));
  }
});

test("clear Stage 2 extraction persists a complete Stage 1 profile idempotently", async () => {
  const f = await fixture();
  const source = await addSource(f, "A");
  const value = extraction(`${f.prefix} insured`, {
    insuredDbas: [`${f.prefix} DBA`],
  });
  const calls = installExtraction(source, value);
  const [first, duplicate] = await Promise.all([
    enqueue(source),
    enqueue(source),
  ]);
  assert.equal(first.id, duplicate.id);
  assert.equal(first.status, "Pending");
  assert.deepEqual(first.payload, {
    sourceFileId: source.id,
    expectedSha256: source.sha256,
    expectedGeneration: source.storageGeneration,
    schemaVersion: COI_EXTRACTION_SCHEMA_VERSION,
  });
  const scopedJobs = await db.select().from(processingJobsTable).where(and(
    eq(processingJobsTable.relatedRecordId, source.id),
    eq(processingJobsTable.jobType, "coi-extraction"),
  ));
  assert.equal(scopedJobs.length, 1);

  await runCoiExtractionWorkerOnce({
    jobIds: [first.id], maxJobs: 1, workerId: `${f.prefix}-WORKER`,
  });
  const [completed] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, first.id));
  assert.equal(completed!.status, "Completed");
  assert.equal(calls(), 1);

  const cois = await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id));
  assert.equal(cois.length, 1);
  assert.equal(cois[0]!.returnedBusinessRecordId, f.recordIds[0]);
  assert.equal(cois[0]!.insuredName, value.insuredLegalName);
  assert.equal(cois[0]!.certificateHolder, value.certificateHolder);
  assert.equal(cois[0]!.certificateIssueDate, value.issueDate);
  assert.match(cois[0]!.sourceLocation!, /page 1: TEST certificate evidence/);
  assert.match(cois[0]!.notes!, /TEST address/);
  const { profiles, insurance, policies } = await rowsFor(f);
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0]!.companyId, f.companyIds[0]);
  assert.equal(insurance.length, 1);
  assert.equal(insurance[0]!.incumbentAgency, value.agencyName);
  assert.equal(insurance[0]!.incumbentAgencyAddress, value.agencyAddress);
  assert.equal(insurance[0]!.incumbentProducer, value.producerName);
  assert.equal(policies.length, 1);
  assert.deepEqual({
    coverage: policies[0]!.coverage, carrier: policies[0]!.carrier,
    carrierIdentifier: policies[0]!.carrierIdentifier,
    policyNumber: policies[0]!.policyNumber,
    effectiveDate: policies[0]!.effectiveDate,
    expirationDate: policies[0]!.expirationDate,
    policyFormBasis: policies[0]!.policyFormBasis,
  }, {
    coverage: "TEST General Liability", carrier: "TEST Carrier, Inc.",
    carrierIdentifier: "TEST-NAIC", policyNumber: "TEST-POL-001",
    effectiveDate: "2026-01-01", expirationDate: "2027-01-01",
    policyFormBasis: "Occurrence",
  });
  const [named, limits, profileCois, profileVendors, policyCois, refs] = await Promise.all([
    db.select().from(commercialRiskProfileInsuranceNamedInsuredsTable)
      .where(eq(commercialRiskProfileInsuranceNamedInsuredsTable.insuranceInformationId, insurance[0]!.id)),
    db.select().from(commercialRiskProfilePolicyLimitRecordsTable)
      .where(eq(commercialRiskProfilePolicyLimitRecordsTable.policyRecordId, policies[0]!.id)),
    db.select().from(commercialRiskProfileCoiRecordsTable)
      .where(eq(commercialRiskProfileCoiRecordsTable.coiRecordId, cois[0]!.id)),
    db.select().from(commercialRiskProfileReturnedBusinessRecordsTable)
      .where(eq(commercialRiskProfileReturnedBusinessRecordsTable.returnedBusinessRecordId, f.recordIds[0]!)),
    db.select().from(commercialRiskProfilePolicyCoiRecordsTable)
      .where(eq(commercialRiskProfilePolicyCoiRecordsTable.coiRecordId, cois[0]!.id)),
    db.select().from(commercialRiskProfilePolicySourceReferencesTable)
      .where(eq(commercialRiskProfilePolicySourceReferencesTable.sourceFileId, source.id)),
  ]);
  assert.deepEqual(
    named.map((item) => item.namedInsuredAsShown).sort(),
    [`${f.prefix} DBA`, `${f.prefix} insured`].sort(),
  );
  assert.equal(limits.length, 1);
  assert.equal(limits[0]!.limitAmount, 1000);
  assert.equal(profileCois.length, 1);
  assert.equal(profileVendors.length, 1);
  assert.equal(policyCois.length, 1);
  assert.equal(refs.length, 7);
  const locations = await db.select()
    .from(commercialRiskProfilePolicySourceReferenceLocationsTable)
    .where(inArray(
      commercialRiskProfilePolicySourceReferenceLocationsTable.sourceReferenceId,
      refs.map((row) => row.id),
    ));
  assert.equal(locations.length, 7);
  assert.ok(locations.every((row) => row.value === "page 1: ☒ OCCUR TEST policy evidence"));
  assert.equal((await db.select().from(commercialRiskProfilesTable)
    .where(eq(commercialRiskProfilesTable.companyId, f.unrelatedCompanyId))).length, 0);

  await Promise.all([processCoiExtractionJob(completed!), processCoiExtractionJob(completed!)]);
  assert.equal((await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 1);

  const laterSource = await addSource(f, "B", f.laterStageTwoDeliveryId);
  const normalized = extraction(`${f.prefix.toLowerCase()} INSURED`, {
    policies: [{
      ...value.policies[0]!,
      coverage: "test-general liability",
      carrier: "test carrier inc",
      policyNumber: "test pol 001",
      limits: [{
        type: "test each-occurrence",
        amount: 1000,
        statedValue: null,
        currency: "usd",
        evidence: { page: 1, text: "TEST limit evidence" },
      }],
    }],
  });
  installExtraction(laterSource, normalized);
  const laterJob = await enqueue(laterSource);
  await runCoiExtractionWorkerOnce({
    jobIds: [laterJob.id], maxJobs: 1, workerId: `${f.prefix}-WORKER-B`,
  });
  let laterRows = await rowsFor(f);
  assert.equal((await db.select().from(coiRecordsTable).where(inArray(
    coiRecordsTable.sourceFileId, [source.id, laterSource.id],
  ))).length, 2);
  assert.equal(laterRows.policies.length, 1);
  assert.equal((await db.select().from(commercialRiskProfileInsuranceNamedInsuredsTable)
    .where(eq(commercialRiskProfileInsuranceNamedInsuredsTable.insuranceInformationId, insurance[0]!.id))).length, 2);
  assert.equal((await db.select().from(commercialRiskProfilePolicyLimitRecordsTable)
    .where(eq(commercialRiskProfilePolicyLimitRecordsTable.policyRecordId, policies[0]!.id))).length, 1);

  const changedSource = await addSource(f, "C", f.laterStageTwoDeliveryId);
  installExtraction(changedSource, extraction(`${f.prefix} insured`, {
    policies: [{ ...value.policies[0]!, expirationDate: "2028-01-01" }],
  }));
  const changedJob = await enqueue(changedSource);
  await runCoiExtractionWorkerOnce({
    jobIds: [changedJob.id], maxJobs: 1, workerId: `${f.prefix}-WORKER-C`,
  });
  laterRows = await rowsFor(f);
  assert.equal(laterRows.policies.length, 2);
});

test("identity resolution persists a saved clear COI proposal without another AI extraction", async () => {
  const f = await fixture(1);
  const source = await addSource(f, "saved-proposal");
  const countCalls = installExtraction(source, extraction("Resolved after identity LLC"));
  const job = await enqueue(source);

  const first = await processCoiExtractionJob(job);
  assert.ok("reviewRequired" in first);
  assert.equal(first.reviewRequired, true);
  assert.equal(countCalls(), 1);
  const [review] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.processingJobId, job.id));
  assert.equal(review?.status, "Open");

  const resolvedCompanyId = `${f.prefix}-RESOLVED-COMPANY`;
  const resolvedRecordId = `${f.prefix}-RESOLVED-RECORD`;
  f.companyIds.push(resolvedCompanyId);
  f.recordIds.push(resolvedRecordId);
  await db.insert(companiesTable).values({
    id: resolvedCompanyId,
    legalName: "Resolved after identity LLC",
  });
  await db.insert(returnedBusinessRecordsTable).values({
    id: resolvedRecordId,
    publicEntityId: f.entityId,
    recordsRequestId: f.stageOneId,
    deliveryId: f.stageOneDeliveryId,
    companyId: resolvedCompanyId,
    businessName: "Resolved after identity LLC",
  });

  assert.equal(await refreshCoiExtractionReviewCandidatesForRequest(f.stageOneId), 1);
  assert.equal(countCalls(), 1, "identity resolution reuses the saved extraction proposal");
  const [resolvedReview] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.id, review!.id));
  assert.equal(resolvedReview?.status, "Resolved");
  const [persisted] = await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id));
  assert.equal(persisted?.returnedBusinessRecordId, resolvedRecordId);
});

test("review insertion reconciles when identity resolution wins the insert race", async () => {
  const f = await fixture(1);
  const source = await addSource(f, "REVIEW-INSERT-RACE");
  const resolvedRecordId = `${f.prefix}-RACE-RECORD`;
  f.recordIds.push(resolvedRecordId);
  await db.insert(returnedBusinessRecordsTable).values({
    id: resolvedRecordId,
    publicEntityId: f.entityId,
    recordsRequestId: f.stageOneId,
    deliveryId: f.stageOneDeliveryId,
    businessName: "Race Resolved LLC",
    vendorNumber: "RACE-1",
  });
  const resolutionJobId = `${f.prefix}-RACE-RESOLUTION`;
  await db.insert(processingJobsTable).values({
    id: resolutionJobId,
    jobType: "returned-business.resolve",
    idempotencyKey: resolutionJobId,
    relatedRecordType: "records_request",
    relatedRecordId: f.stageOneId,
    payload: { returnedBusinessRecordId: resolvedRecordId },
  });
  const [resolutionJob] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, resolutionJobId));
  const countCalls = installExtraction(source, extraction("Race Resolved LLC"));
  coiExtractionDependencies.beforeReviewInsert = async () => {
    const decision = await resolveReturnedBusinessRecord(resolutionJob!);
    assert.equal(decision.kind, "created");
    if (decision.kind === "created") f.companyIds.push(decision.companyId);
  };
  const job = await enqueue(source);
  const result = await processCoiExtractionJob(job);
  assert.equal(countCalls(), 1);
  assert.ok("reviewRequired" in result);
  assert.equal(result.reviewRequired, false);
  const [review] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.processingJobId, job.id));
  assert.equal(review?.status, "Resolved");
  const [persisted] = await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id));
  assert.equal(persisted?.returnedBusinessRecordId, resolvedRecordId);
});

test("ambiguous exact matches create one review and approval persists atomically", async () => {
  const f = await fixture(2);
  const source = await addSource(f, "AMBIGUOUS");
  const value = extraction(`${f.prefix} insured`);
  installExtraction(source, value);
  const job = await enqueue(source);
  await runCoiExtractionWorkerOnce({
    jobIds: [job.id], maxJobs: 1, workerId: `${f.prefix}-WORKER`,
  });
  const reviews = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0]!.status, "Open");
  const proposal = CoiExtractionReviewProposalSchema.parse(reviews[0]!.proposedData);
  assert.deepEqual(
    proposal.candidates.map((candidate) => candidate.returnedBusinessRecordId).sort(),
    [...f.recordIds].sort(),
  );
  assert.ok(!proposal.candidates.some(
    (candidate) => candidate.returnedBusinessRecordId === f.unrelatedRecordId,
  ));
  assert.equal((await rowsFor(f)).profiles.length, 0);
  assert.equal((await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 0);

  const approved = await Promise.all([
    approveCoiExtractionReview(reviews[0]!.id, {
      returnedBusinessRecordId: f.recordIds[0]!,
      correctedExtraction: proposal.extraction,
      resolvedUncertainties: [],
      notes: "TEST approval",
    }),
    approveCoiExtractionReview(reviews[0]!.id, {
      returnedBusinessRecordId: f.recordIds[0]!,
      correctedExtraction: proposal.extraction,
      resolvedUncertainties: [],
      notes: "TEST approval",
    }),
  ]);
  assert.ok(approved.every((item) => item.status === "Approved"));
  assert.equal((await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 1);
  await assert.rejects(
    approveCoiExtractionReview(reviews[0]!.id, {
      returnedBusinessRecordId: f.recordIds[1]!,
      correctedExtraction: proposal.extraction,
      resolvedUncertainties: [],
      notes: "TEST conflict",
    }),
    /different returned business/i,
  );
  await assert.rejects(
    approveCoiExtractionReview(reviews[0]!.id, {
      returnedBusinessRecordId: f.recordIds[0]!,
      correctedExtraction: { ...proposal.extraction, insuredAddress: "TEST conflicting correction" },
      resolvedUncertainties: [],
      notes: "TEST approval",
    }),
    /different corrected payload/i,
  );
  await assert.rejects(
    rejectCoiExtractionReview(reviews[0]!.id, "TEST conflict"),
    /not open/i,
  );
});

test("same-page GL and Auto rows keep checked Additional Insured evidence and allow a number correction", async () => {
  const f = await fixture(2);
  const value = samePageMultipolicyExtraction(`${f.prefix} insured`);
  const audit = fullVisualPolicyAudit(value, [
    "Commercial General Liability row",
    "Automobile Liability row",
  ]);
  const { review, proposal } = await createApprovalReview(f, "SAME-PAGE-ROWS", value, audit);
  assert.equal(
    audit.find((item) => item.policyIndex === 0 && item.selection === "Additional Insured")
      ?.evidence.policyRow,
    "Commercial General Liability row",
  );
  assert.equal(
    audit.find((item) => item.policyIndex === 1 && item.selection === "Additional Insured")
      ?.evidence.policyRow,
    "Automobile Liability row",
  );
  const corrected = structuredClone(proposal.extraction);
  corrected.policies[0]!.policyNumber = "TEST-GL-CORRECTED";
  const approved = await approveCoiExtractionReview(review.id, {
    returnedBusinessRecordId: f.recordIds[0]!,
    correctedExtraction: corrected,
    resolvedUncertainties: [],
    notes: "TEST same source row number correction",
  });
  assert.equal(approved.status, "Approved");
  const persisted = await rowsFor(f);
  assert.deepEqual(
    persisted.policies.map((policy) => [policy.coverage, policy.policyNumber]),
    [
      ["Commercial General Liability", "TEST-GL-CORRECTED"],
      ["Automobile Liability", "TEST-AUTO-001"],
    ],
  );
});

test("same-page checked Additional Insured row mismatches are rejected in either direction", async () => {
  for (const [suffix, checkedRows] of [
    ["AUTO-USES-GL-ROW", ["Commercial General Liability row", "Commercial General Liability row"]],
    ["GL-USES-AUTO-ROW", ["Automobile Liability row", "Automobile Liability row"]],
  ] as const) {
    const f = await fixture(2);
    const value = samePageMultipolicyExtraction(`${f.prefix} insured`);
    const audit = fullVisualPolicyAudit(
      value,
      ["Commercial General Liability row", "Automobile Liability row"],
      checkedRows,
    );
    const { review, proposal } = await createApprovalReview(f, suffix, value, audit);
    await assert.rejects(
      approveCoiExtractionReview(review.id, {
        returnedBusinessRecordId: f.recordIds[0]!,
        correctedExtraction: proposal.extraction,
        resolvedUncertainties: [],
        notes: "TEST reject checked Additional Insured row mismatch",
      }),
      /row|coverage|association|audit/i,
    );
    assert.equal((await rowsFor(f)).policies.length, 0);
  }
});

test("generic visual rows require unique same-page evidence, but remain supported for one policy", async () => {
  {
    const f = await fixture(2);
    const value = samePageMultipolicyExtraction(`${f.prefix} insured`, ["policy row", "policy row"]);
    const audit = fullVisualPolicyAudit(value, ["policy row", "policy row"]);
    const { review, proposal } = await createApprovalReview(f, "GENERIC-AMBIGUOUS", value, audit);
    await assert.rejects(
      approveCoiExtractionReview(review.id, {
        returnedBusinessRecordId: f.recordIds[0]!,
        correctedExtraction: proposal.extraction,
        resolvedUncertainties: [],
        notes: "TEST reject ambiguous same-page generic rows",
      }),
      /row|coverage|association|ambiguous|audit/i,
    );
    assert.equal((await rowsFor(f)).policies.length, 0);
  }

  {
    const f = await fixture(2);
    const value = samePageMultipolicyExtraction(`${f.prefix} insured`, ["policy row A", "policy row B"]);
    const audit = fullVisualPolicyAudit(value, ["policy row A", "policy row B"]);
    const { review, proposal } = await createApprovalReview(f, "GENERIC-UNIQUE", value, audit);
    const approved = await approveCoiExtractionReview(review.id, {
      returnedBusinessRecordId: f.recordIds[0]!,
      correctedExtraction: proposal.extraction,
      resolvedUncertainties: [],
      notes: "TEST unique policy evidence binds generic rows",
    });
    assert.equal(approved.status, "Approved");
  }

  {
    const f = await fixture(2);
    const value = singlePolicyGenericRowExtraction(`${f.prefix} insured`);
    const audit = fullVisualPolicyAudit(value, ["policy row"]);
    const { review, proposal } = await createApprovalReview(f, "GENERIC-SINGLE", value, audit);
    const approved = await approveCoiExtractionReview(review.id, {
      returnedBusinessRecordId: f.recordIds[0]!,
      correctedExtraction: proposal.extraction,
      resolvedUncertainties: [],
      notes: "TEST single policy generic row remains supported",
    });
    assert.equal(approved.status, "Approved");
  }
});

test("grouped COI results preserve every certificate in review and reject the single-record approval path", async () => {
  const f = await fixture();
  const source = await addSource(f, "GROUPED");
  const first = extraction(`${f.prefix} insured`);
  const second = extraction(`${f.prefix} second insured`, {
    evidence: [{ page: 2, text: "TEST second certificate" }],
  });
  coiExtractionDependencies.readSourceFile = async (id) => id === source.id
    ? { sourceFile: source, bytes: pdfBytes }
    : null;
  coiExtractionDependencies.reserveAndExtract = async () => ({
    extraction: first,
    ai: coiExtractionAiMetadata({ inputTokens: 0, outputTokens: 0 }),
    aiAttempts: [],
    certificates: [
      {
        id: "certificate-1",
        pages: [1],
        extraction: first,
        method: "visual" as const,
        issues: [],
      },
      {
        id: "certificate-2",
        pages: [2],
        extraction: second,
        method: "visual" as const,
        issues: [],
      },
    ],
    documentPages: [
      { page: 1, kind: "certificate" as const, certificateId: "certificate-1", evidence: "Certificate 1." },
      { page: 2, kind: "certificate" as const, certificateId: "certificate-2", evidence: "Certificate 2." },
    ],
    documentIssues: [],
    requiresDocumentReview: true,
  });
  const job = await enqueue(source);
  await runCoiExtractionWorkerOnce({
    jobIds: [job.id], maxJobs: 1, workerId: `${f.prefix}-GROUPED-WORKER`,
  });
  const [review] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  const proposal = review!.proposedData as {
    certificates?: Array<{ id: string; extraction: CoiExtraction }>;
    documentPages?: Array<{ page: number; certificateId: string | null }>;
    requiresDocumentReview?: boolean;
  };
  assert.equal(review!.status, "Open");
  assert.equal(proposal.certificates?.length, 2);
  assert.equal(proposal.certificates?.[1]?.extraction.insuredLegalName, `${f.prefix} second insured`);
  assert.equal(proposal.documentPages?.[1]?.certificateId, "certificate-2");
  assert.equal(proposal.requiresDocumentReview, true);
  assert.equal((await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 0);
  await assert.rejects(
    approveCoiExtractionReview(review!.id, {
      returnedBusinessRecordId: f.recordIds[0]!,
      correctedExtraction: first,
      resolvedUncertainties: [],
      notes: "TEST must not save first grouped result",
    }),
    /grouped certificate results.*cannot be saved/i,
  );
});

test("uncertain extraction saves only after explicit correction", async () => {
  const f = await fixture();
  const source = await addSource(f, "UNCERTAIN");
  const proposed = extraction(`${f.prefix} insured`, {
    policies: [{
      ...extraction(`${f.prefix} insured`).policies[0]!,
      coverage: "Excess Liability",
      carrier: null,
      formBasis: "Follow form; Additional Insured",
      limits: [
        ...extraction(`${f.prefix} insured`).policies[0]!.limits,
        {
          type: "Retention",
          amount: 0,
          statedValue: null,
          currency: "USD",
          evidence: { page: 1, text: "Retention $0" },
        },
      ],
      evidence: [
        { page: 1, text: "Excess Liability (follow form)" },
        { page: 1, text: "ADDL INSD column visibly shows Y" },
      ],
    }],
    uncertainFields: ["TEST field uncertainty"],
  });
  installExtraction(source, proposed);
  const job = await enqueue(source);
  await runCoiExtractionWorkerOnce({
    jobIds: [job.id], maxJobs: 1, workerId: `${f.prefix}-WORKER`,
  });
  const [review] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  assert.equal(review!.status, "Open");
  const sourceBound = CoiExtractionReviewProposalSchema.parse(review!.proposedData).extraction;
  await assert.rejects(
    approveCoiExtractionReview(review!.id, {
      returnedBusinessRecordId: f.recordIds[0]!,
      correctedExtraction: {
        ...sourceBound,
        uncertainFields: [],
        policies: [{
          ...sourceBound.policies[0]!,
          carrier: "TEST Corrected Carrier",
        }],
      },
      resolvedUncertainties: [],
      notes: "TEST invalid approval",
    }),
    /explicitly reviewed/i,
  );
  const approved = await approveCoiExtractionReview(review!.id, {
    returnedBusinessRecordId: f.recordIds[0]!,
    correctedExtraction: {
      ...sourceBound,
      uncertainFields: [],
      policies: [{
        ...sourceBound.policies[0]!,
        carrier: "TEST Corrected Carrier",
      }],
    },
    resolvedUncertainties: proposed.uncertainFields,
    notes: "TEST corrected approval",
  });
  assert.equal(approved.status, "Approved");
  const persisted = await rowsFor(f);
  assert.equal(persisted.profiles.length, 1);
  assert.equal(persisted.policies[0]!.carrier, "TEST Corrected Carrier");
  assert.equal(
    persisted.policies[0]!.policyFormBasis,
    "Excess Liability (follow form); Additional Insured; Retention $0",
  );
  const persistedLimits = await db.select()
    .from(commercialRiskProfilePolicyLimitRecordsTable)
    .where(eq(
      commercialRiskProfilePolicyLimitRecordsTable.policyRecordId,
      persisted.policies[0]!.id,
    ));
  assert.deepEqual(
    persistedLimits.map((limit) => limit.limitType),
    ["TEST Each Occurrence"],
  );
});

test("rejected uncertain extraction is idempotent and writes nothing", async () => {
  const f = await fixture();
  const source = await addSource(f, "REJECT");
  installExtraction(source, extraction(`${f.prefix} insured`, {
    uncertainFields: ["TEST unresolved field"],
  }));
  const job = await enqueue(source);
  await runCoiExtractionWorkerOnce({
    jobIds: [job.id], maxJobs: 1, workerId: `${f.prefix}-WORKER`,
  });
  const [review] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  const rejected = await rejectCoiExtractionReview(review!.id, "TEST rejection");
  assert.equal(rejected.status, "Rejected");
  assert.equal((await rejectCoiExtractionReview(review!.id, "TEST repeat")).status, "Rejected");
  assert.equal((await rowsFor(f)).profiles.length, 0);
  assert.equal((await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 0);
});

test("changed source cannot accept an old corrected extraction", async () => {
  const f = await fixture(2);
  const source = await addSource(f, "CHANGED-AFTER-REVIEW");
  const value = extraction(`${f.prefix} insured`);
  installExtraction(source, value);
  const job = await enqueue(source);
  await runCoiExtractionWorkerOnce({
    jobIds: [job.id], maxJobs: 1, workerId: `${f.prefix}-WORKER`,
  });
  const [review] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  coiExtractionDependencies.readSourceFile = async (id) => id === source.id
    ? {
        sourceFile: {
          ...source,
          sha256: `${source.sha256}-CHANGED`,
          storageGeneration: `${source.storageGeneration}-CHANGED`,
        },
        bytes: pdfBytes,
      }
    : null;
  await assert.rejects(
    approveCoiExtractionReview(review!.id, {
      returnedBusinessRecordId: f.recordIds[0]!,
      correctedExtraction: CoiExtractionReviewProposalSchema.parse(review!.proposedData).extraction,
      resolvedUncertainties: [],
      notes: "TEST stale approval",
    }),
    /source file changed.*new extraction/i,
  );
  assert.equal((await rowsFor(f)).profiles.length, 0);
  assert.equal((await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 0);

  const revisedSource = {
    ...source,
    sha256: `${source.sha256}-REVISED`,
    storageGeneration: `${source.storageGeneration}-REVISED`,
  };
  await db.update(deliverySourceFilesTable).set({
    sha256: revisedSource.sha256,
    storageGeneration: revisedSource.storageGeneration,
  }).where(eq(deliverySourceFilesTable.id, source.id));
  installExtraction(revisedSource, value);
  const revisedJob = await enqueue(revisedSource);
  await runCoiExtractionWorkerOnce({
    jobIds: [revisedJob.id], maxJobs: 1, workerId: `${f.prefix}-WORKER-REVISED`,
  });
  const reviews = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  assert.equal(reviews.length, 2);
  assert.ok(reviews.some((item) => (
    item.proposedData as { sourceSha256?: string }
  ).sourceSha256 === revisedSource.sha256));
});

test("source identity mismatch fails terminally without invoking extraction and review is idempotent", async () => {
  const f = await fixture();
  const source = await addSource(f, "STALE");
  let extractionCalls = 0;
  coiExtractionDependencies.readSourceFile = async (id) => id === source.id
    ? {
        sourceFile: { ...source, storageGeneration: `${source.storageGeneration}-CHANGED` },
        bytes: pdfBytes,
      }
    : null;
  coiExtractionDependencies.reserveAndExtract = async () => {
    extractionCalls += 1;
    return {
      extraction: extraction(`${f.prefix} insured`),
      ai: coiExtractionAiMetadata({ inputTokens: 1, outputTokens: 1 }),
      aiAttempts: [],
    };
  };
  const job = await enqueue(source);
  await runCoiExtractionWorkerOnce({
    jobIds: [job.id], maxJobs: 1, workerId: `${f.prefix}-WORKER`,
  });
  await runCoiExtractionWorkerOnce({
    jobIds: [job.id], maxJobs: 1, workerId: `${f.prefix}-WORKER-REPEAT`,
  });
  const [failed] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, job.id));
  assert.equal(failed!.status, "Failed");
  assert.equal(extractionCalls, 0);
  const reviews = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0]!.status, "Open");
  assert.deepEqual(reviews[0]!.proposedData, {
    sourceFileId: source.id,
    error: "COI extraction job no longer matches its verified source.",
  });
  assert.equal((await rowsFor(f)).profiles.length, 0);
});

test("normal COI worker defers a renderer outage before the provider without an AI charge or failure review", async () => {
  const f = await fixture();
  const source = await addSource(f, "RENDERER-MIDFLIGHT");
  coiExtractionDependencies.readSourceFile = async (id) => id === source.id
    ? { sourceFile: source, bytes: pdfBytes }
    : null;
  coiExtractionDependencies.reserveAndExtract = async () => {
    // The renderer guard fails before an AI provider reservation/request.
    throw new CoiPdfRendererUnavailableError("renderer failed before provider");
  };
  assert.equal(await ensureCoiRendererReady({ force: true }), true);
  const job = await enqueue(source);
  await runCoiExtractionWorkerOnce({
    jobIds: [job.id],
    maxJobs: 1,
    workerId: `${f.prefix}-RENDERER-WORKER`,
  });
  const [deferred] = await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.id, job.id));
  assert.equal(deferred?.status, "Pending");
  assert.equal(deferred?.attemptCount, 0);
  assert.equal(coiAiAccounting(deferred?.payload ?? {}).actualCostUsd, 0);
  const reviews = await db.select({ id: reviewItemsTable.id }).from(reviewItemsTable)
    .where(eq(reviewItemsTable.processingJobId, job.id));
  assert.equal(reviews.length, 0);
});

function originalPdfPath(name: "bobs.pdf" | "sams.pdf") {
  const path = [
    join(dirname(fileURLToPath(import.meta.url)), "fixtures/coi", name),
    join(process.cwd(), "artifacts/api-server/src/lib/fixtures/coi", name),
    join(process.cwd(), "../artifacts/api-server/src/lib/fixtures/coi", name),
  ].find(existsSync);
  assert.ok(path, `Original PDF fixture ${name} must exist`);
  return path;
}

test("a top-level non-COI cover result cannot skip a later retained certificate review", async () => {
  const f = await fixture();
  const source = await addSource(f, "cover-with-coi");
  const later = extraction(`${f.prefix} insured`);
  later.evidence.forEach((item) => { item.page = 2; });
  later.policies.forEach((policy) => {
    policy.evidence.forEach((item) => { item.page = 2; });
    policy.limits.forEach((limit) => { limit.evidence.page = 2; });
  });
  installExtraction(source, later);
  coiExtractionDependencies.reserveAndExtract = async () => ({
    extraction: extraction("", { documentType: "other", policies: [], insuredLegalName: null }),
    ai: coiExtractionAiMetadata({ inputTokens: 0, outputTokens: 0 }),
    aiAttempts: [],
    certificates: [{
      id: "certificate-after-cover", pages: [2], extraction: later, method: "visual" as const,
    }],
    documentPages: [
      { page: 1, kind: "unknown" as const, certificateId: null, evidence: "Cover letter, not a COI." },
      { page: 2, kind: "certificate" as const, certificateId: "certificate-after-cover", evidence: "COI follows cover." },
    ],
    documentIssues: [],
    requiresDocumentReview: false,
  });
  const result = await processCoiExtractionJob(await enqueue(source));
  assert.ok("reviewRequired" in result && result.reviewRequired);
  const [review] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  const proposal = CoiExtractionReviewProposalSchema.parse(review!.proposedData);
  assert.equal(proposal.certificates?.[0]?.extraction.insuredLegalName, later.insuredLegalName);
  assert.equal((await rowsFor(f)).policies.length, 0);
});

test("REAL ORIGINAL PDFs through isolated review: number correction, explicit carrier input, and repeat approval", async () => {
  let modelCalls = 0;
  coiExtractionDependencies.openaiClient = {
    responses: { create: async () => {
      modelCalls += 1;
      throw new Error("Original PDF approval regression must not call a model");
    } },
  };
  for (const filename of ["bobs.pdf", "sams.pdf"] as const) {
    const f = await fixture();
    const source = await addSource(f, filename);
    const bytes = await readFile(originalPdfPath(filename));
    source.sha256 = createHash("sha256").update(bytes).digest("hex");
    source.sizeBytes = bytes.byteLength;
    await db.update(deliverySourceFilesTable).set({
      sha256: source.sha256, sizeBytes: source.sizeBytes,
    }).where(eq(deliverySourceFilesTable.id, source.id));
    coiExtractionDependencies.readSourceFile = async (id) => id === source.id
      ? { sourceFile: source, bytes }
      : null;
    let original: CoiExtraction | undefined;
    coiExtractionDependencies.reserveAndExtract = async () => {
      // Actual PDF.js reading, with only accounting/storage mocked. Inject one
      // misread value after parsing to exercise the operator correction path.
      const result = await extractCoi(bytes);
      original = structuredClone(result.extraction);
      assert.ok(original.policies.length > 0);
      assert.ok(original.policies.every((policy) => policy.carrier === null));
      assert.match(original.uncertainFields.join("\n"), /carrier mapping is missing/i);
      result.extraction.policies[0]!.policyNumber += "-TEST-MISREAD";
      return { ...result, aiAttempts: [] };
    };
    const job = await enqueue(source);
    const result = await processCoiExtractionJob(job);
    assert.ok("reviewRequired" in result && result.reviewRequired);
    assert.ok(original);
    assert.equal((await rowsFor(f)).policies.length, 0, "Incomplete reading is not partly saved");
    const [review] = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.processingJobId, job.id));
    assert.equal(review?.status, "Open");
    const proposal = CoiExtractionReviewProposalSchema.parse(review!.proposedData);
    assert.ok(proposal.certificates?.length);
    const corrected = structuredClone(proposal.extraction);
    corrected.policies[0]!.policyNumber = original.policies[0]!.policyNumber;
    for (const policy of corrected.policies) {
      // Explicit test operator input, deliberately not the document's roster.
      if (policy.carrier === null) policy.carrier = "TEST OPERATOR VERIFIED CARRIER";
    }
    corrected.uncertainFields = [];
    const approval = {
      returnedBusinessRecordId: f.recordIds[0]!,
      correctedExtraction: corrected,
      resolvedUncertainties: proposal.extraction.uncertainFields,
      notes: "TEST operator corrected a misread number and supplied missing carrier data",
    };
    await assert.rejects(approveCoiExtractionReview(review!.id, {
      ...approval,
      correctedExtraction: { ...corrected, policies: [...corrected.policies].reverse() },
    }), /row|order|coverage|association/i);
    assert.equal((await approveCoiExtractionReview(review!.id, approval)).status, "Approved");
    const first = await rowsFor(f);
    assert.equal(first.policies.length, original.policies.length);
    assert.ok(first.policies.some((policy) => policy.policyNumber === original!.policies[0]!.policyNumber));
    const ids = first.policies.map((policy) => policy.id);
    const limitsBefore = await db.select().from(commercialRiskProfilePolicyLimitRecordsTable)
      .where(inArray(commercialRiskProfilePolicyLimitRecordsTable.policyRecordId, ids));
    const refsBefore = await db.select().from(commercialRiskProfilePolicySourceReferencesTable)
      .where(eq(commercialRiskProfilePolicySourceReferencesTable.sourceFileId, source.id));
    assert.equal((await approveCoiExtractionReview(review!.id, approval)).status, "Approved");
    assert.deepEqual((await rowsFor(f)).policies, first.policies);
    assert.equal((await db.select().from(coiRecordsTable)
      .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 1);
    assert.deepEqual(await db.select().from(commercialRiskProfilePolicyLimitRecordsTable)
      .where(inArray(commercialRiskProfilePolicyLimitRecordsTable.policyRecordId, ids)), limitsBefore);
    assert.deepEqual(await db.select().from(commercialRiskProfilePolicySourceReferencesTable)
      .where(eq(commercialRiskProfilePolicySourceReferencesTable.sourceFileId, source.id)), refsBefore);
  }
  assert.equal(modelCalls, 0);
});

test("REAL ORIGINAL PDFs automatically retain blank-letter roster inference and suffix-only Business matching", async () => {
  let modelCalls = 0;
  coiExtractionDependencies.openaiClient = {
    responses: { create: async () => {
      modelCalls += 1;
      throw new Error("Original-PDF automatic matching must not call a model");
    } },
  };
  for (const [filename, insuredWithoutSuffix] of [
    ["bobs.pdf", "Bob's Roofing"],
    ["sams.pdf", "Sam's Masonry"],
  ] as const) {
    const f = await fixture();
    const source = await addSource(f, `automatic-${filename}`);
    await db.update(companiesTable).set({ legalName: insuredWithoutSuffix })
      .where(eq(companiesTable.id, f.companyIds[0]!));
    await db.update(returnedBusinessRecordsTable).set({ businessName: insuredWithoutSuffix })
      .where(eq(returnedBusinessRecordsTable.id, f.recordIds[0]!));
    const bytes = await readFile(originalPdfPath(filename));
    source.sha256 = createHash("sha256").update(bytes).digest("hex");
    source.sizeBytes = bytes.byteLength;
    await db.update(deliverySourceFilesTable).set({
      sha256: source.sha256, sizeBytes: source.sizeBytes,
    }).where(eq(deliverySourceFilesTable.id, source.id));
    const sourceReading = await extractCoi(bytes);
    assert.equal(sourceReading.extraction.insuredLegalName, `${insuredWithoutSuffix} LLC`);
    assert.deepEqual(sourceReading.extraction.policies.map((policy) => policy.insurerLetter), [null, null]);
    assert.ok(sourceReading.extraction.policies.every((policy) => policy.carrier === null));
    coiExtractionDependencies.readSourceFile = async (sourceId) => sourceId === source.id
      ? { sourceFile: source, bytes }
      : null;
    coiExtractionDependencies.reserveAndExtract = async () => ({ ...sourceReading, aiAttempts: [] });
    const result = await processCoiExtractionJob(await enqueue(source));
    assert.ok("persisted" in result && result.persisted, JSON.stringify(result));
    const [coi] = await db.select().from(coiRecordsTable)
      .where(eq(coiRecordsTable.sourceFileId, source.id));
    assert.equal(coi?.businessMatchMethod, "legal-suffix");
    const persisted = await rowsFor(f);
    assert.deepEqual(persisted.policies.map((policy) => ({
      coverage: policy.coverage,
      carrier: policy.carrier,
      carrierIdentifier: policy.carrierIdentifier,
      policyNumber: policy.policyNumber,
      effectiveDate: policy.effectiveDate,
      expirationDate: policy.expirationDate,
      policyFormBasis: policy.policyFormBasis,
    })), sourceReading.extraction.policies.map((policy) => ({
      coverage: policy.coverage,
      carrier: "Liberty Mutual",
      carrierIdentifier: "23035",
      policyNumber: policy.policyNumber,
      effectiveDate: policy.effectiveDate,
      expirationDate: policy.expirationDate,
      policyFormBasis: policy.formBasis,
    })));
    assert.ok(persisted.policies[0]?.policyFormBasis?.includes("Occurrence"));
    assert.ok(persisted.policies[0]?.policyFormBasis?.includes("Additional Insured"));
    assert.ok(persisted.policies[1]?.policyFormBasis?.includes("Scheduled Auto"));
    const policyIds = persisted.policies.map((policy) => policy.id);
    const persistedLimits = await db.select().from(commercialRiskProfilePolicyLimitRecordsTable)
      .where(inArray(commercialRiskProfilePolicyLimitRecordsTable.policyRecordId, policyIds));
    assert.deepEqual(
      persistedLimits.map((limit) => ({
        type: limit.limitType, amount: limit.limitAmount, statedValue: limit.statedLimitValue, currency: limit.currency,
      })).sort((left, right) => left.type.localeCompare(right.type)),
      sourceReading.extraction.policies.flatMap((policy) => policy.limits.map((limit) => ({
        type: limit.type, amount: limit.amount, statedValue: limit.statedValue, currency: limit.currency,
      }))).sort((left, right) => left.type.localeCompare(right.type)),
    );
    const references = await db.select().from(commercialRiskProfilePolicySourceReferencesTable)
      .where(and(
        eq(commercialRiskProfilePolicySourceReferencesTable.sourceFileId, source.id),
        inArray(commercialRiskProfilePolicySourceReferencesTable.mappedProfileField, ["Carrier", "Carrier Identifier"]),
      ));
    assert.ok(references.length > 0);
    assert.ok(references.every((reference) =>
      reference.originalValue.includes("Blank insurer letter") &&
      (reference.resolutionData as { kind?: string } | null)?.kind === "inferred-single-insurer"
    ));
  }
  assert.equal(modelCalls, 0);
});

test("REAL ORIGINAL PDFs stored-only recovery reuses insurer proof and checkbox support without rereading", async () => {
  let forbiddenCalls = 0;
  for (const [filename, insuredWithoutSuffix] of [
    ["bobs.pdf", "Bob's Roofing"],
    ["sams.pdf", "Sam's Masonry"],
  ] as const) {
    const f = await fixture();
    const source = await addSource(f, `stored-only-${filename}`);
    await db.update(companiesTable).set({ legalName: insuredWithoutSuffix })
      .where(eq(companiesTable.id, f.companyIds[0]!));
    await db.update(returnedBusinessRecordsTable).set({ businessName: insuredWithoutSuffix })
      .where(eq(returnedBusinessRecordsTable.id, f.recordIds[0]!));
    const bytes = await readFile(originalPdfPath(filename));
    source.sha256 = createHash("sha256").update(bytes).digest("hex");
    source.sizeBytes = bytes.byteLength;
    await db.update(deliverySourceFilesTable).set({
      sha256: source.sha256, sizeBytes: source.sizeBytes,
    }).where(eq(deliverySourceFilesTable.id, source.id));
    const sourceReading = await extractCoi(bytes);
    assert.ok(sourceReading.extraction.policies.length);
    assert.ok(sourceReading.extraction.policies.every((policy) => policy.carrier === null));
    const id = `${f.prefix}-STORED-ONLY-PDF`;
    await db.insert(reviewItemsTable).values({
      id, reviewType: "coi-extraction", idempotencyKey: `${id}-key`,
      processingJobId: null, relatedRecordType: "delivery_source_file", relatedRecordId: source.id,
      summary: "Stored original PDF COI",
      proposedData: CoiExtractionReviewProposalSchema.parse({
        matchingSchemaVersion: "2",
        sourceFileId: source.id, deliveryId: source.deliveryId,
        sourceSha256: source.sha256, sourceStorageGeneration: source.storageGeneration,
        extraction: sourceReading.extraction,
        checkboxAudit: sourceReading.checkboxAudit,
        verificationCheckboxAudit: sourceReading.verificationCheckboxAudit,
        certificates: sourceReading.certificates,
        documentPages: sourceReading.documentPages,
        readingProvenance: sourceReading.readingProvenance,
        documentIssues: sourceReading.documentIssues ?? [],
        requiresDocumentReview: false,
        candidates: [],
      }),
      status: "Open",
    });
    coiExtractionDependencies.readSourceFile = async () => {
      forbiddenCalls += 1;
      throw new Error("Stored-only PDF recovery must not reread source bytes");
    };
    coiExtractionDependencies.reserveAndExtract = async () => {
      forbiddenCalls += 1;
      throw new Error("Stored-only PDF recovery must not extract or call AI");
    };
    const recovered = await recheckCoiExtractionReview(id);
    assert.equal(recovered.status, "Resolved");
    assert.equal(forbiddenCalls, 0);
    const persisted = await rowsFor(f);
    assert.equal(persisted.policies.length, sourceReading.extraction.policies.length);
    assert.ok(persisted.policies.every((policy) => policy.carrier === "Liberty Mutual"));
    assert.equal((await db.select().from(coiRecordsTable)
      .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 1);
    await assert.rejects(
      recheckCoiExtractionReview(id),
      /only an open COI extraction review can be rechecked/i,
    );
  }
});

test("saved-only recheck resolves eligible stored evidence without reading PDFs or AI, while older evidence remains open", async () => {
  const f = await fixture();
  const source = await addSource(f, "saved-only-recheck");
  const raw = extraction(`${f.prefix} insured LLC`, {
    insurers: ["Sole Mutual"],
    insurerRosterObservation: {
      status: "complete",
      evidence: [{ page: 1, text: "INSURER B: Sole Mutual" }],
    },
    insurerRoster: [{
      letter: "B", carrier: "Sole Mutual", naic: "12345",
      evidence: { page: 1, text: "INSURER B: Sole Mutual" },
    }],
    policies: [{
      ...extraction("").policies[0]!,
      carrier: null, carrierIdentifier: null, insurerLetter: null, formBasis: null,
      insurerLetterObservation: {
        state: "blank",
        evidence: { page: 1, text: "INSR LTR: blank" },
      },
      evidence: [{ page: 1, text: "INSR LTR: blank" }],
    }],
    uncertainFields: ["TEST General Liability: carrier mapping is missing or unreadable."],
  });
  const id = `${f.prefix}-SAVED-RECHECK`;
  await db.insert(reviewItemsTable).values({
    id, reviewType: "coi-extraction", idempotencyKey: `${id}-key`,
    processingJobId: null, relatedRecordType: "delivery_source_file", relatedRecordId: source.id,
    summary: "Stored COI awaiting matching",
    proposedData: CoiExtractionReviewProposalSchema.parse({
      matchingSchemaVersion: "2",
      sourceFileId: source.id, deliveryId: source.deliveryId,
      sourceSha256: source.sha256, sourceStorageGeneration: source.storageGeneration,
      extraction: raw, candidates: [],
    }),
    status: "Open",
  });
  let forbiddenCalls = 0;
  coiExtractionDependencies.readSourceFile = async () => {
    forbiddenCalls += 1;
    throw new Error("Stored-only recheck must not read source bytes");
  };
  coiExtractionDependencies.reserveAndExtract = async () => {
    forbiddenCalls += 1;
    throw new Error("Stored-only recheck must not extract or call AI");
  };
  const concurrent = await Promise.allSettled([
    recheckCoiExtractionReview(id),
    recheckCoiExtractionReview(id),
  ]);
  assert.equal(concurrent.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(concurrent.filter((result) => result.status === "rejected").length, 1);
  const fulfilled = concurrent.find((result) => result.status === "fulfilled");
  assert.equal(fulfilled?.status === "fulfilled" ? fulfilled.value.status : null, "Resolved");
  assert.equal(forbiddenCalls, 0);
  assert.equal((await rowsFor(f)).policies[0]?.carrier, "Sole Mutual");
  assert.equal((await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 1);
  assert.equal((await db.select().from(processingJobsTable)
    .where(eq(processingJobsTable.relatedRecordId, source.id))).length, 0);

  const olderId = `${f.prefix}-SAVED-OLDER`;
  const older = {
    ...raw,
    insurers: [],
    insurerRoster: undefined,
    insurerRosterObservation: undefined,
    policies: raw.policies.map((policy) => ({
      ...policy, carrier: "Legacy Mutual", carrierIdentifier: "99999", insurerLetter: undefined,
    })),
    uncertainFields: [],
  };
  await db.insert(reviewItemsTable).values({
    id: olderId, reviewType: "coi-extraction", idempotencyKey: `${olderId}-key`,
    processingJobId: null, relatedRecordType: "delivery_source_file", relatedRecordId: source.id,
    summary: "Older stored COI",
    proposedData: CoiExtractionReviewProposalSchema.parse({
      sourceFileId: source.id, deliveryId: source.deliveryId,
      sourceSha256: source.sha256, sourceStorageGeneration: source.storageGeneration,
      extraction: older, candidates: [],
    }),
    status: "Open",
  });
  const olderResult = await recheckCoiExtractionReview(olderId);
  assert.equal(olderResult.status, "Open");
  assert.match(olderResult.resolutionNotes ?? "", /predates the current insurer\/matching proof schema/i);
  const repeatedOlderResult = await recheckCoiExtractionReview(olderId);
  assert.equal(repeatedOlderResult.status, "Open");
  assert.match(repeatedOlderResult.resolutionNotes ?? "", /predates the current insurer\/matching proof schema/i);
  assert.equal(await refreshCoiExtractionReviewCandidatesForRequest(f.stageOneId), 1);
  const [olderAfterRefresh] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.id, olderId));
  assert.equal(olderAfterRefresh?.status, "Open");
  assert.equal(
    CoiExtractionReviewProposalSchema.parse(olderAfterRefresh!.proposedData).matchingSchemaVersion,
    undefined,
  );
  assert.equal(forbiddenCalls, 0);
});

test("stored-only recovery rebuilds cleared completeness warnings and refuses non-open reviews", async () => {
  const f = await fixture();
  const source = await addSource(f, "saved-only-incomplete");
  const raw = extraction(`${f.prefix} insured LLC`, {
    insurers: ["Sole Mutual"],
    insurerRosterObservation: {
      status: "complete",
      evidence: [{ page: 1, text: "INSURER B: Sole Mutual" }],
    },
    insurerRoster: [{
      letter: "B", carrier: "Sole Mutual", naic: "12345",
      evidence: { page: 1, text: "INSURER B: Sole Mutual" },
    }],
    policies: [{
      ...extraction("").policies[0]!,
      coverage: null,
      carrier: null,
      carrierIdentifier: null,
      insurerLetter: null,
      insurerLetterObservation: {
        state: "blank",
        evidence: { page: 1, text: "INSR LTR: blank" },
      },
      policyNumber: null,
      effectiveDate: null,
      expirationDate: null,
      limits: [],
      evidence: [{ page: 1, text: "INSR LTR: blank" }],
    }],
    insuredLegalName: null,
    uncertainFields: [],
  });
  const id = `${f.prefix}-SAVED-INCOMPLETE`;
  await db.insert(reviewItemsTable).values({
    id, reviewType: "coi-extraction", idempotencyKey: `${id}-key`,
    processingJobId: null, relatedRecordType: "delivery_source_file", relatedRecordId: source.id,
    summary: "Stored incomplete COI",
    proposedData: CoiExtractionReviewProposalSchema.parse({
      matchingSchemaVersion: "2",
      sourceFileId: source.id, deliveryId: source.deliveryId,
      sourceSha256: source.sha256, sourceStorageGeneration: source.storageGeneration,
      extraction: raw, candidates: [], documentIssues: [], requiresDocumentReview: false,
    }),
    status: "Open",
  });

  assert.equal(await refreshCoiExtractionReviewCandidatesForRequest(f.stageOneId), 1);
  let [refreshed] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.id, id));
  assert.equal(refreshed?.status, "Open");
  let refreshedProposal = CoiExtractionReviewProposalSchema.parse(refreshed!.proposedData);
  assert.deepEqual(refreshedProposal.extraction.uncertainFields, []);
  const warnings = refreshedProposal.resolvedExtraction?.uncertainFields.join(" ") ?? "";
  assert.match(warnings, /insured legal name is missing/i);
  assert.match(warnings, /coverage is missing/i);
  assert.match(warnings, /policy number is missing/i);
  assert.match(warnings, /effective date is missing/i);
  assert.match(warnings, /expiration date is missing/i);
  assert.match(warnings, /no readable coverage limits/i);
  assert.doesNotMatch(warnings, /carrier mapping is missing/i);

  const rechecked = await recheckCoiExtractionReview(id);
  assert.equal(rechecked.status, "Open");
  assert.match(rechecked.resolutionNotes ?? "", /remaining/i);

  await db.update(reviewItemsTable).set({ status: "Approved" })
    .where(eq(reviewItemsTable.id, id));
  await assert.rejects(
    recheckCoiExtractionReview(id),
    /only an open COI extraction review can be rechecked/i,
  );
  [refreshed] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.id, id));
  assert.equal(refreshed?.status, "Approved");

  await db.update(reviewItemsTable).set({ status: "Resolved" })
    .where(eq(reviewItemsTable.id, id));
  await assert.rejects(
    recheckCoiExtractionReview(id),
    /only an open COI extraction review can be rechecked/i,
  );
  [refreshed] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.id, id));
  assert.equal(refreshed?.status, "Resolved");
  refreshedProposal = CoiExtractionReviewProposalSchema.parse(refreshed!.proposedData);
  assert.equal(refreshedProposal.extraction.insuredLegalName, null);
});

test("manual approval retains server-owned inferred carrier and NAIC provenance", async () => {
  const f = await fixture();
  const source = await addSource(f, "manual-inference-provenance");
  const raw = extraction(`${f.prefix} insured LLC`, {
    insurers: ["Sole Mutual"],
    insurerRosterObservation: {
      status: "complete",
      evidence: [{ page: 1, text: "INSURER B: Sole Mutual" }],
    },
    insurerRoster: [{
      letter: "B", carrier: "Sole Mutual", naic: "12345",
      evidence: { page: 1, text: "INSURER B: Sole Mutual" },
    }],
    policies: [{
      ...extraction("").policies[0]!,
      carrier: null, carrierIdentifier: null, insurerLetter: null, formBasis: null,
      insurerLetterObservation: {
        state: "blank",
        evidence: { page: 1, text: "INSR LTR: blank" },
      },
      evidence: [{ page: 1, text: "INSR LTR: blank" }],
    }],
    uncertainFields: ["TEST General Liability: carrier mapping is missing or unreadable."],
  });
  const id = `${f.prefix}-MANUAL-INFERENCE`;
  await db.insert(reviewItemsTable).values({
    id, reviewType: "coi-extraction", idempotencyKey: `${id}-key`,
    processingJobId: null, relatedRecordType: "delivery_source_file", relatedRecordId: source.id,
    summary: "Manual COI review",
    proposedData: CoiExtractionReviewProposalSchema.parse({
      matchingSchemaVersion: "2",
      sourceFileId: source.id, deliveryId: source.deliveryId,
      sourceSha256: source.sha256, sourceStorageGeneration: source.storageGeneration,
      extraction: raw, candidates: [],
    }),
    status: "Open",
  });
  coiExtractionDependencies.readSourceFile = async (sourceId) =>
    sourceId === source.id ? { sourceFile: source, bytes: pdfBytes } : null;
  const corrected = resolveCoiInsurerAssociations(raw).extraction;
  await approveCoiExtractionReview(id, {
    returnedBusinessRecordId: f.recordIds[0]!,
    correctedExtraction: corrected,
    resolvedUncertainties: raw.uncertainFields,
    notes: "Approved with preserved server inference",
  });
  const refs = await db.select().from(commercialRiskProfilePolicySourceReferencesTable).where(and(
    eq(commercialRiskProfilePolicySourceReferencesTable.sourceFileId, source.id),
    inArray(commercialRiskProfilePolicySourceReferencesTable.mappedProfileField, ["Carrier", "Carrier Identifier"]),
  ));
  assert.equal(refs.length, 2);
  assert.ok(refs.every((ref) =>
    ref.originalValue.includes("Blank insurer letter") &&
    (ref.resolutionData as { kind?: string } | null)?.kind === "inferred-single-insurer"
  ));
  const proposal = CoiExtractionReviewProposalSchema.parse((await db.select({
    proposedData: reviewItemsTable.proposedData,
  }).from(reviewItemsTable).where(eq(reviewItemsTable.id, id)))[0]!.proposedData);
  assert.equal(proposal.carrierAssociations?.length, 1);
});

for (const persistencePath of ["automatic", "identity-refresh"] as const) {
test(`${persistencePath} cannot save a clear matching extraction with a retained-reading disagreement`, async () => {
  const f = await fixture();
  const source = await addSource(f, `audit-${persistencePath}`);
  const value = extraction(`${f.prefix} insured`);
  installExtraction(source, value);
  const checked = {
    policyIndex: 0, selection: "Occurrence" as const, state: "checked" as const,
    evidence: { page: 1, text: "Source field contains X beside OCCUR" },
  };
  const unmarked = {
    ...checked, state: "unmarked" as const,
    evidence: { page: 1, text: "OCCUR is unmarked in the independent reading" },
  };
  coiExtractionDependencies.reserveAndExtract = async () => ({
    extraction: value,
    ai: coiExtractionAiMetadata({ inputTokens: 0, outputTokens: 0 }),
    aiAttempts: [],
    checkboxAudit: [checked],
    certificates: [{
      id: "source-certificate", pages: [1], extraction: value,
      method: "acroform" as const, checkboxAudit: [checked],
      sourceReadings: [{
        method: "visual" as const, pages: [1], extraction: value,
        checkboxAudit: [unmarked],
      }],
    }],
    documentPages: [{
      page: 1, kind: "certificate" as const,
      certificateId: "source-certificate", evidence: "Certificate page",
    }],
    documentIssues: [],
    requiresDocumentReview: false,
  });
  const result = await processCoiExtractionJob(await enqueue(source));
  assert.ok("reviewRequired" in result && result.reviewRequired);
  const [review] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  assert.equal(review!.status, "Open");
  if (persistencePath === "identity-refresh") {
    // Simulate an older saved proposal with stale clear flags. The candidate
    // is now an exact match, but refreshing identity must recompute audits.
    const stale = CoiExtractionReviewProposalSchema.parse(review!.proposedData);
    stale.requiresDocumentReview = false;
    stale.documentIssues = [];
    stale.extraction.uncertainFields = [];
    await db.update(reviewItemsTable).set({ proposedData: stale })
      .where(eq(reviewItemsTable.id, review!.id));
    assert.equal(await refreshCoiExtractionReviewCandidatesForRequest(f.stageOneId), 1);
    const [refreshed] = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, review!.id));
    assert.equal(refreshed!.status, "Open");
    const refreshedProposal = CoiExtractionReviewProposalSchema.parse(refreshed!.proposedData);
    assert.deepEqual(refreshedProposal.extraction.uncertainFields, []);
    assert.match(refreshedProposal.resolvedExtraction?.uncertainFields.join(" ") ?? "", /disagree/i);
  }
  assert.equal((await rowsFor(f)).policies.length, 0);
  assert.equal((await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 0);
});
}

for (const auditLocation of ["verification", "retained-reading"] as const) {
test(`REAL ORIGINAL PDF review cannot discard a ${auditLocation} audit disagreement by acknowledging warnings`, async () => {
  const f = await fixture();
  const source = await addSource(f, "independent-audit");
  const bytes = await readFile(originalPdfPath("bobs.pdf"));
  coiExtractionDependencies.openaiClient = {
    responses: { create: async () => { throw new Error("No model calls in this original PDF test"); } },
  };
  coiExtractionDependencies.readSourceFile = async (id) => id === source.id
    ? { sourceFile: source, bytes }
    : null;
  coiExtractionDependencies.reserveAndExtract = async () => {
    const result = await extractCoi(bytes);
    const verification = structuredClone(result.checkboxAudit!);
    verification.forEach((item) => {
      if (item.state !== "checked") return;
      item.evidence.optionLabel = item.selection;
      item.evidence.mark = "X";
      item.evidence.markRelationship = "aligned-option";
      item.evidence.policyRow = `source-policy-${item.policyIndex}`;
    });
    const checked = verification.find((item) => item.state === "checked");
    assert.ok(checked);
    // Mock only the independent checker disagreement, not the original read.
    checked.state = "unmarked";
    checked.evidence.text = `${checked.selection} is unmarked in independent check`;
    if (auditLocation === "retained-reading") {
      result.certificates![0]!.sourceReadings = [{
        method: "visual",
        pages: [...result.certificates![0]!.pages],
        extraction: structuredClone(result.extraction),
        checkboxAudit: verification,
        issues: [],
      }];
      return { ...result, aiAttempts: [] };
    }
    return { ...result, verificationCheckboxAudit: verification, aiAttempts: [] };
  };
  await processCoiExtractionJob(await enqueue(source));
  const [review] = await db.select().from(reviewItemsTable)
    .where(eq(reviewItemsTable.relatedRecordId, source.id));
  const proposal = CoiExtractionReviewProposalSchema.parse(review!.proposedData);
  // A stale clear flag must not disable manual approval's own audit checks.
  await db.update(reviewItemsTable).set({
    proposedData: { ...proposal, requiresDocumentReview: false, documentIssues: [] },
  }).where(eq(reviewItemsTable.id, review!.id));
  const corrected = structuredClone(proposal.extraction);
  corrected.policies.forEach((policy) => { policy.carrier = "TEST OPERATOR VERIFIED CARRIER"; });
  corrected.uncertainFields = [];
  await assert.rejects(approveCoiExtractionReview(review!.id, {
    returnedBusinessRecordId: f.recordIds[0]!,
    correctedExtraction: corrected,
    resolvedUncertainties: proposal.extraction.uncertainFields,
    notes: "TEST acknowledgment alone must not resolve contradictory source audits",
  }), /disagree|conflict|uncertainty/i);
  assert.equal((await rowsFor(f)).policies.length, 0);
  assert.equal((await db.select().from(coiRecordsTable)
    .where(eq(coiRecordsTable.sourceFileId, source.id))).length, 0);
});
}