import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  publicEntitiesTable,
  processingJobsTable,
  recordsRequestsTable,
  returnedBusinessRecordsTable,
  reviewItemsTable,
  type ProcessingJob,
} from "@workspace/db";
import { enqueueJob } from "../jobs/queue";
import { createReviewItem } from "./review-items";
import { parseCsvRecords } from "./csv";
import { readVerifiedSourceFile } from "./source-files";

export const VENDOR_LIST_JOB_TYPE = "stage-one-vendor-list";
export const VENDOR_LIST_REVIEW_TYPE = "stage-one-vendor-list";

export class VendorListError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = "VendorListError";
  }
}

export interface VendorListRow {
  rowNumber: number;
  vendorName: string;
  vendorNumber: string;
  valid: boolean;
  errors: string[];
}

export interface VendorListProposal {
  version: 1 | 2;
  custodian: string;
  publicEntityId: string;
  recordsRequestId: string;
  requestTitle: string;
  deliveryId: string;
  sourceFileId: string;
  sourceFileName: string;
  sourceFileSha256: string;
  sourceFileGeneration: string;
  totalRows: number;
  validRows: number;
  blankRows: number;
  invalidRows: number;
  vendorNameColumn?: VendorListHeader;
  vendorNumberColumn?: VendorListHeader;
  rows: VendorListRow[];
}

export interface VendorListHeader {
  index: number;
  name: string;
}

export interface VendorListColumnSelection {
  vendorNameColumn: number;
  vendorNumberColumn: number;
}

type SelectExecutor = Pick<typeof db, "select">;

async function sourceContext(
  sourceFileId: string,
  deliveryId?: string,
  executor: SelectExecutor = db,
) {
  const [context] = await executor
    .select({
      sourceFileId: deliverySourceFilesTable.id,
      deliveryId: deliverySourceFilesTable.deliveryId,
      originalFilename: deliverySourceFilesTable.originalFilename,
      contentType: deliverySourceFilesTable.contentType,
      sha256: deliverySourceFilesTable.sha256,
      storageGeneration: deliverySourceFilesTable.storageGeneration,
      recordsRequestId: deliveriesTable.recordsRequestId,
      requestTitle: recordsRequestsTable.shortTitle,
      publicEntityId: recordsRequestsTable.publicEntityId,
      custodian: publicEntitiesTable.officialName,
    })
    .from(deliverySourceFilesTable)
    .innerJoin(
      deliveriesTable,
      eq(deliverySourceFilesTable.deliveryId, deliveriesTable.id),
    )
    .innerJoin(
      recordsRequestsTable,
      eq(deliveriesTable.recordsRequestId, recordsRequestsTable.id),
    )
    .innerJoin(
      publicEntitiesTable,
      eq(recordsRequestsTable.publicEntityId, publicEntitiesTable.id),
    )
    .where(
      and(
        eq(deliverySourceFilesTable.id, sourceFileId),
        deliveryId
          ? eq(deliverySourceFilesTable.deliveryId, deliveryId)
          : undefined,
      ),
    );
  return context;
}

function assertCsv(filename: string) {
  if (!filename.toLowerCase().endsWith(".csv")) {
    throw new VendorListError("Only CSV Source Files can prepare Vendor Lists.");
  }
}

export async function enqueueVendorListPreparation(
  deliveryId: string,
  sourceFileId: string,
  selection?: VendorListColumnSelection,
  readSourceFile = readVerifiedSourceFile,
): Promise<ProcessingJob> {
  const verified = await readSourceFile(sourceFileId);
  if (!verified || verified.sourceFile.deliveryId !== deliveryId) {
    throw new VendorListError("Source file not found", 404);
  }
  assertCsv(verified.sourceFile.originalFilename);
  const csv = verified.bytes.toString("utf8");
  const inspection = inspectVendorListCsv(csv);
  if (!selection) parseVendorListCsv(csv);
  const selected = validateColumnSelection(
    inspection.headers,
    selection ?? {
      vendorNameColumn: inspection.preselectedVendorNameColumn,
      vendorNumberColumn: inspection.preselectedVendorNumberColumn,
    },
  );

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from ${deliverySourceFilesTable} where ${deliverySourceFilesTable.id} = ${sourceFileId} for update`,
    );
    const context = await sourceContext(sourceFileId, deliveryId, tx);
    if (!context) throw new VendorListError("Source file not found", 404);
    if (
      context.sha256 !== verified.sourceFile.sha256 ||
      context.storageGeneration !== verified.sourceFile.storageGeneration
    ) {
      throw new VendorListError("Source File changed before queueing.", 409);
    }
    const idempotencyKey = proposalIdempotencyKey(
      sourceFileId,
      context.storageGeneration,
      context.sha256,
      selected,
    );
    const mappingMatches = (item: Awaited<ReturnType<typeof vendorListHistory>>[number]) => {
      if (item.idempotencyKey === idempotencyKey) return true;
      const payloadNameColumn = item.job.payload.vendorNameColumn;
      const payloadNumberColumn = item.job.payload.vendorNumberColumn;
      return (
        payloadNameColumn === undefined &&
        payloadNumberColumn === undefined &&
        selected.vendorNameColumn.index ===
          inspection.preselectedVendorNameColumn &&
        selected.vendorNumberColumn.index ===
          inspection.preselectedVendorNumberColumn
      );
    };
    const existing = await vendorListHistory(sourceFileId, tx);
    if (existing.some((item) => item.reviewStatus === "Resolved")) {
      throw new VendorListError(
        "This Source File already has an approved Vendor List.",
        409,
      );
    }
    const open = existing.find((item) => item.reviewStatus === "Open");
    if (open) {
      if (mappingMatches(open)) return open.job;
      throw new VendorListError(
        "This Source File already has an open Vendor List review.",
        409,
      );
    }
    if (
      existing.some(
        (item) =>
          item.reviewStatus === "Rejected" && mappingMatches(item),
      )
    ) {
      throw new VendorListError(
        "That column mapping was rejected. Select different columns and try again.",
        409,
      );
    }
    const active = existing.find(
      (item) =>
        item.reviewStatus === null &&
        (item.job.status === "Pending" || item.job.status === "Running"),
    );
    if (active) {
      if (mappingMatches(active)) return active.job;
      throw new VendorListError(
        "This Source File already has an active Vendor List job.",
        409,
      );
    }
    return enqueueJob(
      {
        jobType: VENDOR_LIST_JOB_TYPE,
        idempotencyKey,
        relatedRecordType: "source_file",
        relatedRecordId: sourceFileId,
        payload: {
          sourceFileId,
          deliveryId,
          expectedGeneration: context.storageGeneration,
          expectedSha256: context.sha256,
          vendorNameColumn: selected.vendorNameColumn.index,
          vendorNumberColumn: selected.vendorNumberColumn.index,
        },
      },
      tx,
    );
  });
}

function parsedHeader(csv: string) {
  const parsed = parseCsvRecords(csv);
  if (parsed.errors.length > 0) {
    throw new VendorListError(parsed.errors.join(" "));
  }
  const headerRecord = parsed.records.find((record) => !record.blank);
  if (!headerRecord) {
    throw new VendorListError("The CSV must contain a header row.");
  }
  if (headerRecord.values.length < 2) {
    throw new VendorListError("The CSV must contain at least two columns.");
  }
  const headers = headerRecord.values.map((name, index) => ({ index, name }));
  return { parsed, headerRecord, headers };
}

export function inspectVendorListCsv(csv: string) {
  const { headers } = parsedHeader(csv);
  const trimmed = headers.map((header) => header.name.trim());
  return {
    headers,
    preselectedVendorNameColumn: trimmed.indexOf("vendorName"),
    preselectedVendorNumberColumn: trimmed.indexOf("vendorNumber"),
  };
}

function validateColumnSelection(
  headers: VendorListHeader[],
  selection: VendorListColumnSelection,
) {
  const indexes = [selection.vendorNameColumn, selection.vendorNumberColumn];
  if (
    !indexes.every(
      (index) =>
        Number.isInteger(index) && index >= 0 && index < headers.length,
    )
  ) {
    throw new VendorListError("Selected Vendor List columns are invalid.");
  }
  if (selection.vendorNameColumn === selection.vendorNumberColumn) {
    throw new VendorListError(
      "Vendor name and vendor number must use different columns.",
    );
  }
  return {
    vendorNameColumn: headers[selection.vendorNameColumn],
    vendorNumberColumn: headers[selection.vendorNumberColumn],
  };
}

export function parseVendorListCsv(
  csv: string,
  selection?: VendorListColumnSelection,
): {
  rows: VendorListRow[];
  totalRows: number;
  validRows: number;
  blankRows: number;
  invalidRows: number;
} {
  const { parsed, headerRecord, headers } = parsedHeader(csv);
  const trimmedHeaders = headers.map((header) => header.name.trim());
  const effectiveSelection = selection ?? {
    vendorNameColumn: trimmedHeaders.indexOf("vendorName"),
    vendorNumberColumn: trimmedHeaders.indexOf("vendorNumber"),
  };
  if (
    !selection &&
    (headers.length !== 2 ||
      effectiveSelection.vendorNameColumn < 0 ||
      effectiveSelection.vendorNumberColumn < 0)
  ) {
    throw new VendorListError(
      'The CSV must contain exactly the columns "vendorName" and "vendorNumber".',
    );
  }
  const selected = validateColumnSelection(headers, effectiveSelection);
  let blankRows = 0;
  const rows: VendorListRow[] = [];
  for (const record of parsed.records) {
    if (record === headerRecord) continue;
    if (record.blank) {
      blankRows += 1;
      continue;
    }
    const vendorName = record.values[selected.vendorNameColumn.index] ?? "";
    const vendorNumber = record.values[selected.vendorNumberColumn.index] ?? "";
    const errors: string[] = [];
    if (!vendorName.trim()) errors.push("Vendor name is required.");
    if (!vendorNumber.trim()) errors.push("Vendor number is required.");
    rows.push({
      rowNumber: record.rowNumber,
      vendorName,
      vendorNumber,
      valid: errors.length === 0,
      errors,
    });
  }
  const validRows = rows.filter((row) => row.valid).length;
  const invalidRows = rows.length - validRows;
  return {
    rows,
    totalRows: rows.length + blankRows,
    validRows,
    blankRows,
    invalidRows,
  };
}

function proposalIdempotencyKey(
  sourceFileId: string,
  generation: string,
  sha256: string,
  selection: {
    vendorNameColumn: VendorListHeader;
    vendorNumberColumn: VendorListHeader;
  },
) {
  return `${sourceFileId}:${generation}:${sha256}:${selection.vendorNameColumn.index}:${selection.vendorNumberColumn.index}`;
}

type VendorListHistoryExecutor = Pick<typeof db, "select">;

async function vendorListHistory(
  sourceFileId: string,
  executor: VendorListHistoryExecutor = db,
) {
  const rows = await executor
    .select({
      job: processingJobsTable,
      idempotencyKey: processingJobsTable.idempotencyKey,
      reviewStatus: reviewItemsTable.status,
      reviewId: reviewItemsTable.id,
    })
    .from(processingJobsTable)
    .leftJoin(
      reviewItemsTable,
      and(
        eq(reviewItemsTable.processingJobId, processingJobsTable.id),
        eq(reviewItemsTable.reviewType, VENDOR_LIST_REVIEW_TYPE),
      ),
    )
    .where(
      and(
        eq(processingJobsTable.jobType, VENDOR_LIST_JOB_TYPE),
        eq(processingJobsTable.relatedRecordId, sourceFileId),
      ),
    );
  return rows;
}

export async function getVendorListHeaders(
  deliveryId: string,
  sourceFileId: string,
) {
  const verified = await readVerifiedSourceFile(sourceFileId);
  if (!verified || verified.sourceFile.deliveryId !== deliveryId) {
    throw new VendorListError("Source file not found", 404);
  }
  assertCsv(verified.sourceFile.originalFilename);
  const inspected = inspectVendorListCsv(verified.bytes.toString("utf8"));
  return {
    sourceFileId,
    sourceFileName: verified.sourceFile.originalFilename,
    headers: inspected.headers,
    preselectedVendorNameColumn:
      inspected.preselectedVendorNameColumn >= 0
        ? inspected.preselectedVendorNameColumn
        : null,
    preselectedVendorNumberColumn:
      inspected.preselectedVendorNumberColumn >= 0
        ? inspected.preselectedVendorNumberColumn
        : null,
  };
}

function stringPayload(payload: Record<string, unknown>, key: string) {
  const value = payload[key];
  if (typeof value !== "string" || !value) {
    throw new VendorListError(`Vendor List job is missing ${key}.`);
  }
  return value;
}

export async function processVendorListJob(
  job: ProcessingJob,
  readSourceFile = readVerifiedSourceFile,
) {
  const sourceFileId = stringPayload(job.payload, "sourceFileId");
  const expectedGeneration = stringPayload(job.payload, "expectedGeneration");
  const expectedSha256 = stringPayload(job.payload, "expectedSha256");
  const rawNameColumn = job.payload.vendorNameColumn;
  const rawNumberColumn = job.payload.vendorNumberColumn;
  const verified = await readSourceFile(sourceFileId);
  if (!verified) throw new VendorListError("Source file not found", 404);
  const { sourceFile, bytes } = verified;
  if (
    sourceFile.storageGeneration !== expectedGeneration ||
    sourceFile.sha256 !== expectedSha256
  ) {
    throw new VendorListError("Source File metadata changed before processing.", 409);
  }
  assertCsv(sourceFile.originalFilename);
  const context = await sourceContext(sourceFileId, sourceFile.deliveryId);
  if (!context) throw new VendorListError("Source File evidence chain not found.", 404);
  const csv = bytes.toString("utf8");
  const inspection = inspectVendorListCsv(csv);
  let selection: VendorListColumnSelection;
  let report: ReturnType<typeof parseVendorListCsv>;
  if (rawNameColumn === undefined && rawNumberColumn === undefined) {
    report = parseVendorListCsv(csv);
    selection = {
      vendorNameColumn: inspection.preselectedVendorNameColumn,
      vendorNumberColumn: inspection.preselectedVendorNumberColumn,
    };
  } else {
    if (
      typeof rawNameColumn !== "number" ||
      typeof rawNumberColumn !== "number"
    ) {
      throw new VendorListError("Vendor List job is missing its column mapping.");
    }
    selection = {
      vendorNameColumn: rawNameColumn,
      vendorNumberColumn: rawNumberColumn,
    };
    report = parseVendorListCsv(csv, selection);
  }
  const selected = validateColumnSelection(inspection.headers, selection);
  const proposal: VendorListProposal = {
    version: 2,
    custodian: context.custodian,
    publicEntityId: context.publicEntityId,
    recordsRequestId: context.recordsRequestId,
    requestTitle: context.requestTitle,
    deliveryId: context.deliveryId,
    sourceFileId,
    sourceFileName: context.originalFilename,
    sourceFileSha256: context.sha256,
    sourceFileGeneration: context.storageGeneration,
    vendorNameColumn: selected.vendorNameColumn,
    vendorNumberColumn: selected.vendorNumberColumn,
    ...report,
  };
  const review = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from ${deliverySourceFilesTable} where ${deliverySourceFilesTable.id} = ${sourceFileId} for update`,
    );
    const history = await vendorListHistory(sourceFileId, tx);
    const approved = history.find((item) => item.reviewStatus === "Resolved");
    if (approved) {
      throw new VendorListError(
        "This Source File already has an approved Vendor List.",
        409,
      );
    }
    const open = history.find((item) => item.reviewStatus === "Open");
    if (open?.reviewId) {
      if (open.idempotencyKey !== job.idempotencyKey) {
        throw new VendorListError(
          "This Source File already has an open Vendor List review.",
          409,
        );
      }
      const [existingReview] = await tx
        .select()
        .from(reviewItemsTable)
        .where(eq(reviewItemsTable.id, open.reviewId));
      if (existingReview) return existingReview;
    }
    return createReviewItem(
      {
        reviewType: VENDOR_LIST_REVIEW_TYPE,
        idempotencyKey: job.idempotencyKey,
        processingJobId: job.id,
        relatedRecordType: "records_request",
        relatedRecordId: context.recordsRequestId,
        summary: `Vendor List from ${context.originalFilename}`,
        proposedData: proposal as unknown as Record<string, unknown>,
      },
      tx,
    );
  });
  return {
    reviewItemId: review.id,
    totalRows: proposal.totalRows,
    validRows: proposal.validRows,
    blankRows: proposal.blankRows,
    invalidRows: proposal.invalidRows,
  };
}

function parseProposal(value: Record<string, unknown> | null): VendorListProposal {
  if (
    !value ||
    (value.version !== 1 && value.version !== 2) ||
    !Array.isArray(value.rows)
  ) {
    throw new VendorListError("Vendor List proposal data is invalid.", 409);
  }
  const requiredStrings = [
    "custodian",
    "publicEntityId",
    "recordsRequestId",
    "requestTitle",
    "deliveryId",
    "sourceFileId",
    "sourceFileName",
    "sourceFileSha256",
    "sourceFileGeneration",
  ] as const;
  for (const key of requiredStrings) {
    if (typeof value[key] !== "string" || !value[key]) {
      throw new VendorListError("Vendor List proposal data is invalid.", 409);
    }
  }
  const rows = value.rows.map((candidate) => {
    if (
      !candidate ||
      typeof candidate !== "object" ||
      typeof candidate.rowNumber !== "number" ||
      typeof candidate.vendorName !== "string" ||
      typeof candidate.vendorNumber !== "string" ||
      typeof candidate.valid !== "boolean" ||
      !Array.isArray(candidate.errors) ||
      !candidate.errors.every((error: unknown) => typeof error === "string") ||
      !Number.isInteger(candidate.rowNumber) ||
      candidate.rowNumber < 2
    ) {
      throw new VendorListError("Vendor List proposal rows are invalid.", 409);
    }
    if (
      candidate.valid &&
      (!candidate.vendorName.trim() || !candidate.vendorNumber.trim())
    ) {
      throw new VendorListError("Vendor List proposal rows are invalid.", 409);
    }
    return candidate as unknown as VendorListRow;
  });
  if (value.version === 2) {
    const mappedColumns = (
      ["vendorNameColumn", "vendorNumberColumn"] as const
    ).map((key) => {
      const column = value[key];
      if (
        !column ||
        typeof column !== "object" ||
        !("index" in column) ||
        !("name" in column) ||
        !Number.isInteger(column.index) ||
        typeof column.index !== "number" ||
        column.index < 0 ||
        typeof column.name !== "string"
      ) {
        throw new VendorListError("Vendor List column mapping is invalid.", 409);
      }
      return column as VendorListHeader;
    });
    if (mappedColumns[0].index === mappedColumns[1].index) {
      throw new VendorListError("Vendor List column mapping is invalid.", 409);
    }
  }
  const validRows = rows.filter((row) => row.valid).length;
  const invalidRows = rows.length - validRows;
  if (
    typeof value.blankRows !== "number" ||
    !Number.isInteger(value.blankRows) ||
    value.blankRows < 0 ||
    value.validRows !== validRows ||
    value.invalidRows !== invalidRows ||
    value.totalRows !== rows.length + value.blankRows
  ) {
    throw new VendorListError("Vendor List proposal counts are invalid.", 409);
  }
  return { ...(value as unknown as VendorListProposal), rows };
}

export async function approveVendorList(reviewItemId: string, notes?: string | null) {
  return db.transaction(async (tx) => {
    const [review] = await tx
      .select()
      .from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, reviewItemId))
      .for("update");
    if (!review) throw new VendorListError("Review item not found", 404);
    if (review.reviewType !== VENDOR_LIST_REVIEW_TYPE || review.status !== "Open") {
      throw new VendorListError("Vendor List review is not open.", 409);
    }
    const proposal = parseProposal(review.proposedData);
    const invalidRows = proposal.rows.filter((row) => !row.valid);
    if (invalidRows.length > 0 || proposal.invalidRows > 0) {
      throw new VendorListError(
        "Vendor List contains invalid rows and cannot be approved.",
        409,
      );
    }
    if (proposal.validRows === 0) {
      throw new VendorListError(
        "Vendor List has no valid rows and cannot be approved.",
        409,
      );
    }
    const context = await sourceContext(
      proposal.sourceFileId,
      proposal.deliveryId,
      tx,
    );
    if (
      !context ||
      context.recordsRequestId !== proposal.recordsRequestId ||
      context.publicEntityId !== proposal.publicEntityId
    ) {
      throw new VendorListError("Vendor List evidence relationships changed.", 409);
    }
    if (
      context.sha256 !== proposal.sourceFileSha256 ||
      context.storageGeneration !== proposal.sourceFileGeneration
    ) {
      throw new VendorListError("Vendor List Source File changed.", 409);
    }
    const ids = proposal.rows.map(() => `RBR-${randomUUID().toUpperCase()}`);
    if (proposal.rows.length > 0) {
      await tx.insert(returnedBusinessRecordsTable).values(
        proposal.rows.map((row, index) => ({
          id: ids[index],
          publicEntityId: proposal.publicEntityId,
          recordsRequestId: proposal.recordsRequestId,
          deliveryId: proposal.deliveryId,
          sourceFileId: proposal.sourceFileId,
          businessName: row.vendorName,
          vendorNumber: row.vendorNumber,
          sourceLocation: `CSV row ${row.rowNumber}`,
        })),
      );
    }
    const now = new Date();
    const [resolved] = await tx
      .update(reviewItemsTable)
      .set({
        status: "Resolved",
        resolvedAt: now,
        updatedAt: now,
        resolutionNotes: JSON.stringify({
          decision: "approved",
          returnedBusinessRecordIds: ids,
          notes: notes?.trim() || null,
        }),
      })
      .where(eq(reviewItemsTable.id, review.id))
      .returning();
    return resolved;
  });
}

export async function rejectVendorList(reviewItemId: string, notes?: string | null) {
  return db.transaction(async (tx) => {
    const [review] = await tx
      .select()
      .from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, reviewItemId))
      .for("update");
    if (!review) throw new VendorListError("Review item not found", 404);
    if (review.reviewType !== VENDOR_LIST_REVIEW_TYPE || review.status !== "Open") {
      throw new VendorListError("Vendor List review is not open.", 409);
    }
    const now = new Date();
    const [rejected] = await tx
      .update(reviewItemsTable)
      .set({
        status: "Rejected",
        resolvedAt: now,
        updatedAt: now,
        resolutionNotes: JSON.stringify({
          decision: "rejected",
          returnedBusinessRecordIds: [],
          notes: notes?.trim() || null,
        }),
      })
      .where(eq(reviewItemsTable.id, review.id))
      .returning();
    return rejected;
  });
}