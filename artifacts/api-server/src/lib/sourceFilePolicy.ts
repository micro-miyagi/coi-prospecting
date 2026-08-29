export const MAX_SOURCE_FILE_BYTES = 100 * 1024 * 1024;

const allowedContentTypes: Record<string, string[]> = {
  pdf: ["application/pdf", "application/octet-stream"],
  csv: ["text/csv", "application/csv", "application/octet-stream"],
  tsv: ["text/tab-separated-values", "application/octet-stream"],
  xls: ["application/vnd.ms-excel", "application/octet-stream"],
  xlsx: [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/octet-stream",
  ],
  zip: [
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
  ],
};

export function isValidSourceFilename(filename: string): boolean {
  return (
    filename.length > 0 &&
    filename.length <= 255 &&
    !/[\/\\\r\n\0]/.test(filename)
  );
}

export function isSupportedSourceFile(
  filename: string,
  contentType: string,
): boolean {
  const extension = filename.toLowerCase().split(".").pop();
  return Boolean(
    extension && allowedContentTypes[extension]?.includes(contentType),
  );
}