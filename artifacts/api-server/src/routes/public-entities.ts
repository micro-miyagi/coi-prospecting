import { asc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import {
  CreatePublicEntityBody,
  CreatePublicEntityResponse,
  GetPublicEntityParams,
  GetPublicEntityResponse,
  ListPublicEntitiesResponse,
  UpdatePublicEntityBody,
  UpdatePublicEntityParams,
  UpdatePublicEntityResponse,
} from "@workspace/api-zod";
import { db, publicEntitiesTable } from "@workspace/db";

const router: IRouter = Router();

function permanentId(): string {
  return `PE-${randomUUID().toUpperCase()}`;
}

function normalizeOptional(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) {
    return value;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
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

  const [entity] = await db
    .insert(publicEntitiesTable)
    .values({
      id: permanentId(),
      officialName: parsed.data.officialName.trim(),
      entityType: parsed.data.entityType.trim(),
      city: parsed.data.city.trim(),
      state: parsed.data.state.trim().toUpperCase(),
      website: normalizeOptional(parsed.data.website),
      publicRecordsContactName: normalizeOptional(
        parsed.data.publicRecordsContactName,
      ),
      publicRecordsEmail: normalizeOptional(parsed.data.publicRecordsEmail),
      notes: normalizeOptional(parsed.data.notes),
    })
    .returning();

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

  const changes = {
    ...parsed.data,
    ...(parsed.data.officialName !== undefined
      ? { officialName: parsed.data.officialName.trim() }
      : {}),
    ...(parsed.data.entityType !== undefined
      ? { entityType: parsed.data.entityType.trim() }
      : {}),
    ...(parsed.data.city !== undefined
      ? { city: parsed.data.city.trim() }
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
    ...(parsed.data.notes !== undefined
      ? { notes: normalizeOptional(parsed.data.notes) }
      : {}),
  };

  const [entity] = await db
    .update(publicEntitiesTable)
    .set(changes)
    .where(eq(publicEntitiesTable.id, params.data.id))
    .returning();

  if (!entity) {
    res.status(404).json({ error: "Public entity not found" });
    return;
  }

  res.json(UpdatePublicEntityResponse.parse(entity));
});

export default router;