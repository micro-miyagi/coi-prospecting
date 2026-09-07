import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { File, Storage } from "@google-cloud/storage";
import {
  canAccessObject,
  getObjectAclPolicy,
  setObjectAclPolicy,
  ObjectPermission,
  type ObjectAclPolicy,
} from "./objectAcl";

const REPLIT_SIDECAR_ENDPOINT = "http://127.0.0.1:1106";

export const objectStorageClient = new Storage({
  credentials: {
    audience: "replit",
    subject_token_type: "access_token",
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: "external_account",
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: { type: "json", subject_token_field_name: "access_token" },
    },
    universe_domain: "googleapis.com",
  },
  projectId: "",
});

export class ObjectNotFoundError extends Error {
  constructor() {
    super("Object not found");
    this.name = "ObjectNotFoundError";
    Object.setPrototypeOf(this, ObjectNotFoundError.prototype);
  }
}

export class ObjectStorageService {
  getPrivateObjectDir(): string {
    const dir = process.env.PRIVATE_OBJECT_DIR || "";
    if (!dir) {
      throw new Error(
        "PRIVATE_OBJECT_DIR not set. Create a bucket in Object Storage and set PRIVATE_OBJECT_DIR.",
      );
    }
    return dir;
  }

  async getObjectEntityUploadURL(): Promise<string> {
    const privateObjectDir = this.getPrivateObjectDir();
    const objectId = randomUUID();
    const fullPath = `${privateObjectDir}/uploads/${objectId}`;
    const { bucketName, objectName } = parseObjectPath(fullPath);
    return signObjectURL({
      bucketName,
      objectName,
      method: "PUT",
      ttlSec: 900,
    });
  }

  async getObjectEntityFile(objectPath: string): Promise<File> {
    if (!objectPath.startsWith("/objects/")) {
      throw new ObjectNotFoundError();
    }
    const parts = objectPath.slice(1).split("/");
    if (parts.length < 2) {
      throw new ObjectNotFoundError();
    }

    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith("/")) entityDir += "/";
    const objectEntityPath = `${entityDir}${parts.slice(1).join("/")}`;
    const { bucketName, objectName } = parseObjectPath(objectEntityPath);
    const objectFile = objectStorageClient.bucket(bucketName).file(objectName);
    const [exists] = await objectFile.exists();
    if (!exists) throw new ObjectNotFoundError();
    return objectFile;
  }

  async finalizeObjectEntity(
    stagingObjectPath: string,
  ): Promise<{ objectPath: string; objectFile: File }> {
    const stagingFile = await this.getObjectEntityFile(stagingObjectPath);
    const finalId = randomUUID();
    const finalObjectPath = `/objects/source-files/${finalId}`;
    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith("/")) entityDir += "/";
    const { bucketName, objectName } = parseObjectPath(
      `${entityDir}source-files/${finalId}`,
    );
    const finalFile = objectStorageClient.bucket(bucketName).file(objectName);
    try {
      await stagingFile.copy(finalFile);
      await stagingFile.delete({ ignoreNotFound: true });
      return { objectPath: finalObjectPath, objectFile: finalFile };
    } catch (error) {
      await Promise.allSettled([
        finalFile.delete({ ignoreNotFound: true }),
        stagingFile.delete({ ignoreNotFound: true }),
      ]);
      throw error;
    }
  }

  async storeImmutableSourceFileBytes(input: {
    bytes: Buffer;
    contentType: string;
  }): Promise<{
    objectPath: string;
    storageGeneration: string;
    sizeBytes: number;
  }> {
    const finalId = randomUUID();
    const objectPath = `/objects/source-files/${finalId}`;
    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith("/")) entityDir += "/";
    const { bucketName, objectName } = parseObjectPath(
      `${entityDir}source-files/${finalId}`,
    );
    const file = objectStorageClient.bucket(bucketName).file(objectName);
    let saveStarted = false;
    try {
      saveStarted = true;
      await file.save(input.bytes, {
        contentType: input.contentType || "application/octet-stream",
        resumable: false,
        preconditionOpts: { ifGenerationMatch: 0 },
      });
      const [metadata] = await file.getMetadata();
      const storageGeneration = String(metadata.generation ?? "");
      if (!storageGeneration) throw new Error("Stored object has no generation");
      return {
        objectPath,
        storageGeneration,
        sizeBytes: input.bytes.byteLength,
      };
    } catch (error) {
      if (saveStarted) await file.delete({ ignoreNotFound: true });
      throw error;
    }
  }

  /** Stores/reconciles a source object at a caller-owned stable identity. */
  async storeImmutableSourceFileBytesAtId(input: {
    bytes: Buffer;
    contentType: string;
    objectId: string;
  }): Promise<{ objectPath: string; storageGeneration: string; sizeBytes: number }> {
    if (!/^[a-f0-9]{64}$/i.test(input.objectId)) {
      throw new Error("Source object ID must be a SHA-256 hex digest.");
    }
    const objectPath = `/objects/source-files/${input.objectId}`;
    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith("/")) entityDir += "/";
    const { bucketName, objectName } = parseObjectPath(`${entityDir}source-files/${input.objectId}`);
    const file = objectStorageClient.bucket(bucketName).file(objectName);
    try {
      await file.save(input.bytes, {
        contentType: input.contentType || "application/octet-stream",
        resumable: false,
        preconditionOpts: { ifGenerationMatch: 0 },
      });
    } catch (error) {
      // A retry owns this deterministic path; reuse it only if it already exists.
      const [exists] = await file.exists();
      if (!exists) throw error;
    }
    const [metadata] = await file.getMetadata();
    const storageGeneration = String(metadata.generation ?? "");
    if (!storageGeneration) throw new Error("Stored object has no generation");
    return { objectPath, storageGeneration, sizeBytes: input.bytes.byteLength };
  }

  async deleteObjectEntity(objectPath: string): Promise<void> {
    try {
      const objectFile = await this.getObjectEntityFile(objectPath);
      await objectFile.delete({ ignoreNotFound: true });
    } catch (error) {
      if (!(error instanceof ObjectNotFoundError)) throw error;
    }
  }

  async verifyObjectEntity(
    objectPath: string,
    expectedGeneration?: string | null,
  ): Promise<{ exists: boolean; storageGeneration?: string; sizeBytes?: number }> {
    try {
      const file = await this.getObjectEntityFile(objectPath);
      const [metadata] = await file.getMetadata();
      const generation = String(metadata.generation ?? "");
      if (expectedGeneration && generation !== expectedGeneration) {
        return { exists: false };
      }
      return {
        exists: true,
        storageGeneration: generation,
        sizeBytes: Number(metadata.size ?? 0),
      };
    } catch (error) {
      if (error instanceof ObjectNotFoundError) return { exists: false };
      throw error;
    }
  }

  normalizeObjectEntityPath(rawPath: string): string {
    if (!rawPath.startsWith("https://storage.googleapis.com/")) {
      return rawPath;
    }
    const url = new URL(rawPath);
    const rawObjectPath = url.pathname;
    let objectEntityDir = this.getPrivateObjectDir();
    if (!objectEntityDir.endsWith("/")) objectEntityDir += "/";
    if (!rawObjectPath.startsWith(objectEntityDir)) return rawObjectPath;
    return `/objects/${rawObjectPath.slice(objectEntityDir.length)}`;
  }

  async downloadObject(
    file: File,
    cacheTtlSec = 3600,
  ): Promise<Response> {
    const [metadata] = await file.getMetadata();
    const aclPolicy = await getObjectAclPolicy(file);
    const isPublic = aclPolicy?.visibility === "public";
    const nodeStream = file.createReadStream();
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;
    const headers: Record<string, string> = {
      "Content-Type": (metadata.contentType as string) || "application/octet-stream",
      "Cache-Control": `${isPublic ? "public" : "private"}, max-age=${cacheTtlSec}`,
    };
    if (metadata.size) headers["Content-Length"] = String(metadata.size);
    return new Response(webStream, { headers });
  }

  async trySetObjectEntityAclPolicy(
    rawPath: string,
    aclPolicy: ObjectAclPolicy,
  ): Promise<string> {
    const normalizedPath = this.normalizeObjectEntityPath(rawPath);
    if (!normalizedPath.startsWith("/")) return normalizedPath;
    const objectFile = await this.getObjectEntityFile(normalizedPath);
    await setObjectAclPolicy(objectFile, aclPolicy);
    return normalizedPath;
  }

  async canAccessObjectEntity({
    userId,
    objectFile,
    requestedPermission,
  }: {
    userId?: string;
    objectFile: File;
    requestedPermission?: ObjectPermission;
  }): Promise<boolean> {
    return canAccessObject({
      userId,
      objectFile,
      requestedPermission: requestedPermission ?? ObjectPermission.READ,
    });
  }
}

function parseObjectPath(path: string): {
  bucketName: string;
  objectName: string;
} {
  if (!path.startsWith("/")) path = `/${path}`;
  const pathParts = path.split("/");
  if (pathParts.length < 3) throw new Error("Invalid object path");
  return { bucketName: pathParts[1], objectName: pathParts.slice(2).join("/") };
}

async function signObjectURL({
  bucketName,
  objectName,
  method,
  ttlSec,
}: {
  bucketName: string;
  objectName: string;
  method: "GET" | "PUT" | "DELETE" | "HEAD";
  ttlSec: number;
}): Promise<string> {
  const response = await fetch(
    `${REPLIT_SIDECAR_ENDPOINT}/object-storage/signed-object-url`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bucket_name: bucketName,
        object_name: objectName,
        method,
        expires_at: new Date(Date.now() + ttlSec * 1000).toISOString(),
      }),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!response.ok) {
    throw new Error(`Failed to sign object URL, errorcode: ${response.status}`);
  }
  const { signed_url: signedURL } = (await response.json()) as {
    signed_url: string;
  };
  return signedURL;
}