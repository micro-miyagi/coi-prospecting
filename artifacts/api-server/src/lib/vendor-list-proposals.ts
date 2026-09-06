import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  db,
  deliveriesTable,
  deliverySourceFilesTable,
  publicEntitiesTable,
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
  version: 1;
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
  rows: VendorListRow[];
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
): Promise<ProcessingJob> {
  const context = await sourceContext(sourceFileId, deliveryId);
  if (!context) throw new VendorListError("Source file not found", 404);
  assertCsv(context.originalFilename);
  return enqueueJob({
    jobType: VENDOR_LIST_JOB_TYPE,
    idempotencyKey: `${sourceFileId}:${context.storageGeneration}:${context.sha256}`,
    relatedRecordType: "source_file",
    relatedRecordId: sourceFileId,
    payload: {
      sourceFileId,
      deliveryId,
      expectedGeneration: context.storageGeneration,
      expectedSha256: context.sha256,
    },
  });
}

export function parseVendorListCsv(csv: string): {
  rows: VendorListRow[];
  totalRows: number;
  validRows: number;
  blankRows: number;
  invalidRows: number;
} {
  const parsed = parseCsvRecords(csv);
  if (parsed.errors.length > 0) {
    throw new VendorListError(parsed.errors.join(" "));
  }
  const nonblank = parsed.records.filter((record) => !record.blank);
  if (nonblank.length === 0) {
    throw new VendorListError("The CSV must contain a header row.");
  }
  const header = nonblank[0].values.map((value) => value.trim());
  if (
    header.length !== 2 ||
    !header.includes("vendorName") ||
    !header.includes("vendorNumber")
  ) {
    throw new VendorListError(
      'The CSV must contain exactly the columns "vendorName" and "vendorNumber".',
    );
  }
  const headerRecord = nonblank[0];
  const nameIndex = header.indexOf("vendorName");
  const numberIndex = header.indexOf("vendorNumber");
  let blankRows = 0;
  const rows: VendorListRow[] = [];
  for (const record of parsed.records) {
    if (record === headerRecord) continue;
    if (record.blank) {
      blankRows += 1;
      continue;
    }
    const vendorName = record.values[nameIndex] ?? "";
    const vendorNumber = record.values[numberIndex] ?? "";
    const errors: string[] = [];
    if (record.values.length !== 2) errors.push("Row must contain exactly two columns.");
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
  const report = parseVendorListCsv(bytes.toString("utf8"));
  const proposal: VendorListProposal = {
    version: 1,
    custodian: context.custodian,
    publicEntityId: context.publicEntityId,
    recordsRequestId: context.recordsRequestId,
    requestTitle: context.requestTitle,
    deliveryId: context.deliveryId,
    sourceFileId,
    sourceFileName: context.originalFilename,
    sourceFileSha256: context.sha256,
    sourceFileGeneration: context.storageGeneration,
    ...report,
  };
  const review = await createReviewItem({
    reviewType: VENDOR_LIST_REVIEW_TYPE,
    idempotencyKey: `${sourceFileId}:${context.storageGeneration}:${context.sha256}`,
    processingJobId: job.id,
    relatedRecordType: "records_request",
    relatedRecordId: context.recordsRequestId,
    summary: `Vendor List from ${context.originalFilename}`,
    proposedData: proposal as unknown as Record<string, unknown>,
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
  if (!value || value.version !== 1 || !Array.isArray(value.rows)) {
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