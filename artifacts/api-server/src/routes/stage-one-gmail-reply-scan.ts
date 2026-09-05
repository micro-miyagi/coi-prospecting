import { and, desc, eq, inArray } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  GetStageOneGmailReplyScanResponse,
  QueueStageOneGmailReplyScanBody,
  QueueStageOneGmailReplyScanResponse,
} from "@workspace/api-zod";
import { db, processingJobsTable } from "@workspace/db";
import {
  enqueueStageOneGmailReplyScan,
  STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
} from "../lib/stage-one-gmail-reply-scan";

const router: IRouter = Router();

const jobSummary = (job: typeof processingJobsTable.$inferSelect) => ({
  id: job.id,
  status: job.status,
  createdAt: job.createdAt,
});

async function scanStatus() {
  const [activeJob] = await db
    .select()
    .from(processingJobsTable)
    .where(
      and(
        eq(
          processingJobsTable.jobType,
          STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
        ),
        inArray(processingJobsTable.status, ["Pending", "Running"]),
      ),
    )
    .orderBy(desc(processingJobsTable.createdAt))
    .limit(1);
  const [completedJob] = await db
    .select({ completedAt: processingJobsTable.completedAt })
    .from(processingJobsTable)
    .where(
      and(
        eq(
          processingJobsTable.jobType,
          STAGE_ONE_GMAIL_REPLY_SCAN_JOB_TYPE,
        ),
        eq(processingJobsTable.status, "Completed"),
      ),
    )
    .orderBy(desc(processingJobsTable.completedAt))
    .limit(1);
  return {
    activeJob: activeJob ? jobSummary(activeJob) : null,
    lastSuccessfulScanAt: completedJob?.completedAt ?? null,
  };
}

router.get("/stage-one-gmail-reply-scan", async (_req, res): Promise<void> => {
  res.json(GetStageOneGmailReplyScanResponse.parse(await scanStatus()));
});

router.post("/stage-one-gmail-reply-scan", async (req, res): Promise<void> => {
  const body = QueueStageOneGmailReplyScanBody.safeParse(req.body);
  if (!body.success || body.data.confirmed !== true) {
    res.status(400).json({ error: "Valid confirmation is required." });
    return;
  }
  const job = await enqueueStageOneGmailReplyScan();
  if (!job) {
    res.status(409).json({ error: "A Gmail reply scan is already active." });
    return;
  }
  const status = await scanStatus();
  res.json(
    QueueStageOneGmailReplyScanResponse.parse({
      ...status,
      activeJob: jobSummary(job),
      created: true,
    }),
  );
});

export default router;