import { and, eq, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  GetStageOneGmailSendQueueResponse, PauseStageOneGmailSendQueueBody, PauseStageOneGmailSendQueueResponse,
  PreviewStageOneGmailSendsBody, PreviewStageOneGmailSendsResponse, QueueStageOneGmailSendsBody,
  QueueStageOneGmailSendsResponse, ResumeStageOneGmailSendQueueBody, ResumeStageOneGmailSendQueueResponse,
  UpdateStageOneGmailSendSettingsBody, UpdateStageOneGmailSendSettingsResponse,
} from "@workspace/api-zod";
import { db, processingJobsTable, publicEntitiesTable, recordsRequestsTable, reviewItemsTable, stageOneGmailSendSettingsTable } from "@workspace/db";
import { enqueueJob } from "../jobs/queue";
import { getStageOneGmailSendSettings, isValidStageOneRecipient, newYorkCalendarDate, pauseStageOneGmailSendSettings, stageOneGmailInput, STAGE_ONE_GMAIL_SEND_JOB_TYPE } from "../lib/stage-one-gmail-send";
import { isStageOneWorkerActivationForcePauseEnabled } from "../worker";

const router: IRouter = Router();
export const stageOneGmailSendRouteOperations = {
  pauseSettings: pauseStageOneGmailSendSettings,
  activationForcePauseEnabled: isStageOneWorkerActivationForcePauseEnabled,
};
const isEligible = (r: typeof recordsRequestsTable.$inferSelect) => r.stage === "Stage 1" && r.status === "Ready to send" && !r.dateSent && !r.gmailSentMessageId && !r.gmailSentAt && !!r.gmailDraftId && !!r.gmailThreadId && isValidStageOneRecipient(r.recipientEmail);
const settingsResponse = (s: Awaited<ReturnType<typeof getStageOneGmailSendSettings>>) => ({ paused: s.paused, dailyLimit: s.dailyLimit, sendingDays: s.sendingDays, windowStart: s.windowStart, windowEnd: s.windowEnd, timeZone: s.timeZone, minimumSpacingMinutes: s.minimumSpacingMinutes, updatedAt: s.updatedAt });

router.get("/stage-one-gmail-send-queue", async (_req, res) => {
  const settings = await getStageOneGmailSendSettings();
  const jobs = await db.select().from(processingJobsTable).where(eq(processingJobsTable.jobType, STAGE_ONE_GMAIL_SEND_JOB_TYPE));
  const reviews = await db.select({ count: sql<number>`count(*)` }).from(reviewItemsTable).where(and(eq(reviewItemsTable.status, "Open"), eq(reviewItemsTable.reviewType, STAGE_ONE_GMAIL_SEND_JOB_TYPE)));
  const today = newYorkCalendarDate(new Date());
  const confirmed = await db.select({ count: sql<number>`count(*)` }).from(recordsRequestsTable).where(and(eq(recordsRequestsTable.stage, "Stage 1"), eq(recordsRequestsTable.dateSent, today)));
  res.json(GetStageOneGmailSendQueueResponse.parse({ settings: settingsResponse(settings), counts: { pending: jobs.filter(j => j.status === "Pending").length, running: jobs.filter(j => j.status === "Running").length, completed: jobs.filter(j => j.status === "Completed").length, failed: jobs.filter(j => j.status === "Failed").length, openReviewItems: Number(reviews[0]?.count ?? 0), confirmedToday: Number(confirmed[0]?.count ?? 0) }, jobs: jobs.map(j => ({ id: j.id, requestId: j.relatedRecordId!, status: j.status, attemptCount: j.attemptCount, lastError: j.lastError, createdAt: j.createdAt, completedAt: j.completedAt })) }));
});

router.post("/stage-one-gmail-send-queue/preview", async (req, res) => {
  const body = PreviewStageOneGmailSendsBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const rows = await db.select({ request: recordsRequestsTable, name: publicEntitiesTable.officialName }).from(recordsRequestsTable).innerJoin(publicEntitiesTable, eq(recordsRequestsTable.publicEntityId, publicEntitiesTable.id));
  const selected = body.data.requestIds.map(id => rows.find(row => row.request.id === id)).filter((row): row is typeof rows[number] => !!row);
  if (selected.length !== body.data.requestIds.length || selected.some(row => !isEligible(row.request))) { res.status(409).json({ error: "Every request must be an eligible approved Stage 1 Gmail draft." }); return; }
  res.json(PreviewStageOneGmailSendsResponse.parse({ items: selected.map(({ request, name }) => ({ requestId: request.id, publicEntityName: name, ...stageOneGmailInput({ ...request, recipientEmail: request.recipientEmail! }) })) }));
});

router.post("/stage-one-gmail-send-queue/jobs", async (req, res) => {
  const body = QueueStageOneGmailSendsBody.safeParse(req.body);
  if (!body.success || body.data.confirmed !== true) { res.status(400).json({ error: "Valid confirmation is required." }); return; }
  const rows = await db.select().from(recordsRequestsTable);
  const requests = body.data.requestIds.map(id => rows.find(row => row.id === id));
  if (requests.some((r): r is undefined => !r) || requests.some(r => !isEligible(r!))) { res.status(409).json({ error: "Every request must be an eligible approved Stage 1 Gmail draft." }); return; }
  const keys = requests.map(r => `${r!.id}:${r!.gmailDraftId}`);
  const prior = await db.select({ idempotencyKey: processingJobsTable.idempotencyKey })
    .from(processingJobsTable).where(eq(processingJobsTable.jobType, STAGE_ONE_GMAIL_SEND_JOB_TYPE));
  const existingKeys = new Set(prior.map(job => job.idempotencyKey));
  const jobs = await Promise.all(requests.map(r => enqueueJob({ jobType: STAGE_ONE_GMAIL_SEND_JOB_TYPE, idempotencyKey: `${r!.id}:${r!.gmailDraftId}`, relatedRecordType: "records_request", relatedRecordId: r!.id, payload: { requestId: r!.id, draftId: r!.gmailDraftId } })));
  const createdCount = keys.filter((key, index) => !existingKeys.has(key) && keys.indexOf(key) === index).length;
  res.json(QueueStageOneGmailSendsResponse.parse({ createdCount, duplicateCount: jobs.length - createdCount, jobs: jobs.map(j => ({ id: j.id, requestId: j.relatedRecordId!, status: j.status, attemptCount: j.attemptCount, lastError: j.lastError, createdAt: j.createdAt, completedAt: j.completedAt })) }));
});

router.patch("/stage-one-gmail-send-settings", async (req, res) => {
  const body = UpdateStageOneGmailSendSettingsBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  if (
    (body.data.dailyLimit !== undefined && !Number.isInteger(body.data.dailyLimit)) ||
    (body.data.minimumSpacingMinutes !== undefined &&
      !Number.isInteger(body.data.minimumSpacingMinutes)) ||
    (
      body.data.windowStart !== undefined &&
      body.data.windowEnd !== undefined &&
      body.data.windowStart >= body.data.windowEnd
    )
  ) {
    res.status(400).json({ error: "Limits and spacing must be whole numbers, and the send window must end after it starts." });
    return;
  }
  await getStageOneGmailSendSettings();
  const [settings] = await db.update(stageOneGmailSendSettingsTable).set(body.data).where(eq(stageOneGmailSendSettingsTable.id, "stage-1-gmail")).returning();
  res.json(UpdateStageOneGmailSendSettingsResponse.parse(settingsResponse(settings!)));
});
router.post("/stage-one-gmail-send-queue/pause", async (req, res) => {
  const body = PauseStageOneGmailSendQueueBody.safeParse(req.body);
  if (!body.success || body.data.confirmed !== true) { res.status(400).json({ error: "Valid confirmation is required." }); return; }
  const settings = await stageOneGmailSendRouteOperations.pauseSettings();
  res.json(PauseStageOneGmailSendQueueResponse.parse(settingsResponse(settings)));
});
router.post("/stage-one-gmail-send-queue/resume", async (req, res) => {
  const body = ResumeStageOneGmailSendQueueBody.safeParse(req.body);
  if (!body.success || body.data.confirmed !== true) { res.status(400).json({ error: "Valid confirmation is required." }); return; }
  if (stageOneGmailSendRouteOperations.activationForcePauseEnabled()) {
    res.status(409).json({
      error: "Stage 1 Gmail sending cannot be resumed while the temporary activation safety pause is enabled.",
    });
    return;
  }
  await getStageOneGmailSendSettings();
  const [settings] = await db.update(stageOneGmailSendSettingsTable).set({ paused: false }).where(eq(stageOneGmailSendSettingsTable.id, "stage-1-gmail")).returning();
  res.json(ResumeStageOneGmailSendQueueResponse.parse(settingsResponse(settings!)));
});
export default router;