import { asc, desc, eq, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateRecordsRequestBody,
  CreateRecordsRequestResponse,
  CreateOrUpdateRecordsRequestGmailDraftParams,
  CreateOrUpdateRecordsRequestGmailDraftResponse,
  GetRecordsRequestParams,
  GetRecordsRequestResponse,
  ListRecordsRequestsResponse,
  UpdateRecordsRequestBody,
  UpdateRecordsRequestParams,
  UpdateRecordsRequestResponse,
} from "@workspace/api-zod";
import {
  db,
  publicEntitiesTable,
  recordsRequestCountersTable,
  recordsRequestsTable,
} from "@workspace/db";
import {
  createGmailDraft,
  deleteGmailDraft,
  GmailDraftError,
  updateGmailDraft,
} from "../lib/gmailDrafts";

const router: IRouter = Router();

const requestSelection = {
  id: recordsRequestsTable.id,
  publicEntityId: recordsRequestsTable.publicEntityId,
  state: recordsRequestsTable.state,
  shortTitle: recordsRequestsTable.shortTitle,
  stage: recordsRequestsTable.stage,
  status: recordsRequestsTable.status,
  requestText: recordsRequestsTable.requestText,
  recipientEmail: recordsRequestsTable.recipientEmail,
  portalUrl: recordsRequestsTable.portalUrl,
  recordsStartDate: recordsRequestsTable.recordsStartDate,
  recordsEndDate: recordsRequestsTable.recordsEndDate,
  dateSent: recordsRequestsTable.dateSent,
  externalCaseNumber: recordsRequestsTable.externalCaseNumber,
  nextAction: recordsRequestsTable.nextAction,
  followUpDate: recordsRequestsTable.followUpDate,
  notes: recordsRequestsTable.notes,
  gmailDraftId: recordsRequestsTable.gmailDraftId,
  gmailThreadId: recordsRequestsTable.gmailThreadId,
  gmailDraftCreatedAt: recordsRequestsTable.gmailDraftCreatedAt,
  createdAt: recordsRequestsTable.createdAt,
  updatedAt: recordsRequestsTable.updatedAt,
  publicEntity: {
    id: publicEntitiesTable.id,
    officialName: publicEntitiesTable.officialName,
    city: publicEntitiesTable.city,
    state: publicEntitiesTable.state,
  },
};

function permanentId(state: string, sequenceNumber: number): string {
  return `${state}-PRR-${String(sequenceNumber).padStart(6, "0")}`;
}

function normalizeOptional(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) {
    return value;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function isValidRecipientEmail(value: string | null): value is string {
  return Boolean(
    value &&
      value.length <= 320 &&
      !/[\r\n]/.test(value) &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
  );
}

async function findRequest(id: string) {
  const [request] = await db
    .select(requestSelection)
    .from(recordsRequestsTable)
    .innerJoin(
      publicEntitiesTable,
      eq(recordsRequestsTable.publicEntityId, publicEntitiesTable.id),
    )
    .where(eq(recordsRequestsTable.id, id));

  return request;
}

router.get("/records-requests", async (_req, res): Promise<void> => {
  const requests = await db
    .select(requestSelection)
    .from(recordsRequestsTable)
    .innerJoin(
      publicEntitiesTable,
      eq(recordsRequestsTable.publicEntityId, publicEntitiesTable.id),
    )
    .orderBy(desc(recordsRequestsTable.createdAt), asc(recordsRequestsTable.shortTitle));

  res.json(ListRecordsRequestsResponse.parse(requests));
});

router.post("/records-requests", async (req, res): Promise<void> => {
  const parsed = CreateRecordsRequestBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [entity] = await db
    .select({
      id: publicEntitiesTable.id,
      state: publicEntitiesTable.state,
    })
    .from(publicEntitiesTable)
    .where(eq(publicEntitiesTable.id, parsed.data.publicEntityId));

  if (!entity) {
    res.status(404).json({ error: "Public entity not found" });
    return;
  }

  const state = entity.state.trim().toUpperCase();
  const created = await db.transaction(async (tx) => {
    const [counter] = await tx
      .insert(recordsRequestCountersTable)
      .values({ state, lastNumber: 1 })
      .onConflictDoUpdate({
        target: recordsRequestCountersTable.state,
        set: {
          lastNumber: sql`${recordsRequestCountersTable.lastNumber} + 1`,
        },
      })
      .returning({ lastNumber: recordsRequestCountersTable.lastNumber });

    const [request] = await tx
      .insert(recordsRequestsTable)
      .values({
        id: permanentId(state, counter.lastNumber),
        publicEntityId: parsed.data.publicEntityId,
        state,
        sequenceNumber: counter.lastNumber,
        shortTitle: parsed.data.shortTitle.trim(),
        stage: parsed.data.stage,
        status: parsed.data.status,
        requestText: parsed.data.requestText.trim(),
        recipientEmail: normalizeOptional(parsed.data.recipientEmail),
        portalUrl: normalizeOptional(parsed.data.portalUrl),
        recordsStartDate: parsed.data.recordsStartDate ?? null,
        recordsEndDate: parsed.data.recordsEndDate ?? null,
        dateSent: parsed.data.dateSent ?? null,
        externalCaseNumber: normalizeOptional(parsed.data.externalCaseNumber),
        nextAction: normalizeOptional(parsed.data.nextAction),
        followUpDate: parsed.data.followUpDate ?? null,
        notes: normalizeOptional(parsed.data.notes),
      })
      .returning({ id: recordsRequestsTable.id });

    return request;
  });

  const request = await findRequest(created.id);
  res.status(201).json(CreateRecordsRequestResponse.parse(request));
});

router.get("/records-requests/:id", async (req, res): Promise<void> => {
  const params = GetRecordsRequestParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const request = await findRequest(params.data.id);
  if (!request) {
    res.status(404).json({ error: "Records request not found" });
    return;
  }

  res.json(GetRecordsRequestResponse.parse(request));
});

router.patch("/records-requests/:id", async (req, res): Promise<void> => {
  const params = UpdateRecordsRequestParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const parsed = UpdateRecordsRequestBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: "At least one field is required" });
    return;
  }

  if (parsed.data.publicEntityId !== undefined) {
    const [entity] = await db
      .select({ id: publicEntitiesTable.id })
      .from(publicEntitiesTable)
      .where(eq(publicEntitiesTable.id, parsed.data.publicEntityId));

    if (!entity) {
      res.status(404).json({ error: "Public entity not found" });
      return;
    }
  }

  const changes = {
    ...(parsed.data.publicEntityId !== undefined
      ? { publicEntityId: parsed.data.publicEntityId }
      : {}),
    ...(parsed.data.shortTitle !== undefined
      ? { shortTitle: parsed.data.shortTitle.trim() }
      : {}),
    ...(parsed.data.stage !== undefined ? { stage: parsed.data.stage } : {}),
    ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
    ...(parsed.data.requestText !== undefined
      ? { requestText: parsed.data.requestText.trim() }
      : {}),
    ...(parsed.data.recipientEmail !== undefined
      ? { recipientEmail: normalizeOptional(parsed.data.recipientEmail) }
      : {}),
    ...(parsed.data.portalUrl !== undefined
      ? { portalUrl: normalizeOptional(parsed.data.portalUrl) }
      : {}),
    ...(parsed.data.recordsStartDate !== undefined
      ? { recordsStartDate: parsed.data.recordsStartDate }
      : {}),
    ...(parsed.data.recordsEndDate !== undefined
      ? { recordsEndDate: parsed.data.recordsEndDate }
      : {}),
    ...(parsed.data.dateSent !== undefined ? { dateSent: parsed.data.dateSent } : {}),
    ...(parsed.data.externalCaseNumber !== undefined
      ? { externalCaseNumber: normalizeOptional(parsed.data.externalCaseNumber) }
      : {}),
    ...(parsed.data.nextAction !== undefined
      ? { nextAction: normalizeOptional(parsed.data.nextAction) }
      : {}),
    ...(parsed.data.followUpDate !== undefined
      ? { followUpDate: parsed.data.followUpDate }
      : {}),
    ...(parsed.data.notes !== undefined
      ? { notes: normalizeOptional(parsed.data.notes) }
      : {}),
  };

  const [updated] = await db
    .update(recordsRequestsTable)
    .set(changes)
    .where(eq(recordsRequestsTable.id, params.data.id))
    .returning({ id: recordsRequestsTable.id });

  if (!updated) {
    res.status(404).json({ error: "Records request not found" });
    return;
  }

  const request = await findRequest(updated.id);
  res.json(UpdateRecordsRequestResponse.parse(request));
});

router.post(
  "/records-requests/:id/gmail-draft",
  async (req, res): Promise<void> => {
    const params = CreateOrUpdateRecordsRequestGmailDraftParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const request = await findRequest(params.data.id);
    if (!request) {
      res.status(404).json({ error: "Records request not found" });
      return;
    }
    if (request.status !== "Ready to send") {
      res.status(400).json({
        error: "The records request must be Ready to send before creating a draft",
      });
      return;
    }
    if (!isValidRecipientEmail(request.recipientEmail)) {
      res.status(400).json({
        error: "A valid recipient email is required before creating a draft",
      });
      return;
    }

    const draftInput = {
      to: request.recipientEmail,
      subject: `${request.id} — ${request.shortTitle}`,
      body: request.requestText,
    };
    const existingDraftId = request.gmailDraftId;
    let createdDraftId: string | null = null;

    try {
      const draft = existingDraftId
        ? await updateGmailDraft(existingDraftId, draftInput)
        : await createGmailDraft(draftInput);
      if (!existingDraftId) createdDraftId = draft.draftId;
      const draftCreatedAt = request.gmailDraftCreatedAt ?? new Date();

      const [persisted] = await db
        .update(recordsRequestsTable)
        .set({
          gmailDraftId: draft.draftId,
          gmailThreadId: draft.threadId,
          gmailDraftCreatedAt: draftCreatedAt,
        })
        .where(eq(recordsRequestsTable.id, request.id))
        .returning({ id: recordsRequestsTable.id });
      if (!persisted) {
        throw new Error("Records request disappeared while saving Gmail draft");
      }

      const updatedRequest = await findRequest(request.id);
      res.status(201).json(
        CreateOrUpdateRecordsRequestGmailDraftResponse.parse({
          action: existingDraftId ? "updated" : "created",
          draftId: draft.draftId,
          createdAt: draftCreatedAt,
          request: updatedRequest,
        }),
      );
    } catch (error) {
      if (createdDraftId) {
        try {
          await deleteGmailDraft(createdDraftId);
        } catch (cleanupError) {
          req.log.error(
            { err: cleanupError, draftId: createdDraftId },
            "Failed to clean up Gmail draft after database error",
          );
        }
      }
      req.log.error(
        {
          err: error,
          requestId: request.id,
          gmailStatus: error instanceof GmailDraftError ? error.status : undefined,
        },
        "Failed to create or update Gmail draft",
      );
      res.status(502).json({
        error: existingDraftId
          ? "The existing Gmail draft could not be updated"
          : "The Gmail draft could not be created",
      });
    }
  },
);

export default router;