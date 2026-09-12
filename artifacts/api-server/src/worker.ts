import { randomUUID } from "node:crypto";
import { db, deliveriesTable, deliverySourceFilesTable, pool, processingJobsTable, recordsRequestsTable, stageOneGmailSendSettingsTable } from "@workspace/db";
import { logger as defaultLogger } from "./lib/logger";
import {
  prepareAutomaticStageOneRequest,
  AutomaticDraftPreparationDeferredError,
  STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE,
} from "./lib/stage-one-records-requests";
import {
  claimNextJob,
  completeClaimedJob,
  deferClaimedJob,
  enqueueJob,
  failClaimedJob,
} from "./jobs/queue";
import type { ProcessingJob } from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";
import { createReviewItem } from "./lib/review-items";
import {
  buildGmailDraftCorrelationIndex,
  gmailDraftOperations,
} from "./lib/gmailDrafts";
import {
  getStageOneGmailSendSettings,
  mostRecentConfirmedStageOneSend,
  newYorkCalendarDate,
  sendStageOneGmailJob,
  STAGE_ONE_GMAIL_SEND_JOB_TYPE,
  StageOneGmailSendError,
} from "./lib/stage-one-gmail-send";
import {
  scanStageOneGmailReplies,
  enqueueStageOneGmailReplyScan,
  STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
} from "./lib/stage-one-gmail-reply-scan";
import {
  GmailReplyImportError,
  importGmailReply,
  STAGE_ONE_GMAIL_INTAKE_JOB_TYPE,
} from "./lib/gmail-reply-import";
import {
  processVendorListJob,
  VENDOR_LIST_JOB_TYPE,
  VendorListError,
} from "./lib/vendor-list-proposals";
import {
  processStageTwoCreateJob,
  STAGE_TWO_CREATE_JOB_TYPE,
} from "./lib/stage-two-records-requests";
import {
  BUSINESS_RESOLUTION_JOB_TYPE,
  resumeDeferredCoiExtractionsForRequest,
  resolveReturnedBusinessRecord,
} from "./lib/business-resolution";
import {
  COI_EXTRACTION_JOB_TYPE,
  CoiBusinessResolutionPendingError,
  CoiExtractionError,
  createCoiExtractionFailureReview,
  processCoiExtractionJob,
} from "./lib/coi-extraction";
import {
  CoiPdfRendererUnavailableError,
} from "./lib/coi-pdf-renderer";
import {
  ensureCoiRendererReady,
  markCoiRendererUnavailable,
} from "./lib/coi-pdf-renderer-readiness";

export interface WorkerHandlerContext {
  workerId: string;
  logger: typeof defaultLogger;
}

export type WorkerHandler = (
  job: ProcessingJob,
  context: WorkerHandlerContext,
) => Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined;

export type WorkerHandlerRegistry = Readonly<Record<string, WorkerHandler>>;

export interface WorkerTestIsolation {
  verifyExternalServicesIsolated: () => void;
}

export interface RunOnceOptions {
  handlers?: WorkerHandlerRegistry;
  jobType?: string;
  jobIds?: readonly string[];
  testIsolation?: WorkerTestIsolation;
  maxJobs?: number;
  claimLengthMs?: number;
  retryDelayMs?: number;
  workerId?: string;
  logger?: typeof defaultLogger;
  maxRuntimeMs?: number;
  /** Job types that must remain unclaimed for this worker pass. */
  excludeJobTypes?: readonly string[];
}

export interface RunOnceResult {
  workerId: string;
  processed: number;
}

const DEFAULT_MAX_JOBS = 10;
let requireTestIsolation = false;

/** Enables fail-closed worker isolation for the current test process only. */
export function requireWorkerTestIsolation() {
  requireTestIsolation = true;
}

function enforceRequiredTestIsolation(options: RunOnceOptions) {
  if (requireTestIsolation && !options.testIsolation) {
    throw new Error("Gmail worker test isolation setup is required.");
  }
}

function positiveIntegerEnv(name: string, fallback: number) {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

function nonnegativeNumberEnv(name: string, fallback: number) {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${name} must be a nonnegative finite number.`);
  }
  return parsed;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export async function runWorkerOnce(
  options: RunOnceOptions = {},
): Promise<RunOnceResult> {
  enforceRequiredTestIsolation(options);
  if (options.testIsolation) {
    if (!options.jobIds?.length) {
      throw new Error("Test worker isolation requires explicit job IDs.");
    }
    options.testIsolation.verifyExternalServicesIsolated();
  }
  const workerId = options.workerId ?? `WRK-${randomUUID().toUpperCase()}`;
  const maxJobs =
    options.maxJobs ??
    positiveIntegerEnv("WORKER_MAX_JOBS", DEFAULT_MAX_JOBS);
  const claimLengthMs =
    options.claimLengthMs ??
    nonnegativeNumberEnv("WORKER_CLAIM_LENGTH_MS", 5 * 60 * 1000);
  const retryDelayMs =
    options.retryDelayMs ??
    nonnegativeNumberEnv("WORKER_RETRY_DELAY_MS", 60 * 1000);
  const handlers = options.handlers ?? {};
  const coiMayBeClaimed = !options.jobType || options.jobType === COI_EXTRACTION_JOB_TYPE;
  const workerLogger = options.logger ?? defaultLogger;
  const maxRuntimeMs = options.maxRuntimeMs ?? Number.POSITIVE_INFINITY;
  const startedAt = Date.now();

  if (!Number.isInteger(maxJobs) || maxJobs <= 0) {
    throw new Error("maxJobs must be a positive integer.");
  }
  if (options.jobType !== undefined && !options.jobType.trim()) {
    throw new Error("jobType must not be blank.");
  }

  let processed = 0;
  while (processed < maxJobs && Date.now() - startedAt < maxRuntimeMs) {
    // Re-read the cached readiness state for each claim. A renderer failure in
    // an earlier handler marks it unavailable, so a generic worker must not
    // claim another COI in the same pass.
    const excludeJobTypes = [
      ...(options.excludeJobTypes ?? []),
      ...(coiMayBeClaimed && !(await ensureCoiRendererReady())
        ? [COI_EXTRACTION_JOB_TYPE]
        : []),
    ];
    const job = await claimNextJob(workerId, {
      claimLengthMs,
      jobType: options.jobType,
      jobIds: options.jobIds,
      excludeJobTypes,
    });
    if (!job) break;

    const handler = handlers[job.jobType];
    if (!handler) {
      const error = `Unknown production job type: ${job.jobType}`;
      await failClaimedJob(job, {
        workerId,
        error,
        retryable: false,
      });
      workerLogger.error({ jobId: job.id, jobType: job.jobType }, error);
      processed += 1;
      continue;
    }

    try {
      const result = await handler(job, { workerId, logger: workerLogger });
      if (job.claimExpiresAt && job.claimExpiresAt.getTime() <= Date.now()) {
        workerLogger.warn(
          { jobId: job.id, jobType: job.jobType },
          "Processing job claim expired before completion; leaving it for recovery",
        );
        processed += 1;
        break;
      }
      await completeClaimedJob(job.id, { workerId, result });
      workerLogger.info(
        { jobId: job.id, jobType: job.jobType },
        "Processing job completed",
      );
    } catch (error) {
      const message = errorMessage(error);
      if (
        error instanceof WorkerJobDeferred ||
        error instanceof CoiPdfRendererUnavailableError ||
        error instanceof CoiBusinessResolutionPendingError
      ) {
        if (error instanceof CoiPdfRendererUnavailableError) {
          markCoiRendererUnavailable(error);
        }
        const deferred = error instanceof WorkerJobDeferred
          ? error
          : new WorkerJobDeferred(
            new Date(Date.now() + 5 * 60_000),
            error.message,
            error instanceof CoiBusinessResolutionPendingError
              ? {
                ...job.payload,
                coiBusinessResolutionDeferral: {
                  originatingStageOneRequestId: error.recordsRequestId,
                  deferredAt: new Date().toISOString(),
                },
              }
              : undefined,
          );
        await deferClaimedJob(job, {
          workerId,
          runAt: deferred.runAt,
          result: { deferred: true, reason: message },
          payload: deferred.payload,
        });
        const marker = deferred.payload?.coiBusinessResolutionDeferral;
        if (
          marker &&
          typeof marker === "object" &&
          !Array.isArray(marker) &&
          "originatingStageOneRequestId" in marker &&
          typeof marker.originatingStageOneRequestId === "string"
        ) {
          // If identity resolution committed while this COI was Running, its
          // earlier scan could not see this job. Reconcile after our durable
          // deferral commit; resume itself refuses to wake an unresolved loop.
          await resumeDeferredCoiExtractionsForRequest(marker.originatingStageOneRequestId);
        }
        workerLogger.info(
          { jobId: job.id, jobType: job.jobType, runAt: deferred.runAt },
          "Processing job deferred",
        );
        processed += 1;
        continue;
      }
      const finalJob = await failClaimedJob(job, {
        workerId,
        error: message,
        retryDelayMs,
        retryable:
          error instanceof CoiExtractionError
            ? error.retryable
            : error instanceof StageOneGmailSendError
            ? error.retryable
            : error instanceof GmailReplyImportError
              ? error.retryable
            : error instanceof AutomaticStageOnePreparationJobError
              ? error.retryable
            : !(error instanceof VendorListError),
      });
      if (error instanceof CoiExtractionError && finalJob.status === "Failed") {
        await createCoiExtractionFailureReview(job, error);
      }
      workerLogger.error(
        {
          err: error,
          jobId: job.id,
          jobType: job.jobType,
          status: finalJob.status,
        },
        "Processing job failed",
      );
    }

    processed += 1;
  }

  return { workerId, processed };
}

interface StageOneGmailWorkerSettings {
  paused: boolean;
  dailyLimit: number;
  /** Retained in persisted/API settings for compatibility; no longer gates sending. */
  sendingDays: string[];
  /** Retained in persisted/API settings for compatibility; no longer gates sending. */
  windowStart: string;
  /** Retained in persisted/API settings for compatibility; no longer gates sending. */
  windowEnd: string;
  minimumSpacingMinutes: number;
}

interface StageOneGmailWorkerOptions
  extends Omit<RunOnceOptions, "jobType" | "maxJobs" | "handlers"> {
  settingsOverride?: StageOneGmailWorkerSettings;
  pauseQueue?: () => Promise<void>;
}

class AutomaticStageOnePreparationJobError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = "AutomaticStageOnePreparationJobError";
  }
}

class WorkerJobDeferred extends Error {
  constructor(
    readonly runAt: Date,
    message: string,
    readonly payload?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "WorkerJobDeferred";
  }
}

/** Prepares a bounded batch using one complete mailbox correlation index. */
export async function runStageOneGmailPreparationWorkerOnce(
  options: Omit<RunOnceOptions, "jobType" | "handlers"> = {},
) {
  enforceRequiredTestIsolation(options);
  if (options.testIsolation) {
    if (!options.jobIds?.length) {
      throw new Error(
        "Test Gmail preparation worker isolation requires explicit job IDs.",
      );
    }
    options.testIsolation.verifyExternalServicesIsolated();
  }
  const client = await pool.connect();
  try {
    const lock = await client.query<{ locked: boolean }>(
      "select pg_try_advisory_lock(818202510) as locked",
    );
    if (!lock.rows[0]?.locked) {
      return { workerId: options.workerId ?? "locked", processed: 0 };
    }
    let correlationIndex:
      | Awaited<ReturnType<typeof buildGmailDraftCorrelationIndex>>
      | undefined;
    return runWorkerOnce({
      ...options,
      jobType: STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE,
      maxJobs: options.maxJobs ?? 1000,
      maxRuntimeMs: options.maxRuntimeMs ?? 12 * 60 * 1000,
      claimLengthMs: options.claimLengthMs ?? 20 * 60 * 1000,
      handlers: {
        [STAGE_ONE_GMAIL_PREPARATION_JOB_TYPE]: async (job) => {
          const requestId = job.relatedRecordId;
          if (!requestId) {
            throw new AutomaticStageOnePreparationJobError(
              "Gmail preparation job has no request ID.",
              false,
            );
          }
          try {
            if (!correlationIndex) {
              try {
                correlationIndex = await (
                  gmailDraftOperations.buildCorrelationIndex ??
                  buildGmailDraftCorrelationIndex
                )();
              } catch (scanError) {
                correlationIndex = {
                  find: () => {
                    throw scanError;
                  },
                  add: () => {},
                };
              }
            }
            return await prepareAutomaticStageOneRequest(
              requestId,
              correlationIndex,
            );
          } catch (error) {
            if (error instanceof AutomaticDraftPreparationDeferredError) {
              throw new WorkerJobDeferred(error.runAt, error.message);
            }
            const [request] = await db.select({
              attentionAt: recordsRequestsTable.stageOneAutomationAttentionAt,
            }).from(recordsRequestsTable)
              .where(eq(recordsRequestsTable.id, requestId));
            throw new AutomaticStageOnePreparationJobError(
              errorMessage(error),
              !request?.attentionAt,
            );
          }
        },
      },
    });
  } finally {
    await client.query("select pg_advisory_unlock(818202510)").catch(() => undefined);
    client.release();
  }
}

/** Executes at most one controlled Gmail job, guarded across worker processes. */
export async function runStageOneGmailWorkerOnce(
  options: StageOneGmailWorkerOptions = {},
) {
  enforceRequiredTestIsolation(options);
  const {
    settingsOverride,
    pauseQueue = async () => {
      await db.update(stageOneGmailSendSettingsTable)
        .set({ paused: true })
        .where(eq(stageOneGmailSendSettingsTable.id, "stage-1-gmail"));
    },
    ...runOnceOptions
  } = options;
  if (runOnceOptions.testIsolation) {
    if (!runOnceOptions.jobIds?.length) {
      throw new Error("Test Gmail worker isolation requires explicit job IDs.");
    }
    if (!settingsOverride || options.pauseQueue === undefined) {
      throw new Error(
        "Test Gmail worker isolation requires settings and pause overrides.",
      );
    }
    runOnceOptions.testIsolation.verifyExternalServicesIsolated();
  }
  const client = await pool.connect();
  try {
    const lock = await client.query<{ locked: boolean }>("select pg_try_advisory_lock(818202501) as locked");
    if (!lock.rows[0]?.locked) return { workerId: options.workerId ?? "locked", processed: 0 };
    const settings = settingsOverride ?? await getStageOneGmailSendSettings();
    const now = new Date();
    if (settings.paused) {
      return { workerId: options.workerId ?? "deferred", processed: 0 };
    }
    const today = newYorkCalendarDate(now);
    const sentToday = await db.select({ id: recordsRequestsTable.id }).from(recordsRequestsTable)
      .where(and(
        inArray(recordsRequestsTable.stage, ["Stage 1", "Stage 2"]),
        eq(recordsRequestsTable.dateSent, today),
      ));
    const latest = await mostRecentConfirmedStageOneSend();
    if (sentToday.length >= settings.dailyLimit ||
      (latest && now.getTime() - latest.getTime() < settings.minimumSpacingMinutes * 60_000)) {
      return { workerId: options.workerId ?? "deferred", processed: 0 };
    }
    return runWorkerOnce({
      ...runOnceOptions, jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE, maxJobs: 1,
      handlers: {
        [STAGE_ONE_GMAIL_SEND_JOB_TYPE]: async (job) => {
          const requestId = job.relatedRecordId;
          if (!requestId) throw new StageOneGmailSendError("Gmail job has no request ID.", false);
          try {
            return await sendStageOneGmailJob(requestId);
          } catch (error) {
            if (error instanceof StageOneGmailSendError && error.requiresReview) {
              await createReviewItem({
                reviewType: STAGE_ONE_GMAIL_SEND_JOB_TYPE,
                idempotencyKey: `${job.id}:send-review`,
                processingJobId: job.id, relatedRecordType: "records_request", relatedRecordId: requestId,
                summary: error.message, proposedData: { requestId, jobId: job.id },
              });
              await pauseQueue();
            }
            throw error;
          }
        },
      },
    });
  } finally {
    await client.query("select pg_advisory_unlock(818202501)").catch(() => undefined);
    client.release();
  }
}

/** Executes at most one queued inbound reply scan and does not send email. */
export async function runStageOneGmailReplyScanWorkerOnce(
  options: Omit<RunOnceOptions, "jobType" | "maxJobs" | "handlers"> & {
    requestIds?: readonly string[];
  } = {},
) {
  enforceRequiredTestIsolation(options);
  if (options.testIsolation) {
    if (!options.jobIds?.length) {
      throw new Error(
        "Test Gmail reply worker isolation requires explicit job IDs.",
      );
    }
    options.testIsolation.verifyExternalServicesIsolated();
  }
  const client = await pool.connect();
  try {
    const lock = await client.query<{ locked: boolean }>(
      "select pg_try_advisory_lock(818202509) as locked",
    );
    if (!lock.rows[0]?.locked) {
      return { workerId: options.workerId ?? "locked", processed: 0 };
    }
    return runWorkerOnce({
      ...options,
      jobType: STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
      maxJobs: 1,
      handlers: {
        [STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE]: async (job) => {
          const result = await scanStageOneGmailReplies(
            job.id,
            undefined,
            options.requestIds,
            job.payload,
          );
          if (result.continuationPayload) {
            throw new WorkerJobDeferred(
              new Date(),
              "Gmail reply scan has bounded continuation work.",
              result.continuationPayload,
            );
          }
          return result;
        },
      },
    });
  } finally {
    await client
      .query("select pg_advisory_unlock(818202509)")
      .catch(() => undefined);
    client.release();
  }
}

/** Resumes a bounded batch of idempotent inbound Gmail imports. */
export async function runStageOneGmailIntakeWorkerOnce(
  options: Omit<RunOnceOptions, "jobType" | "handlers"> = {},
) {
  enforceRequiredTestIsolation(options);
  if (options.testIsolation) {
    if (!options.jobIds?.length) {
      throw new Error(
        "Test Gmail intake worker isolation requires explicit job IDs.",
      );
    }
    options.testIsolation.verifyExternalServicesIsolated();
  }
  return runWorkerOnce({
    ...options,
    jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE,
    maxJobs: options.maxJobs ?? 10,
    maxRuntimeMs: options.maxRuntimeMs ?? 10 * 60 * 1000,
    claimLengthMs: options.claimLengthMs ?? 15 * 60 * 1000,
    handlers: {
      [STAGE_ONE_GMAIL_INTAKE_JOB_TYPE]: async (job) => {
        const messageId = job.payload.gmailMessageId;
        const requestId = job.relatedRecordId ?? job.payload.recordsRequestId;
        if (typeof messageId !== "string" || typeof requestId !== "string") {
          throw new GmailReplyImportError(
            "Gmail intake job lacks a message or request ID.",
            false,
          );
        }
        return importGmailReply({
          messageId,
          recordsRequestId: requestId,
          processingJobId: job.id,
          requireSingleExactMatch: true,
        });
      },
    },
  });
}

/**
 * Runs only the bounded inbound Stage 1 reply scan and intake queue drain.
 * It intentionally excludes preparation, sending, and every other job type.
 */
export async function runStageOneInboundReplyPass(
  options: Omit<RunOnceOptions, "jobType" | "handlers"> & {
    requestIds?: readonly string[];
  } = {},
) {
  const scanJob = await enqueueStageOneGmailReplyScan();
  const scan = await runStageOneGmailReplyScanWorkerOnce({
    ...options,
    jobIds: scanJob ? [scanJob.id] : options.jobIds,
    requestIds: options.requestIds,
  });
  const intake = await runStageOneGmailIntakeWorkerOnce(options);
  return {
    workerId: scan.workerId,
    processed: scan.processed + intake.processed,
    scanProcessed: scan.processed,
    intakeProcessed: intake.processed,
  };
}

/** Executes queued Vendor List parsing/import and review routing. */
export async function runVendorListWorkerOnce(
  options: Omit<RunOnceOptions, "jobType" | "handlers"> = {},
) {
  return runWorkerOnce({
    ...options,
    jobType: VENDOR_LIST_JOB_TYPE,
    handlers: {
      [VENDOR_LIST_JOB_TYPE]: (job) => processVendorListJob(job),
    },
  });
}

/** Resolves accepted vendor-list rows before their Stage 2 COI evidence needs candidates. */
export async function runBusinessResolutionWorkerOnce(
  options: Omit<RunOnceOptions, "jobType" | "handlers"> = {},
) {
  return runWorkerOnce({
    ...options,
    jobType: BUSINESS_RESOLUTION_JOB_TYPE,
    handlers: {
      [BUSINESS_RESOLUTION_JOB_TYPE]: (job) => resolveReturnedBusinessRecord(job),
    },
  });
}

/** Processes bounded, server-side COI extractions. */
export async function runCoiExtractionWorkerOnce(
  options: Omit<RunOnceOptions, "jobType" | "handlers"> = {},
) {
  return runWorkerOnce({
    ...options,
    jobType: COI_EXTRACTION_JOB_TYPE,
    handlers: {
      [COI_EXTRACTION_JOB_TYPE]: async (job) => {
        try {
          if (!(await ensureCoiRendererReady())) {
            throw new WorkerJobDeferred(
              new Date(Date.now() + 5 * 60_000),
              "COI PDF renderer is unavailable; extraction deferred.",
            );
          }
          return await processCoiExtractionJob(job);
        } catch (error) {
          if (
            error instanceof CoiBusinessResolutionPendingError ||
            error instanceof CoiPdfRendererUnavailableError
          ) {
            if (error instanceof CoiPdfRendererUnavailableError) {
              markCoiRendererUnavailable();
            }
            throw new WorkerJobDeferred(
              new Date(Date.now() + 5 * 60_000),
              error.message,
              error instanceof CoiBusinessResolutionPendingError
                ? {
                  ...job.payload,
                  coiBusinessResolutionDeferral: {
                    originatingStageOneRequestId: error.recordsRequestId,
                    deferredAt: new Date().toISOString(),
                  },
                }
                : undefined,
            );
          }
          throw error;
        }
      },
    },
  });
}

/** Drains the durable Stage 2 creation queue before automatic draft preparation. */
export async function runStageTwoCreateWorkerOnce(
  options: Omit<RunOnceOptions, "jobType" | "handlers"> = {},
) {
  return runWorkerOnce({
    ...options,
    jobType: STAGE_TWO_CREATE_JOB_TYPE,
    handlers: {
      [STAGE_TWO_CREATE_JOB_TYPE]: async (job) => {
        const created = await processStageTwoCreateJob(job);
        return created ? { requestId: created.id } : { reviewRequired: true };
      },
    },
  });
}

export async function runWorkerProcess(options: RunOnceOptions = {}) {
  try {
    if (process.argv.includes("reply-scan")) {
      return await runStageOneInboundReplyPass(options);
    }
    if (process.argv.includes("vendor-list")) {
      return await runVendorListWorkerOnce(options);
    }
    if (process.argv.includes("business-resolution")) {
      return await runBusinessResolutionWorkerOnce(options);
    }
    if (process.argv.includes("coi-extraction")) {
      return await runCoiExtractionWorkerOnce(options);
    }
    return await runDefaultStageOneBackgroundPass(options);
  } finally {
    await pool.end();
  }
}

export interface DefaultStageOneBackgroundPassOptions extends RunOnceOptions {
  /** Required in tests; prevents scan and every drain from seeing non-TEST work. */
  testRequestIds?: readonly string[];
  settingsOverride?: StageOneGmailWorkerSettings;
  pauseQueue?: () => Promise<void>;
}

/**
 * One scheduled Stage 1 pass. Incoming work always precedes preparation/send.
 * Test isolation requires an explicit Request allowlist and scopes every claim.
 */
export async function runDefaultStageOneBackgroundPass(
  options: DefaultStageOneBackgroundPassOptions = {},
) {
  enforceRequiredTestIsolation(options);
  if (options.testIsolation && !options.testRequestIds?.length) {
    throw new Error("Default background pass tests require explicit request IDs.");
  }
  const scanJob = options.testIsolation
    ? await enqueueJob({
        jobType: STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
        idempotencyKey: `test-scan:${randomUUID()}`,
        relatedRecordType: "records_request",
        relatedRecordId: options.testRequestIds![0],
        payload: { testRequestIds: [...options.testRequestIds!] },
        maxAttempts: 3,
      })
    : await enqueueStageOneGmailReplyScan();
  const scanIds = scanJob ? [scanJob.id] : options.jobIds;
  const scan = await runStageOneGmailReplyScanWorkerOnce({
    ...options,
    jobIds: options.testIsolation ? scanIds : options.jobIds,
    requestIds: options.testRequestIds,
  });
  let scopedIds = options.jobIds;
  if (options.testIsolation) {
    const jobs = await db.select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(inArray(processingJobsTable.relatedRecordId, [...options.testRequestIds!]));
    scopedIds = jobs.map((job) => job.id);
  }
  let scoped = { ...options, jobIds: scopedIds };
  const intake = await runStageOneGmailIntakeWorkerOnce(scoped);
  let vendorScoped = scoped;
  if (options.testIsolation) {
    const jobs = await db.select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .innerJoin(
        deliverySourceFilesTable,
        eq(processingJobsTable.relatedRecordId, deliverySourceFilesTable.id),
      )
      .innerJoin(
        deliveriesTable,
        eq(deliverySourceFilesTable.deliveryId, deliveriesTable.id),
      )
      .where(and(
        eq(processingJobsTable.jobType, VENDOR_LIST_JOB_TYPE),
        inArray(deliveriesTable.recordsRequestId, [...options.testRequestIds!]),
      ));
    vendorScoped = { ...options, jobIds: jobs.map((job) => job.id) };
  }
  const vendorLists =
    options.testIsolation && !vendorScoped.jobIds?.length
      ? { workerId: scan.workerId, processed: 0 }
      : await runVendorListWorkerOnce({
          ...vendorScoped,
          maxJobs: options.maxJobs ?? 1000,
          maxRuntimeMs: options.maxRuntimeMs ?? 10 * 60 * 1000,
        });
  let businessScoped = scoped;
  if (options.testIsolation) {
    const jobs = await db.select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(and(
        eq(processingJobsTable.jobType, BUSINESS_RESOLUTION_JOB_TYPE),
        inArray(processingJobsTable.relatedRecordId, [...options.testRequestIds!]),
      ));
    businessScoped = { ...options, jobIds: jobs.map((job) => job.id) };
  }
  const businessResolution =
    options.testIsolation && !businessScoped.jobIds?.length
      ? { workerId: scan.workerId, processed: 0 }
      : await runBusinessResolutionWorkerOnce({
          ...businessScoped,
          maxJobs: options.maxJobs ?? 1000,
          maxRuntimeMs: options.maxRuntimeMs ?? 10 * 60 * 1000,
        });
  let coiScoped = scoped;
  if (options.testIsolation) {
    const jobs = await db.select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .innerJoin(deliverySourceFilesTable, eq(processingJobsTable.relatedRecordId, deliverySourceFilesTable.id))
      .innerJoin(deliveriesTable, eq(deliverySourceFilesTable.deliveryId, deliveriesTable.id))
      .where(and(eq(processingJobsTable.jobType, COI_EXTRACTION_JOB_TYPE), inArray(deliveriesTable.recordsRequestId, [...options.testRequestIds!])));
    coiScoped = { ...options, jobIds: jobs.map((job) => job.id) };
  }
  const cois = options.testIsolation && !coiScoped.jobIds?.length
    ? { workerId: scan.workerId, processed: 0 }
    : await runCoiExtractionWorkerOnce({ ...coiScoped, maxJobs: options.maxJobs ?? 10 });
  let stageTwoScoped = scoped;
  if (options.testIsolation) {
    const jobs = await db.select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(and(
        eq(processingJobsTable.jobType, STAGE_TWO_CREATE_JOB_TYPE),
        inArray(processingJobsTable.relatedRecordId, [...options.testRequestIds!]),
      ));
    stageTwoScoped = { ...options, jobIds: jobs.map((job) => job.id) };
  }
  const stageTwo = options.testIsolation && !stageTwoScoped.jobIds?.length
    ? { workerId: scan.workerId, processed: 0 }
    : await runStageTwoCreateWorkerOnce(stageTwoScoped);
  // Stage 2 creation adds its preparation job under the new request ID. Refresh
  // the test-only allowlist so this same pass can prepare that draft without
  // broadening a test worker to unrelated work.
  if (options.testIsolation) {
    const stageTwoRequests = await db.select({ id: recordsRequestsTable.id })
      .from(recordsRequestsTable)
      .where(inArray(
        recordsRequestsTable.originatingStageOneRequestId,
        [...options.testRequestIds!],
      ));
    const requestIds = [
      ...options.testRequestIds!,
      ...stageTwoRequests.map((request) => request.id),
    ];
    const jobs = await db.select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(inArray(processingJobsTable.relatedRecordId, requestIds));
    scoped = { ...options, jobIds: jobs.map((job) => job.id) };
  }
  const preparation = await runStageOneGmailPreparationWorkerOnce(scoped);
  if (options.testIsolation) {
    const jobs = await db.select({ id: processingJobsTable.id })
      .from(processingJobsTable)
      .where(inArray(processingJobsTable.relatedRecordId, [...options.testRequestIds!]));
    scoped = { ...options, jobIds: jobs.map((job) => job.id) };
  }
  const sending = await runStageOneGmailWorkerOnce({
    ...scoped,
    settingsOverride: options.settingsOverride,
    pauseQueue: options.pauseQueue,
  });
  return {
    workerId: scan.workerId,
    processed:
      scan.processed + intake.processed + vendorLists.processed + businessResolution.processed + cois.processed + stageTwo.processed +
      preparation.processed + sending.processed,
  };
}
