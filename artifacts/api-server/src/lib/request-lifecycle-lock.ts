import { eq, sql } from "drizzle-orm";
import { db, recordsRequestsTable } from "@workspace/db";

type Executor = Pick<typeof db, "execute" | "select">;

/**
 * Serializes every per-Request producer with permanent deletion. The private
 * deployment perimeter is the application's existing administrator boundary;
 * this lock protects data lifecycle races and is not an authentication layer.
 */
export async function lockExistingRequestLifecycle(
  executor: Executor,
  requestId: string,
): Promise<boolean> {
  await executor.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${"request-lifecycle:" + requestId}, 0))`,
  );
  const [request] = await executor
    .select({ id: recordsRequestsTable.id })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, requestId))
    .limit(1);
  return Boolean(request);
}

/**
 * Gmail scanner and importer operations share this exact ordering. Taking the
 * message lock first prevents duplicate intake, then the Request lifecycle
 * lock prevents either path from publishing work after permanent deletion.
 */
export async function lockGmailMessageRequestLifecycle(
  executor: Executor,
  messageId: string,
  requestId: string,
): Promise<boolean> {
  await executor.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${messageId}, 818202509))`,
  );
  return lockExistingRequestLifecycle(executor, requestId);
}