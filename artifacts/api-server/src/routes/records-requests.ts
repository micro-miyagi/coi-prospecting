import { asc, desc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateRecordsRequestBody,
  CreateRecordsRequestResponse,
  CreateStage1RecordsRequestBatchBody,
  CreateStage1RecordsRequestBatchResponse,
  CreateOrUpdateRecordsRequestGmailDraftBody,
  CreateOrUpdateRecordsRequestGmailDraftParams,
  CreateOrUpdateRecordsRequestGmailDraftResponse,
  GetRecordsRequestParams,
  GetRecordsRequestResponse,
  ListRecordsRequestsResponse,
  PreviewStage1RecordsRequestBatchBody,
  PreviewStage1RecordsRequestBatchResponse,
  UpdateRecordsRequestBody,
  UpdateRecordsRequestParams,
  UpdateRecordsRequestResponse,
} from "@workspace/api-zod";
import {
  db,
  publicEntitiesTable,
  recordsRequestsTable,
} from "@workspace/db";
import {
  GmailDraftError,
  gmailDraftOperations,
} from "../lib/gmailDrafts";
import {
  allocateRecordsRequestIdentity,
  createStage1RecordsRequests,
  isStageOneRequestConflict,
  previewStage1RecordsRequests,
  stageOneRequestConflictMessage,
  Stage1BatchValidationError,
} from "../lib/stage-one-records-requests";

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

class GmailDraftEligibilityError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
    this.name = "GmailDraftEligibilityError";
  }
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

export const recordsRequestGmailDraftDependencies = {
  read: findRequest,
};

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
  let created: { id: string };
  try {
    created = await db.transaction(async (tx) => {
      const identity = await allocateRecordsRequestIdentity(tx, state);

      const [request] = await tx
        .insert(recordsRequestsTable)
        .values({
          id: identity.id,
          publicEntityId: parsed.data.publicEntityId,
          state,
          sequenceNumber: identity.sequenceNumber,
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
  } catch (error) {
    if (isStageOneRequestConflict(error)) {
      res.status(409).json({ error: stageOneRequestConflictMessage });
      return;
    }
    throw error;
  }

  const request = await findRequest(created.id);
  res.status(201).json(CreateRecordsRequestResponse.parse(request));
});

router.post(
  "/records-requests/stage-1-batch/preview",
  async (req, res): Promise<void> => {
    const parsed = PreviewStage1RecordsRequestBatchBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    try {
      const preview = await previewStage1RecordsRequests(parsed.data);
      res.json(PreviewStage1RecordsRequestBatchResponse.parse(preview));
    } catch (error) {
      if (error instanceof Stage1BatchValidationError) {
        res.status(400).json({ error: error.message });
        return;
      }
      req.log.error({ err: error }, "Stage 1 records request preview failed");
      res.status(500).json({ error: "The batch preview could not be completed." });
    }
  },
);

router.post(
  "/records-requests/stage-1-batch",
  async (req, res): Promise<void> => {
    const batchInput = PreviewStage1RecordsRequestBatchBody.safeParse(req.body);
    if (!batchInput.success) {
      res.status(400).json({ error: batchInput.error.message });
      return;
    }
    if (
      !req.body ||
      typeof req.body !== "object" ||
      Array.isArray(req.body) ||
      !("confirmed" in req.body) ||
      req.body.confirmed !== true
    ) {
      res.status(400).json({ error: "Valid confirmation is required." });
      return;
    }
    const parsed = CreateStage1RecordsRequestBatchBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    try {
      const result = await createStage1RecordsRequests(parsed.data);
      res
        .status(201)
        .json(CreateStage1RecordsRequestBatchResponse.parse(result));
    } catch (error) {
      if (error instanceof Stage1BatchValidationError) {
        res.status(400).json({ error: error.message });
        return;
      }
      req.log.error({ err: error }, "Stage 1 records request batch failed");
      res.status(500).json({
        error: "The batch could not be completed. No records were changed.",
      });
    }
  },
);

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

  if (
    req.body &&
    typeof req.body === "object" &&
    !Array.isArray(req.body) &&
    Object.prototype.hasOwnProperty.call(req.body, "publicEntityId")
  ) {
    res.status(400).json({
      error: "Public entity cannot be changed after a records request is created",
    });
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

  const changes = {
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

  let updated: { id: string } | undefined;
  try {
    [updated] = await db
      .update(recordsRequestsTable)
      .set(changes)
      .where(eq(recordsRequestsTable.id, params.data.id))
      .returning({ id: recordsRequestsTable.id });
  } catch (error) {
    if (isStageOneRequestConflict(error)) {
      res.status(409).json({ error: stageOneRequestConflictMessage });
      return;
    }
    throw error;
  }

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
    const body = CreateOrUpdateRecordsRequestGmailDraftBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }

    let createdDraftId: string | null = null;
    let existingDraftId: string | null = null;
    let requestId = params.data.id;
    let databasePersistenceState:
      | "not-attempted"
      | "failed"
      | "saved-before-commit"
      | "committed" = "not-attempted";

    try {
      const result = await db.transaction(async (tx) => {
        const [request] = await tx
          .select(requestSelection)
          .from(recordsRequestsTable)
          .innerJoin(
            publicEntitiesTable,
            eq(recordsRequestsTable.publicEntityId, publicEntitiesTable.id),
          )
          .where(eq(recordsRequestsTable.id, params.data.id))
          .for("update", { of: recordsRequestsTable });

        if (!request) {
          throw new GmailDraftEligibilityError(
            "Records request not found",
            404,
          );
        }
        requestId = request.id;
        if (request.stage !== "Stage 1") {
          throw new GmailDraftEligibilityError(
            "Only Stage 1 records requests can have Gmail drafts",
            400,
          );
        }
        if (request.dateSent || request.status === "Sent") {
          throw new GmailDraftEligibilityError(
            "Sent records requests cannot have Gmail drafts created",
            400,
          );
        }
        if (!["Draft", "Ready to send"].includes(request.status)) {
          throw new GmailDraftEligibilityError(
            "The records request must be Draft or Ready to send before creating a draft",
            400,
          );
        }
        if (!isValidRecipientEmail(request.recipientEmail)) {
          throw new GmailDraftEligibilityError(
            "A valid recipient email is required before creating a draft",
            400,
          );
        }

        const draftInput = {
          to: request.recipientEmail,
          subject: `${request.id} — ${request.shortTitle}`,
          body: request.requestText,
        };
        existingDraftId = request.gmailDraftId;
        if (body.data.createOnly && existingDraftId) {
          throw new GmailDraftEligibilityError(
            "A Gmail draft already exists for this records request",
            409,
          );
        }
        const draft = existingDraftId
          ? await gmailDraftOperations.update(existingDraftId, draftInput)
          : await gmailDraftOperations.create(draftInput);
        if (!existingDraftId) createdDraftId = draft.draftId;
        const draftCreatedAt = request.gmailDraftCreatedAt ?? new Date();

        try {
          const [persisted] = await tx
            .update(recordsRequestsTable)
            .set({
              gmailDraftId: draft.draftId,
              gmailThreadId: draft.threadId,
              gmailDraftCreatedAt: draftCreatedAt,
              nextAction: "Review Gmail draft",
            })
            .where(eq(recordsRequestsTable.id, request.id))
            .returning({ id: recordsRequestsTable.id });
          if (!persisted) {
            throw new Error("Records request disappeared while saving Gmail draft");
          }
          databasePersistenceState = "saved-before-commit";
        } catch (error) {
          databasePersistenceState = "failed";
          throw error;
        }

        return {
          action: existingDraftId ? "updated" as const : "created" as const,
          draftId: draft.draftId,
          draftCreatedAt,
        };
      });
      databasePersistenceState = "committed";

      const updatedRequest = await recordsRequestGmailDraftDependencies.read(requestId);
      res.status(201).json(
        CreateOrUpdateRecordsRequestGmailDraftResponse.parse({
          action: result.action,
          draftId: result.draftId,
          createdAt: result.draftCreatedAt,
          request: updatedRequest,
        }),
      );
    } catch (error) {
      if (
        createdDraftId &&
        (databasePersistenceState === "not-attempted" ||
          databasePersistenceState === "failed")
      ) {
        try {
          await gmailDraftOperations.delete(createdDraftId);
        } catch (cleanupError) {
          req.log.error(
            { err: cleanupError, draftId: createdDraftId },
            "Failed to clean up Gmail draft after database error",
          );
        }
      } else if (
        createdDraftId &&
        databasePersistenceState === "saved-before-commit"
      ) {
        req.log.warn(
          {
            draftId: createdDraftId,
            databasePersistenceState,
          },
          "Keeping Gmail draft because database commit outcome is uncertain",
        );
      }
      if (error instanceof GmailDraftEligibilityError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      req.log.error(
        {
          err: error,
          requestId,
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