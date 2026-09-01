import { asc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import {
  CreateCoiRecordBody,
  CreateCoiRecordResponse,
  GetCoiRecordParams,
  GetCoiRecordResponse,
  ListReturnedBusinessRecordCoiRecordsParams,
  ListReturnedBusinessRecordCoiRecordsResponse,
  ListCoiRecordsResponse,
  UpdateCoiRecordBody,
  UpdateCoiRecordParams,
  UpdateCoiRecordResponse,
} from "@workspace/api-zod";
import {
  coiRecordsTable,
  db,
  deliverySourceFilesTable,
  returnedBusinessRecordsTable,
} from "@workspace/db";
import {
  findCoiScopeConflict,
  findInvalidatedSourceReferencesAfterCoiScopeChange,
  findInvalidatedSourceReferencesAfterCoiSourceFileChange,
  sourceReferenceConflictMessage,
} from "./policy-source-reference-guards";

const router: IRouter = Router();

type RelationshipError = {
  error: string;
  status: 400 | 404;
};

const coiRecordSelection = {
  id: coiRecordsTable.id,
  returnedBusinessRecordId: coiRecordsTable.returnedBusinessRecordId,
  returnedBusinessRecord: {
    id: returnedBusinessRecordsTable.id,
    businessName: returnedBusinessRecordsTable.businessName,
    publicEntityId: returnedBusinessRecordsTable.publicEntityId,
    recordsRequestId: returnedBusinessRecordsTable.recordsRequestId,
  },
  sourceFileId: coiRecordsTable.sourceFileId,
  sourceFile: {
    id: deliverySourceFilesTable.id,
    deliveryId: deliverySourceFilesTable.deliveryId,
    originalFilename: deliverySourceFilesTable.originalFilename,
    contentType: deliverySourceFilesTable.contentType,
    sizeBytes: deliverySourceFilesTable.sizeBytes,
    sha256: deliverySourceFilesTable.sha256,
    createdAt: deliverySourceFilesTable.createdAt,
  },
  insuredName: coiRecordsTable.insuredName,
  certificateHolder: coiRecordsTable.certificateHolder,
  certificateIssueDate: coiRecordsTable.certificateIssueDate,
  sourceLocation: coiRecordsTable.sourceLocation,
  notes: coiRecordsTable.notes,
  createdAt: coiRecordsTable.createdAt,
  updatedAt: coiRecordsTable.updatedAt,
};

function permanentId(): string {
  return `COI-${randomUUID().toUpperCase()}`;
}

function normalizeOptional(value: string | null | undefined) {
  if (value === undefined || value === null) return value;
  return value.trim() === "" ? null : value;
}

function normalizeRecord<T extends { sourceFile?: unknown }>(record: T) {
  const sourceFile =
    record.sourceFile &&
    typeof record.sourceFile === "object" &&
    "id" in record.sourceFile &&
    record.sourceFile.id
      ? record.sourceFile
      : null;
  return { ...record, sourceFile };
}

async function findCoiRecord(id: string) {
  const [record] = await db
    .select(coiRecordSelection)
    .from(coiRecordsTable)
    .innerJoin(
      returnedBusinessRecordsTable,
      eq(
        coiRecordsTable.returnedBusinessRecordId,
        returnedBusinessRecordsTable.id,
      ),
    )
    .innerJoin(
      deliverySourceFilesTable,
      eq(coiRecordsTable.sourceFileId, deliverySourceFilesTable.id),
    )
    .where(eq(coiRecordsTable.id, id));

  return record ? normalizeRecord(record) : undefined;
}

async function validateRelationships(input: {
  returnedBusinessRecordId: string;
  sourceFileId: string;
}): Promise<RelationshipError | { returnedBusinessRecord: { id: string } }> {
  const [returnedBusinessRecord] = await db
    .select({
      id: returnedBusinessRecordsTable.id,
      deliveryId: returnedBusinessRecordsTable.deliveryId,
      sourceFileId: returnedBusinessRecordsTable.sourceFileId,
    })
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.id, input.returnedBusinessRecordId));

  if (!returnedBusinessRecord) {
    return {
      error: "Returned business record not found",
      status: 404,
    };
  }

  const [sourceFile] = await db
    .select({
      id: deliverySourceFilesTable.id,
      deliveryId: deliverySourceFilesTable.deliveryId,
    })
    .from(deliverySourceFilesTable)
    .where(eq(deliverySourceFilesTable.id, input.sourceFileId));

  if (!sourceFile) {
    return { error: "Source file not found", status: 404 };
  }

  if (
    returnedBusinessRecord.deliveryId &&
    sourceFile.deliveryId !== returnedBusinessRecord.deliveryId
  ) {
    return {
      error: "Source file must belong to the returned business record delivery",
      status: 400,
    };
  }

  if (
    !returnedBusinessRecord.deliveryId &&
    returnedBusinessRecord.sourceFileId &&
    sourceFile.id !== returnedBusinessRecord.sourceFileId
  ) {
    return {
      error: "Source file must match the returned business record source file",
      status: 400,
    };
  }

  if (
    !returnedBusinessRecord.deliveryId &&
    !returnedBusinessRecord.sourceFileId
  ) {
    return {
      error: "Returned business record must have a delivery or source file",
      status: 400,
    };
  }

  return { returnedBusinessRecord: { id: returnedBusinessRecord.id } };
}

function valuesFromInput(input: {
  returnedBusinessRecordId: string;
  sourceFileId: string;
  insuredName: string;
  certificateHolder?: string | null;
  certificateIssueDate?: string | null;
  sourceLocation?: string | null;
  notes?: string | null;
}) {
  return {
    returnedBusinessRecordId: input.returnedBusinessRecordId,
    sourceFileId: input.sourceFileId,
    insuredName: input.insuredName,
    certificateHolder: normalizeOptional(input.certificateHolder) ?? null,
    certificateIssueDate: input.certificateIssueDate ?? null,
    sourceLocation: normalizeOptional(input.sourceLocation) ?? null,
    notes: normalizeOptional(input.notes) ?? null,
  };
}

router.get("/coi-records", async (_req, res): Promise<void> => {
  const records = await db
    .select(coiRecordSelection)
    .from(coiRecordsTable)
    .innerJoin(
      returnedBusinessRecordsTable,
      eq(
        coiRecordsTable.returnedBusinessRecordId,
        returnedBusinessRecordsTable.id,
      ),
    )
    .innerJoin(
      deliverySourceFilesTable,
      eq(coiRecordsTable.sourceFileId, deliverySourceFilesTable.id),
    )
    .orderBy(asc(coiRecordsTable.createdAt), asc(coiRecordsTable.insuredName));

  res.json(ListCoiRecordsResponse.parse(records.map(normalizeRecord)));
});

router.post("/coi-records", async (req, res): Promise<void> => {
  const parsed = CreateCoiRecordBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!parsed.data.insuredName.trim()) {
    res.status(400).json({ error: "Insured name is required" });
    return;
  }

  const relationship = await validateRelationships(parsed.data);
  if ("error" in relationship) {
    res.status(relationship.status).json({ error: relationship.error });
    return;
  }

  const [created] = await db
    .insert(coiRecordsTable)
    .values({
      id: permanentId(),
      ...valuesFromInput(parsed.data),
    })
    .returning({ id: coiRecordsTable.id });

  const record = await findCoiRecord(created.id);
  res.status(201).json(CreateCoiRecordResponse.parse(record));
});

router.get("/coi-records/:id", async (req, res): Promise<void> => {
  const params = GetCoiRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const record = await findCoiRecord(params.data.id);
  if (!record) {
    res.status(404).json({ error: "COI record not found" });
    return;
  }

  res.json(GetCoiRecordResponse.parse(record));
});

router.patch("/coi-records/:id", async (req, res): Promise<void> => {
  const params = UpdateCoiRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = UpdateCoiRecordBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: "At least one field is required" });
    return;
  }

  const [existing] = await db
    .select()
    .from(coiRecordsTable)
    .where(eq(coiRecordsTable.id, params.data.id));
  if (!existing) {
    res.status(404).json({ error: "COI record not found" });
    return;
  }

  const candidate = { ...existing, ...parsed.data };
  if (!candidate.insuredName.trim()) {
    res.status(400).json({ error: "Insured name is required" });
    return;
  }

  const relationship = await validateRelationships(candidate);
  if ("error" in relationship) {
    res.status(relationship.status).json({ error: relationship.error });
    return;
  }

  const relationshipChanged =
    candidate.returnedBusinessRecordId !== existing.returnedBusinessRecordId ||
    candidate.sourceFileId !== existing.sourceFileId;
  const result = await db.transaction(async (tx) => {
    if (relationshipChanged) {
      if (candidate.sourceFileId !== existing.sourceFileId) {
        const conflicts =
          await findInvalidatedSourceReferencesAfterCoiSourceFileChange(
            tx,
            existing.id,
            candidate.sourceFileId,
          );
        if (conflicts.length > 0) {
          return { error: sourceReferenceConflictMessage(conflicts) };
        }
      }

      const scopeConflict = await findCoiScopeConflict(
        tx,
        existing.id,
        candidate.returnedBusinessRecordId,
      );
      if (scopeConflict) {
        const references =
          await findInvalidatedSourceReferencesAfterCoiScopeChange(
            tx,
            existing.id,
          );
        return {
          error:
            references.length > 0
              ? sourceReferenceConflictMessage(references)
              : scopeConflict,
        };
      }
    }

    const [updated] = await tx
      .update(coiRecordsTable)
      .set(valuesFromInput(candidate))
      .where(eq(coiRecordsTable.id, params.data.id))
      .returning({ id: coiRecordsTable.id });
    return { updated };
  });
  if ("error" in result) {
    res.status(409).json({ error: result.error });
    return;
  }

  const record = await findCoiRecord(result.updated.id);
  res.json(UpdateCoiRecordResponse.parse(record));
});

router.get(
  "/returned-business-records/:returnedBusinessRecordId/coi-records",
  async (req, res): Promise<void> => {
    const params = ListReturnedBusinessRecordCoiRecordsParams.safeParse(
      req.params,
    );
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [returnedBusinessRecord] = await db
      .select({ id: returnedBusinessRecordsTable.id })
      .from(returnedBusinessRecordsTable)
      .where(
        eq(
          returnedBusinessRecordsTable.id,
          params.data.returnedBusinessRecordId,
        ),
      );
    if (!returnedBusinessRecord) {
      res.status(404).json({ error: "Returned business record not found" });
      return;
    }

    const records = await db
      .select(coiRecordSelection)
      .from(coiRecordsTable)
      .innerJoin(
        returnedBusinessRecordsTable,
        eq(
          coiRecordsTable.returnedBusinessRecordId,
          returnedBusinessRecordsTable.id,
        ),
      )
      .innerJoin(
        deliverySourceFilesTable,
        eq(coiRecordsTable.sourceFileId, deliverySourceFilesTable.id),
      )
      .where(
        eq(
          coiRecordsTable.returnedBusinessRecordId,
          params.data.returnedBusinessRecordId,
        ),
      )
      .orderBy(
        asc(coiRecordsTable.createdAt),
        asc(coiRecordsTable.insuredName),
      );

    res.json(
      ListReturnedBusinessRecordCoiRecordsResponse.parse(
        records.map(normalizeRecord),
      ),
    );
  },
);

export default router;
