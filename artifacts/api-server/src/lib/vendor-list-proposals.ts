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
import * as XLSX from "xlsx";
import { enqueueStageTwoCreation } from "./stage-two-records-requests";
import { lockExistingRequestLifecycle } from "./request-lifecycle-lock";
import { enqueueBusinessResolutionForRecords } from "./business-resolution";

export const VENDOR_LIST_JOB_TYPE = "stage-one-vendor-list";
export const VENDOR_LIST_REVIEW_TYPE = "stage-one-vendor-list";
export const vendorListProcessingDependencies = {
  readSourceFile: readVerifiedSourceFile,
};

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
  vendorNumberColumn?: number;
}

type SelectExecutor = Pick<typeof db, "select">;
type JobExecutor = Pick<typeof db, "insert" | "select">;

const AUTOMATIC_EXTENSIONS = new Set(["csv", "tsv", "xls", "xlsx"]);
const MAX_AUTOMATIC_SPREADSHEET_BYTES = 25 * 1024 * 1024;
// Legacy BIFF parsing has fewer structural limits than XLSX; keep its input
// small before handing bytes to the parser.
const MAX_LEGACY_XLS_BYTES = 5 * 1024 * 1024;
const MAX_XLSX_ZIP_ENTRIES = 2_000;
const MAX_XLSX_ENTRY_BYTES = 50 * 1024 * 1024;
const MAX_XLSX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const MAX_WORKBOOK_SHEETS = 20;
const MAX_WORKSHEET_ROWS = 100_000;
const MAX_WORKSHEET_COLUMNS = 256;
const MAX_WORKBOOK_CELLS = 1_000_000;
const MAX_CELL_TEXT_LENGTH = 10_000;
const NAME_HEADER_ALIASES = new Set([
  "vendorname",
  "suppliername",
  "payeename",
  "businessname",
  "legalname",
]);
const NUMBER_HEADER_ALIASES = new Set([
  "vendornumber",
  "vendorno",
  "vendorid",
  "suppliernumber",
  "supplierno",
  "supplierid",
  "payeenumber",
  "payeeno",
  "payeeid",
]);

function extension(filename: string) {
  const dot = filename.lastIndexOf(".");
  return dot < 0 ? "" : filename.slice(dot + 1).toLowerCase();
}

function normalizedHeader(value: string) {
  return value.trim().toLowerCase().replaceAll("#", "number")
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Enqueues the generation committed by Gmail intake. This deliberately does no
 * object I/O so it can share the source-file commit transaction.
 */
export function enqueueAutomaticVendorListProcessing(
  source: {
    id: string;
    deliveryId: string;
    storageGeneration: string;
    sha256: string;
    recordsRequestId?: string;
  },
  executor: JobExecutor = db,
) {
  const enqueue = async () => {
    const recordsRequestId = source.recordsRequestId ?? (await executor
      .select({ recordsRequestId: deliveriesTable.recordsRequestId })
      .from(deliveriesTable)
      .where(eq(deliveriesTable.id, source.deliveryId))
      .limit(1))[0]?.recordsRequestId;
    if (!recordsRequestId) {
      throw new VendorListError("Records request not found for automatic processing.", 404);
    }
    return enqueueJob({
    jobType: VENDOR_LIST_JOB_TYPE,
    // Content dedupe is intentionally request-scoped. Source evidence remains
    // separate, while retries and concurrent Gmail commits converge here.
    idempotencyKey: `automatic:${recordsRequestId}:${source.sha256}`,
    relatedRecordType: "source_file",
    relatedRecordId: source.id,
    payload: {
      automatic: true,
      recordsRequestId,
      sourceFileId: source.id,
      deliveryId: source.deliveryId,
      expectedGeneration: source.storageGeneration,
      expectedSha256: source.sha256,
    },
    }, executor);
  };
  return enqueue();
}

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
      vendorNumberColumn: inspection.preselectedVendorNumberColumn >= 0
        ? inspection.preselectedVendorNumberColumn
        : undefined,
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
    const alreadyImported = await tx
      .select({ id: returnedBusinessRecordsTable.id })
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.sourceFileId, sourceFileId))
      .limit(1);
    if (alreadyImported.length) {
      throw new VendorListError(
        "This Source File already has an approved Vendor List.",
        409,
      );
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
        selected.vendorNumberColumn?.index ===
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
          vendorNumberColumn: selected.vendorNumberColumn?.index,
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
  if (headerRecord.values.length < 1) {
    throw new VendorListError("The CSV must contain a header row.");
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
    // Keep the public inspection sentinel stable. Selection converts -1 to
    // undefined, but generated API clients still model this response as a number.
    preselectedVendorNumberColumn: trimmed.indexOf("vendorNumber"),
  };
}

function validateColumnSelection(
  headers: VendorListHeader[],
  selection: VendorListColumnSelection,
) {
  const indexes = [selection.vendorNameColumn, selection.vendorNumberColumn]
    .filter((index): index is number => index !== undefined);
  if (
    !indexes.every(
      (index) =>
        Number.isInteger(index) && index >= 0 && index < headers.length,
    )
  ) {
    throw new VendorListError("Selected Vendor List columns are invalid.");
  }
  if (selection.vendorNumberColumn !== undefined && selection.vendorNameColumn === selection.vendorNumberColumn) {
    throw new VendorListError(
      "Vendor name and vendor number must use different columns.",
    );
  }
  return {
    vendorNameColumn: headers[selection.vendorNameColumn],
    vendorNumberColumn: selection.vendorNumberColumn === undefined
      ? undefined
      : headers[selection.vendorNumberColumn],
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
    vendorNumberColumn: (() => {
      const index = trimmedHeaders.indexOf("vendorNumber");
      return index >= 0 ? index : undefined;
    })(),
  };
  if (
    !selection &&
    (headers.length > 2 || effectiveSelection.vendorNameColumn < 0)
  ) {
    throw new VendorListError(
      'The CSV must contain only "vendorName" and optional "vendorNumber" columns.',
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
    const vendorNumber = selected.vendorNumberColumn
      ? record.values[selected.vendorNumberColumn.index] ?? ""
      : "";
    const errors: string[] = [];
    if (!vendorName.trim()) errors.push("Vendor name is required.");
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

interface AutomaticSheet {
  name: string;
  rows: Array<{ rowNumber: number; values: string[]; blank: boolean }>;
}

interface AutomaticInspection {
  sheet: AutomaticSheet;
  header: AutomaticSheet["rows"][number];
  nameColumn: VendorListHeader;
  numberColumn: VendorListHeader;
  report: ReturnType<typeof parseAutomaticRows>;
}

class AutomaticReviewRequired extends Error {
  constructor(
    readonly reason: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function resourceLimit(message: string, details: Record<string, unknown> = {}) {
  return new AutomaticReviewRequired("resource-limit", message, details);
}

function assertSourceSize(bytes: Buffer) {
  if (bytes.byteLength > MAX_AUTOMATIC_SPREADSHEET_BYTES) {
    throw resourceLimit(
      `Spreadsheet exceeds the ${MAX_AUTOMATIC_SPREADSHEET_BYTES / 1024 / 1024} MiB automatic-processing limit.`,
      { sizeBytes: bytes.byteLength, maxSizeBytes: MAX_AUTOMATIC_SPREADSHEET_BYTES },
    );
  }
}

function assertLegacyXlsSize(bytes: Buffer) {
  if (bytes.byteLength > MAX_LEGACY_XLS_BYTES) {
    throw resourceLimit(
      `Legacy XLS exceeds the ${MAX_LEGACY_XLS_BYTES / 1024 / 1024} MiB automatic-processing limit.`,
      {
        sizeBytes: bytes.byteLength,
        maxSizeBytes: MAX_LEGACY_XLS_BYTES,
        format: "xls",
      },
    );
  }
}

/** Reads only ZIP central-directory metadata; no entry is inflated here. */
function assertSafeXlsxZip(bytes: Buffer) {
  const searchStart = Math.max(0, bytes.length - 65_557);
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= searchStart; offset -= 1) {
    if (bytes.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0 || eocd + 22 > bytes.length) {
    throw new Error("The XLSX ZIP central directory is missing.");
  }
  const entries = bytes.readUInt16LE(eocd + 10);
  const centralSize = bytes.readUInt32LE(eocd + 12);
  const centralOffset = bytes.readUInt32LE(eocd + 16);
  if (
    entries === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    throw resourceLimit("ZIP64 XLSX files require manual review.");
  }
  if (entries > MAX_XLSX_ZIP_ENTRIES) {
    throw resourceLimit("XLSX contains too many ZIP entries.", {
      entries,
      maxEntries: MAX_XLSX_ZIP_ENTRIES,
    });
  }
  if (
    centralOffset > bytes.length ||
    centralSize > bytes.length - centralOffset ||
    centralOffset + centralSize > eocd
  ) {
    throw new Error("The XLSX ZIP central directory is invalid.");
  }
  let offset = centralOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < entries; index += 1) {
    if (offset + 46 > bytes.length || bytes.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("The XLSX ZIP entry metadata is invalid.");
    }
    const flags = bytes.readUInt16LE(offset + 8);
    const compressedBytes = bytes.readUInt32LE(offset + 20);
    const uncompressedBytes = bytes.readUInt32LE(offset + 24);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    if (flags & 0x1) throw new Error("Encrypted XLSX entries are unreadable.");
    if (
      compressedBytes === 0xffffffff ||
      uncompressedBytes === 0xffffffff
    ) {
      throw resourceLimit("ZIP64 XLSX entries require manual review.");
    }
    if (uncompressedBytes > MAX_XLSX_ENTRY_BYTES) {
      throw resourceLimit("An XLSX ZIP entry is too large.", {
        entry: index + 1,
        uncompressedBytes,
        maxEntryBytes: MAX_XLSX_ENTRY_BYTES,
      });
    }
    totalUncompressed += uncompressedBytes;
    if (totalUncompressed > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw resourceLimit("XLSX expands beyond the automatic-processing limit.", {
        totalUncompressedBytes: totalUncompressed,
        maxUncompressedBytes: MAX_XLSX_UNCOMPRESSED_BYTES,
      });
    }
    const next = offset + 46 + nameLength + extraLength + commentLength;
    if (next > centralOffset + centralSize || next <= offset) {
      throw new Error("The XLSX ZIP entry lengths are invalid.");
    }
    offset = next;
  }
}

function delimitedSheet(bytes: Buffer, delimiter: "," | "\t", name: string) {
  const text = bytes.toString("utf8");
  if (
    text.includes("\uFFFD") ||
    text.includes("\0") ||
    /[\u0001-\u0008\u000B\u000C\u000E-\u001F]/.test(text)
  ) {
    throw new Error("The text file is not valid UTF-8.");
  }
  if (delimiter === ",") {
    const parsed = parseCsvRecords(text);
    if (parsed.errors.length) throw new Error(parsed.errors.join(" "));
    return assertBoundedDelimitedSheet({ name, rows: parsed.records });
  }
  const parsed = parseCsvRecords(text, "\t");
  if (parsed.errors.length) throw new Error(parsed.errors.join(" "));
  return assertBoundedDelimitedSheet({ name, rows: parsed.records });
}

function assertBoundedDelimitedSheet(sheet: AutomaticSheet) {
  if (sheet.rows.length > MAX_WORKSHEET_ROWS) {
    throw resourceLimit(`${sheet.name} file has too many rows.`, {
      rows: sheet.rows.length,
      maxRows: MAX_WORKSHEET_ROWS,
    });
  }
  let cells = 0;
  for (const row of sheet.rows) {
    if (row.values.length > MAX_WORKSHEET_COLUMNS) {
      throw resourceLimit(`${sheet.name} file has too many columns.`, {
        row: row.rowNumber,
        columns: row.values.length,
        maxColumns: MAX_WORKSHEET_COLUMNS,
      });
    }
    cells += row.values.length;
    if (cells > MAX_WORKBOOK_CELLS) {
      throw resourceLimit(`${sheet.name} file has too many cells.`, {
        cells,
        maxCells: MAX_WORKBOOK_CELLS,
      });
    }
    const oversized = row.values.findIndex(
      (value) => value.length > MAX_CELL_TEXT_LENGTH,
    );
    if (oversized >= 0) {
      throw resourceLimit(`${sheet.name} file contains oversized cell text.`, {
        row: row.rowNumber,
        column: oversized + 1,
        maxCellTextLength: MAX_CELL_TEXT_LENGTH,
      });
    }
  }
  return sheet;
}

function workbookSheet(sheet: XLSX.WorkSheet, name: string): AutomaticSheet {
  const reference = sheet["!ref"];
  if (reference) {
    let range: XLSX.Range;
    try {
      range = XLSX.utils.decode_range(reference);
    } catch {
      throw new Error(`Worksheet "${name}" has an invalid range.`);
    }
    const rowCount = range.e.r - range.s.r + 1;
    const columnCount = range.e.c - range.s.c + 1;
    if (rowCount > MAX_WORKSHEET_ROWS) {
      throw resourceLimit(`Worksheet "${name}" has too many rows.`, {
        worksheetName: name,
        rows: rowCount,
        maxRows: MAX_WORKSHEET_ROWS,
      });
    }
    if (columnCount > MAX_WORKSHEET_COLUMNS) {
      throw resourceLimit(`Worksheet "${name}" has too many columns.`, {
        worksheetName: name,
        columns: columnCount,
        maxColumns: MAX_WORKSHEET_COLUMNS,
      });
    }
  }
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: "",
    blankrows: true,
  });
  return {
    name,
    rows: matrix.map((values, index) => {
      const text = values.map((value) => value == null ? "" : String(value));
      return {
        rowNumber: index + 1,
        values: text,
        blank: text.every((value) => value.trim() === ""),
      };
    }),
  };
}

function automaticSheets(filename: string, bytes: Buffer): AutomaticSheet[] {
  const ext = extension(filename);
  assertSourceSize(bytes);
  if (ext === "csv") return [delimitedSheet(bytes, ",", "CSV")];
  if (ext === "tsv") return [delimitedSheet(bytes, "\t", "TSV")];
  if (ext !== "xls" && ext !== "xlsx") {
    throw new AutomaticReviewRequired(
      "unsupported-file-type",
      `Unsupported vendor-list file type .${ext || "(none)"}.`,
      { extension: ext || null },
    );
  }
  if (ext === "xls") assertLegacyXlsSize(bytes);
  const hasXlsSignature =
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    );
  const hasZipSignature =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    [0x03, 0x05, 0x07].includes(bytes[2]!) &&
    [0x04, 0x06, 0x08].includes(bytes[3]!);
  if ((ext === "xls" && !hasXlsSignature) || (ext === "xlsx" && !hasZipSignature)) {
    throw new Error(`The .${ext} file signature is invalid.`);
  }
  if (ext === "xlsx") assertSafeXlsxZip(bytes);
  const workbook = XLSX.read(bytes, {
    type: "buffer",
    raw: false,
    cellText: true,
    cellDates: false,
    sheetRows: MAX_WORKSHEET_ROWS + 1,
  });
  if (workbook.SheetNames.length > MAX_WORKBOOK_SHEETS) {
    throw resourceLimit("Workbook contains too many worksheets.", {
      sheets: workbook.SheetNames.length,
      maxSheets: MAX_WORKBOOK_SHEETS,
    });
  }
  let cells = 0;
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name]!;
    for (const [address, cell] of Object.entries(sheet)) {
      if (address.startsWith("!")) continue;
      cells += 1;
      if (cells > MAX_WORKBOOK_CELLS) {
        throw resourceLimit("Workbook contains too many populated cells.", {
          cells,
          maxCells: MAX_WORKBOOK_CELLS,
        });
      }
      const text = cell?.w ?? cell?.v;
      if (text != null && String(text).length > MAX_CELL_TEXT_LENGTH) {
        throw resourceLimit(`Worksheet "${name}" contains oversized cell text.`, {
          worksheetName: name,
          cell: address,
          maxCellTextLength: MAX_CELL_TEXT_LENGTH,
        });
      }
    }
  }
  return workbook.SheetNames.map((name) =>
    workbookSheet(workbook.Sheets[name]!, name)
  );
}

function inspectAutomaticSheet(sheet: AutomaticSheet) {
  const header = sheet.rows.find((row) => !row.blank);
  if (!header) return { kind: "empty" as const };
  const headers = header.values.map((name, index) => ({ index, name }));
  const names = headers.filter((item) =>
    NAME_HEADER_ALIASES.has(normalizedHeader(item.name))
  );
  const numbers = headers.filter((item) =>
    NUMBER_HEADER_ALIASES.has(normalizedHeader(item.name))
  );
  if (
    names.length !== 1 ||
    numbers.length !== 1 ||
    names[0]!.index === numbers[0]!.index
  ) {
    return {
      kind: "unclear" as const,
      headerRow: header.rowNumber,
      headers: headers.map((item) => item.name),
      vendorNameMatches: names.map((item) => item.name),
      vendorNumberMatches: numbers.map((item) => item.name),
    };
  }
  return {
    kind: "clear" as const,
    header,
    nameColumn: names[0]!,
    numberColumn: numbers[0]!,
  };
}

function parseAutomaticRows(
  sheet: AutomaticSheet,
  header: AutomaticSheet["rows"][number],
  nameColumn: VendorListHeader,
  numberColumn: VendorListHeader,
) {
  const rows: VendorListRow[] = [];
  let blankRows = 0;
  for (const record of sheet.rows) {
    if (record.rowNumber <= header.rowNumber) continue;
    if (record.blank) {
      blankRows += 1;
      continue;
    }
    const vendorName = record.values[nameColumn.index] ?? "";
    const vendorNumber = record.values[numberColumn.index] ?? "";
    const errors: string[] = [];
    if (!vendorName.trim()) errors.push("Vendor name is required.");
    rows.push({
      rowNumber: record.rowNumber,
      vendorName,
      vendorNumber,
      valid: errors.length === 0,
      errors,
    });
  }
  const validRows = rows.filter((row) => row.valid).length;
  return {
    rows,
    totalRows: rows.length + blankRows,
    validRows,
    blankRows,
    invalidRows: rows.length - validRows,
  };
}

function inspectAutomaticFile(filename: string, bytes: Buffer): AutomaticInspection {
  const sheets = automaticSheets(filename, bytes);
  const inspected = sheets.map((sheet) => ({
    sheet,
    mapping: inspectAutomaticSheet(sheet),
  }));
  const mapped = inspected.filter((item) => item.mapping.kind === "clear");
  const real = mapped.filter((item) => {
    const mapping = item.mapping;
    return mapping.kind === "clear" &&
      parseAutomaticRows(
        item.sheet,
        mapping.header,
        mapping.nameColumn,
        mapping.numberColumn,
      ).rows.length > 0;
  });
  const clear = real.length ? real : mapped;
  if (clear.length !== 1) {
    const reason = real.length > 1
      ? "ambiguous-worksheet"
      : sheets.length > 1
        ? "unclear-worksheet"
        : "unclear-columns";
    throw new AutomaticReviewRequired(
      reason,
      real.length > 1
        ? "More than one worksheet has a clear vendor-list mapping."
        : sheets.length > 1
          ? "No worksheet has one clear vendor-list mapping."
          : "Vendor name and vendor number columns are not uniquely clear.",
      {
        worksheets: inspected.map(({ sheet, mapping }) => ({
          name: sheet.name,
          mapping,
        })),
      },
    );
  }
  const candidate = clear[0]!;
  const mapping = candidate.mapping;
  if (mapping.kind !== "clear") throw new Error("Unreachable mapping state.");
  return {
    sheet: candidate.sheet,
    header: mapping.header,
    nameColumn: mapping.nameColumn,
    numberColumn: mapping.numberColumn,
    report: parseAutomaticRows(
      candidate.sheet,
      mapping.header,
      mapping.nameColumn,
      mapping.numberColumn,
    ),
  };
}

function inspectSelectedAutomaticFile(
  filename: string,
  bytes: Buffer,
  worksheetName: string | undefined,
  nameColumnIndex: number,
  numberColumnIndex: number,
): AutomaticInspection {
  const sheets = automaticSheets(filename, bytes);
  const ext = extension(filename);
  const sheet = ext === "xls" || ext === "xlsx"
    ? sheets.find((candidate) => candidate.name === worksheetName)
    : sheets[0];
  if (!sheet) throw new VendorListError("Selected worksheet was not found.");
  const header = sheet.rows.find((row) => !row.blank);
  if (!header) throw new VendorListError("Selected worksheet has no header row.");
  const headers = header.values.map((name, index) => ({ index, name }));
  const selected = validateColumnSelection(headers, {
    vendorNameColumn: nameColumnIndex,
    vendorNumberColumn: numberColumnIndex,
  });
  if (!selected.vendorNumberColumn) {
    throw new VendorListError("Automatic Vendor List inspection requires a vendor number column.");
  }
  return {
    sheet,
    header,
    nameColumn: selected.vendorNameColumn,
    numberColumn: selected.vendorNumberColumn,
    report: parseAutomaticRows(
      sheet,
      header,
      selected.vendorNameColumn,
      selected.vendorNumberColumn,
    ),
  };
}

function boundedSheetCandidates(filename: string, bytes: Buffer) {
  return automaticSheets(filename, bytes).map((sheet) => {
    const header = sheet.rows.find((row) => !row.blank);
    return {
      name: sheet.name,
      headerRow: header?.rowNumber ?? null,
      headers: (header?.values ?? []).slice(0, MAX_WORKSHEET_COLUMNS)
        .map((name, index) => ({ index, name: name.slice(0, 500) })),
    };
  });
}

async function automaticReview(
  job: ProcessingJob,
  context: NonNullable<Awaited<ReturnType<typeof sourceContext>>>,
  reason: string,
  summary: string,
  details: Record<string, unknown> = {},
) {
  const review = await createReviewItem({
    reviewType: VENDOR_LIST_REVIEW_TYPE,
    idempotencyKey:
      `${context.sourceFileId}:${context.storageGeneration}:${reason}`,
    processingJobId: job.id,
    relatedRecordType: "records_request",
    relatedRecordId: context.recordsRequestId,
    summary: `Vendor List from ${context.originalFilename}: ${summary}`,
    proposedData: {
      version: 2,
      automatic: true,
      reason,
      custodian: context.custodian,
      publicEntityId: context.publicEntityId,
      recordsRequestId: context.recordsRequestId,
      requestTitle: context.requestTitle,
      deliveryId: context.deliveryId,
      sourceFileId: context.sourceFileId,
      sourceFileName: context.originalFilename,
      sourceFileGeneration: context.storageGeneration,
      sourceFileSha256: context.sha256,
      totalRows: 0,
      validRows: 0,
      blankRows: 0,
      invalidRows: 0,
      rows: [],
      ...details,
    },
  });
  return { reviewItemId: review.id, reviewReason: reason };
}

async function createAndApproveAutomaticVendorList(
  job: ProcessingJob,
  context: NonNullable<Awaited<ReturnType<typeof sourceContext>>>,
  inspection: AutomaticInspection,
) {
  const proposal: VendorListProposal & {
    automatic: true;
    worksheetName: string;
    sourceFormat: string;
  } = {
    version: 2,
    automatic: true,
    custodian: context.custodian,
    publicEntityId: context.publicEntityId,
    recordsRequestId: context.recordsRequestId,
    requestTitle: context.requestTitle,
    deliveryId: context.deliveryId,
    sourceFileId: context.sourceFileId,
    sourceFileName: context.originalFilename,
    sourceFileSha256: context.sha256,
    sourceFileGeneration: context.storageGeneration,
    worksheetName: inspection.sheet.name,
    sourceFormat: extension(context.originalFilename).toUpperCase(),
    vendorNameColumn: inspection.nameColumn,
    vendorNumberColumn: inspection.numberColumn,
    ...inspection.report,
  };
  const review = await createReviewItem({
    reviewType: VENDOR_LIST_REVIEW_TYPE,
    idempotencyKey: job.idempotencyKey,
    processingJobId: job.id,
    relatedRecordType: "records_request",
    relatedRecordId: context.recordsRequestId,
    summary: `Vendor List from ${context.originalFilename}`,
    proposedData: proposal as unknown as Record<string, unknown>,
  });
  if (review.status === "Resolved") {
    const records = await db.select({ id: returnedBusinessRecordsTable.id })
      .from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.sourceFileId, context.sourceFileId));
    await db.transaction((tx) =>
      enqueueBusinessResolutionForRecords(
        records.map((record) => record.id),
        proposal.recordsRequestId,
        tx,
      )
    );
    await enqueueStageTwoCreation(proposal);
    return {
      reviewItemId: review.id,
      importedRows: records.length,
      alreadyImported: true,
    };
  }
  try {
    const resolved = await approveVendorList(
      review.id,
      "Automatically approved: uniquely clear vendor-list file, worksheet, and columns.",
    );
    return {
      reviewItemId: resolved.id,
      importedRows: inspection.report.validRows,
      alreadyImported: false,
    };
  } catch (error) {
    const [current] = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, review.id));
    if (current?.status === "Resolved") {
      const records = await db.select({ id: returnedBusinessRecordsTable.id })
        .from(returnedBusinessRecordsTable)
        .where(eq(returnedBusinessRecordsTable.sourceFileId, context.sourceFileId));
      await db.transaction((tx) =>
        enqueueBusinessResolutionForRecords(
          records.map((record) => record.id),
          proposal.recordsRequestId,
          tx,
        )
      );
      await enqueueStageTwoCreation(proposal);
      return {
        reviewItemId: current.id,
        importedRows: records.length,
        alreadyImported: true,
      };
    }
    throw error;
  }
}

async function processAutomaticVendorListJob(
  job: ProcessingJob,
  readSourceFile: typeof readVerifiedSourceFile,
) {
  const sourceFileId = stringPayload(job.payload, "sourceFileId");
  const expectedGeneration = stringPayload(job.payload, "expectedGeneration");
  const expectedSha256 = stringPayload(job.payload, "expectedSha256");
  const verified = await readSourceFile(sourceFileId);
  if (!verified) throw new VendorListError("Source file not found", 404);
  const context = await sourceContext(sourceFileId, verified.sourceFile.deliveryId);
  if (!context) throw new VendorListError("Source File evidence chain not found.", 404);
  if (
    context.storageGeneration !== expectedGeneration ||
    context.sha256 !== expectedSha256 ||
    verified.sourceFile.storageGeneration !== expectedGeneration ||
    verified.sourceFile.sha256 !== expectedSha256
  ) {
    throw new VendorListError("Source File metadata changed before processing.", 409);
  }
  if (!AUTOMATIC_EXTENSIONS.has(extension(context.originalFilename))) {
    return automaticReview(
      job,
      context,
      "unsupported-file-type",
      "unsupported file type; CSV, TSV, XLS, or XLSX is required",
      { extension: extension(context.originalFilename) || null },
    );
  }
  let inspection: AutomaticInspection;
  try {
    inspection = inspectAutomaticFile(context.originalFilename, verified.bytes);
  } catch (error) {
    if (error instanceof AutomaticReviewRequired) {
      let candidateFiles: unknown[] = [];
      try {
        candidateFiles = [{
          sourceFileId: context.sourceFileId,
          sourceFileName: context.originalFilename,
          sourceFileGeneration: context.storageGeneration,
          sourceFileSha256: context.sha256,
          worksheets: boundedSheetCandidates(context.originalFilename, verified.bytes),
        }];
      } catch {
        // Resource-limited/unreadable files remain reviewable for rejection.
      }
      return automaticReview(job, context, error.reason, error.message, {
        ...error.details,
        candidateFiles,
      });
    }
    return automaticReview(
      job,
      context,
      "unreadable-file",
      "file could not be read as a spreadsheet",
      { error: error instanceof Error ? error.message : String(error) },
    );
  }
  const siblingSources = (await db.select({
    id: deliverySourceFilesTable.id,
    originalFilename: deliverySourceFilesTable.originalFilename,
  }).from(deliverySourceFilesTable).where(
    eq(deliverySourceFilesTable.deliveryId, context.deliveryId),
  )).sort((left, right) =>
    left.originalFilename.localeCompare(right.originalFilename) ||
    left.id.localeCompare(right.id)
  );
  const clearFiles = inspection.report.rows.length > 0
    ? [context.originalFilename]
    : [];
  for (const sibling of siblingSources) {
    if (
      sibling.id === sourceFileId ||
      !AUTOMATIC_EXTENSIONS.has(extension(sibling.originalFilename))
    ) continue;
    try {
      const siblingFile = await readSourceFile(sibling.id);
      if (siblingFile) {
        const siblingInspection = inspectAutomaticFile(
          sibling.originalFilename,
          siblingFile.bytes,
        );
        if (siblingInspection.report.rows.length > 0) {
          clearFiles.push(sibling.originalFilename);
        }
      }
    } catch {
      // An unclear sibling is handled by its own job and cannot block this list.
    }
  }
  if (inspection.report.rows.length > 0 && clearFiles.length > 1) {
    const candidateFiles = [];
    for (const sibling of siblingSources) {
      if (!AUTOMATIC_EXTENSIONS.has(extension(sibling.originalFilename))) continue;
      const file = await readSourceFile(sibling.id);
      if (!file) continue;
      try {
        candidateFiles.push({
          sourceFileId: sibling.id,
          sourceFileName: sibling.originalFilename,
          sourceFileGeneration: file.sourceFile.storageGeneration,
          sourceFileSha256: file.sourceFile.sha256,
          worksheets: boundedSheetCandidates(sibling.originalFilename, file.bytes),
        });
      } catch {
        // Only readable spreadsheet candidates are offered to the operator.
      }
    }
    return automaticReview(
      job,
      context,
      "ambiguous-file",
      "more than one attached file has a clear vendor-list mapping",
      { candidateFileNames: clearFiles, candidateFiles },
    );
  }
  if (inspection.report.invalidRows > 0) {
    const invalid = inspection.report.rows.filter((row) => !row.valid);
    return automaticReview(
      job,
      context,
      "invalid-rows",
      `nonblank rows are incomplete or invalid (${invalid.map((row) => row.rowNumber).join(", ")})`,
      {
        worksheetName: inspection.sheet.name,
        vendorNameColumn: inspection.nameColumn,
        vendorNumberColumn: inspection.numberColumn,
        ...inspection.report,
      },
    );
  }
  if (inspection.report.validRows === 0) {
    return automaticReview(
      job,
      context,
      "no-valid-rows",
      "list contains no valid nonblank rows",
      { worksheetName: inspection.sheet.name, ...inspection.report },
    );
  }
  return {
    ...(await createAndApproveAutomaticVendorList(job, context, inspection)),
    blankRows: inspection.report.blankRows,
    worksheetName: inspection.sheet.name,
  };
}

function proposalIdempotencyKey(
  sourceFileId: string,
  generation: string,
  sha256: string,
  selection: {
    vendorNameColumn: VendorListHeader;
    vendorNumberColumn?: VendorListHeader;
  },
) {
  return `${sourceFileId}:${generation}:${sha256}:${selection.vendorNameColumn.index}:${selection.vendorNumberColumn?.index ?? "none"}`;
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
  readSourceFile = vendorListProcessingDependencies.readSourceFile,
): Promise<any> {
  if (job.payload.automatic === true) {
    return processAutomaticVendorListJob(job, readSourceFile);
  }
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
      vendorNumberColumn: inspection.preselectedVendorNumberColumn >= 0
        ? inspection.preselectedVendorNumberColumn
        : undefined,
    };
  } else {
    if (
      typeof rawNameColumn !== "number" ||
      (rawNumberColumn !== undefined && typeof rawNumberColumn !== "number")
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
    if (candidate.valid && !candidate.vendorName.trim()) {
      throw new VendorListError("Vendor List proposal rows are invalid.", 409);
    }
    return candidate as unknown as VendorListRow;
  });
  if (value.version === 2) {
    const validateMappedColumn = (key: "vendorNameColumn" | "vendorNumberColumn") => {
      const column = value[key];
      if (key === "vendorNumberColumn" && column === undefined) return undefined;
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
    };
    const nameColumn = validateMappedColumn("vendorNameColumn");
    const numberColumn = validateMappedColumn("vendorNumberColumn");
    if (!nameColumn) throw new VendorListError("Vendor List column mapping is invalid.", 409);
    if (numberColumn && nameColumn.index === numberColumn.index) {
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

export interface VendorListReviewSelection {
  sourceFileId: string;
  worksheet?: string;
  nameColumn: number;
  numberColumn: number;
}

export async function approveVendorList(
  reviewItemId: string,
  notes?: string | null,
  selection?: VendorListReviewSelection,
  readSourceFile = vendorListProcessingDependencies.readSourceFile,
) {
  let selectedProposal: VendorListProposal | undefined;
  if (!selection) {
    const [existingDecision] = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, reviewItemId));
    if (
      existingDecision?.reviewType === VENDOR_LIST_REVIEW_TYPE &&
      existingDecision.status === "Resolved"
    ) {
      await enqueueStageTwoCreation(parseProposal(existingDecision.proposedData));
      return existingDecision;
    }
  }
  if (selection) {
    const [review] = await db.select().from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, reviewItemId));
    if (!review || review.reviewType !== VENDOR_LIST_REVIEW_TYPE || review.status !== "Open") {
      throw new VendorListError("Vendor List review is not open.", 409);
    }
    const original = review.proposedData;
    if (
      !original ||
      original.automatic !== true ||
      typeof original.recordsRequestId !== "string" ||
      typeof original.deliveryId !== "string"
    ) {
      throw new VendorListError("This review does not accept a source selection.", 409);
    }
    const verified = await readSourceFile(selection.sourceFileId);
    if (!verified) throw new VendorListError("Selected Source File not found.", 404);
    const context = await sourceContext(selection.sourceFileId, undefined);
    if (
      !context ||
      context.recordsRequestId !== original.recordsRequestId ||
      context.deliveryId !== original.deliveryId
    ) {
      throw new VendorListError(
        "Selected Source File must belong to this request and delivery.",
        409,
      );
    }
    const offered = Array.isArray(original.candidateFiles)
      ? original.candidateFiles.find((candidate) =>
        candidate && typeof candidate === "object" &&
        candidate.sourceFileId === selection.sourceFileId
      ) as Record<string, unknown> | undefined
      : selection.sourceFileId === original.sourceFileId
        ? {
            sourceFileGeneration: original.sourceFileGeneration,
            sourceFileSha256: original.sourceFileSha256,
          }
        : undefined;
    if (
      !offered ||
      offered.sourceFileGeneration !== verified.sourceFile.storageGeneration ||
      offered.sourceFileSha256 !== verified.sourceFile.sha256
    ) {
      throw new VendorListError("Selected Source File changed or was not offered.", 409);
    }
    const inspection = inspectSelectedAutomaticFile(
      context.originalFilename,
      verified.bytes,
      selection.worksheet,
      selection.nameColumn,
      selection.numberColumn,
    );
    selectedProposal = {
      version: 2,
      custodian: context.custodian,
      publicEntityId: context.publicEntityId,
      recordsRequestId: context.recordsRequestId,
      requestTitle: context.requestTitle,
      deliveryId: context.deliveryId,
      sourceFileId: context.sourceFileId,
      sourceFileName: context.originalFilename,
      sourceFileSha256: context.sha256,
      sourceFileGeneration: context.storageGeneration,
      vendorNameColumn: inspection.nameColumn,
      vendorNumberColumn: inspection.numberColumn,
      ...inspection.report,
      ...({ automatic: true, worksheetName: inspection.sheet.name } as Record<string, unknown>),
    } as VendorListProposal;
    if (inspection.report.invalidRows > 0 || inspection.report.validRows === 0) {
      const reason = inspection.report.invalidRows > 0
        ? `Selected mapping has incomplete nonblank rows (${inspection.report.rows.filter((row) => !row.valid).map((row) => row.rowNumber).join(", ")}).`
        : "Selected mapping contains no valid nonblank rows.";
      const held = await db.transaction(async (tx) => {
        const [current] = await tx.select().from(reviewItemsTable)
          .where(eq(reviewItemsTable.id, reviewItemId)).for("update");
        if (!current) throw new VendorListError("Review item not found", 404);
        if (current.status !== "Open") {
          // A concurrent valid decision wins; returning its terminal review is
          // safer than overwriting it with stale invalid-selection details.
          if (current.status === "Resolved") return current;
          throw new VendorListError("Vendor List review is not open.", 409);
        }
        const currentData = current.proposedData;
        if (
          !currentData ||
          currentData.sourceFileId !== original.sourceFileId ||
          JSON.stringify(currentData.candidateFiles ?? null) !==
            JSON.stringify(original.candidateFiles ?? null)
        ) {
          throw new VendorListError(
            "Vendor List review changed before the selected mapping could be held.",
            409,
          );
        }
        const [updated] = await tx.update(reviewItemsTable).set({
          summary: `Vendor List from ${context.originalFilename}: ${reason}`,
          proposedData: {
            ...(selectedProposal as unknown as Record<string, unknown>),
            reason: inspection.report.invalidRows > 0 ? "invalid-rows" : "no-valid-rows",
            candidateFiles: original.candidateFiles,
          },
          updatedAt: new Date(),
        }).where(eq(reviewItemsTable.id, reviewItemId)).returning();
        return updated!;
      });
      if (held.status === "Resolved") return held;
      throw new VendorListError(reason, 409);
    }
  }
  const [lifecycleReview] = await db.select({
    proposedData: reviewItemsTable.proposedData,
  }).from(reviewItemsTable).where(eq(reviewItemsTable.id, reviewItemId));
  if (!lifecycleReview) throw new VendorListError("Review item not found", 404);
  const lifecycleProposal = parseProposal(
    selectedProposal
      ? selectedProposal as unknown as Record<string, unknown>
      : lifecycleReview.proposedData,
  );
  const resolved = await db.transaction(async (tx) => {
    if (!(await lockExistingRequestLifecycle(tx, lifecycleProposal.recordsRequestId))) {
      throw new VendorListError("The linked Request was deleted.", 404);
    }
    const [review] = await tx
      .select()
      .from(reviewItemsTable)
      .where(eq(reviewItemsTable.id, reviewItemId))
      .for("update");
    if (!review) throw new VendorListError("Review item not found", 404);
    if (review.reviewType !== VENDOR_LIST_REVIEW_TYPE || review.status !== "Open") {
      throw new VendorListError("Vendor List review is not open.", 409);
    }
    const proposal = parseProposal(
      selectedProposal
        ? selectedProposal as unknown as Record<string, unknown>
        : review.proposedData,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${proposal.recordsRequestId}:${proposal.sourceFileSha256}`}, 1414))`,
    );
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
    const existingRecords = await tx
      .select({ id: returnedBusinessRecordsTable.id })
      .from(returnedBusinessRecordsTable)
      .innerJoin(
        deliverySourceFilesTable,
        eq(returnedBusinessRecordsTable.sourceFileId, deliverySourceFilesTable.id),
      )
      .where(and(
        eq(returnedBusinessRecordsTable.recordsRequestId, proposal.recordsRequestId),
        eq(deliverySourceFilesTable.sha256, proposal.sourceFileSha256),
      ))
      .limit(1);
    if (existingRecords.length) {
      throw new VendorListError(
        "These file bytes already have an imported Vendor List for this request.",
        409,
      );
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
          sourceLocation: `${
            typeof (proposal as VendorListProposal & { worksheetName?: unknown })
              .worksheetName === "string"
              ? (proposal as VendorListProposal & { worksheetName: string })
                .worksheetName
              : "CSV"
          } row ${row.rowNumber}`,
        })),
      );
    }
    // Every accepted path lands here (including automatic approval), so the
    // source rows and their durable identity work are committed atomically.
    await enqueueBusinessResolutionForRecords(ids, proposal.recordsRequestId, tx);
    const now = new Date();
    if (selectedProposal) {
      await tx.update(reviewItemsTable).set({
        proposedData: selectedProposal as unknown as Record<string, unknown>,
        summary: `Vendor List from ${proposal.sourceFileName}`,
        updatedAt: now,
      }).where(eq(reviewItemsTable.id, review.id));
    }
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
    await enqueueStageTwoCreation(proposal, tx);
    return resolved;
  });
  const proposal = selectedProposal
    ? selectedProposal
    : parseProposal((await db.select({ proposedData: reviewItemsTable.proposedData })
      .from(reviewItemsTable).where(eq(reviewItemsTable.id, reviewItemId)))[0]!.proposedData);
  // The normal path queued resolution above in the acceptance transaction.
  // Retrying a completed decision must also heal a prior interrupted enqueue.
  const records = await db.select({ id: returnedBusinessRecordsTable.id })
    .from(returnedBusinessRecordsTable)
    .where(eq(returnedBusinessRecordsTable.sourceFileId, proposal.sourceFileId));
  await db.transaction((tx) => enqueueBusinessResolutionForRecords(
    records.map((record) => record.id),
    proposal.recordsRequestId,
    tx,
  ));
  await enqueueStageTwoCreation(proposal);
  return resolved;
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