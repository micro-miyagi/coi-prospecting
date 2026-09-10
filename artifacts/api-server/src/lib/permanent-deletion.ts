import { createHash } from "node:crypto";
import { and, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import {
  coiRecordsTable,
  commercialRiskProfileReturnedBusinessRecordsTable,
  commercialRiskProfilePolicySourceReferencesTable,
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  gmailAttachmentIntakeStagesTable,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  reviewItemsTable,
  sourceFileUploadIntentsTable,
} from "@workspace/db";
import { lockExistingRequestLifecycle } from "./request-lifecycle-lock";

type Target = { type: "Custodian" | "Request"; id: string };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class PermanentDeletionError extends Error {
  constructor(message: string, readonly status: 404 | 409) {
    super(message);
    this.name = "PermanentDeletionError";
  }
}

export const permanentDeletionTestHooks: {
  beforeDeletingRequests?: () => void | Promise<void>;
  afterReadingRequestTarget?: () => void | Promise<void>;
  afterLockingCustodian?: () => void | Promise<void>;
} = {};

const preserved = [
  "Businesses",
  "COIs",
  "Risk Profiles",
  "policies",
  "files and evidence used by surviving records",
  "Gmail messages and Drive originals",
  "global engine settings",
];

async function buildPreview(executor: Tx | typeof db, target: Target, lock: boolean) {
  const entityRows = target.type === "Custodian"
    ? await executor.select({ id: publicEntitiesTable.id, name: publicEntitiesTable.officialName })
        .from(publicEntitiesTable).where(eq(publicEntitiesTable.id, target.id))
        .for(lock ? "update" : "no key update")
    : [];
  const requestRows = target.type === "Request"
    ? await executor.select({
        id: recordsRequestsTable.id,
        name: recordsRequestsTable.shortTitle,
        stage: recordsRequestsTable.stage,
        publicEntityId: recordsRequestsTable.publicEntityId,
        origin: recordsRequestsTable.originatingStageOneRequestId,
        sourceHash: recordsRequestsTable.vendorListSourceSha256,
        updatedAt: recordsRequestsTable.updatedAt,
      }).from(recordsRequestsTable).where(eq(recordsRequestsTable.id, target.id))
        .for(lock ? "update" : "no key update")
    : await executor.select({
        id: recordsRequestsTable.id,
        name: recordsRequestsTable.shortTitle,
        stage: recordsRequestsTable.stage,
        publicEntityId: recordsRequestsTable.publicEntityId,
        origin: recordsRequestsTable.originatingStageOneRequestId,
        sourceHash: recordsRequestsTable.vendorListSourceSha256,
        updatedAt: recordsRequestsTable.updatedAt,
      }).from(recordsRequestsTable).where(eq(recordsRequestsTable.publicEntityId, target.id))
        .for(lock ? "update" : "no key update");

  if (target.type === "Custodian" && !entityRows[0]) {
    throw new PermanentDeletionError("Custodian not found.", 404);
  }
  if (target.type === "Request" && !requestRows[0]) {
    throw new PermanentDeletionError("Request not found.", 404);
  }

  let requests = requestRows;
  let linkedStage2Requests: Array<{ id: string; name: string }> = [];
  if (target.type === "Request" && requestRows[0]?.stage === "Stage 1") {
    const children = await executor.select({
      id: recordsRequestsTable.id,
      name: recordsRequestsTable.shortTitle,
      stage: recordsRequestsTable.stage,
      publicEntityId: recordsRequestsTable.publicEntityId,
      origin: recordsRequestsTable.originatingStageOneRequestId,
      sourceHash: recordsRequestsTable.vendorListSourceSha256,
      updatedAt: recordsRequestsTable.updatedAt,
    }).from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.originatingStageOneRequestId, target.id))
      .for(lock ? "update" : "no key update");
    requests = [...requestRows, ...children];
    linkedStage2Requests = children.map(({ id, name }) => ({ id, name }));
  }

  const requestIds = requests.map((row) => row.id);
  const stageTwoTarget = target.type === "Request" && requestRows[0]?.stage === "Stage 2"
    ? requestRows[0]
    : null;
  const deliveries = requestIds.length
    ? await executor.select({ id: deliveriesTable.id }).from(deliveriesTable)
        .where(inArray(deliveriesTable.recordsRequestId, requestIds))
        .for(lock ? "update" : "no key update")
    : [];
  const deliveryIds = deliveries.map((row) => row.id);
  const files = deliveryIds.length
    ? await executor.select({ id: deliverySourceFilesTable.id, name: deliverySourceFilesTable.originalFilename })
        .from(deliverySourceFilesTable).where(inArray(deliverySourceFilesTable.deliveryId, deliveryIds))
        .for(lock ? "update" : "no key update")
    : [];
  const fileIds = files.map((row) => row.id);
  const uploadIntents = deliveryIds.length
    ? await executor.select({ id: sourceFileUploadIntentsTable.id })
        .from(sourceFileUploadIntentsTable)
        .where(inArray(sourceFileUploadIntentsTable.deliveryId, deliveryIds))
        .for(lock ? "update" : "no key update")
    : [];
  const returned = requestIds.length
    ? await executor.select({ id: returnedBusinessRecordsTable.id }).from(returnedBusinessRecordsTable)
        .where(inArray(returnedBusinessRecordsTable.recordsRequestId, requestIds))
        .for(lock ? "update" : "no key update")
    : [];
  const returnedIds = returned.map((row) => row.id);
  const profileLinks = returnedIds.length
    ? await executor.select({
        profileId: commercialRiskProfileReturnedBusinessRecordsTable.profileId,
        returnedBusinessRecordId: commercialRiskProfileReturnedBusinessRecordsTable.returnedBusinessRecordId,
      }).from(commercialRiskProfileReturnedBusinessRecordsTable)
        .where(inArray(commercialRiskProfileReturnedBusinessRecordsTable.returnedBusinessRecordId, returnedIds))
        .for(lock ? "update" : "no key update")
    : [];
  const relatedIds = [
    ...(target.type === "Custodian" ? [target.id] : []),
    ...requestIds,
    ...deliveryIds,
    ...fileIds,
    ...returnedIds,
  ];

  const jobs = relatedIds.length
    ? await executor.select({ id: processingJobsTable.id, status: processingJobsTable.status })
        .from(processingJobsTable).where(inArray(processingJobsTable.relatedRecordId, relatedIds))
        .for(lock ? "update" : "no key update")
    : [];
  const producerJobCandidates = stageTwoTarget?.origin && stageTwoTarget.sourceHash
    ? await executor.select({
        id: processingJobsTable.id,
        status: processingJobsTable.status,
        payload: processingJobsTable.payload,
      }).from(processingJobsTable)
        .where(eq(processingJobsTable.relatedRecordId, stageTwoTarget.origin))
        .for(lock ? "update" : "no key update")
    : [];
  const producerJobs = producerJobCandidates.filter((job) =>
    job.payload.sourceSha256 === stageTwoTarget?.sourceHash ||
    job.payload.sourceFileSha256 === stageTwoTarget?.sourceHash
  );
  const jobIds = jobs.map((row) => row.id);
  const reviews = relatedIds.length || jobIds.length
    ? await executor.select({ id: reviewItemsTable.id }).from(reviewItemsTable)
        .where(or(
          relatedIds.length ? inArray(reviewItemsTable.relatedRecordId, relatedIds) : undefined,
          jobIds.length ? inArray(reviewItemsTable.processingJobId, jobIds) : undefined,
        ))
        .for(lock ? "update" : "no key update")
    : [];
  const intake = requestIds.length
    ? await executor.select({ id: gmailAttachmentIntakeStagesTable.id })
        .from(gmailAttachmentIntakeStagesTable)
        .where(inArray(gmailAttachmentIntakeStagesTable.recordsRequestId, requestIds))
        .for(lock ? "update" : "no key update")
    : [];

  const blockers: string[] = [];
  for (const job of jobs.filter((row) => row.status === "Running")) {
    blockers.push(`Processing job ${job.id} is Running. Retry after it finishes.`);
  }
  for (const job of producerJobs.filter((row) => row.status === "Running")) {
    blockers.push(`Stage 2 producer job ${job.id} is Running. Retry after it finishes.`);
  }
  if (fileIds.length) {
    const coiRefs = await executor.select({ id: coiRecordsTable.id, fileId: coiRecordsTable.sourceFileId })
      .from(coiRecordsTable).where(inArray(coiRecordsTable.sourceFileId, fileIds));
    for (const ref of coiRefs) {
      blockers.push(`Source file ${ref.fileId} is evidence for COI ${ref.id} and cannot be deleted.`);
    }
    const policyRefs = await executor.select({
      id: commercialRiskProfilePolicySourceReferencesTable.id,
      fileId: commercialRiskProfilePolicySourceReferencesTable.sourceFileId,
    }).from(commercialRiskProfilePolicySourceReferencesTable)
      .where(inArray(commercialRiskProfilePolicySourceReferencesTable.sourceFileId, fileIds));
    for (const ref of policyRefs) {
      blockers.push(`Source file ${ref.fileId} is evidence for policy source reference ${ref.id} and cannot be deleted.`);
    }
    const survivingRefs = await executor.select({
      id: returnedBusinessRecordsTable.id,
      fileId: returnedBusinessRecordsTable.sourceFileId,
    }).from(returnedBusinessRecordsTable).where(and(
      inArray(returnedBusinessRecordsTable.sourceFileId, fileIds),
      returnedIds.length
        ? notInArray(returnedBusinessRecordsTable.id, returnedIds)
        : sql`true`,
    ));
    for (const ref of survivingRefs) {
      blockers.push(`Source file ${ref.fileId} is used by surviving returned record ${ref.id} and cannot be deleted.`);
    }
  }
  if (returnedIds.length) {
    const returnedCoiRefs = await executor.select({
      id: coiRecordsTable.id,
      returnedBusinessRecordId: coiRecordsTable.returnedBusinessRecordId,
    }).from(coiRecordsTable)
      .where(inArray(coiRecordsTable.returnedBusinessRecordId, returnedIds));
    for (const ref of returnedCoiRefs) {
      const blocker = `Returned record ${ref.returnedBusinessRecordId} is referenced by COI ${ref.id} and cannot be deleted.`;
      if (!blockers.includes(blocker)) blockers.push(blocker);
    }
  }

  const counts = {
    custodians: target.type === "Custodian" ? 1 : 0,
    requests: requestIds.length,
    processingJobs: jobs.length,
    reviewItems: reviews.length,
    intakeRecords: intake.length,
    deliveries: deliveries.length,
    sourceFiles: files.length,
    uploadIntents: uploadIntents.length,
    returnedRecords: returned.length,
    preservedProfileLinksRemoved: profileLinks.length,
  };
  const targetName = target.type === "Custodian" ? entityRows[0]!.name : requestRows[0]!.name;
  const scopePayload = JSON.stringify({
    target,
    requestIds: [...requestIds].sort(),
    deliveryIds: [...deliveryIds].sort(),
    fileIds: [...fileIds].sort(),
    uploadIntentIds: uploadIntents.map((row) => row.id).sort(),
    returnedIds: [...returnedIds].sort(),
    profileLinks: profileLinks.map((row) => [row.profileId, row.returnedBusinessRecordId]).sort(),
    jobIds: [...jobIds].sort(),
    reviewIds: reviews.map((row) => row.id).sort(),
    intakeIds: intake.map((row) => row.id).sort(),
    producerJobIds: producerJobs.map((row) => row.id).sort(),
  });
  const scope = createHash("sha256").update(scopePayload).digest("hex");
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ scope, targetName, counts, blockers, versions: requests.map((r) => [r.id, r.updatedAt]) }))
    .digest("hex");

  return {
    targetId: target.id,
    targetName,
    targetType: target.type,
    scope,
    fingerprint,
    counts,
    linkedStage2Requests,
    preserved,
    blockers,
    ids: { requestIds, deliveryIds, fileIds, uploadIntentIds: uploadIntents.map((r) => r.id), returnedIds, jobIds, producerJobIds: producerJobs.map((r) => r.id), reviewIds: reviews.map((r) => r.id), intakeIds: intake.map((r) => r.id) },
  };
}

export async function previewPermanentDeletion(target: Target) {
  const { ids: _ids, ...preview } = await buildPreview(db, target, false);
  return preview;
}

export async function permanentlyDelete(
  target: Target,
  confirmation: { scope: string; fingerprint: string },
) {
  return db.transaction(async (tx) => {
    let initialRequestIds: string[];
    if (target.type === "Custodian") {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"permanent-delete:" + target.id}, 0))`);
      const [custodian] = await tx.select({ id: publicEntitiesTable.id })
        .from(publicEntitiesTable)
        .where(eq(publicEntitiesTable.id, target.id))
        .for("update");
      if (!custodian) {
        throw new PermanentDeletionError("Custodian not found.", 404);
      }
      await permanentDeletionTestHooks.afterLockingCustodian?.();
      // The row lock conflicts with the FK key-share lock required by every
      // new Request insert, so this discovery set is now stable.
      const requests = await tx.select({
          id: recordsRequestsTable.id,
          stage: recordsRequestsTable.stage,
          origin: recordsRequestsTable.originatingStageOneRequestId,
        }).from(recordsRequestsTable)
        .where(eq(recordsRequestsTable.publicEntityId, target.id));
      initialRequestIds = requests.map((row) => row.id);
      const lifecycleIds = [
        ...requests.filter((request) => request.stage === "Stage 1")
          .map((request) => request.id).sort(),
        ...requests.filter((request) => request.stage !== "Stage 1")
          .map((request) => request.id).sort(),
      ];
      for (const requestId of lifecycleIds) {
        await lockExistingRequestLifecycle(tx, requestId);
      }
    } else {
      // Metadata is read only to determine the established parent-before-child
      // lock order. Existence is checked again after the lifecycle lock.
      const [request] = await tx.select({
        id: recordsRequestsTable.id,
        stage: recordsRequestsTable.stage,
        origin: recordsRequestsTable.originatingStageOneRequestId,
      }).from(recordsRequestsTable).where(eq(recordsRequestsTable.id, target.id));
      if (!request) {
        throw new PermanentDeletionError("Request not found.", 404);
      }
      await permanentDeletionTestHooks.afterReadingRequestTarget?.();
      if (
        request.stage === "Stage 2" &&
        request.origin &&
        !(await lockExistingRequestLifecycle(tx, request.origin))
      ) {
        throw new PermanentDeletionError("The originating Stage 1 Request was deleted.", 409);
      }
      if (!(await lockExistingRequestLifecycle(tx, target.id))) {
        throw new PermanentDeletionError("Request not found.", 404);
      }
      const children = await tx.select({ id: recordsRequestsTable.id })
        .from(recordsRequestsTable)
        .where(eq(recordsRequestsTable.originatingStageOneRequestId, target.id));
      initialRequestIds = [target.id, ...children.map((row) => row.id)];
      // A Stage 1 producer must hold the parent lifecycle lock before inserting
      // a child. Requerying above after that lock discovers any producer that
      // committed while deletion was waiting.
      for (const childId of children.map((row) => row.id).sort()) {
        await lockExistingRequestLifecycle(tx, childId);
      }
    }
    const initialPreview = await buildPreview(tx, target, true);
    const artifactIds = [
      ...initialPreview.ids.deliveryIds,
      ...initialPreview.ids.fileIds,
      ...initialPreview.ids.returnedIds,
    ];
    for (const artifactId of [...new Set(artifactIds)].sort()) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"permanent-delete:" + artifactId}, 0))`);
    }
    // Recompute after every producer-facing advisory lock is held. This catches
    // a job that was enqueued while this transaction was acquiring its locks.
    const preview = await buildPreview(tx, target, true);
    if (preview.blockers.length) {
      throw new PermanentDeletionError(preview.blockers.join(" "), 409);
    }
    if (preview.scope !== confirmation.scope || preview.fingerprint !== confirmation.fingerprint) {
      throw new PermanentDeletionError("The deletion scope changed. Review the updated confirmation and try again.", 409);
    }
    const { ids } = preview;
    if (ids.reviewIds.length) await tx.delete(reviewItemsTable).where(inArray(reviewItemsTable.id, ids.reviewIds));
    if (ids.jobIds.length) await tx.delete(processingJobsTable).where(inArray(processingJobsTable.id, ids.jobIds));
    if (ids.producerJobIds.length) {
      await tx.update(processingJobsTable).set({
        status: "Completed",
        payload: { deletedStageTwoSource: true },
        result: null,
        lastError: null,
        claimedBy: null,
        claimedAt: null,
        claimExpiresAt: null,
        completedAt: new Date(),
      }).where(inArray(processingJobsTable.id, ids.producerJobIds));
    }
    if (ids.intakeIds.length) await tx.delete(gmailAttachmentIntakeStagesTable).where(inArray(gmailAttachmentIntakeStagesTable.id, ids.intakeIds));
    if (ids.uploadIntentIds.length) await tx.delete(sourceFileUploadIntentsTable).where(inArray(sourceFileUploadIntentsTable.id, ids.uploadIntentIds));
    if (ids.returnedIds.length) await tx.delete(returnedBusinessRecordsTable).where(inArray(returnedBusinessRecordsTable.id, ids.returnedIds));
    if (ids.fileIds.length) await tx.delete(deliverySourceFilesTable).where(inArray(deliverySourceFilesTable.id, ids.fileIds));
    if (ids.deliveryIds.length) await tx.delete(deliveriesTable).where(inArray(deliveriesTable.id, ids.deliveryIds));
    await permanentDeletionTestHooks.beforeDeletingRequests?.();
    if (ids.requestIds.length) await tx.delete(recordsRequestsTable).where(inArray(recordsRequestsTable.id, ids.requestIds));
    if (target.type === "Custodian") await tx.delete(publicEntitiesTable).where(eq(publicEntitiesTable.id, target.id));
    return { deleted: true, targetId: target.id, counts: preview.counts };
  });
}