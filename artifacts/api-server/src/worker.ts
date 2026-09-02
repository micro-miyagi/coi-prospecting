import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";
import { logger as defaultLogger } from "./lib/logger";
import {
  claimNextJob,
  completeClaimedJob,
  failClaimedJob,
} from "./jobs/queue";
import type { ProcessingJob } from "@workspace/db";

export interface WorkerHandlerContext {
  workerId: string;
  logger: typeof defaultLogger;
}

export type WorkerHandler = (
  job: ProcessingJob,
  context: WorkerHandlerContext,
) => Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined;

export type WorkerHandlerRegistry = Readonly<Record<string, WorkerHandler>>;

export interface RunOnceOptions {
  handlers?: WorkerHandlerRegistry;
  jobType?: string;
  maxJobs?: number;
  claimLengthMs?: number;
  retryDelayMs?: number;
  workerId?: string;
  logger?: typeof defaultLogger;
}

export interface RunOnceResult {
  workerId: string;
  processed: number;
}

const DEFAULT_MAX_JOBS = 10;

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
  const workerLogger = options.logger ?? defaultLogger;

  if (!Number.isInteger(maxJobs) || maxJobs <= 0) {
    throw new Error("maxJobs must be a positive integer.");
  }
  if (options.jobType !== undefined && !options.jobType.trim()) {
    throw new Error("jobType must not be blank.");
  }

  let processed = 0;
  while (processed < maxJobs) {
    const job = await claimNextJob(workerId, {
      claimLengthMs,
      jobType: options.jobType,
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
      await completeClaimedJob(job.id, { workerId, result });
      workerLogger.info(
        { jobId: job.id, jobType: job.jobType },
        "Processing job completed",
      );
    } catch (error) {
      const message = errorMessage(error);
      const finalJob = await failClaimedJob(job, {
        workerId,
        error: message,
        retryDelayMs,
      });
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

export async function runWorkerProcess(options: RunOnceOptions = {}) {
  try {
    return await runWorkerOnce(options);
  } finally {
    await pool.end();
  }
}

const isMainModule =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
  runWorkerProcess()
    .then((result) => {
      defaultLogger.info(result, "Worker pass completed");
    })
    .catch((error: unknown) => {
      defaultLogger.fatal({ err: error }, "Worker pass could not complete safely");
      process.exitCode = 1;
    });
}