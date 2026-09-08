export interface CsvRecord {
  rowNumber: number;
  values: string[];
  blank: boolean;
}

export interface ParsedCsvRecords {
  records: CsvRecord[];
  errors: string[];
}

export function parseCsvRecords(
  csv: string,
  delimiter: "," | "\t" = ",",
): ParsedCsvRecords {
  const input = csv.replace(/^\uFEFF/, "");
  const records: CsvRecord[] = [];
  const errors: string[] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let rowNumber = 1;
  let recordStartRow = 1;
  let sawContent = false;

  const pushRecord = () => {
    row.push(field);
    records.push({
      rowNumber: recordStartRow,
      values: row,
      blank: row.every((value) => value.trim() === ""),
    });
    row = [];
    field = "";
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
        if (character === "\n") rowNumber += 1;
        if (character === "\r" && input[index + 1] !== "\n") rowNumber += 1;
      }
      sawContent = true;
      continue;
    }

    if (character === '"' && field.length === 0) {
      inQuotes = true;
      sawContent = true;
    } else if (character === delimiter) {
      row.push(field);
      field = "";
      sawContent = true;
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      pushRecord();
      rowNumber += 1;
      recordStartRow = rowNumber;
    } else {
      field += character;
      sawContent = true;
    }
  }

  if (inQuotes) errors.push("The CSV contains an unterminated quoted field.");
  if (sawContent || row.length > 0 || field.length > 0) pushRecord();
  return { records, errors };
}