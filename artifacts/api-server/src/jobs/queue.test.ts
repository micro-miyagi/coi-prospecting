import assert from "node:assert/strict";
import test, { after, afterEach, before } from "node:test";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  processingJobsTable,
  type ProcessingJob,
} from "@workspace/db";
import {
  claimNextJob,
  completeClaimedJob,
  enqueueJob,
  failClaimedJob,
  JobClaimError,
  recoverExpiredJobs,
  type ClaimJobOptions,
} from "./queue";
import { runWorkerOnce } from "../worker";

const testJobType = `test.queue.${randomUUID()}`;
const createdJobIds = new Set<string>();

before(async () => {
  const [existing] = await db
    .select({ id: processingJobsTable.id })
    .from(processingJobsTable)
    .where(eq(processingJobsTable.jobType, testJobType))
    .limit(1);
  if (existing) {
    throw new Error(
      `Unsafe queue-test isolation: job type ${testJobType} already exists.`,
    );
  }
});

function idempotencyKey() {
  return `queue-test-${randomUUID()}`;
}

async function enqueueTestJob(
  overrides: Omit<
    Partial<Parameters<typeof enqueueJob>[0]>,
    "jobType"
  > = {},
) {
  const job = await enqueueJob({
    idempotencyKey: idempotencyKey(),
    payload: { test: true },
    ...overrides,
    jobType: testJobType,
  });
  createdJobIds.add(job.id);
  return job;
}

async function readJob(id: string): Promise<ProcessingJob> {
  const [job] = await db
    .select()
    .from(processingJobsTable)
    .where(
      and(
        eq(processingJobsTable.id, id),
        eq(processingJobsTable.jobType, testJobType),
      ),
    )
    .limit(1);
  assert.ok(job);
  return job;
}

async function claimTestJob(
  workerId: string,
  options: Omit<ClaimJobOptions, "jobType"> = {},
) {
  return claimNextJob(workerId, {
    ...options,
    jobType: testJobType,
  });
}

async function recoverTestJobs(now: Date) {
  return recoverExpiredJobs(now, { jobType: testJobType });
}

afterEach(async () => {
  const ids = [...createdJobIds];
  if (ids.length === 0) return;

  const deleted = await db
      .delete(processingJobsTable)
      .where(
        and(
          eq(processingJobsTable.jobType, testJobType),
          inArray(processingJobsTable.id, ids),
        ),
      )
      .returning({ id: processingJobsTable.id });
  if (deleted.length !== ids.length) {
    throw new Error(
      `Unsafe queue-test cleanup: expected ${ids.length} exact records, deleted ${deleted.length}.`,
    );
  }
  createdJobIds.clear();
});

after(async () => {
  await pool.end();
});

test("concurrent duplicate enqueues create only one job", async () => {
  const key = idempotencyKey();
  const jobs = await Promise.all(
    Array.from({ length: 2 }, () =>
      enqueueTestJob({ idempotencyKey: key }),
    ),
  );

  assert.equal(new Set(jobs.map((job) => job.id)).size, 1);
  assert.equal((await db.select().from(processingJobsTable)).filter(
    (job) => job.idempotencyKey === key,
  ).length, 1);

  const claim = await claimTestJob("worker-duplicate-cleanup");
  assert.equal(claim?.id, jobs[0].id);
  await completeClaimedJob(jobs[0].id, {
    workerId: "worker-duplicate-cleanup",
  });
});

test("two workers cannot claim the same job", async () => {
  const job = await enqueueTestJob();
  const claims = await Promise.all([
    claimTestJob("worker-one"),
    claimTestJob("worker-two"),
  ]);
  const claimed = claims.filter((claim) => claim !== null);

  assert.equal(claimed.length, 1);
  assert.equal(claims.filter((claim) => claim?.id === job.id).length, 1);
  await completeClaimedJob(job.id, {
    workerId: claimed[0]!.claimedBy!,
  });
});

test("a successful job completes only once", async () => {
  const job = await enqueueTestJob();
  const claim = await claimTestJob("worker-completer");
  assert.equal(claim?.id, job.id);

  const completed = await completeClaimedJob(job.id, {
    workerId: "worker-completer",
    result: { ok: true },
  });
  assert.equal(completed.status, "Completed");
  await assert.rejects(
    () =>
      completeClaimedJob(job.id, {
        workerId: "worker-completer",
        result: { ok: true },
      }),
    JobClaimError,
  );
});

test("a recoverable failure is rescheduled", async () => {
  const job = await enqueueTestJob({ maxAttempts: 2 });
  const claim = await claimTestJob("worker-retry-one");
  assert.equal(claim?.id, job.id);

  const rescheduled = await failClaimedJob(claim!, {
    workerId: "worker-retry-one",
    error: "temporary failure",
    retryDelayMs: 0,
  });
  assert.equal(rescheduled.status, "Pending");
  assert.equal(rescheduled.attemptCount, 1);

  const retryClaim = await claimTestJob("worker-retry-two");
  assert.equal(retryClaim?.id, job.id);
});

test("a job becomes Failed after its maximum attempts", async () => {
  const job = await enqueueTestJob({ maxAttempts: 1 });
  const claim = await claimTestJob("worker-final");
  assert.equal(claim?.id, job.id);

  const failed = await failClaimedJob(claim!, {
    workerId: "worker-final",
    error: "permanent failure",
  });
  assert.equal(failed.status, "Failed");
  assert.equal(failed.attemptCount, 1);
  assert.equal(failed.completedAt instanceof Date, true);
});

test("an expired Running job can be recovered", async () => {
  const now = new Date("2026-09-02T00:00:00.000Z");
  const job = await enqueueTestJob({ runAt: now });
  const claim = await claimTestJob("worker-expired-one", {
    now,
    claimLengthMs: 1_000,
  });
  assert.equal(claim?.id, job.id);

  const recovery = await recoverTestJobs(new Date(now.getTime() + 2_000));
  assert.equal(recovery.recovered, 1);
  assert.equal((await readJob(job.id)).status, "Pending");

  const recoveredClaim = await claimTestJob("worker-expired-two", {
    now: new Date(now.getTime() + 2_000),
  });
  assert.equal(recoveredClaim?.id, job.id);
  assert.equal(recoveredClaim?.attemptCount, 2);
  await completeClaimedJob(job.id, {
    workerId: "worker-expired-two",
    now: new Date(now.getTime() + 2_000),
  });
});

test("a worker that no longer owns the claim cannot complete the job", async () => {
  const now = new Date("2026-09-02T01:00:00.000Z");
  const job = await enqueueTestJob({ runAt: now });
  const firstClaim = await claimTestJob("worker-old-owner", {
    now,
    claimLengthMs: 1_000,
  });
  assert.equal(firstClaim?.id, job.id);

  await recoverTestJobs(new Date(now.getTime() + 2_000));
  const currentClaim = await claimTestJob("worker-current-owner", {
    now: new Date(now.getTime() + 2_000),
  });
  assert.equal(currentClaim?.claimedBy, "worker-current-owner");

  await assert.rejects(
    () =>
      completeClaimedJob(job.id, {
        workerId: "worker-old-owner",
      }),
    JobClaimError,
  );
  const completed = await completeClaimedJob(job.id, {
    workerId: "worker-current-owner",
    now: new Date(now.getTime() + 2_000),
  });
  assert.equal(completed.status, "Completed");
});

test("rejects a zero-length claim duration", async () => {
  const job = await enqueueTestJob();

  await assert.rejects(
    () =>
      claimTestJob("worker-zero-duration", {
        claimLengthMs: 0,
      }),
    /claimLengthMs must be a positive finite number/,
  );

  const unchanged = await readJob(job.id);
  assert.equal(unchanged.status, "Pending");
  assert.equal(unchanged.attemptCount, 0);
});

test("the run-once worker exits successfully when no jobs are available", async () => {
  const result = await runWorkerOnce({
    workerId: "worker-empty-pass",
    jobType: testJobType,
    maxJobs: 2,
    handlers: {},
  });

  assert.deepEqual(result, {
    workerId: "worker-empty-pass",
    processed: 0,
  });
});