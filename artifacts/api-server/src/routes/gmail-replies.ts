import { eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  ImportRecordsRequestGmailReplyBody,
  ImportRecordsRequestGmailReplyParams,
  ImportRecordsRequestGmailReplyResponse,
  SearchRecordsRequestGmailRepliesParams,
  SearchRecordsRequestGmailRepliesResponse,
} from "@workspace/api-zod";
import {
  db,
  deliveriesTable,
  recordsRequestsTable,
} from "@workspace/db";
import {
  getConnectedGmailAddress,
} from "../lib/gmailReplies";
import {
  findPublicRecordsGmailLabel,
  messageMatches,
  readFallbackGmailReplyCandidates,
  readStrongGmailReplyCandidates,
  toGmailReplyCandidate,
  type GmailReplyRequestMatch,
} from "../lib/gmail-reply-discovery";
import {
  gmailReplyImportDependencies,
  GmailReplyImportError,
  importGmailReply,
} from "../lib/gmail-reply-import";

const router: IRouter = Router();
export const gmailReplyRouteDependencies = gmailReplyImportDependencies;

async function allRequests(): Promise<GmailReplyRequestMatch[]> {
  return db.select({
    id: recordsRequestsTable.id,
    externalCaseNumber: recordsRequestsTable.externalCaseNumber,
    gmailThreadId: recordsRequestsTable.gmailThreadId,
    dateSent: recordsRequestsTable.dateSent,
  }).from(recordsRequestsTable);
}

router.get("/records-requests/:id/gmail-replies", async (req, res): Promise<void> => {
  const params = SearchRecordsRequestGmailRepliesParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const requests = await allRequests();
  const target = requests.find((request) => request.id === params.data.id);
  if (!target) { res.status(404).json({ error: "Records request not found" }); return; }
  try {
    const connectedEmail = await gmailReplyRouteDependencies.getConnectedAddress();
    const candidates = (await readStrongGmailReplyCandidates(target, connectedEmail))
      .map((message) => ({ message, matches: messageMatches(message, requests) }))
      .filter(({ matches }) => matches.some((match) => match.recordsRequestId === target.id))
      .map(({ message, matches }) => toGmailReplyCandidate(message, matches, false));
    const result = candidates.length ? candidates : await readFallbackGmailReplyCandidates(target, connectedEmail, requests);
    res.json(SearchRecordsRequestGmailRepliesResponse.parse(result));
  } catch {
    res.status(502).json({ error: "Unable to search Gmail replies" });
  }
});

router.post("/records-requests/:id/gmail-replies", async (req, res): Promise<void> => {
  const params = ImportRecordsRequestGmailReplyParams.safeParse(req.params);
  const body = ImportRecordsRequestGmailReplyBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Invalid Gmail import request" }); return; }
  if (body.data.recordsRequestId !== params.data.id) { res.status(400).json({ error: "Selected request does not match this route" }); return; }
  const requests = await allRequests();
  const target = requests.find((request) => request.id === params.data.id);
  if (!target) { res.status(404).json({ error: "Records request not found" }); return; }
  const [existing] = await db.select({ id: deliveriesTable.id }).from(deliveriesTable)
    .where(eq(deliveriesTable.gmailMessageId, body.data.gmailMessageId));
  if (existing) { res.status(409).json({ error: "Gmail message was already imported" }); return; }

  try {
    const imported = await importGmailReply({
      messageId: body.data.gmailMessageId,
      recordsRequestId: target.id,
      deliveryType: body.data.deliveryType,
      shortSummary: body.data.shortSummary,
      requireSingleExactMatch: false,
      confirmRequestSelection: body.data.confirmRequestSelection,
    });
    const deliveryId = imported.delivery.id;
    const [delivery] = await db.select({
      id: deliveriesTable.id, recordsRequestId: deliveriesTable.recordsRequestId, dateReceived: deliveriesTable.dateReceived,
      deliveryType: deliveriesTable.deliveryType, deliveryMethod: deliveriesTable.deliveryMethod, senderName: deliveriesTable.senderName,
      senderEmail: deliveriesTable.senderEmail, messageSubject: deliveriesTable.messageSubject, externalReferenceNumber: deliveriesTable.externalReferenceNumber,
      shortSummary: deliveriesTable.shortSummary, notes: deliveriesTable.notes, gmailMessageId: deliveriesTable.gmailMessageId, gmailThreadId: deliveriesTable.gmailThreadId,
      createdAt: deliveriesTable.createdAt, updatedAt: deliveriesTable.updatedAt,
      recordsRequest: { id: recordsRequestsTable.id, shortTitle: recordsRequestsTable.shortTitle, state: recordsRequestsTable.state },
    }).from(deliveriesTable).innerJoin(recordsRequestsTable, eq(deliveriesTable.recordsRequestId, recordsRequestsTable.id)).where(eq(deliveriesTable.id, deliveryId));
    res.status(201).json(ImportRecordsRequestGmailReplyResponse.parse(delivery));
  } catch (error) {
    if (error instanceof GmailReplyImportError && /not found/i.test(error.message)) {
      res.status(404).json({ error: "Gmail message not found" }); return;
    }
    if ((error as { code?: string }).code === "23505") {
      res.status(409).json({ error: "Gmail message was already imported" }); return;
    }
    if (error instanceof GmailReplyImportError && !error.retryable) {
      res.status(400).json({ error: error.message }); return;
    }
    res.status(502).json({ error: "Unable to import Gmail reply" });
  }
});

export default router;