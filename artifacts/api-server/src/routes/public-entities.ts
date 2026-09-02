import { asc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import {
  CreatePublicEntityBody,
  CreatePublicEntityResponse,
  GetPublicEntityParams,
  GetPublicEntityResponse,
  ImportPublicEntitiesResponse,
  ListPublicEntitiesResponse,
  PreviewPublicEntityImportResponse,
  UpdatePublicEntityBody,
  UpdatePublicEntityParams,
  UpdatePublicEntityResponse,
} from "@workspace/api-zod";
import { db, publicEntitiesTable } from "@workspace/db";
import {
  importPublicEntities,
  previewPublicEntityImport,
  PublicEntityImportValidationError,
} from "../lib/public-entity-import";

const router: IRouter = Router();

function permanentId(): string {
  return `PE-${randomUUID().toUpperCase()}`;
}

function normalizeOptional(
  value: string | null | undefined,
): string | null | undefined {
  if (value === undefined || value === null) {
    return value;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isValidUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return Boolean(url.protocol && url.hostname);
  } catch {
    return false;
  }
}

function isValidState(value: string): boolean {
  return /^[A-Z]{2}$/.test(value);
}

function channelError(
  email: string | null | undefined,
  portalUrl: string | null | undefined,
): string | null {
  if (email && !isValidEmail(email)) {
    return "publicRecordsEmail must be a valid email address.";
  }
  if (portalUrl && !isValidUrl(portalUrl)) {
    return "publicRecordsPortalUrl must be a valid URL.";
  }
  if (!email && !portalUrl) {
    return "At least one of publicRecordsEmail or publicRecordsPortalUrl is required.";
  }
  return null;
}

function duplicateError() {
  return "A public entity with this official name and state already exists.";
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "23505"
  );
}

router.get("/public-entities", async (_req, res): Promise<void> => {
  const entities = await db
    .select()
    .from(publicEntitiesTable)
    .orderBy(asc(publicEntitiesTable.officialName));

  res.json(ListPublicEntitiesResponse.parse(entities));
});

router.post("/public-entities", async (req, res): Promise<void> => {
  const parsed = CreatePublicEntityBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const values = {
    id: permanentId(),
    officialName: parsed.data.officialName.trim(),
    entityType: parsed.data.entityType.trim(),
    city: normalizeOptional(parsed.data.city),
    state: parsed.data.state.trim().toUpperCase(),
    website: normalizeOptional(parsed.data.website),
    publicRecordsContactName: normalizeOptional(
      parsed.data.publicRecordsContactName,
    ),
    publicRecordsEmail: normalizeOptional(parsed.data.publicRecordsEmail),
    publicRecordsPortalUrl: normalizeOptional(
      parsed.data.publicRecordsPortalUrl,
    ),
    notes: normalizeOptional(parsed.data.notes),
  };
  const invalidUrl = values.website && !isValidUrl(values.website)
    ? "website must be a valid URL."
    : null;
  const invalidState = isValidState(values.state)
    ? null
    : "state must be a two-letter code.";
  const invalidChannel =
    channelError(values.publicRecordsEmail, values.publicRecordsPortalUrl);
  if (invalidUrl || invalidState || invalidChannel) {
    res.status(400).json({ error: invalidUrl ?? invalidState ?? invalidChannel });
    return;
  }

  let entity;
  try {
    [entity] = await db.insert(publicEntitiesTable).values(values).returning();
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: duplicateError() });
      return;
    }
    throw error;
  }

  res.status(201).json(CreatePublicEntityResponse.parse(entity));
});

router.get("/public-entities/:id", async (req, res): Promise<void> => {
  const params = GetPublicEntityParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [entity] = await db
    .select()
    .from(publicEntitiesTable)
    .where(eq(publicEntitiesTable.id, params.data.id));

  if (!entity) {
    res.status(404).json({ error: "Public entity not found" });
    return;
  }

  res.json(GetPublicEntityResponse.parse(entity));
});

router.patch("/public-entities/:id", async (req, res): Promise<void> => {
  const params = UpdatePublicEntityParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const parsed = UpdatePublicEntityBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [current] = await db
    .select()
    .from(publicEntitiesTable)
    .where(eq(publicEntitiesTable.id, params.data.id));
  if (!current) {
    res.status(404).json({ error: "Public entity not found" });
    return;
  }

  const changes = {
    ...parsed.data,
    ...(parsed.data.officialName !== undefined
      ? { officialName: parsed.data.officialName.trim() }
      : {}),
    ...(parsed.data.entityType !== undefined
      ? { entityType: parsed.data.entityType.trim() }
      : {}),
    ...(parsed.data.city !== undefined
      ? { city: normalizeOptional(parsed.data.city) }
      : {}),
    ...(parsed.data.state !== undefined
      ? { state: parsed.data.state.trim().toUpperCase() }
      : {}),
    ...(parsed.data.website !== undefined
      ? { website: normalizeOptional(parsed.data.website) }
      : {}),
    ...(parsed.data.publicRecordsContactName !== undefined
      ? {
          publicRecordsContactName: normalizeOptional(
            parsed.data.publicRecordsContactName,
          ),
        }
      : {}),
    ...(parsed.data.publicRecordsEmail !== undefined
      ? { publicRecordsEmail: normalizeOptional(parsed.data.publicRecordsEmail) }
      : {}),
    ...(parsed.data.publicRecordsPortalUrl !== undefined
      ? {
          publicRecordsPortalUrl: normalizeOptional(
            parsed.data.publicRecordsPortalUrl,
          ),
        }
      : {}),
    ...(parsed.data.notes !== undefined
      ? { notes: normalizeOptional(parsed.data.notes) }
      : {}),
  };
  const nextWebsite =
    parsed.data.website !== undefined
      ? normalizeOptional(parsed.data.website)
      : current.website;
  const nextEmail =
    parsed.data.publicRecordsEmail !== undefined
      ? normalizeOptional(parsed.data.publicRecordsEmail)
      : current.publicRecordsEmail;
  const nextPortalUrl =
    parsed.data.publicRecordsPortalUrl !== undefined
      ? normalizeOptional(parsed.data.publicRecordsPortalUrl)
      : current.publicRecordsPortalUrl;
  const invalidUrl = nextWebsite && !isValidUrl(nextWebsite)
    ? "website must be a valid URL."
    : null;
  const nextState = changes.state ?? current.state;
  const invalidState = isValidState(nextState)
    ? null
    : "state must be a two-letter code.";
  const invalidChannel = channelError(nextEmail, nextPortalUrl);
  if (invalidUrl || invalidState || invalidChannel) {
    res.status(400).json({ error: invalidUrl ?? invalidState ?? invalidChannel });
    return;
  }

  let entity;
  try {
    [entity] = await db
      .update(publicEntitiesTable)
      .set(changes)
      .where(eq(publicEntitiesTable.id, params.data.id))
      .returning();
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: duplicateError() });
      return;
    }
    throw error;
  }

  if (!entity) {
    res.status(404).json({ error: "Public entity not found" });
    return;
  }

  res.json(UpdatePublicEntityResponse.parse(entity));
});

router.post("/public-entities/import/preview", async (req, res): Promise<void> => {
  const csv = req.body?.csv;
  if (typeof csv !== "string") {
    res.status(400).json({ error: "csv must be a string." });
    return;
  }
  const report = await previewPublicEntityImport(csv);
  res.json(PreviewPublicEntityImportResponse.parse(report));
});

router.post("/public-entities/import", async (req, res): Promise<void> => {
  const csv = req.body?.csv;
  if (typeof csv !== "string") {
    res.status(400).json({ error: "csv must be a string." });
    return;
  }
  if (req.body?.confirmed !== true) {
    res.status(400).json({ error: "Import confirmation is required." });
    return;
  }
  try {
    const result = await importPublicEntities(csv);
    res.status(201).json(ImportPublicEntitiesResponse.parse(result));
  } catch (error) {
    if (error instanceof PublicEntityImportValidationError) {
      res.status(400).json({ error: error.message, report: error.report });
      return;
    }
    throw error;
  }
});

export default router;