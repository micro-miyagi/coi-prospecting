import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  companiesTable,
  companyAlternateNamesTable,
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  processingJobsTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  reviewItemsTable,
  type ProcessingJob,
} from "@workspace/db";
import { enqueueJob } from "../jobs/queue";
import { createReviewItem } from "./review-items";
import { lockExistingRequestLifecycle } from "./request-lifecycle-lock";
import { refreshCoiExtractionReviewCandidatesForRequest } from "./coi-extraction";

/**
 * Resolves the intentionally narrow identity supplied by a returned vendor
 * list.  Vendor numbers only identify a vendor inside one Custodian; names
 * are compared exactly after presentation-only normalization, never fuzzily.
 */
export const BUSINESS_RESOLUTION_JOB_TYPE = "returned-business.resolve";
export const BUSINESS_IDENTITY_REVIEW_TYPE = "returned-business-identity";

type DbExecutor = Parameters<Parameters<typeof db.transaction>[0]>[0];

function normalizeIdentity(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function normalizeVendorNumber(value: string | null) {
  const normalized = value?.normalize("NFKC").trim().replace(/\s+/g, " ");
  return normalized ? normalized.toLocaleUpperCase("en-US") : null;
}

function companyId() {
  return `COM-${randomUUID().toUpperCase()}`;
}

function resolutionKey(publicEntityId: string, vendorNumber: string | null, businessName: string) {
  // A supplied number is only meaningful within one Custodian. When it is
  // absent, serialize same-Custodian, presentation-identical source rows so
  // repeat lists converge without treating a global name as identity proof.
  return vendorNumber
    ? `${publicEntityId}:vendor:${vendorNumber}`
    : `${publicEntityId}:name:${normalizeIdentity(businessName)}`;
}

export function enqueueBusinessResolution(
  returnedBusinessRecordId: string,
  recordsRequestId: string,
  executor: Pick<typeof db, "insert" | "select" | "execute"> = db,
) {
  return enqueueJob({
    jobType: BUSINESS_RESOLUTION_JOB_TYPE,
    // The immutable returned-record ID is the duplicate-prevention key. A
    // retry or recovery always converges on the same source row.
    idempotencyKey: returnedBusinessRecordId,
    relatedRecordType: "records_request",
    relatedRecordId: recordsRequestId,
    payload: { returnedBusinessRecordId, recordsRequestId },
    maxAttempts: 10,
  }, executor);
}

/** Called in the vendor-list acceptance transaction, for both acceptance paths. */
export async function enqueueBusinessResolutionForRecords(
  returnedBusinessRecordIds: readonly string[],
  recordsRequestId: string,
  executor: Pick<typeof db, "insert" | "select" | "execute">,
) {
  const jobs = [];
  for (const id of returnedBusinessRecordIds) {
    jobs.push(await enqueueBusinessResolution(id, recordsRequestId, executor));
  }
  return jobs;
}

export type BusinessResolutionDecision =
  | { kind: "preserved"; companyId: string }
  | { kind: "reused"; companyId: string }
  | { kind: "created"; companyId: string }
  | { kind: "review"; reason: string; candidateCompanyIds: string[] }
  | { kind: "missing" };

async function identityReview(
  tx: DbExecutor,
  input: {
    recordId: string;
    requestId: string;
    publicEntityId: string;
    vendorNumber: string | null;
    businessName: string;
    reason: string;
    candidateCompanyIds: string[];
    jobId?: string;
  },
) {
  await createReviewItem({
    reviewType: BUSINESS_IDENTITY_REVIEW_TYPE,
    idempotencyKey: input.recordId,
    processingJobId: input.jobId,
    relatedRecordType: "returned_business_record",
    relatedRecordId: input.recordId,
    summary: `Business identity needs review for "${input.businessName}" (vendor ${input.vendorNumber ?? "not supplied"}). ${input.reason}`,
    proposedData: {
      returnedBusinessRecordId: input.recordId,
      recordsRequestId: input.requestId,
      publicEntityId: input.publicEntityId,
      vendorNumber: input.vendorNumber,
      returnedBusinessName: input.businessName,
      reason: input.reason,
      candidateCompanyIds: input.candidateCompanyIds,
    },
  }, tx);
}

async function sameNameCandidates(tx: DbExecutor, name: string) {
  const companies = await tx.select({
    id: companiesTable.id,
    legalName: companiesTable.legalName,
    dbaName: companiesTable.dbaName,
  }).from(companiesTable).where(isNull(companiesTable.excludedAt));
  const ids = companies.map((company) => company.id);
  const aliases = ids.length
    ? await tx.select({
      companyId: companyAlternateNamesTable.companyId,
      name: companyAlternateNamesTable.name,
    }).from(companyAlternateNamesTable)
      .where(inArray(companyAlternateNamesTable.companyId, ids))
    : [];
  const wanted = normalizeIdentity(name);
  return companies.filter((company) => [
    company.legalName,
    company.dbaName,
    ...aliases.filter((alias) => alias.companyId === company.id).map((alias) => alias.name),
  ].filter((value): value is string => Boolean(value))
    .some((value) => normalizeIdentity(value) === wanted));
}

/**
 * One durable job. The Custodian/vendor advisory key serializes creation and
 * linking for this scoped identity without treating that vendor number as
 * globally unique.
 */
export async function resolveReturnedBusinessRecord(
  job: Pick<ProcessingJob, "id" | "payload" | "relatedRecordId">,
): Promise<BusinessResolutionDecision> {
  const recordId = job.payload.returnedBusinessRecordId;
  if (typeof recordId !== "string" || !recordId) {
    throw new Error("Business resolution job lacks a returned business record ID.");
  }
  let resolvedRequestId: string | null = null;
  const decision: BusinessResolutionDecision = await db.transaction(async (tx): Promise<BusinessResolutionDecision> => {
    // Lock lifecycle first: permanent request deletion takes this lock before
    // touching its children. Re-read and lock the source row afterwards to
    // preserve that lock ordering and avoid deletion/resolution deadlocks.
    const [identity] = await tx.select({
      recordsRequestId: returnedBusinessRecordsTable.recordsRequestId,
    }).from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.id, recordId))
      .limit(1);
    if (!identity || !(await lockExistingRequestLifecycle(tx, identity.recordsRequestId))) {
      return { kind: "missing" };
    }
    const [record] = await tx.select().from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.id, recordId))
      .for("update", { of: returnedBusinessRecordsTable });
    if (!record) return { kind: "missing" };
    resolvedRequestId = record.recordsRequestId;
    if (record.companyId) {
      const [company] = await tx.select({ id: companiesTable.id }).from(companiesTable)
        .where(eq(companiesTable.id, record.companyId)).limit(1);
      if (company) return { kind: "preserved", companyId: company.id };
      // This should be unreachable with the FK, but never silently reassign a
      // broken existing connection.
      await identityReview(tx, {
        recordId: record.id, requestId: record.recordsRequestId,
        publicEntityId: record.publicEntityId, vendorNumber: record.vendorNumber,
        businessName: record.businessName,
        reason: "The existing Business connection is no longer valid.",
        candidateCompanyIds: [], jobId: job.id,
      });
      return { kind: "review", reason: "invalid-existing-connection", candidateCompanyIds: [] };
    }
    const vendorNumber = normalizeVendorNumber(record.vendorNumber);

    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${resolutionKey(
      record.publicEntityId,
      vendorNumber,
      record.businessName,
    )}, 818202513))`);

    const custodianRecords = await tx.select({
      companyId: returnedBusinessRecordsTable.companyId,
      businessName: returnedBusinessRecordsTable.businessName,
      vendorNumber: returnedBusinessRecordsTable.vendorNumber,
    }).from(returnedBusinessRecordsTable).where(and(
      eq(returnedBusinessRecordsTable.publicEntityId, record.publicEntityId),
    ));
    const established = custodianRecords.filter((item) => vendorNumber
      ? normalizeVendorNumber(item.vendorNumber) === vendorNumber
      : normalizeVendorNumber(item.vendorNumber) === null &&
        normalizeIdentity(item.businessName) === normalizeIdentity(record.businessName));
    const establishedCompanyIds = [...new Set(
      established.flatMap((item) => item.companyId ? [item.companyId] : []),
    )];
    const allEstablishedNamesAgree = established.every(
      (item) => normalizeIdentity(item.businessName) === normalizeIdentity(record.businessName),
    );
    if (establishedCompanyIds.length === 1 && allEstablishedNamesAgree) {
      const [updated] = await tx.update(returnedBusinessRecordsTable)
        .set({ companyId: establishedCompanyIds[0]! })
        .where(and(
          eq(returnedBusinessRecordsTable.id, record.id),
          isNull(returnedBusinessRecordsTable.companyId),
        )).returning({ companyId: returnedBusinessRecordsTable.companyId });
      return updated?.companyId
        ? { kind: "reused", companyId: updated.companyId }
        : { kind: "review", reason: "connection-changed", candidateCompanyIds: establishedCompanyIds };
    }
    if (establishedCompanyIds.length > 1 || !allEstablishedNamesAgree) {
      const reason = establishedCompanyIds.length > 1
        ? "This Custodian/vendor number is already connected to multiple Businesses."
        : "This Custodian/vendor number has a conflicting returned Business name.";
      await identityReview(tx, {
        recordId: record.id, requestId: record.recordsRequestId,
        publicEntityId: record.publicEntityId, vendorNumber: record.vendorNumber,
        businessName: record.businessName, reason, candidateCompanyIds: establishedCompanyIds, jobId: job.id,
      });
      return { kind: "review", reason: "conflicting-established-identity", candidateCompanyIds: establishedCompanyIds };
    }

    const candidates = await sameNameCandidates(tx, record.businessName);
    if (candidates.length) {
      const candidateCompanyIds = candidates.map((candidate) => candidate.id);
      await identityReview(tx, {
        recordId: record.id, requestId: record.recordsRequestId,
        publicEntityId: record.publicEntityId, vendorNumber: record.vendorNumber,
        businessName: record.businessName,
        reason: "A matching existing Business name is not enough to establish identity across Custodians.",
        candidateCompanyIds, jobId: job.id,
      });
      return { kind: "review", reason: "unverified-global-name", candidateCompanyIds };
    }

    const id = companyId();
    await tx.insert(companiesTable).values({
      id,
      // This schema requires a legalName. Preserve the source text verbatim
      // and explicitly record that this is not independent legal verification.
      legalName: record.businessName,
      notes: "Created from returned vendor-list name; legal identity unverified.",
    });
    const [updated] = await tx.update(returnedBusinessRecordsTable)
      .set({ companyId: id })
      .where(and(
        eq(returnedBusinessRecordsTable.id, record.id),
        isNull(returnedBusinessRecordsTable.companyId),
      )).returning({ companyId: returnedBusinessRecordsTable.companyId });
    if (updated?.companyId) return { kind: "created", companyId: updated.companyId };
    // The scoped lock means this is only possible after an explicit concurrent
    // manual decision. Do not create another association.
    return { kind: "review", reason: "connection-changed", candidateCompanyIds: [id] };
  });
  if (
    resolvedRequestId &&
    (decision.kind === "preserved" ||
      decision.kind === "reused" ||
      decision.kind === "created")
  ) {
    await refreshCoiExtractionReviewCandidatesForRequest(resolvedRequestId);
    await resumeDeferredCoiExtractionsForRequest(resolvedRequestId);
  }
  return decision;
}

/** A manual Company connection is the identity decision for this source row. */
export async function resolveBusinessIdentityReview(
  returnedBusinessRecordId: string,
  companyId: string,
  executor: DbExecutor,
) {
  await executor.update(reviewItemsTable).set({
    status: "Resolved",
    resolvedAt: new Date(),
    resolutionNotes: `Business identity resolved by connection to ${companyId}.`,
    updatedAt: new Date(),
  }).where(and(
    eq(reviewItemsTable.reviewType, BUSINESS_IDENTITY_REVIEW_TYPE),
    eq(reviewItemsTable.idempotencyKey, returnedBusinessRecordId),
    eq(reviewItemsTable.status, "Open"),
  ));
}

/**
 * A deferred COI has not called AI. As soon as this Stage 1 request has one
 * resolved Vendor candidate, make only its existing extraction jobs ready
 * again. Remaining unresolved rows are handled as document-level review work,
 * so they cannot strand documents for clear Vendors. This never creates a
 * request, draft, or outbound send.
 */
export async function resumeDeferredCoiExtractionsForRequest(recordsRequestId: string) {
  return db.transaction(async (tx) => {
    if (!(await lockExistingRequestLifecycle(tx, recordsRequestId))) return 0;
    const [candidates] = await tx.select({
      count: sql<number>`count(${returnedBusinessRecordsTable.companyId})::int`,
    })
      .from(returnedBusinessRecordsTable)
      .where(and(
        eq(returnedBusinessRecordsTable.recordsRequestId, recordsRequestId),
        isNull(returnedBusinessRecordsTable.excludedAt),
      ));
    if ((candidates?.count ?? 0) === 0) return 0;
    const jobs = await tx.select({
      id: processingJobsTable.id,
      payload: processingJobsTable.payload,
    })
      .from(processingJobsTable)
      .innerJoin(deliverySourceFilesTable,
        eq(processingJobsTable.relatedRecordId, deliverySourceFilesTable.id))
      .innerJoin(deliveriesTable,
        eq(deliverySourceFilesTable.deliveryId, deliveriesTable.id))
      .innerJoin(recordsRequestsTable,
        eq(deliveriesTable.recordsRequestId, recordsRequestsTable.id))
      .where(and(
        eq(processingJobsTable.jobType, "coi-extraction"),
        eq(processingJobsTable.status, "Pending"),
        eq(recordsRequestsTable.originatingStageOneRequestId, recordsRequestId),
      ))
      .for("update", { of: processingJobsTable });
    const deferredJobs = jobs.filter((job) => {
      const marker = job.payload.coiBusinessResolutionDeferral;
      return marker &&
        typeof marker === "object" &&
        !Array.isArray(marker) &&
        "originatingStageOneRequestId" in marker &&
        marker.originatingStageOneRequestId === recordsRequestId;
    });
    if (!deferredJobs.length) return 0;
    const now = new Date();
    for (const job of deferredJobs) {
      const { coiBusinessResolutionDeferral: _marker, ...payload } = job.payload;
      await tx.update(processingJobsTable).set({
        runAt: now,
        payload,
        updatedAt: now,
      }).where(and(
        eq(processingJobsTable.id, job.id),
        eq(processingJobsTable.status, "Pending"),
      ));
    }
    return deferredJobs.length;
  });
}