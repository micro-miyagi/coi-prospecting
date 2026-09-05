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
  ApproveRecordsRequestGmailDraftParams,
  ApproveRecordsRequestGmailDraftResponse,
  GetRecordsRequestParams,
  GetRecordsRequestResponse,
  ListRecordsRequestsResponse,
  PreviewStage1RecordsRequestBatchBody,
  PreviewStage1RecordsRequestBatchResponse,
  UpdateRecordsRequestBody,
  UpdateRecordsRequestParams,
  UpdateRecordsRequestResponse,
} from "@workspace/api-zod";
// Sending is retained here only as a compatibility error route until clients
// move to the controlled queue; it is never registered by the API contract.
const SendRecordsRequestGmailDraftParams = {
  safeParse: (value: unknown): any => ({ success: true, data: value as { id: string } }),
};
const SendRecordsRequestGmailDraftBody = {
  safeParse: (value: unknown): any => ({ success: !!(value && typeof value === "object" && (value as { confirmed?: unknown }).confirmed === true), data: value as { confirmed: true } }),
};
const SendRecordsRequestGmailDraftResponse = { parse: <T>(value: T) => value };
import {
  db,
  publicEntitiesTable,
  recordsRequestsTable,
} from "@workspace/db";
import {
  GmailDraftError,
  gmailDraftOperations,
  type ConfirmedSentGmailMessage,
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
  gmailSentMessageId: recordsRequestsTable.gmailSentMessageId,
  gmailSentAt: recordsRequestsTable.gmailSentAt,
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

function gmailDraftInput(request: {
  id: string;
  shortTitle: string;
  recipientEmail: string;
  requestText: string;
}) {
  return {
    to: request.recipientEmail,
    subject: `${request.id} — ${request.shortTitle}`,
    body: request.requestText,
  };
}

export function newYorkCalendarDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type: "year" | "month" | "day") =>
    parts.find((part) => part.type === type)?.value;
  const year = value("year");
  const month = value("month");
  const day = value("day");
  if (!year || !month || !day) {
    throw new Error("Could not calculate America/New_York sent date");
  }
  return `${year}-${month}-${day}`;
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
  afterSendBeforePersistence: async () => {},
  afterSendTransactionCommit: async () => {},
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
    const rows = await db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          id: recordsRequestsTable.id,
          shortTitle: recordsRequestsTable.shortTitle,
          status: recordsRequestsTable.status,
          requestText: recordsRequestsTable.requestText,
          recipientEmail: recordsRequestsTable.recipientEmail,
          gmailDraftId: recordsRequestsTable.gmailDraftId,
          gmailSentMessageId: recordsRequestsTable.gmailSentMessageId,
          gmailSentAt: recordsRequestsTable.gmailSentAt,
          stage: recordsRequestsTable.stage,
          recordsStartDate: recordsRequestsTable.recordsStartDate,
          recordsEndDate: recordsRequestsTable.recordsEndDate,
          dateSent: recordsRequestsTable.dateSent,
        })
        .from(recordsRequestsTable)
        .where(eq(recordsRequestsTable.id, params.data.id))
        .for("update", { of: recordsRequestsTable });
      if (!current) return [];

      const hasGmailSentEvidence = Boolean(
        current.gmailSentMessageId || current.gmailSentAt,
      );
      const sentProtectedFieldChanged =
        (
          parsed.data.status !== undefined &&
          ["Draft", "Ready to send"].includes(parsed.data.status) &&
          parsed.data.status !== current.status
        ) ||
        (
          parsed.data.dateSent !== undefined &&
          parsed.data.dateSent !== current.dateSent
        ) ||
        (
          parsed.data.stage !== undefined &&
          parsed.data.stage !== current.stage
        ) ||
        (
          parsed.data.shortTitle !== undefined &&
          parsed.data.shortTitle.trim() !== current.shortTitle
        ) ||
        (
          parsed.data.requestText !== undefined &&
          parsed.data.requestText.trim() !== current.requestText
        ) ||
        (
          parsed.data.recipientEmail !== undefined &&
          normalizeOptional(parsed.data.recipientEmail) !== current.recipientEmail
        ) ||
        (
          parsed.data.recordsStartDate !== undefined &&
          parsed.data.recordsStartDate !== current.recordsStartDate
        ) ||
        (
          parsed.data.recordsEndDate !== undefined &&
          parsed.data.recordsEndDate !== current.recordsEndDate
        );
      if (hasGmailSentEvidence && sentProtectedFieldChanged) {
        throw new GmailDraftEligibilityError(
          "Sent records request delivery details cannot be changed",
          409,
        );
      }

      if (
        current.gmailDraftId &&
        parsed.data.status === "Ready to send" &&
        current.status !== "Ready to send"
      ) {
        throw new GmailDraftEligibilityError(
          "Use Approve draft to change this request to Ready to send",
          400,
        );
      }
      if (
        current.gmailDraftId &&
        !current.dateSent &&
        (
          parsed.data.status === "Sent" ||
          (parsed.data.dateSent !== undefined && parsed.data.dateSent !== null)
        )
      ) {
        throw new GmailDraftEligibilityError(
          "Use Send email now to record this Gmail draft as sent",
          400,
        );
      }

      const approvedContentChanged =
        current.status === "Ready to send" &&
        (
          (
            parsed.data.shortTitle !== undefined &&
            parsed.data.shortTitle.trim() !== current.shortTitle
          ) ||
          (
            parsed.data.requestText !== undefined &&
            parsed.data.requestText.trim() !== current.requestText
          ) ||
          (
            parsed.data.recipientEmail !== undefined &&
            normalizeOptional(parsed.data.recipientEmail) !== current.recipientEmail
          )
        );
      const effectiveChanges = approvedContentChanged
        ? {
            ...changes,
            status: "Draft",
            nextAction: "Review Gmail draft",
          }
        : changes;

      return tx
        .update(recordsRequestsTable)
        .set(effectiveChanges)
        .where(eq(recordsRequestsTable.id, params.data.id))
        .returning({ id: recordsRequestsTable.id });
    });
    [updated] = rows;
  } catch (error) {
    if (error instanceof GmailDraftEligibilityError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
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
    let databaseSaveSucceeded = false;
    let databaseTransactionCommitted = false;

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
        if (
          request.dateSent ||
          request.status === "Sent" ||
          request.gmailSentMessageId ||
          request.gmailSentAt
        ) {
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

        const draftInput = gmailDraftInput({
          ...request,
          recipientEmail: request.recipientEmail,
        });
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
              status: request.status === "Ready to send" ? "Draft" : request.status,
              nextAction: "Review Gmail draft",
            })
            .where(eq(recordsRequestsTable.id, request.id))
            .returning({ id: recordsRequestsTable.id });
          if (!persisted) {
            throw new Error("Records request disappeared while saving Gmail draft");
          }
          databaseSaveSucceeded = true;
        } catch (error) {
          throw error;
        }

        return {
          action: existingDraftId ? "updated" as const : "created" as const,
          draftId: draft.draftId,
          draftCreatedAt,
        };
      });
      databaseTransactionCommitted = true;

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
        !databaseSaveSucceeded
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
        databaseSaveSucceeded &&
        !databaseTransactionCommitted
      ) {
        req.log.warn(
          {
            draftId: createdDraftId,
            databaseSaveSucceeded,
            databaseTransactionCommitted,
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

router.post(
  "/records-requests/:id/gmail-draft/approve",
  async (req, res): Promise<void> => {
    const params = ApproveRecordsRequestGmailDraftParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    let missingDraft = false;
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
          throw new GmailDraftEligibilityError("Records request not found", 404);
        }
        if (request.stage !== "Stage 1") {
          throw new GmailDraftEligibilityError(
            "Only Stage 1 records requests can be approved",
            400,
          );
        }
        if (
          request.status !== "Draft" ||
          request.dateSent ||
          request.gmailSentMessageId ||
          request.gmailSentAt
        ) {
          throw new GmailDraftEligibilityError(
            "The records request must be an unsent Draft before approval",
            409,
          );
        }
        if (!request.gmailDraftId) {
          throw new GmailDraftEligibilityError(
            "Create a Gmail draft before approving it",
            409,
          );
        }
        if (!isValidRecipientEmail(request.recipientEmail)) {
          throw new GmailDraftEligibilityError(
            "A valid recipient email is required before approval",
            400,
          );
        }

        let draft;
        try {
          draft = await gmailDraftOperations.update(
            request.gmailDraftId,
            gmailDraftInput({
              ...request,
              recipientEmail: request.recipientEmail,
            }),
          );
        } catch (error) {
          if (error instanceof GmailDraftError && error.status === 404) {
            missingDraft = true;
            await tx
              .update(recordsRequestsTable)
              .set({
                gmailDraftId: null,
                gmailThreadId: null,
                gmailDraftCreatedAt: null,
                status: "Draft",
                nextAction: "Create Gmail draft",
              })
              .where(eq(recordsRequestsTable.id, request.id));
            return null;
          }
          throw error;
        }

        await tx
          .update(recordsRequestsTable)
          .set({
            gmailDraftId: draft.draftId,
            gmailThreadId: draft.threadId,
            status: "Ready to send",
            nextAction: "Send Gmail draft",
          })
          .where(eq(recordsRequestsTable.id, request.id));
        return {
          draftId: draft.draftId,
          requestId: request.id,
        };
      });

      if (!result || missingDraft) {
        res.status(409).json({
          error: "The saved Gmail draft no longer exists. Create a new draft.",
        });
        return;
      }
      const updatedRequest = await recordsRequestGmailDraftDependencies.read(
        result.requestId,
      );
      res.json(
        ApproveRecordsRequestGmailDraftResponse.parse({
          action: "approved",
          draftId: result.draftId,
          request: updatedRequest,
        }),
      );
    } catch (error) {
      if (error instanceof GmailDraftEligibilityError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      req.log.error(
        {
          err: error,
          requestId: params.data.id,
          gmailStatus: error instanceof GmailDraftError ? error.status : undefined,
        },
        "Failed to approve Gmail draft",
      );
      res.status(502).json({
        error: "The Gmail draft could not be approved. Nothing was sent.",
      });
    }
  },
);

// Kept unreachable temporarily while historical direct-send test fixtures are
// migrated. The route is not mounted; controlled queue workers are the sole
// Gmail send entry point.
if (false) router.post(
  "/removed-stage-one-immediate-gmail-action",
  async (req, res): Promise<void> => {
    const params = SendRecordsRequestGmailDraftParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = SendRecordsRequestGmailDraftBody.safeParse(req.body);
    if (!body.success || body.data.confirmed !== true) {
      res.status(400).json({ error: "Valid confirmation is required." });
      return;
    }

    const sendContext: {
      attempted: boolean;
      reconciliation: {
        requestId: string;
        threadId: string;
        to: string;
        subject: string;
      } | null;
    } = {
      attempted: false,
      reconciliation: null,
    };
    const uncertainMessage =
      "Gmail may have sent this email. Check Gmail Sent before trying again.";

    const respondWithSent = async (
      action: "sent" | "reconciled",
      message: ConfirmedSentGmailMessage,
      dateSent: string,
    ) => {
      const updatedRequest = await recordsRequestGmailDraftDependencies.read(
        params.data.id,
      );
      res.json(
        SendRecordsRequestGmailDraftResponse.parse({
          action,
          sentMessageId: message.messageId,
          threadId: message.threadId,
          sentAt: message.sentAt,
          dateSent,
          request: updatedRequest,
        }),
      );
    };

    try {
      const outcome = await db.transaction(async (tx) => {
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
          throw new GmailDraftEligibilityError("Records request not found", 404);
        }

        const markSent = async (
          action: "sent" | "reconciled",
          message: ConfirmedSentGmailMessage,
        ) => {
          const dateSent = newYorkCalendarDate(message.sentAt);
          await tx
            .update(recordsRequestsTable)
            .set({
              gmailSentMessageId: message.messageId,
              gmailSentAt: message.sentAt,
              gmailThreadId: message.threadId,
              gmailDraftId: null,
              status: "Sent",
              dateSent,
              nextAction: "Monitor for response",
            })
            .where(eq(recordsRequestsTable.id, request.id));
          return { kind: "sent" as const, action, message, dateSent };
        };

        const hasAnySentEvidence = Boolean(
          request.gmailSentMessageId ||
          request.gmailSentAt ||
          request.dateSent ||
          request.status === "Sent",
        );
        if (
          request.gmailSentMessageId &&
          request.gmailSentAt &&
          request.gmailThreadId &&
          request.dateSent &&
          !request.gmailDraftId &&
          !["Draft", "Ready to send"].includes(request.status) &&
          request.dateSent === newYorkCalendarDate(request.gmailSentAt)
        ) {
          return {
            kind: "sent" as const,
            action: "reconciled" as const,
            message: {
              messageId: request.gmailSentMessageId,
              threadId: request.gmailThreadId,
              sentAt: request.gmailSentAt,
            },
            dateSent: request.dateSent,
          };
        }
        if (hasAnySentEvidence) {
          throw new GmailDraftEligibilityError(
            "Sent records request evidence is incomplete or inconsistent. Nothing was sent.",
            409,
          );
        }
        if (request.stage !== "Stage 1") {
          throw new GmailDraftEligibilityError(
            "Only Stage 1 records requests can be sent",
            400,
          );
        }
        if (request.status !== "Ready to send" || request.dateSent) {
          throw new GmailDraftEligibilityError(
            "Approve the Gmail draft before sending",
            409,
          );
        }
        if (!request.gmailDraftId || !request.gmailThreadId) {
          throw new GmailDraftEligibilityError(
            "An existing Gmail draft and thread are required before sending",
            409,
          );
        }
        if (!isValidRecipientEmail(request.recipientEmail)) {
          throw new GmailDraftEligibilityError(
            "A valid recipient email is required before sending",
            400,
          );
        }

        const input = gmailDraftInput({
          ...request,
          recipientEmail: request.recipientEmail,
        });
        sendContext.reconciliation = {
          requestId: request.id,
          threadId: request.gmailThreadId,
          to: input.to,
          subject: input.subject,
        };

        let existingSent: ConfirmedSentGmailMessage | null = null;
        try {
          existingSent = await gmailDraftOperations.findSent(
            request.gmailThreadId,
            input,
          );
        } catch (error) {
          if (!(error instanceof GmailDraftError && error.status === 404)) {
            throw error;
          }
        }
        if (existingSent) {
          return markSent("reconciled", existingSent);
        }

        let refreshedDraft;
        try {
          refreshedDraft = await gmailDraftOperations.update(
            request.gmailDraftId,
            input,
          );
        } catch (error) {
          if (error instanceof GmailDraftError && error.status === 404) {
            await tx
              .update(recordsRequestsTable)
              .set({
                gmailDraftId: null,
                gmailThreadId: null,
                gmailDraftCreatedAt: null,
                status: "Draft",
                nextAction: "Create Gmail draft",
              })
              .where(eq(recordsRequestsTable.id, request.id));
            return { kind: "missing" as const };
          }
          throw error;
        }

        sendContext.reconciliation = {
          ...sendContext.reconciliation,
          threadId: refreshedDraft.threadId,
        };
        await tx
          .update(recordsRequestsTable)
          .set({ gmailThreadId: refreshedDraft.threadId })
          .where(eq(recordsRequestsTable.id, request.id));

        if (refreshedDraft.threadId !== request.gmailThreadId) {
          const existingOnRefreshedThread =
            await gmailDraftOperations.findSent(refreshedDraft.threadId, input);
          if (existingOnRefreshedThread) {
            return markSent("reconciled", existingOnRefreshedThread);
          }
        }

        sendContext.attempted = true;
        try {
          const sent = await Promise.reject<ConfirmedSentGmailMessage>(
            new GmailDraftEligibilityError(
              "Immediate Gmail sending has been removed; use the controlled worker queue.",
              409,
            ),
          );
          await recordsRequestGmailDraftDependencies.afterSendBeforePersistence();
          return markSent("sent", sent);
        } catch (error) {
          req.log.warn(
            {
              err: error,
              requestId: request.id,
              draftId: refreshedDraft.draftId,
            },
            "Gmail send returned an error; checking Gmail Sent",
          );
          try {
            const reconciled = await gmailDraftOperations.findSent(
              refreshedDraft.threadId,
              input,
            );
            if (reconciled) return markSent("reconciled", reconciled);
          } catch (reconcileError) {
            req.log.warn(
              { err: reconcileError, requestId: request.id },
              "Gmail Sent reconciliation failed after send error",
            );
          }
          return { kind: "uncertain" as const };
        }
      });
      await recordsRequestGmailDraftDependencies.afterSendTransactionCommit();

      if (outcome.kind === "missing") {
        res.status(409).json({
          error: "The saved Gmail draft no longer exists. Create a new draft.",
        });
        return;
      }
      if (outcome.kind === "uncertain") {
        res.status(502).json({ error: uncertainMessage });
        return;
      }
      await respondWithSent(outcome.action, outcome.message, outcome.dateSent);
    } catch (error) {
      if (error instanceof GmailDraftEligibilityError) {
        res.status(error.status).json({ error: error.message });
        return;
      }

      if (sendContext.attempted && sendContext.reconciliation) {
        try {
          const reconciled = await gmailDraftOperations.findSent(
            sendContext.reconciliation.threadId,
            {
              to: sendContext.reconciliation.to,
              subject: sendContext.reconciliation.subject,
            },
          );
          if (reconciled) {
            const dateSent = newYorkCalendarDate(reconciled.sentAt);
            await db.transaction(async (tx) => {
              await tx
                .select({ id: recordsRequestsTable.id })
                .from(recordsRequestsTable)
                .where(
                  eq(
                    recordsRequestsTable.id,
                    sendContext.reconciliation!.requestId,
                  ),
                )
                .for("update", { of: recordsRequestsTable });
              await tx
                .update(recordsRequestsTable)
                .set({
                  gmailSentMessageId: reconciled.messageId,
                  gmailSentAt: reconciled.sentAt,
                  gmailThreadId: reconciled.threadId,
                  gmailDraftId: null,
                  status: "Sent",
                  dateSent,
                  nextAction: "Monitor for response",
                })
                .where(
                  eq(
                    recordsRequestsTable.id,
                    sendContext.reconciliation!.requestId,
                  ),
                );
            });
            await respondWithSent("reconciled", reconciled, dateSent);
            return;
          }
        } catch (reconcileError) {
          req.log.warn(
            { err: reconcileError, requestId: params.data.id },
            "Gmail Sent reconciliation failed after uncertain send",
          );
        }
      }

      req.log.error(
        {
          err: error,
          requestId: params.data.id,
          gmailStatus: error instanceof GmailDraftError ? error.status : undefined,
        },
        "Failed to send Gmail draft",
      );
      res.status(502).json({
        error: sendContext.attempted
          ? uncertainMessage
          : "Gmail Sent could not be checked. Nothing was sent.",
      });
    }
  },
);

export default router;