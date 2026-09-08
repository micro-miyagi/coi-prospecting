import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  gmailAttachmentIntakeStagesTable,
  pool,
  processingJobsTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  reviewItemsTable,
} from "@workspace/db";
import {
  gmailReplyImportDependencies,
  importGmailReply,
} from "./lib/gmail-reply-import";
import type { ParsedGmailMessage } from "./lib/gmailReplies";
import {
  processVendorListJob,
  vendorListProcessingDependencies,
  VENDOR_LIST_JOB_TYPE,
} from "./lib/vendor-list-proposals";

const original = { ...gmailReplyImportDependencies };
const originalReader = vendorListProcessingDependencies.readSourceFile;
const objects = new Map<string, Buffer>();
const csv = Buffer.from("vendorName,vendorNumber\nAcme,100\n");
const messagesById = new Map<string, ParsedGmailMessage>();
let sequence = 1_900_000_000;

async function requestFixture() {
  const entityId = `TEST-B14-DEDUPE-PE-${randomUUID()}`;
  const requestId = `TEST-B14-DEDUPE-RR-${randomUUID()}`;
  await db.insert(publicEntitiesTable).values({
    id: entityId,
    officialName: `Dedupe custodian ${randomUUID()}`,
    entityType: "School District",
    state: "OH",
    publicRecordsEmail: "records@example.gov",
  });
  await db.insert(recordsRequestsTable).values({
    id: requestId,
    publicEntityId: entityId,
    state: "OH",
    sequenceNumber: sequence++,
    shortTitle: "Identical content dedupe",
    stage: "Stage 1",
    status: "Sent",
    requestText: "records",
    dateSent: "2026-01-10",
    externalCaseNumber: `CASE-${sequence}`,
  });
  return { entityId, requestId };
}

function gmailMessage(requestId: string, attachmentId = "same-bytes"): ParsedGmailMessage {
  return {
    id: `TEST-B14-DEDUPE-MSG-${randomUUID()}`,
    threadId: null,
    receivedAt: new Date("2026-01-11T12:00:00Z"),
    senderName: "Officer",
    senderEmail: "records@example.gov",
    subject: `Re: ${requestId}`,
    snippet: requestId,
    bodyText: requestId,
    labelIds: ["INBOX"],
    attachments: [{
      attachmentId,
      filename: "vendors.csv",
      contentType: "text/csv",
      sizeBytes: csv.length,
    }],
  };
}

async function cleanup(fixtures: Array<Awaited<ReturnType<typeof requestFixture>>>) {
  const requestIds = fixtures.map((fixture) => fixture.requestId);
  const deliveries = await db.select({ id: deliveriesTable.id }).from(deliveriesTable)
    .where(inArray(deliveriesTable.recordsRequestId, requestIds));
  const deliveryIds = deliveries.map((delivery) => delivery.id);
  const sources = deliveryIds.length
    ? await db.select({ id: deliverySourceFilesTable.id })
      .from(deliverySourceFilesTable)
      .where(inArray(deliverySourceFilesTable.deliveryId, deliveryIds))
    : [];
  const sourceIds = sources.map((source) => source.id);
  const jobs = await db.select({
    id: processingJobsTable.id,
    relatedRecordId: processingJobsTable.relatedRecordId,
    payload: processingJobsTable.payload,
  }).from(processingJobsTable);
  const jobIds = jobs.filter((job) =>
    sourceIds.includes(job.relatedRecordId ?? "") ||
    requestIds.includes(job.relatedRecordId ?? "") ||
    requestIds.includes(
      typeof job.payload.recordsRequestId === "string"
        ? job.payload.recordsRequestId
        : "",
    )
  ).map((job) => job.id);
  if (jobIds.length) await db.delete(reviewItemsTable)
    .where(inArray(reviewItemsTable.processingJobId, jobIds));
  await db.delete(reviewItemsTable).where(inArray(reviewItemsTable.relatedRecordId, requestIds));
  await db.delete(returnedBusinessRecordsTable)
    .where(inArray(returnedBusinessRecordsTable.recordsRequestId, requestIds));
  if (jobIds.length) await db.delete(processingJobsTable)
    .where(inArray(processingJobsTable.id, jobIds));
  await db.delete(gmailAttachmentIntakeStagesTable)
    .where(inArray(gmailAttachmentIntakeStagesTable.recordsRequestId, requestIds));
  if (sourceIds.length) await db.delete(deliverySourceFilesTable)
    .where(inArray(deliverySourceFilesTable.id, sourceIds));
  if (deliveryIds.length) await db.delete(deliveriesTable)
    .where(inArray(deliveriesTable.id, deliveryIds));
  await db.delete(recordsRequestsTable).where(inArray(recordsRequestsTable.id, requestIds));
  await db.delete(publicEntitiesTable)
    .where(inArray(publicEntitiesTable.id, fixtures.map((fixture) => fixture.entityId)));
  const remainingJobs = await db.select({
    relatedRecordId: processingJobsTable.relatedRecordId,
    payload: processingJobsTable.payload,
  }).from(processingJobsTable);
  assert.equal(remainingJobs.filter((job) =>
    sourceIds.includes(job.relatedRecordId ?? "") ||
    requestIds.includes(job.relatedRecordId ?? "") ||
    requestIds.includes(
      typeof job.payload.recordsRequestId === "string"
        ? job.payload.recordsRequestId
        : "",
    )
  ).length, 0, "dedupe fixture cleanup removes downstream jobs");
}

after(async () => {
  Object.assign(gmailReplyImportDependencies, original);
  vendorListProcessingDependencies.readSourceFile = originalReader;
  await pool.end();
});

test("identical Gmail bytes preserve files and dedupe processing per request", async () => {
  const fixtures = [await requestFixture(), await requestFixture()];
  Object.assign(gmailReplyImportDependencies, {
    getConnectedAddress: async () => "operator@example.com",
    getMessage: async (messageId: string) => messagesById.get(messageId) ?? null,
    findPublicRecordsLabel: async () => "PUBLIC",
    downloadAttachment: async (_messageId: string, attachmentId: string) =>
      attachmentId === "different-bytes"
        ? Buffer.from("vendorName,vendorNumber\nOther,200\n")
        : csv,
    storeAttachment: async ({ bytes, objectId }: { bytes: Buffer; objectId: string }) => {
      const objectPath = `/objects/source-files/${objectId}`;
      objects.set(objectPath, bytes);
      return { objectPath, storageGeneration: "1", sizeBytes: bytes.length };
    },
    deleteAttachment: async (path: string) => { objects.delete(path); },
    verifyAttachment: async (path: string) => ({
      exists: objects.has(path),
      storageGeneration: "1",
      sizeBytes: objects.get(path)?.length,
    }),
  });
  vendorListProcessingDependencies.readSourceFile = async (id) => {
    const [sourceFile] = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, id));
    const bytes = sourceFile && objects.get(sourceFile.objectPath);
    return sourceFile && bytes ? { sourceFile, bytes } : null;
  };
  try {
    const messages = [
      gmailMessage(fixtures[0]!.requestId),
      gmailMessage(fixtures[0]!.requestId),
      gmailMessage(fixtures[0]!.requestId, "different-bytes"),
      gmailMessage(fixtures[1]!.requestId),
    ];
    messages.forEach((message) => messagesById.set(message.id, message));
    const intake = (message: ParsedGmailMessage, requestId: string) =>
      importGmailReply({
        messageId: message.id,
        recordsRequestId: requestId,
        requireSingleExactMatch: true,
      });
    // Different Gmail messages arrive concurrently. Their object/source commits
    // must remain independent while their request/content job converges.
    await Promise.all([
      intake(messages[0]!, fixtures[0]!.requestId),
      intake(messages[1]!, fixtures[0]!.requestId),
    ]);
    // Concurrent retries of those already-committed messages must not enqueue
    // another request/content job or add another source.
    await Promise.all([
      intake(messages[0]!, fixtures[0]!.requestId),
      intake(messages[1]!, fixtures[0]!.requestId),
    ]);
    await Promise.all([
      intake(messages[2]!, fixtures[0]!.requestId),
      intake(messages[3]!, fixtures[1]!.requestId),
    ]);
    const hash = createHash("sha256").update(csv).digest("hex");
    const jobs = await db.select().from(processingJobsTable)
      .where(eq(processingJobsTable.jobType, VENDOR_LIST_JOB_TYPE));
    const differentHash = createHash("sha256")
      .update("vendorName,vendorNumber\nOther,200\n").digest("hex");
    const ours = jobs.filter((job) => [
      `automatic:${fixtures[0]!.requestId}:${hash}`,
      `automatic:${fixtures[0]!.requestId}:${differentHash}`,
      `automatic:${fixtures[1]!.requestId}:${hash}`,
    ].includes(job.idempotencyKey));
    assert.equal(ours.length, 3);
    const files = await db.select().from(deliverySourceFilesTable);
    assert.equal(files.filter((file) =>
      messages.some((message) => message.id === file.gmailMessageId)
    ).length, 4);
    await Promise.all(ours.map((job) => processVendorListJob(job)));
    const reviews = await db.select().from(reviewItemsTable)
      .where(inArray(reviewItemsTable.processingJobId, ours.map((job) => job.id)));
    assert.equal(reviews.length, 3);
    const imports = await db.select().from(returnedBusinessRecordsTable)
      .where(inArray(
        returnedBusinessRecordsTable.recordsRequestId,
        fixtures.map((fixture) => fixture.requestId),
      ));
    assert.deepEqual(
      fixtures.map((fixture) =>
        imports.filter((row) => row.recordsRequestId === fixture.requestId).length
      ),
      [2, 1],
    );
  } finally {
    messagesById.clear();
    await cleanup(fixtures);
  }
});