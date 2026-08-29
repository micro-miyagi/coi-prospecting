import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateSourceFileBody,
  CreateSourceFileParams,
  CreateSourceFileResponse,
  DownloadSourceFileParams,
  ListSourceFilesParams,
  ListSourceFilesResponse,
} from "@workspace/api-zod";
import {
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  sourceFileUploadIntentsTable,
} from "@workspace/db";
import {
  ObjectNotFoundError,
  ObjectStorageService,
} from "../lib/objectStorage";
import {
  isSupportedSourceFile,
  isValidSourceFilename,
  MAX_SOURCE_FILE_BYTES,
} from "../lib/sourceFilePolicy";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

const sourceFileSelection = {
  id: deliverySourceFilesTable.id,
  deliveryId: deliverySourceFilesTable.deliveryId,
  objectPath: deliverySourceFilesTable.objectPath,
  originalFilename: deliverySourceFilesTable.originalFilename,
  contentType: deliverySourceFilesTable.contentType,
  sizeBytes: deliverySourceFilesTable.sizeBytes,
  sha256: deliverySourceFilesTable.sha256,
  storageGeneration: deliverySourceFilesTable.storageGeneration,
  notes: deliverySourceFilesTable.notes,
  createdAt: deliverySourceFilesTable.createdAt,
};

function normalizeOptional(value: string | null | undefined) {
  if (value === undefined || value === null) return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

async function deliveryExists(id: string) {
  const [delivery] = await db
    .select({ id: deliveriesTable.id })
    .from(deliveriesTable)
    .where(eq(deliveriesTable.id, id));
  return Boolean(delivery);
}

router.get(
  "/deliveries/:deliveryId/source-files",
  async (req, res): Promise<void> => {
    const params = ListSourceFilesParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!(await deliveryExists(params.data.deliveryId))) {
      res.status(404).json({ error: "Delivery not found" });
      return;
    }
    const files = await db
      .select(sourceFileSelection)
      .from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.deliveryId, params.data.deliveryId))
      .orderBy(asc(deliverySourceFilesTable.createdAt));
    res.json(ListSourceFilesResponse.parse(files));
  },
);

router.post(
  "/deliveries/:deliveryId/source-files",
  async (req, res): Promise<void> => {
    const params = CreateSourceFileParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = CreateSourceFileBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const originalFilename = parsed.data.name.trim();
    const stagingObjectPath = objectStorageService.normalizeObjectEntityPath(
      parsed.data.objectPath,
    );
    if (
      !isValidSourceFilename(originalFilename) ||
      !stagingObjectPath.startsWith("/objects/uploads/")
    ) {
      res.status(400).json({ error: "Invalid source file upload" });
      return;
    }

    const [intent] = await db
      .update(sourceFileUploadIntentsTable)
      .set({ consumedAt: new Date() })
      .where(
        and(
          eq(sourceFileUploadIntentsTable.deliveryId, params.data.deliveryId),
          eq(sourceFileUploadIntentsTable.objectPath, stagingObjectPath),
          eq(sourceFileUploadIntentsTable.originalFilename, originalFilename),
          isNull(sourceFileUploadIntentsTable.consumedAt),
          gt(sourceFileUploadIntentsTable.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!intent) {
      res.status(400).json({ error: "Upload intent is invalid or expired" });
      return;
    }

    let finalObjectPath: string | null = null;
    try {
      const finalized =
        await objectStorageService.finalizeObjectEntity(stagingObjectPath);
      finalObjectPath = finalized.objectPath;
      const [metadata] = await finalized.objectFile.getMetadata();
      const bytes = (await finalized.objectFile.download())[0];
      const sizeBytes = bytes.byteLength;
      const contentType =
        (metadata.contentType as string | undefined) ||
        "application/octet-stream";
      const storageGeneration = String(metadata.generation ?? "");

      if (
        sizeBytes !== intent.expectedSizeBytes ||
        contentType !== intent.expectedContentType ||
        sizeBytes < 1 ||
        sizeBytes > MAX_SOURCE_FILE_BYTES ||
        !storageGeneration ||
        !isSupportedSourceFile(originalFilename, contentType)
      ) {
        throw new Error("Uploaded object does not match its upload intent");
      }

      const [created] = await db
        .insert(deliverySourceFilesTable)
        .values({
          id: `SRC-${randomUUID().toUpperCase()}`,
          deliveryId: params.data.deliveryId,
          objectPath: finalized.objectPath,
          originalFilename,
          contentType,
          sizeBytes,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          storageGeneration,
          notes: normalizeOptional(parsed.data.notes),
        })
        .returning(sourceFileSelection);

      res.status(201).json(CreateSourceFileResponse.parse(created));
    } catch (error) {
      if (finalObjectPath) {
        await objectStorageService.deleteObjectEntity(finalObjectPath);
      }
      await objectStorageService.deleteObjectEntity(stagingObjectPath);
      await db
        .delete(sourceFileUploadIntentsTable)
        .where(eq(sourceFileUploadIntentsTable.id, intent.id));
      if (error instanceof ObjectNotFoundError) {
        res.status(404).json({ error: "Uploaded object not found" });
        return;
      }
      req.log.error({ err: error }, "Error recording source file");
      res.status(400).json({ error: "Uploaded object failed verification" });
    }
  },
);

router.get(
  "/deliveries/:deliveryId/source-files/:id/download",
  async (req, res): Promise<void> => {
    const params = DownloadSourceFileParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [sourceFile] = await db
      .select(sourceFileSelection)
      .from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, params.data.id));
    if (!sourceFile || sourceFile.deliveryId !== params.data.deliveryId) {
      res.status(404).json({ error: "Source file not found" });
      return;
    }

    try {
      const objectFile = await objectStorageService.getObjectEntityFile(
        sourceFile.objectPath,
      );
      const [metadata] = await objectFile.getMetadata();
      const bytes = (await objectFile.download())[0];
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (
        String(metadata.generation ?? "") !== sourceFile.storageGeneration ||
        bytes.byteLength !== sourceFile.sizeBytes ||
        sha256 !== sourceFile.sha256
      ) {
        req.log.error(
          { sourceFileId: sourceFile.id },
          "Source file integrity check failed",
        );
        res.status(409).json({ error: "Source file integrity check failed" });
        return;
      }

      const safeFilename = sourceFile.originalFilename.replace(/["\r\n]/g, "_");
      res.setHeader("Content-Type", sourceFile.contentType);
      res.setHeader("Content-Length", String(bytes.byteLength));
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(sourceFile.originalFilename)}`,
      );
      res.send(bytes);
    } catch (error) {
      if (error instanceof ObjectNotFoundError) {
        res.status(404).json({ error: "Source file object not found" });
        return;
      }
      req.log.error({ err: error }, "Error downloading source file");
      res.status(500).json({ error: "Failed to download source file" });
    }
  },
);

export default router;