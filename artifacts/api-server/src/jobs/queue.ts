import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  eq,
  gte,
  gt,
  inArray,
  lt,
  lte,
  notInArray,
  sql,
} from "drizzle-orm";
import {
  db,
  deliverySourceFilesTable,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  type ProcessingJob,
  type ProcessingJobStatus,
} from "@workspace/db";
import { lockExistingRequestLifecycle } from "../lib/request-lifecycle-lock";

export const DEFAULT_CLAIM_LENGTH_MS = 5 * 60 * 1000;
export const DEFAULT_RETRY_DELAY_MS = 60 * 1000;

export interface EnqueueJobInput {
  id?: string;
  jobType: string;
  idempotencyKey: string;
  relatedRecordType?: string | null;
  relatedRecordId?: string | null;
  payload?: Record<string, unknown>;
  runAt?: Date;
  maxAttempts?: number;
}

type JobDbExecutor = Pick<typeof db, "insert" | "select"> & {
  execute?: typeof db.execute;
};

export interface ClaimJobOptions {
  claimLengthMs?: number;
  now?: Date;
  jobType?: string;
  jobIds?: readonly string[];
  excludeJobTypes?: readonly string[];
}

export interface ClaimedJobUpdate {
  workerId: string;
  error?: string;
  result?: Record<string, unknown>;
  retryDelayMs?: number;
  retryable?: boolean;
  now?: Date;
  payload?: Record<string, unknown>;
}

export class JobClaimError extends Error {
  constructor(message = "The worker does not own the current job claim.") {
    super(message);
    this.name = "JobClaimError";
  }
}

function jobId() {
  return `JOB-${randomUUID().toUpperCase()}`;
}

function assertPositiveInteger(value: number, name: string) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
}

function assertDuration(value: number, name: string) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number.`);
  }
}

export async function enqueueJob(
  input: EnqueueJobInput,
  executor: JobDbExecutor = db,
): Promise<ProcessingJob> {
  if (!input.jobType.trim()) throw new Error("jobType must not be blank.");
  if (!input.idempotencyKey.trim()) {
    throw new Error("idempotencyKey must not be blank.");
  }

  const maxAttempts = input.maxAttempts ?? 3;
  assertPositiveInteger(maxAttempts, "maxAttempts");

  if (input.relatedRecordId && executor === db) {
    return db.transaction((tx) => enqueueJob(input, tx));
  }
  if (input.relatedRecordId && executor.execute) {
    if (input.relatedRecordType === "records_request") {
      const exists = await lockExistingRequestLifecycle(
        executor as Pick<typeof db, "execute" | "select">,
        input.relatedRecordId,
      );
      if (!exists) {
        throw new Error(
          `Cannot enqueue ${input.jobType}: related records_request ${input.relatedRecordId} no longer exists.`,
        );
      }
    } else {
      await executor.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${"permanent-delete:" + input.relatedRecordId}, 0))`,
      );
    }
    const relatedTable =
      input.relatedRecordType === "Public Entity"
          ? publicEntitiesTable
          : input.relatedRecordType === "delivery_source_file" ||
              input.relatedRecordType === "source_file"
            ? deliverySourceFilesTable
            : null;
    if (relatedTable) {
      const [related] = await executor
        .select({ id: relatedTable.id })
        .from(relatedTable)
        .where(eq(relatedTable.id, input.relatedRecordId))
        .limit(1);
      if (!related) {
        throw new Error(
          `Cannot enqueue ${input.jobType}: related ${input.relatedRecordType} ${input.relatedRecordId} no longer exists.`,
        );
      }
    }
  }
  const [inserted] = await executor
    .insert(processingJobsTable)
    .values({
      id: input.id ?? jobId(),
      jobType: input.jobType,
      idempotencyKey: input.idempotencyKey,
      relatedRecordType: input.relatedRecordType ?? null,
      relatedRecordId: input.relatedRecordId ?? null,
      payload: input.payload ?? {},
      runAt: input.runAt ?? new Date(),
      maxAttempts,
    })
    .onConflictDoNothing({
      target: [
        processingJobsTable.jobType,
        processingJobsTable.idempotencyKey,
      ],
    })
    .returning();

  if (inserted) return inserted;

  const [existing] = await executor
    .select()
    .from(processingJobsTable)
    .where(
      and(
        eq(processingJobsTable.jobType, input.jobType),
        eq(processingJobsTable.idempotencyKey, input.idempotencyKey),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new Error("The job conflicted but could not be read back.");
  }

  return existing;
}

async function recoverExpiredJobsInTransaction(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  now: Date,
  jobType?: string,
  jobIds?: readonly string[],
) {
  const jobTypeCondition = jobType
    ? eq(processingJobsTable.jobType, jobType)
    : undefined;
  const jobIdsCondition = jobIds
    ? jobIds.length > 0
      ? inArray(processingJobsTable.id, [...jobIds])
      : sql`false`
    : undefined;
  const failedExpired = await tx
    .update(processingJobsTable)
    .set({
      status: "Failed",
      lastError: "Claim expired after the final attempt.",
      completedAt: now,
      updatedAt: now,
      claimedBy: null,
      claimedAt: null,
      claimExpiresAt: null,
    })
    .where(
      and(
        eq(processingJobsTable.status, "Running"),
        lte(processingJobsTable.claimExpiresAt, now),
        gte(processingJobsTable.attemptCount, processingJobsTable.maxAttempts),
        jobTypeCondition,
        jobIdsCondition,
      ),
    )
    .returning({ id: processingJobsTable.id });

  const recoveredExpired = await tx
    .update(processingJobsTable)
    .set({
      status: "Pending",
      updatedAt: now,
      claimedBy: null,
      claimedAt: null,
      claimExpiresAt: null,
    })
    .where(
      and(
        eq(processingJobsTable.status, "Running"),
        lte(processingJobsTable.claimExpiresAt, now),
        lt(processingJobsTable.attemptCount, processingJobsTable.maxAttempts),
        jobTypeCondition,
        jobIdsCondition,
      ),
    )
    .returning({ id: processingJobsTable.id });

  return {
    failed: failedExpired.length,
    recovered: recoveredExpired.length,
  };
}

export async function recoverExpiredJobs(
  now = new Date(),
  options: Pick<ClaimJobOptions, "jobType" | "jobIds"> = {},
) {
  if (options.jobType !== undefined && !options.jobType.trim()) {
    throw new Error("jobType must not be blank.");
  }
  return db.transaction((tx) =>
    recoverExpiredJobsInTransaction(tx, now, options.jobType, options.jobIds),
  );
}

export async function claimNextJob(
  workerId: string,
  options: ClaimJobOptions = {},
): Promise<ProcessingJob | null> {
  if (!workerId.trim()) throw new Error("workerId must not be blank.");

  const claimLengthMs = options.claimLengthMs ?? DEFAULT_CLAIM_LENGTH_MS;
  assertDuration(claimLengthMs, "claimLengthMs");
  if (options.jobType !== undefined && !options.jobType.trim()) {
    throw new Error("jobType must not be blank.");
  }
  const now = options.now ?? new Date();

  return db.transaction(async (tx) => {
    await recoverExpiredJobsInTransaction(
      tx,
      now,
      options.jobType,
      options.jobIds,
    );

    const [candidate] = await tx
      .select()
      .from(processingJobsTable)
      .where(
        and(
          eq(processingJobsTable.status, "Pending"),
          lte(processingJobsTable.runAt, now),
          lt(processingJobsTable.attemptCount, processingJobsTable.maxAttempts),
          options.jobType
            ? eq(processingJobsTable.jobType, options.jobType)
            : undefined,
          options.jobIds
            ? options.jobIds.length > 0
              ? inArray(processingJobsTable.id, [...options.jobIds])
              : sql`false`
            : undefined,
          options.excludeJobTypes?.length
            ? notInArray(processingJobsTable.jobType, [...options.excludeJobTypes])
            : undefined,
        ),
      )
      .orderBy(
        asc(processingJobsTable.runAt),
        asc(processingJobsTable.createdAt),
      )
      .limit(1)
      .for("update", { skipLocked: true });

    if (!candidate) return null;

    const [claimed] = await tx
      .update(processingJobsTable)
      .set({
        status: "Running",
        attemptCount: sql`${processingJobsTable.attemptCount} + 1`,
        claimedBy: workerId,
        claimedAt: now,
        claimExpiresAt: new Date(now.getTime() + claimLengthMs),
        startedAt: candidate.startedAt ?? now,
        updatedAt: now,
      })
      .where(eq(processingJobsTable.id, candidate.id))
      .returning();

    return claimed ?? null;
  });
}

async function updateClaimedJob(
  jobId: string,
  update: ClaimedJobUpdate,
  values: {
    status: ProcessingJobStatus;
    completedAt?: Date | null;
    lastError?: string | null;
    result?: Record<string, unknown> | null;
    runAt?: Date;
    payload?: Record<string, unknown>;
  },
) {
  const now = update.now ?? new Date();
  const [updated] = await db
    .update(processingJobsTable)
    .set({
      status: values.status,
      completedAt: values.completedAt,
      lastError: values.lastError,
      result: values.result,
      runAt: values.runAt,
      payload: values.payload,
      claimedBy: null,
      claimedAt: null,
      claimExpiresAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(processingJobsTable.id, jobId),
        eq(processingJobsTable.status, "Running"),
        eq(processingJobsTable.claimedBy, update.workerId),
        gt(processingJobsTable.claimExpiresAt, now),
      ),
    )
    .returning();

  if (!updated) throw new JobClaimError();
  return updated;
}

export async function completeClaimedJob(
  jobId: string,
  update: Pick<ClaimedJobUpdate, "workerId" | "result" | "now">,
) {
  return updateClaimedJob(jobId, update, {
    status: "Completed",
    completedAt: update.now ?? new Date(),
    lastError: null,
    result: update.result ?? null,
    runAt: undefined,
  });
}

/** Releases a currently owned claim for a known future condition without charging an attempt. */
export async function deferClaimedJob(
  job: ProcessingJob,
  update: Pick<ClaimedJobUpdate, "workerId" | "now" | "result"> & {
    runAt: Date;
    payload?: Record<string, unknown>;
  },
) {
  if (job.status !== "Running") throw new JobClaimError();
  if (job.claimedBy !== update.workerId) throw new JobClaimError();
  const now = update.now ?? new Date();
  const [deferred] = await db
    .update(processingJobsTable)
    .set({
      status: "Pending",
      attemptCount: sql`${processingJobsTable.attemptCount} - 1`,
      runAt: update.runAt,
      completedAt: null,
      result: update.result ?? null,
      payload: update.payload,
      lastError: null,
      claimedBy: null,
      claimedAt: null,
      claimExpiresAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(processingJobsTable.id, job.id),
        eq(processingJobsTable.status, "Running"),
        eq(processingJobsTable.claimedBy, update.workerId),
        gt(processingJobsTable.claimExpiresAt, now),
      ),
    )
    .returning();
  if (!deferred) throw new JobClaimError();
  return deferred;
}

export async function failClaimedJob(
  job: ProcessingJob,
  update: ClaimedJobUpdate,
) {
  if (job.status !== "Running") throw new JobClaimError();
  if (job.claimedBy !== update.workerId) throw new JobClaimError();

  const now = update.now ?? new Date();
  const retryable = update.retryable ?? true;
  const shouldRetry = retryable && job.attemptCount < job.maxAttempts;

  return updateClaimedJob(
    job.id,
    {
      ...update,
      now,
    },
    shouldRetry
      ? {
          status: "Pending",
          completedAt: null,
          lastError: update.error ?? "Job failed and will be retried.",
          result: null,
          runAt: new Date(
            now.getTime() + (update.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS),
          ),
        }
      : {
          status: "Failed",
          completedAt: now,
          lastError: update.error ?? "Job failed after the final attempt.",
          result: null,
          runAt: undefined,
        },
  );
}