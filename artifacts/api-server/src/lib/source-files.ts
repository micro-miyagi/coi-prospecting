import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, deliverySourceFilesTable } from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";

export const sourceFileSelection = {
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

export class SourceFileIntegrityError extends Error {
  constructor() {
    super("Source file integrity check failed");
    this.name = "SourceFileIntegrityError";
  }
}

export async function readVerifiedSourceFile(
  sourceFileId: string,
  objectStorageService = new ObjectStorageService(),
) {
  const [sourceFile] = await db
    .select(sourceFileSelection)
    .from(deliverySourceFilesTable)
    .where(eq(deliverySourceFilesTable.id, sourceFileId));
  if (!sourceFile) return null;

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
    throw new SourceFileIntegrityError();
  }
  return { sourceFile, bytes };
}