import { RequestUploadUrlBody, RequestUploadUrlResponse } from "@workspace/api-zod";
import { eq, lt } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import {
  db,
  deliveriesTable,
  sourceFileUploadIntentsTable,
} from "@workspace/db";
import { ObjectStorageService } from "../lib/objectStorage";
import {
  isSupportedSourceFile,
  isValidSourceFilename,
  MAX_SOURCE_FILE_BYTES,
} from "../lib/sourceFilePolicy";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();
const issuanceByIp = new Map<string, number[]>();
const UPLOAD_TTL_MS = 15 * 60 * 1000;
const MAX_UPLOAD_URLS_PER_WINDOW = 30;

function canIssueUploadUrl(ip: string): boolean {
  const now = Date.now();
  const recent = (issuanceByIp.get(ip) ?? []).filter(
    (timestamp) => now - timestamp < UPLOAD_TTL_MS,
  );
  if (recent.length >= MAX_UPLOAD_URLS_PER_WINDOW) {
    issuanceByIp.set(ip, recent);
    return false;
  }
  recent.push(now);
  issuanceByIp.set(ip, recent);
  return true;
}

async function cleanupExpiredUploadIntents() {
  const expired = await db
    .select({
      id: sourceFileUploadIntentsTable.id,
      objectPath: sourceFileUploadIntentsTable.objectPath,
    })
    .from(sourceFileUploadIntentsTable)
    .where(lt(sourceFileUploadIntentsTable.expiresAt, new Date()));
  for (const intent of expired) {
    await objectStorageService.deleteObjectEntity(intent.objectPath);
    await db
      .delete(sourceFileUploadIntentsTable)
      .where(eq(sourceFileUploadIntentsTable.id, intent.id));
  }
}

router.post("/storage/uploads/request-url", async (req, res) => {
  const parsed = RequestUploadUrlBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Missing or invalid required fields" });
    return;
  }
  if (!canIssueUploadUrl(req.ip ?? req.socket.remoteAddress ?? "unknown")) {
    res.status(429).json({ error: "Too many upload requests. Try again later." });
    return;
  }

  const filename = parsed.data.name.trim();
  if (
    !isValidSourceFilename(filename) ||
    parsed.data.size > MAX_SOURCE_FILE_BYTES ||
    !isSupportedSourceFile(filename, parsed.data.contentType)
  ) {
    res.status(400).json({
      error: "Only PDF, spreadsheet, and ZIP files up to 100 MB are supported",
    });
    return;
  }

  try {
    await cleanupExpiredUploadIntents();
    const [delivery] = await db
      .select({ id: deliveriesTable.id })
      .from(deliveriesTable)
      .where(eq(deliveriesTable.id, parsed.data.deliveryId));
    if (!delivery) {
      res.status(404).json({ error: "Delivery not found" });
      return;
    }
    const uploadURL = await objectStorageService.getObjectEntityUploadURL();
    const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);
    await db.insert(sourceFileUploadIntentsTable).values({
      id: `UPL-${randomUUID().toUpperCase()}`,
      deliveryId: delivery.id,
      objectPath,
      originalFilename: filename,
      expectedSizeBytes: parsed.data.size,
      expectedContentType: parsed.data.contentType,
      expiresAt: new Date(Date.now() + UPLOAD_TTL_MS),
    });
    res.json(
      RequestUploadUrlResponse.parse({
        uploadURL,
        objectPath,
        metadata: { ...parsed.data, name: filename },
      }),
    );
  } catch (error) {
    req.log.error({ err: error }, "Error generating upload URL");
    res.status(500).json({ error: "Failed to generate upload URL" });
  }
});

export default router;