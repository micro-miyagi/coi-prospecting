import { asc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import {
  CreateReturnedBusinessRecordBody,
  CreateReturnedBusinessRecordResponse,
  GetReturnedBusinessRecordParams,
  GetReturnedBusinessRecordResponse,
  ListRecordsRequestReturnedBusinessRecordsParams,
  ListRecordsRequestReturnedBusinessRecordsResponse,
  ListReturnedBusinessRecordsResponse,
  UpdateReturnedBusinessRecordBody,
  UpdateReturnedBusinessRecordParams,
  UpdateReturnedBusinessRecordResponse,
} from "@workspace/api-zod";
import {
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  publicEntitiesTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
} from "@workspace/db";
import {
  findInvalidatedCoiIdsAfterReturnedBusinessRecordEvidenceChange,
  returnedBusinessRecordEvidenceConflictDetails,
} from "./returned-business-record-guards";

const router: IRouter = Router();
type RelationshipError = {
  error: string;
  status: 400 | 404;
};

const returnedBusinessRecordSelection = {
  id: returnedBusinessRecordsTable.id,
  businessName: returnedBusinessRecordsTable.businessName,
  vendorNumber: returnedBusinessRecordsTable.vendorNumber,
  contractOrOrderNumber: returnedBusinessRecordsTable.contractOrOrderNumber,
  relevantDate: returnedBusinessRecordsTable.relevantDate,
  workDescription: returnedBusinessRecordsTable.workDescription,
  responsibleDepartment: returnedBusinessRecordsTable.responsibleDepartment,
  sourceLocation: returnedBusinessRecordsTable.sourceLocation,
  notes: returnedBusinessRecordsTable.notes,
  excludedAt: returnedBusinessRecordsTable.excludedAt,
  publicEntityId: returnedBusinessRecordsTable.publicEntityId,
  publicEntity: {
    id: publicEntitiesTable.id,
    officialName: publicEntitiesTable.officialName,
    city: publicEntitiesTable.city,
    state: publicEntitiesTable.state,
  },
  recordsRequestId: returnedBusinessRecordsTable.recordsRequestId,
  recordsRequest: {
    id: recordsRequestsTable.id,
    shortTitle: recordsRequestsTable.shortTitle,
    state: recordsRequestsTable.state,
  },
  deliveryId: returnedBusinessRecordsTable.deliveryId,
  delivery: {
    id: deliveriesTable.id,
    recordsRequestId: deliveriesTable.recordsRequestId,
    dateReceived: deliveriesTable.dateReceived,
    deliveryType: deliveriesTable.deliveryType,
    deliveryMethod: deliveriesTable.deliveryMethod,
    shortSummary: deliveriesTable.shortSummary,
  },
  sourceFileId: returnedBusinessRecordsTable.sourceFileId,
  companyId: returnedBusinessRecordsTable.companyId,
  sourceFile: {
    id: deliverySourceFilesTable.id,
    deliveryId: deliverySourceFilesTable.deliveryId,
    originalFilename: deliverySourceFilesTable.originalFilename,
    contentType: deliverySourceFilesTable.contentType,
    sizeBytes: deliverySourceFilesTable.sizeBytes,
    sha256: deliverySourceFilesTable.sha256,
    createdAt: deliverySourceFilesTable.createdAt,
  },
  createdAt: returnedBusinessRecordsTable.createdAt,
  updatedAt: returnedBusinessRecordsTable.updatedAt,
};

function permanentId(): string {
  return `RBR-${randomUUID().toUpperCase()}`;
}

function normalizeOptional(value: string | null | undefined) {
  if (value === undefined || value === null) return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function normalizeRecord<T extends { delivery?: unknown; sourceFile?: unknown }>(
  record: T,
) {
  const delivery =
    record.delivery &&
    typeof record.delivery === "object" &&
    "id" in record.delivery &&
    record.delivery.id
      ? record.delivery
      : null;
  const sourceFile =
    record.sourceFile &&
    typeof record.sourceFile === "object" &&
    "id" in record.sourceFile &&
    record.sourceFile.id
      ? record.sourceFile
      : null;
  return { ...record, delivery, sourceFile };
}

async function findReturnedBusinessRecord(id: string) {
  const [record] = await db
    .select(returnedBusinessRecordSelection)
    .from(returnedBusinessRecordsTable)
    .innerJoin(
      publicEntitiesTable,
      eq(returnedBusinessRecordsTable.publicEntityId, publicEntitiesTable.id),
    )
    .innerJoin(
      recordsRequestsTable,
      eq(returnedBusinessRecordsTable.recordsRequestId, recordsRequestsTable.id),
    )
    .leftJoin(
      deliveriesTable,
      eq(returnedBusinessRecordsTable.deliveryId, deliveriesTable.id),
    )
    .leftJoin(
      deliverySourceFilesTable,
      eq(returnedBusinessRecordsTable.sourceFileId, deliverySourceFilesTable.id),
    )
    .where(eq(returnedBusinessRecordsTable.id, id));

  return record ? normalizeRecord(record) : undefined;
}

type QueryExecutor = Pick<typeof db, "select">;

async function validateRelationships(
  input: {
  publicEntityId: string;
  recordsRequestId: string;
  deliveryId?: string | null;
  sourceFileId?: string | null;
  },
  executor: QueryExecutor = db,
): Promise<
  | RelationshipError
  | { request: { id: string; publicEntityId: string } }
> {
  const [request] = await executor
    .select({
      id: recordsRequestsTable.id,
      publicEntityId: recordsRequestsTable.publicEntityId,
    })
    .from(recordsRequestsTable)
    .where(eq(recordsRequestsTable.id, input.recordsRequestId));

  if (!request) {
    return { error: "Records request not found" as const, status: 404 as const };
  }
  if (request.publicEntityId !== input.publicEntityId) {
    return {
      error: "Public entity must match the records request" as const,
      status: 400 as const,
    };
  }

  if (!input.deliveryId && input.sourceFileId) {
    return {
      error: "A source file requires a related delivery" as const,
      status: 400 as const,
    };
  }

  if (input.deliveryId) {
    const [delivery] = await executor
      .select({
        id: deliveriesTable.id,
        recordsRequestId: deliveriesTable.recordsRequestId,
      })
      .from(deliveriesTable)
      .where(eq(deliveriesTable.id, input.deliveryId));
    if (!delivery) {
      return { error: "Delivery not found" as const, status: 404 as const };
    }
    if (delivery.recordsRequestId !== input.recordsRequestId) {
      return {
        error: "Delivery must belong to the records request" as const,
        status: 400 as const,
      };
    }
  }

  if (input.sourceFileId) {
    const [sourceFile] = await executor
      .select({
        id: deliverySourceFilesTable.id,
        deliveryId: deliverySourceFilesTable.deliveryId,
      })
      .from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, input.sourceFileId));
    if (!sourceFile) {
      return { error: "Source file not found" as const, status: 404 as const };
    }
    if (sourceFile.deliveryId !== input.deliveryId) {
      return {
        error: "Source file must belong to the selected delivery" as const,
        status: 400 as const,
      };
    }
  }

  return { request };
}

function valuesFromInput(input: {
  publicEntityId: string;
  recordsRequestId: string;
  deliveryId?: string | null;
  sourceFileId?: string | null;
  businessName: string;
  vendorNumber?: string | null;
  contractOrOrderNumber?: string | null;
  relevantDate?: string | null;
  workDescription?: string | null;
  responsibleDepartment?: string | null;
  sourceLocation?: string | null;
  notes?: string | null;
}) {
  return {
    publicEntityId: input.publicEntityId,
    recordsRequestId: input.recordsRequestId,
    deliveryId: input.deliveryId ?? null,
    sourceFileId: input.sourceFileId ?? null,
    businessName: input.businessName,
    vendorNumber: normalizeOptional(input.vendorNumber) ?? null,
    contractOrOrderNumber: normalizeOptional(input.contractOrOrderNumber) ?? null,
    relevantDate: input.relevantDate ?? null,
    workDescription: normalizeOptional(input.workDescription) ?? null,
    responsibleDepartment: normalizeOptional(input.responsibleDepartment) ?? null,
    sourceLocation: normalizeOptional(input.sourceLocation) ?? null,
    notes: normalizeOptional(input.notes) ?? null,
  };
}

router.get("/returned-business-records", async (_req, res): Promise<void> => {
  const records = await db
    .select(returnedBusinessRecordSelection)
    .from(returnedBusinessRecordsTable)
    .innerJoin(
      publicEntitiesTable,
      eq(returnedBusinessRecordsTable.publicEntityId, publicEntitiesTable.id),
    )
    .innerJoin(
      recordsRequestsTable,
      eq(returnedBusinessRecordsTable.recordsRequestId, recordsRequestsTable.id),
    )
    .leftJoin(
      deliveriesTable,
      eq(returnedBusinessRecordsTable.deliveryId, deliveriesTable.id),
    )
    .leftJoin(
      deliverySourceFilesTable,
      eq(returnedBusinessRecordsTable.sourceFileId, deliverySourceFilesTable.id),
    )
    .orderBy(asc(returnedBusinessRecordsTable.createdAt), asc(returnedBusinessRecordsTable.businessName));

  res.json(ListReturnedBusinessRecordsResponse.parse(records.map(normalizeRecord)));
});

router.post("/returned-business-records", async (req, res): Promise<void> => {
  const parsed = CreateReturnedBusinessRecordBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!parsed.data.businessName.trim()) {
    res.status(400).json({ error: "Business name is required" });
    return;
  }

  const relationship = await validateRelationships(parsed.data);
  if ("error" in relationship) {
    res.status(relationship.status).json({ error: relationship.error });
    return;
  }

  const [created] = await db
    .insert(returnedBusinessRecordsTable)
    .values({
      id: permanentId(),
      ...valuesFromInput(parsed.data),
    })
    .returning({ id: returnedBusinessRecordsTable.id });

  const record = await findReturnedBusinessRecord(created.id);
  res.status(201).json(CreateReturnedBusinessRecordResponse.parse(record));
});

router.get("/returned-business-records/:id", async (req, res): Promise<void> => {
  const params = GetReturnedBusinessRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const record = await findReturnedBusinessRecord(params.data.id);
  if (!record) {
    res.status(404).json({ error: "Returned business record not found" });
    return;
  }

  res.json(GetReturnedBusinessRecordResponse.parse(record));
});

router.patch("/returned-business-records/:id", async (req, res): Promise<void> => {
  const params = UpdateReturnedBusinessRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = UpdateReturnedBusinessRecordBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: "At least one field is required" });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.id, params.data.id));
    if (!existing) return { kind: "not-found" as const };

    const candidate = { ...existing, ...parsed.data };
    if (!candidate.businessName.trim()) {
      return {
        kind: "error" as const,
        status: 400 as const,
        error: "Business name is required",
      };
    }
    const relationship = await validateRelationships(candidate, tx);
    if ("error" in relationship) {
      return {
        kind: "error" as const,
        status: relationship.status,
        error: relationship.error,
      };
    }

    const evidenceChanged =
      candidate.deliveryId !== existing.deliveryId ||
      candidate.sourceFileId !== existing.sourceFileId;
    if (evidenceChanged) {
      const invalidatedCoiIds =
        await findInvalidatedCoiIdsAfterReturnedBusinessRecordEvidenceChange(
          tx,
          existing.id,
          candidate.deliveryId,
          candidate.sourceFileId,
        );
      if (invalidatedCoiIds.length > 0) {
        return {
          kind: "error" as const,
          status: 409 as const,
          error: returnedBusinessRecordEvidenceConflictDetails(
            invalidatedCoiIds,
          ),
        };
      }
    }

    const [updated] = await tx
      .update(returnedBusinessRecordsTable)
      .set({
        ...valuesFromInput(candidate),
        excludedAt:
          parsed.data.excludedAt === undefined
            ? existing.excludedAt
            : parsed.data.excludedAt === null
              ? null
              : new Date(parsed.data.excludedAt),
      })
      .where(eq(returnedBusinessRecordsTable.id, params.data.id))
      .returning({ id: returnedBusinessRecordsTable.id });
    return { kind: "updated" as const, id: updated.id };
  });
  if (result.kind === "not-found") {
    res.status(404).json({ error: "Returned business record not found" });
    return;
  }
  if (result.kind === "error") {
    res.status(result.status).json({ error: result.error });
    return;
  }

  const record = await findReturnedBusinessRecord(result.id);
  res.json(UpdateReturnedBusinessRecordResponse.parse(record));
});

router.get(
  "/records-requests/:requestId/returned-business-records",
  async (req, res): Promise<void> => {
    const params = ListRecordsRequestReturnedBusinessRecordsParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [request] = await db
      .select({ id: recordsRequestsTable.id })
      .from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, params.data.requestId));
    if (!request) {
      res.status(404).json({ error: "Records request not found" });
      return;
    }

    const records = await db
      .select(returnedBusinessRecordSelection)
      .from(returnedBusinessRecordsTable)
      .innerJoin(
        publicEntitiesTable,
        eq(returnedBusinessRecordsTable.publicEntityId, publicEntitiesTable.id),
      )
      .innerJoin(
        recordsRequestsTable,
        eq(returnedBusinessRecordsTable.recordsRequestId, recordsRequestsTable.id),
      )
      .leftJoin(
        deliveriesTable,
        eq(returnedBusinessRecordsTable.deliveryId, deliveriesTable.id),
      )
      .leftJoin(
        deliverySourceFilesTable,
        eq(returnedBusinessRecordsTable.sourceFileId, deliverySourceFilesTable.id),
      )
      .where(eq(returnedBusinessRecordsTable.recordsRequestId, params.data.requestId))
      .orderBy(
        asc(returnedBusinessRecordsTable.createdAt),
        asc(returnedBusinessRecordsTable.businessName),
      );

    res.json(
      ListRecordsRequestReturnedBusinessRecordsResponse.parse(
        records.map(normalizeRecord),
      ),
    );
  },
);

export default router;