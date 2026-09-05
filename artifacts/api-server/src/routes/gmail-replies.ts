import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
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
  deliverySourceFilesTable,
  recordsRequestsTable,
  reviewItemsTable,
} from "@workspace/db";
import {
  downloadGmailAttachment,
  GmailReplyError,
  getConnectedGmailAddress,
  getGmailMessage,
  isInboundEligible,
  type ParsedGmailMessage,
} from "../lib/gmailReplies";
import {
  findPublicRecordsGmailLabel,
  messageMatches,
  readFallbackGmailReplyCandidates,
  readStrongGmailReplyCandidates,
  toGmailReplyCandidate,
  type GmailReplyRequestMatch,
} from "../lib/gmail-reply-discovery";
import { ObjectStorageService } from "../lib/objectStorage";

const router: IRouter = Router();
const storage = new ObjectStorageService();
export const gmailReplyRouteDependencies = {
  getConnectedAddress: getConnectedGmailAddress,
  getMessage: getGmailMessage,
  downloadAttachment: downloadGmailAttachment,
  findPublicRecordsLabel: findPublicRecordsGmailLabel,
  storeAttachment: (input: { bytes: Buffer; contentType: string }) =>
    storage.storeImmutableSourceFileBytes(input),
  deleteAttachment: (objectPath: string) =>
    storage.deleteObjectEntity(objectPath),
};

class GmailReplyAlreadyImportedError extends Error {}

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

  const writtenPaths: string[] = [];
  try {
    const connectedEmail = await gmailReplyRouteDependencies.getConnectedAddress();
    const message = await gmailReplyRouteDependencies.getMessage(body.data.gmailMessageId);
    if (!message) { res.status(404).json({ error: "Gmail message not found" }); return; }
    if (!isInboundEligible(message, connectedEmail)) { res.status(400).json({ error: "Gmail message is not eligible for import" }); return; }
    const matches = messageMatches(message, requests);
    const matchedTarget = matches.some((match) => match.recordsRequestId === target.id);
    const ambiguous = matches.length > 1;
    const labelId = await gmailReplyRouteDependencies.findPublicRecordsLabel();
    const fallbackEligible = Boolean(
      !matches.length && target.dateSent && labelId && message.labelIds.includes(labelId) &&
      message.receivedAt >= new Date(`${target.dateSent}T00:00:00.000Z`),
    );
    if (!matchedTarget && !fallbackEligible) {
      res.status(400).json({ error: "Gmail message does not match the selected request" }); return;
    }
    if ((ambiguous || fallbackEligible) && !body.data.confirmRequestSelection) {
      res.status(400).json({ error: "Explicit request selection confirmation is required" }); return;
    }

    const files: {
      attachment: ParsedGmailMessage["attachments"][number];
      bytes: Buffer;
      stored: { objectPath: string; storageGeneration: string; sizeBytes: number };
    }[] = [];
    for (const attachment of message.attachments) {
      const bytes = await gmailReplyRouteDependencies.downloadAttachment(message.id, attachment.attachmentId);
      const stored = await gmailReplyRouteDependencies.storeAttachment({ bytes, contentType: attachment.contentType });
      writtenPaths.push(stored.objectPath);
      files.push({ attachment, bytes, stored });
    }
    const deliveryId = `DLV-${randomUUID().toUpperCase()}`;
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${message.id}, 818202509))`,
      );
      const [alreadyImported] = await tx
        .select({ id: deliveriesTable.id })
        .from(deliveriesTable)
        .where(eq(deliveriesTable.gmailMessageId, message.id))
        .limit(1);
      if (alreadyImported) throw new GmailReplyAlreadyImportedError();
      await tx.insert(deliveriesTable).values({
        id: deliveryId, recordsRequestId: target.id, dateReceived: message.receivedAt.toISOString().slice(0, 10),
        deliveryType: body.data.deliveryType, deliveryMethod: "Email", senderName: message.senderName,
        senderEmail: message.senderEmail, messageSubject: message.subject, shortSummary: body.data.shortSummary.trim(),
        gmailMessageId: message.id, gmailThreadId: message.threadId,
      });
      if (files.length) await tx.insert(deliverySourceFilesTable).values(files.map(({ attachment, bytes, stored }) => ({
        id: `SRC-${randomUUID().toUpperCase()}`, deliveryId, objectPath: stored.objectPath,
        originalFilename: attachment.filename, contentType: attachment.contentType, sizeBytes: stored.sizeBytes,
        sha256: createHash("sha256").update(bytes).digest("hex"), storageGeneration: stored.storageGeneration,
        gmailMessageId: message.id, gmailAttachmentId: attachment.attachmentId,
      })));
      await tx.update(reviewItemsTable).set({
        status: "Resolved",
        resolutionNotes: `Imported as delivery ${deliveryId}`,
        resolvedAt: new Date(),
      }).where(and(
        eq(reviewItemsTable.reviewType, "stage-one-gmail-reply"),
        eq(reviewItemsTable.idempotencyKey, message.id),
        eq(reviewItemsTable.status, "Open"),
      ));
    });
    writtenPaths.length = 0;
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
    await Promise.allSettled(writtenPaths.map((path) => gmailReplyRouteDependencies.deleteAttachment(path)));
    if (error instanceof GmailReplyError && error.status === 404) {
      res.status(404).json({ error: "Gmail message not found" }); return;
    }
    if (error instanceof GmailReplyAlreadyImportedError || (error as { code?: string }).code === "23505") {
      res.status(409).json({ error: "Gmail message was already imported" }); return;
    }
    res.status(502).json({ error: "Unable to import Gmail reply" });
  }
});

export default router;