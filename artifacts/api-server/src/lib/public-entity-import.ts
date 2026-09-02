import { randomUUID } from "node:crypto";
import {
  db,
  publicEntitiesTable,
} from "@workspace/db";
import { createReviewItem } from "./review-items";

export const PUBLIC_ENTITY_IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const PUBLIC_ENTITY_IMPORT_MAX_ROWS = 2_000;

const requiredColumns = ["officialName", "entityType", "state"] as const;
const supportedColumns = [
  "officialName",
  "entityType",
  "state",
  "city",
  "website",
  "publicRecordsContactName",
  "publicRecordsEmail",
  "publicRecordsPortalUrl",
] as const;

export const publicEntityImportStatuses = [
  "ready",
  "already_exists",
  "duplicate_in_csv",
  "invalid",
] as const;

export type PublicEntityImportStatus =
  (typeof publicEntityImportStatuses)[number];

export type PublicEntityImportValues = {
  officialName: string;
  entityType: string;
  state: string;
  city: string | null;
  website: string | null;
  publicRecordsContactName: string | null;
  publicRecordsEmail: string | null;
  publicRecordsPortalUrl: string | null;
};

export type PublicEntityImportRow = PublicEntityImportValues & {
  rowNumber: number;
  status: PublicEntityImportStatus;
  errors: string[];
};

export type PublicEntityImportCounts = {
  readyToImport: number;
  alreadyExists: number;
  duplicateInCsv: number;
  invalid: number;
};

export type PublicEntityImportReport = {
  columns: string[];
  ignoredColumns: string[];
  csvErrors: string[];
  rows: PublicEntityImportRow[];
  counts: PublicEntityImportCounts;
  canImport: boolean;
};

export class PublicEntityImportValidationError extends Error {
  constructor(public readonly report: PublicEntityImportReport) {
    super("The CSV contains invalid rows and cannot be imported.");
    this.name = "PublicEntityImportValidationError";
  }
}

type ParsedCsv = {
  columns: string[];
  records: string[][];
  csvErrors: string[];
};

type RawImportRow = {
  rowNumber: number;
  values: PublicEntityImportValues;
  errors: string[];
};

function normalizeValue(value: string | undefined): string {
  return value?.trim() ?? "";
}

function nullableValue(value: string | undefined): string | null {
  const normalized = normalizeValue(value);
  return normalized === "" ? null : normalized;
}

export function normalizePublicEntityIdentity(
  officialName: string,
  state: string,
): string {
  return JSON.stringify([
    officialName.trim().toLowerCase(),
    state.trim().toUpperCase(),
  ]);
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

function parseCsv(csv: string): ParsedCsv {
  const input = csv.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  const csvErrors: string[] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let sawContent = false;

  const pushField = () => {
    row.push(field);
    field = "";
  };

  const pushRow = () => {
    pushField();
    if (row.some((value) => value.trim() !== "")) {
      records.push(row);
    }
    row = [];
    sawContent = false;
  };

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];

    if (inQuotes) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
      }
      sawContent = true;
      continue;
    }

    if (character === '"' && field.length === 0) {
      inQuotes = true;
      sawContent = true;
      continue;
    }

    if (character === ",") {
      pushField();
      sawContent = true;
      continue;
    }

    if (character === "\n" || character === "\r") {
      if (character === "\r" && input[index + 1] === "\n") {
        index += 1;
      }
      if (sawContent || row.length > 0 || field.length > 0) {
        pushRow();
      }
      continue;
    }

    field += character;
    sawContent = true;
  }

  if (inQuotes) {
    csvErrors.push("The CSV contains an unterminated quoted field.");
  }

  if (sawContent || row.length > 0 || field.length > 0) {
    pushRow();
  }

  if (records.length === 0) {
    csvErrors.push("The CSV must contain a header row and at least one data row.");
    return { columns: [], records: [], csvErrors };
  }

  const columns = records[0].map((value) => value.trim());
  const seenColumns = new Set<string>();
  for (const column of columns) {
    if (!column) {
      csvErrors.push("The CSV header contains a blank column name.");
    } else if (seenColumns.has(column)) {
      csvErrors.push(`The CSV header contains duplicate column "${column}".`);
    }
    seenColumns.add(column);
  }

  for (const column of requiredColumns) {
    if (!columns.includes(column)) {
      csvErrors.push(`The required column "${column}" is missing.`);
    }
  }

  return { columns, records: records.slice(1), csvErrors };
}

function normalizeRawRow(
  columns: string[],
  values: string[],
  rowNumber: number,
): RawImportRow {
  const raw = new Map(columns.map((column, index) => [column, values[index] ?? ""]));
  const officialName = normalizeValue(raw.get("officialName"));
  const entityType = normalizeValue(raw.get("entityType"));
  const state = normalizeValue(raw.get("state")).toUpperCase();
  const city = nullableValue(raw.get("city"));
  const website = nullableValue(raw.get("website"));
  const publicRecordsContactName = nullableValue(
    raw.get("publicRecordsContactName"),
  );
  const publicRecordsEmail = nullableValue(raw.get("publicRecordsEmail"));
  const publicRecordsPortalUrl = nullableValue(
    raw.get("publicRecordsPortalUrl"),
  );
  const errors: string[] = [];

  if (!officialName) errors.push("officialName is required.");
  if (!entityType) errors.push("entityType is required.");
  if (!state) {
    errors.push("state is required.");
  } else if (!/^[A-Z]{2}$/.test(state)) {
    errors.push("state must be a two-letter abbreviation.");
  }
  if (website && !isValidUrl(website)) {
    errors.push("website must be a valid URL.");
  }
  if (publicRecordsEmail && !isValidEmail(publicRecordsEmail)) {
    errors.push("publicRecordsEmail must be a valid email address.");
  }
  if (publicRecordsPortalUrl && !isValidUrl(publicRecordsPortalUrl)) {
    errors.push("publicRecordsPortalUrl must be a valid URL.");
  }
  if (!publicRecordsEmail && !publicRecordsPortalUrl) {
    errors.push(
      "At least one of publicRecordsEmail or publicRecordsPortalUrl is required.",
    );
  }
  if (values.length > columns.length) {
    errors.push("This row contains more values than the header defines.");
  }

  return {
    rowNumber,
    values: {
      officialName,
      entityType,
      state,
      city,
      website,
      publicRecordsContactName,
      publicRecordsEmail,
      publicRecordsPortalUrl,
    },
    errors,
  };
}

function countRows(rows: PublicEntityImportRow[]): PublicEntityImportCounts {
  return rows.reduce<PublicEntityImportCounts>(
    (counts, row) => {
      if (row.status === "ready") counts.readyToImport += 1;
      if (row.status === "already_exists") counts.alreadyExists += 1;
      if (row.status === "duplicate_in_csv") counts.duplicateInCsv += 1;
      if (row.status === "invalid") counts.invalid += 1;
      return counts;
    },
    { readyToImport: 0, alreadyExists: 0, duplicateInCsv: 0, invalid: 0 },
  );
}

export async function previewPublicEntityImport(
  csv: string,
): Promise<PublicEntityImportReport> {
  const fileSize = Buffer.byteLength(csv, "utf8");
  const parsed = parseCsv(csv);
  const ignoredColumns = parsed.columns.filter(
    (column) => !supportedColumns.includes(column as (typeof supportedColumns)[number]),
  );

  if (fileSize > PUBLIC_ENTITY_IMPORT_MAX_BYTES) {
    parsed.csvErrors.push("The CSV must be 2 MB or smaller.");
  }
  if (parsed.records.length > PUBLIC_ENTITY_IMPORT_MAX_ROWS) {
    parsed.csvErrors.push("The CSV must contain 2,000 data rows or fewer.");
  }

  const rawRows = parsed.csvErrors.some((error) =>
    error.includes("required column") || error.includes("header"),
  )
    ? []
    : parsed.records.map((values, index) =>
        normalizeRawRow(parsed.columns, values, index + 2),
      );
  const existing = await db
    .select({
      officialName: publicEntitiesTable.officialName,
      state: publicEntitiesTable.state,
    })
    .from(publicEntitiesTable);
  const existingKeys = new Set(
    existing.map((entity) =>
      normalizePublicEntityIdentity(entity.officialName, entity.state),
    ),
  );
  const seenKeys = new Set<string>();
  const rows = rawRows.map<PublicEntityImportRow>((row) => {
    const identity = normalizePublicEntityIdentity(
      row.values.officialName,
      row.values.state,
    );
    let status: PublicEntityImportStatus = "ready";
    if (row.errors.length > 0) {
      status = "invalid";
    } else if (seenKeys.has(identity)) {
      status = "duplicate_in_csv";
    } else if (existingKeys.has(identity)) {
      status = "already_exists";
    }
    if (row.errors.length === 0) {
      seenKeys.add(identity);
    }
    return { ...row.values, rowNumber: row.rowNumber, status, errors: row.errors };
  });
  const counts = countRows(rows);
  return {
    columns: parsed.columns,
    ignoredColumns,
    csvErrors: parsed.csvErrors,
    rows,
    counts,
    canImport:
      parsed.csvErrors.length === 0 &&
      counts.invalid === 0 &&
      rows.length > 0,
  };
}

export type PublicEntityImportResult = {
  createdCount: number;
  skippedCount: number;
  reviewItemCount: number;
  createdEntityIds: string[];
  reviewItemIds: string[];
};

export async function importPublicEntities(
  csv: string,
): Promise<PublicEntityImportResult> {
  const report = await previewPublicEntityImport(csv);
  if (!report.canImport) {
    throw new PublicEntityImportValidationError(report);
  }

  const readyRows = report.rows.filter((row) => row.status === "ready");
  if (readyRows.length === 0) {
    return {
      createdCount: 0,
      skippedCount: report.rows.length,
      reviewItemCount: 0,
      createdEntityIds: [],
      reviewItemIds: [],
    };
  }

  const result = await db.transaction(async (transaction) => {
    const inserted = await transaction
      .insert(publicEntitiesTable)
      .values(
        readyRows.map((row) => ({
          id: `PE-${randomUUID().toUpperCase()}`,
          officialName: row.officialName,
          entityType: row.entityType,
          city: row.city,
          state: row.state,
          website: row.website,
          publicRecordsContactName: row.publicRecordsContactName,
          publicRecordsEmail: row.publicRecordsEmail,
          publicRecordsPortalUrl: row.publicRecordsPortalUrl,
        })),
      )
      .onConflictDoNothing()
      .returning();
    const rowsByIdentity = new Map(
      readyRows.map((row) => [
        normalizePublicEntityIdentity(row.officialName, row.state),
        row,
      ]),
    );
    const reviewItemIds: string[] = [];
    for (const entity of inserted) {
      if (!entity.publicRecordsPortalUrl || entity.publicRecordsEmail) {
        continue;
      }
      const row = rowsByIdentity.get(
        normalizePublicEntityIdentity(entity.officialName, entity.state),
      );
      if (!row) continue;
      const reviewItem = await createReviewItem(
        {
          reviewType: "public_entity.portal_handling",
          idempotencyKey: `public-entity-portal:${normalizePublicEntityIdentity(entity.officialName, entity.state)}`,
          relatedRecordType: "Public Entity",
          relatedRecordId: entity.id,
          summary: `Manual portal handling is required for ${entity.officialName} (${entity.state}).`,
          proposedData: {
            officialName: entity.officialName,
            state: entity.state,
            publicRecordsPortalUrl: row.publicRecordsPortalUrl,
            action: "Submit future public records requests through the portal.",
          },
        },
        transaction,
      );
      reviewItemIds.push(reviewItem.id);
    }
    return { inserted, reviewItemIds };
  });

  return {
    createdCount: result.inserted.length,
    skippedCount: report.rows.length - result.inserted.length,
    reviewItemCount: result.reviewItemIds.length,
    createdEntityIds: result.inserted.map((entity) => entity.id),
    reviewItemIds: result.reviewItemIds,
  };
}