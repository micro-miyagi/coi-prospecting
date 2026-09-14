import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { CoiExtraction } from "./coi-extraction";

const execFileAsync = promisify(execFile);
const MAX_STRUCTURED_PDF_BYTES = 50 * 1024 * 1024;
const STRUCTURED_READER_TIMEOUT_MS = 30_000;

type CoiCheckboxSelection =
  | "Any Auto" | "Owned Auto" | "Scheduled Auto" | "Hired Auto" | "Non-Owned Auto"
  | "Claims-Made" | "Occurrence" | "Umbrella" | "Excess Liability"
  | "Policy Aggregate" | "Project Aggregate" | "Location Aggregate"
  | "Per Statute" | "Other" | "Follow Form" | "Additional Insured"
  | "Waiver of Subrogation";

export type CoiCheckboxAudit = Array<{
  policyIndex: number;
  selection: CoiCheckboxSelection;
  state: "checked" | "unmarked" | "not-present" | "printed-applicable" | "unclear";
  evidence: { page: number; text: string };
}>;

export type StructuredInsurerRosterObservation = {
  status: "complete" | "unreadable" | "unknown";
  evidence: Array<{ page: number; text: string }>;
};

export type StructuredInsurerLetterObservation = {
  state: "blank" | "present" | "unreadable" | "unknown";
  evidence: { page: number; text: string };
};

export type StructuredCoiField = {
  id: string;
  name: string | null;
  type: string | null;
  value: string | string[] | null;
  rawV: string | null;
  rawAS: string | null;
  exportValue: string | string[] | null;
  buttonValue: string | string[] | null;
  appearanceText: string | null;
  appearanceHasNonTextPaint: boolean;
  checkBox: boolean;
  radioButton: boolean;
  hasAppearance: boolean;
  rect: [number, number, number, number] | null;
  page: number;
  vAndAppearanceConflict: boolean;
  appearanceComparison: "consistent" | "conflict" | "unavailable" | "not-applicable";
};

type StructuredCoiPolicy = CoiExtraction["policies"][number] & {
  insurerLetterObservation?: StructuredInsurerLetterObservation;
};

type StructuredCoiExtraction = CoiExtraction & {
  insurerRosterObservation?: StructuredInsurerRosterObservation;
  policies: StructuredCoiPolicy[];
};

export type StructuredCoiDocument = {
  certificates: Array<{
    id: string;
    pages: number[];
    extraction: StructuredCoiExtraction;
    checkboxAudit: CoiCheckboxAudit;
    method: "acroform";
    issues: string[];
  }>;
  pages: Array<{
    page: number;
    kind: "certificate" | "continuation" | "unknown" | "blank";
    certificateId: string | null;
    evidence: string;
  }>;
  fields: StructuredCoiField[];
  needsVisualFallback: boolean;
  issues: string[];
  // Aliases used by the extraction integration. Retaining the canonical
  // names above keeps this module independently useful to future callers.
  documentPages: StructuredCoiDocument["pages"];
  readingProvenance: StructuredCoiField[];
  documentIssues: string[];
  requiresDocumentReview: boolean;
};

type RunnerField = Omit<StructuredCoiField, "page">;
type RunnerPage = {
  page: number;
  width: number;
  height: number;
  hasRasterContent: boolean;
  hasOtherPaint: boolean;
  text: Array<{ text: string; x: number; y: number; width: number; height: number }>;
  fields: RunnerField[];
};
type RunnerResult = {
  pageCount: number;
  pages: RunnerPage[];
  rawAppearanceInspection: string;
};

function runnerPath() {
  return join(dirname(fileURLToPath(import.meta.url)), "coi-pdf-structured-page-runner.mjs");
}

function clean(value: string | string[] | null | undefined) {
  const text = Array.isArray(value) ? value.join("; ") : value;
  const trimmed = text?.replace(/\s+/g, " ").trim();
  return trimmed || null;
}

function normalized(value: string | null | undefined) {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isoDate(value: string | null) {
  if (!value) return null;
  const match = value.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/) ??
    value.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (!match) return null;
  const [year, month, day] = match[1].length === 4
    ? [match[1], match[2], match[3]]
    : [match[3], match[1], match[2]];
  const parsed = new Date(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T00:00:00Z`);
  return Number.isNaN(parsed.valueOf()) ? null : `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function fieldEvidence(page: number, field: StructuredCoiField, value = clean(field.value)) {
  const location = field.rect ? ` @ ${field.rect.map((item) => Math.round(item)).join(",")}` : "";
  // Annotation ids and rectangles are stable direct-reader bindings. Keep them
  // with every value so a later policy-number correction cannot silently reuse
  // checkbox evidence from a different source row.
  return `${field.name ?? "unnamed"} [field ${field.id}]${location}: ${value ?? "blank"}`.slice(0, 500);
}

function emptyExtraction(): StructuredCoiExtraction {
  return {
    documentType: "coi", insuredLegalName: null, insuredDbas: [], insuredAddress: null,
    certificateHolder: null, agencyName: null, agencyAddress: null, producerName: null,
    issueDate: null, insurers: [], policies: [], uncertainFields: [], evidence: [],
  };
}

function fieldAlias(field: Pick<StructuredCoiField, "name">) {
  const name = normalized(field.name);
  // Canonical names in the supplied ACORD 25 PDFs include the stable XFA-like
  // `F[0].P1[0]` prefix and an instance suffix such as `_A[0]`.
  return name.replace(/^f0p10/, "").replace(/[a-z]0$/, "");
}

function fieldLeafAlias(field: StructuredCoiField) {
  const leaf = field.name?.split(".").at(-1) ?? "";
  return normalized(leaf).replace(/[a-z]0$/, "");
}

function hasFieldAlias(field: StructuredCoiField, aliases: readonly string[]) {
  return aliases.includes(fieldAlias(field)) || aliases.includes(fieldLeafAlias(field));
}

function firstField(fields: StructuredCoiField[], aliases: readonly string[]) {
  return fields.find((field) => hasFieldAlias(field, aliases) && clean(field.value));
}

const INSURER_ROSTER_LETTERS = ["A", "B", "C", "D", "E", "F"] as const;
type InsurerRosterLetter = typeof INSURER_ROSTER_LETTERS[number];

function insurerRosterLetter(field: Pick<StructuredCoiField, "name">): InsurerRosterLetter | null {
  const compact = normalized(field.name);
  // ACORD producers use several equivalent names for these six fields:
  // InsurerA, InsurerFullName_A[0], and InsurerA_FullName[0] are all seen in
  // otherwise identical forms. Match the semantic field, rather than relying
  // on a populated value or on one particular XFA naming convention.
  const match = [
    /insurer(?:fullname|name)?([a-f])(?:fullname|name)?0?$/,
    /insurer([a-f])(?:fullname|name)?0?$/,
    /insurer(?:fullname|name)?0?([a-f])$/,
  ].map((pattern) => pattern.exec(compact)).find(Boolean);
  const letter = match?.[1]?.toUpperCase();
  return letter && INSURER_ROSTER_LETTERS.includes(letter as InsurerRosterLetter)
    ? letter as InsurerRosterLetter
    : null;
}

function insurerNaicRosterLetter(field: Pick<StructuredCoiField, "name">): InsurerRosterLetter | null {
  const compact = normalized(field.name);
  const match = [
    /insurer(?:fullname|name)?([a-f])(?:naic|naiccode|naicnumber)0?$/,
    /insurer([a-f])(?:naic|naiccode|naicnumber)0?$/,
    /insurer(?:naic|naiccode|naicnumber)([a-f])0?$/,
    /insurer(?:fullname|name)?(?:naic|naiccode|naicnumber)0?([a-f])$/,
  ].map((pattern) => pattern.exec(compact)).find(Boolean);
  const letter = match?.[1]?.toUpperCase();
  if (letter && INSURER_ROSTER_LETTERS.includes(letter as InsurerRosterLetter)) {
    return letter as InsurerRosterLetter;
  }
  // The older reader supported the compact InsurerNAICCode plus an XFA
  // instance suffix. Retain that exact form while adding the semantic forms
  // above.
  if (fieldAlias(field) === "insurernaiccode") {
    const suffix = /_([A-F])\[\d+\]$/i.exec(field.name ?? "")?.[1]?.toUpperCase();
    return suffix && INSURER_ROSTER_LETTERS.includes(suffix as InsurerRosterLetter)
      ? suffix as InsurerRosterLetter
      : null;
  }
  return null;
}

function rosterFieldAppearanceIsReadable(field: StructuredCoiField) {
  if (field.vAndAppearanceConflict || field.appearanceComparison === "conflict") return false;
  const value = clean(field.value);
  if (value) {
    // A populated roster name must have a directly comparable rendered
    // appearance. A /V-only widget is not enough to prove what was visible.
    return field.appearanceComparison === "consistent";
  }
  // PDF.js reports an empty text-only appearance stream as unavailable because
  // it has no glyphs to compare. Its retained AP plus an empty /V is direct
  // proof of a blank slot only when the runner saw no non-text paint; a widget
  // without an AP (or with an image/path AP) cannot prove intentional blankness.
  return field.hasAppearance && !field.appearanceHasNonTextPaint && field.appearanceText === null &&
    (field.rawV === null || clean(field.rawV) === null);
}

function rosterEvidence(page: number, letter: InsurerRosterLetter, field: StructuredCoiField) {
  const value = clean(field.value) ?? "blank";
  return {
    page,
    text: `INSURER ${letter}: ${value}; ${fieldEvidence(page, field, value)}; appearance ${
      field.appearanceComparison
    }${field.appearanceHasNonTextPaint ? "; non-text paint" : ""}${
      field.vAndAppearanceConflict ? "; conflict" : ""
    }`.slice(0, 500),
  };
}

function insurerRosterObservation(
  page: RunnerPage,
  pageFields: StructuredCoiField[],
): StructuredInsurerRosterObservation {
  const fieldsByLetter = new Map<InsurerRosterLetter, StructuredCoiField[]>();
  for (const field of pageFields) {
    const letter = insurerRosterLetter(field);
    if (!letter) continue;
    const fields = fieldsByLetter.get(letter) ?? [];
    fields.push(field);
    fieldsByLetter.set(letter, fields);
  }

  const evidence = INSURER_ROSTER_LETTERS.flatMap((letter) => {
    const fields = fieldsByLetter.get(letter) ?? [];
    return fields.map((field) => rosterEvidence(page.page, letter, field));
  });
  if (!evidence.length) {
    evidence.push({
      page: page.page,
      text: "Insurer roster A-F fields were not directly retained; visual read required.".slice(0, 500),
    });
  }
  const missing = INSURER_ROSTER_LETTERS.filter((letter) => !fieldsByLetter.has(letter));
  const duplicate = INSURER_ROSTER_LETTERS.some((letter) => (fieldsByLetter.get(letter)?.length ?? 0) > 1);
  if (missing.length || duplicate) {
    return { status: "unknown", evidence };
  }
  if (INSURER_ROSTER_LETTERS.some((letter) => !rosterFieldAppearanceIsReadable(fieldsByLetter.get(letter)![0]!))) {
    return { status: "unreadable", evidence };
  }
  return { status: "complete", evidence };
}

function insurerLetterEvidence(page: number, field: StructuredCoiField) {
  const value = clean(field.value);
  const original = fieldEvidence(page, field, value ?? "blank");
  const observed = value ?? "blank";
  return `INSR LTR: ${observed}; ${original}; /V=${field.rawV ?? "null"}; appearance=${
    field.appearanceText ?? "blank"
  }; comparison=${field.appearanceComparison}${field.appearanceHasNonTextPaint ? "; non-text paint" : ""}${
    field.vAndAppearanceConflict ? "; conflict" : ""
  }`.slice(0, 500);
}

function insurerLetterObservation(
  page: number,
  field: StructuredCoiField,
): StructuredInsurerLetterObservation {
  const value = clean(field.value);
  const evidence = { page, text: insurerLetterEvidence(page, field) };
  if (field.vAndAppearanceConflict || field.appearanceComparison === "conflict") {
    return { state: "unreadable", evidence };
  }
  if (value) {
    // A populated direct value is readable when its appearance agrees, or
    // when the widget has no appearance at all (there is no contrary visual
    // source). An unavailable appearance is not safe to call present.
    return {
      state: field.appearanceComparison === "consistent" ||
        field.appearanceComparison === "not-applicable"
        ? "present"
        : "unreadable",
      evidence,
    };
  }
  const blankIsObserved = field.hasAppearance && !field.appearanceHasNonTextPaint &&
    field.appearanceText === null &&
    (field.rawV === null || clean(field.rawV) === null);
  return { state: blankIsObserved ? "blank" : "unreadable", evidence };
}

const coverageDefinitions = [
  { coverage: "Commercial General Liability", fieldToken: "generalliability", match: /commercialgeneralliability|generalliability|\bgl\b/i },
  { coverage: "Automobile Liability", fieldToken: "automobileliability", match: /automobileliability|autoliability|\bauto\b/i },
  { coverage: "Umbrella Liability", fieldToken: "umbrellaliability", match: /umbrellaliability|excessliability|\bumbrella\b|\bexcess\b/i },
  { coverage: "Workers Compensation", fieldToken: "workerscompensation", match: /workerscompensation|workerscomp|workcomp|\bwc\b/i },
] as const;

const selections: Array<{ selection: CoiCheckboxSelection; aliases: readonly string[] }> = [
  { selection: "Any Auto", aliases: ["anyauto", "vehicleanyautoindicator"] }, { selection: "Owned Auto", aliases: ["ownedauto", "vehicleownedautosindicator"] },
  { selection: "Scheduled Auto", aliases: ["scheduledauto", "vehiclescheduledautosindicator"] }, { selection: "Hired Auto", aliases: ["hiredauto", "vehiclehiredautosindicator"] },
  { selection: "Non-Owned Auto", aliases: ["nonownedauto", "vehiclenonownedautosindicator"] }, { selection: "Claims-Made", aliases: ["claimsmade", "generalliabilityclaimsmadeindicator", "umbrellaliabilityclaimsmadeindicator"] },
  { selection: "Occurrence", aliases: ["occurrence", "occur", "generalliabilityoccurrenceindicator", "umbrellaliabilityoccurrenceindicator"] }, { selection: "Umbrella", aliases: ["umbrella"] },
  { selection: "Excess Liability", aliases: ["excessliability", "excess"] }, { selection: "Policy Aggregate", aliases: ["policyaggregate"] },
  { selection: "Project Aggregate", aliases: ["projectaggregate"] }, { selection: "Location Aggregate", aliases: ["locationaggregate"] },
  { selection: "Per Statute", aliases: ["perstatute"] }, { selection: "Other", aliases: ["other"] },
  { selection: "Follow Form", aliases: ["followform"] }, { selection: "Additional Insured", aliases: ["additionalinsured", "addlinsd", "certificateofinsurancegeneralliabilityadditionalinsuredcode", "certificateofinsuranceautomobileliabilityadditionalinsuredcode", "certificateofinsuranceumbrellaliabilityadditionalinsuredcode", "certificateofinsuranceworkerscompensationadditionalinsuredcode"] },
  { selection: "Waiver of Subrogation", aliases: ["waiverofsubrogation", "subrwvd", "policygeneralliabilitysubrogationwaivedcode", "policyautomobileliabilitysubrogationwaivedcode", "policyumbrellaliabilitysubrogationwaivedcode", "policyworkerscompensationsubrogationwaivedcode"] },
];

function selectionState(
  field: StructuredCoiField,
  selection: CoiCheckboxSelection,
): CoiCheckboxAudit[number]["state"] {
  // A disagreement or an unavailable positive button comparison remains a
  // visual-review issue even when one PDF representation happens to be useful.
  if (field.vAndAppearanceConflict || field.appearanceComparison === "conflict") {
    return "unclear";
  }
  const value = clean(field.rawAS ?? field.rawV ?? field.value);
  if (!value || /^off$/i.test(value)) return "unmarked";
  if (field.appearanceComparison === "unavailable") return "unclear";
  if (field.checkBox || field.radioButton) {
    // A checked PDF button can use an arbitrary export name (ACORD commonly
    // uses `1`), but it is trustworthy only when /V and /AS agree.
    return field.rawAS !== null && field.rawV !== null &&
      normalized(field.rawAS) === normalized(field.rawV)
      ? "checked"
      : "unclear";
  }
  const directText = normalized(value);
  // These are finite, textual status tokens. Do not apply them to a native
  // button's arbitrary export name: a selected button whose export is `No`,
  // for example, is still a selected button when /V and /AS agree.
  if (["no", "n", "false", "0", "unselected", "unchecked"].includes(directText)) {
    return "unmarked";
  }
  if (["x", "yes", "true", "checked", "1"].includes(directText)) return "checked";
  // ACORD's ADDL INSD and SUBR WVD cells conventionally use Y as a textual
  // affirmative. It must not be generalized to ordinary coverage options.
  if (
    directText === "y" &&
    (selection === "Additional Insured" || selection === "Waiver of Subrogation")
  ) {
    return "checked";
  }
  return "unclear";
}

const limitLabels: Array<{ type: string; aliases: readonly string[] }> = [
  { type: "Each Occurrence", aliases: ["eachoccurrence", "generalliabilityeachoccurrencelimitamount"] },
  { type: "Damage To Rented Premises", aliases: ["damagetorentedpremises", "damagetorented"] },
  { type: "Medical Expense", aliases: ["medicalexpense", "medexp"] },
  { type: "Personal And Advertising Injury", aliases: ["personalandadvertisinginjury", "personalinjury"] },
  { type: "General Aggregate", aliases: ["generalaggregate", "generalliabilitygeneralaggregatelimitamount"] },
  { type: "Products-Completed Operations Aggregate", aliases: ["productscompletedoperationsaggregate", "productscompleted", "productscompop"] },
  { type: "Combined Single Limit", aliases: ["combinedsinglelimit", "vehiclecombinedsinglelimiteachaccidentamount"] },
  { type: "Bodily Injury Per Person", aliases: ["bodilyinjuryperperson"] },
  { type: "Bodily Injury Per Accident", aliases: ["bodilyinjuryperaccident"] },
  { type: "Property Damage", aliases: ["propertydamage"] },
  { type: "Each Accident", aliases: ["eachaccident"] },
  { type: "Disease Each Employee", aliases: ["diseaseeachemployee"] },
  { type: "Disease Policy Limit", aliases: ["diseasepolicylimit"] },
];

type CoiLimit = CoiExtraction["policies"][number]["limits"][number];

function directLimit(
  value: string,
  type: string,
  field: StructuredCoiField,
  page: RunnerPage,
): CoiLimit {
  const numeric = value.replace(/[$,\s]/g, "");
  const [left, bottom, right, top] = field.rect ?? [0, 0, 0, 0];
  const centerY = (bottom + top) / 2;
  // A numeric field is not necessarily USD. ACORD prints the currency marker
  // immediately to the left of dollar-denominated limit cells.
  const hasPrintedDollar = Boolean(field.rect && page.text.some((item) =>
    item.text.trim() === "$" && Math.abs(item.y - centerY) <= 10 &&
    item.x <= left && left - item.x <= 14 && right > left,
  ));
  const evidence = { page: page.page, text: fieldEvidence(page.page, field, value) };
  if (/^\d+(?:\.\d+)?$/.test(numeric) && hasPrintedDollar) {
    return { type, amount: Number(numeric), statedValue: null, currency: "USD", evidence };
  }
  return { type, amount: null, statedValue: value, currency: null, evidence };
}

function printableRows(page: RunnerPage) {
  const rows: Array<{ text: string; x: number; y: number }> = [];
  for (const item of [...page.text].sort((left, right) => right.y - left.y || left.x - right.x)) {
    const row = rows.find((candidate) => Math.abs(candidate.y - item.y) <= 3);
    if (row) row.text += ` ${item.text}`;
    else rows.push({ text: item.text, x: item.x, y: item.y });
  }
  return rows;
}

function closestCoverage(page: RunnerPage, field: StructuredCoiField) {
  if (!field.rect) return null;
  const center = (field.rect[1] + field.rect[3]) / 2;
  const labels = printableRows(page)
    .map((item) => ({ item, normalized: normalized(item.text) }))
    .flatMap(({ item, normalized: label }) => coverageDefinitions
      .filter((definition) => definition.match.test(label))
      .map((definition) => ({ ...definition, distance: Math.abs(item.y - center) })));
  const declaredCoverage = coverageDefinitions.find((definition) => fieldAlias(field).includes(definition.fieldToken));
  const declaredLabel = labels
    .filter((label) => label.coverage === declaredCoverage?.coverage)
    .sort((left, right) => left.distance - right.distance)[0];
  if (declaredCoverage && declaredLabel && declaredLabel.distance <= 65) return declaredCoverage.coverage;
  const closest = labels.sort((left, right) => left.distance - right.distance)[0];
  return closest && closest.distance <= 48 ? closest.coverage : null;
}

function fieldsForCoverage(page: RunnerPage, fields: StructuredCoiField[], coverage: string) {
  // A recognizable field name is useful corroboration, but it is not enough:
  // PDF producers frequently reuse names, and a moved widget must not become
  // a trusted coverage-row selection.
  return fields.filter((field) => closestCoverage(page, field) === coverage);
}

function selectionIsAligned(
  page: RunnerPage,
  field: StructuredCoiField,
  selection: { selection: CoiCheckboxSelection; aliases: readonly string[] },
) {
  if (!field.rect) return false;
  const [left, bottom, right, top] = field.rect;
  const centerY = (bottom + top) / 2;
  const centerX = (left + right) / 2;
  const labels = page.text.filter((item) => selection.aliases.includes(normalized(item.text)));
  // Do not let a field name override a closer, explicit printed option label.
  // This is deliberately bounded and opportunistic: PDFs can split labels
  // across text items, so missing target text does not by itself fail an
  // otherwise standardized ACORD-column check.
  const optionLabels = page.text.flatMap((item) => selections
    .filter((candidate) => candidate.aliases.includes(normalized(item.text)))
    .map((candidate) => ({ item, selection: candidate.selection })));
  const targetHasSameBaselineLabel = optionLabels.some((candidate) =>
    candidate.selection === selection.selection && Math.abs(candidate.item.y - centerY) <= 18,
  );
  const nearbyOptionLabels = optionLabels.filter(({ item }) =>
    Math.abs(item.y - centerY) <= (targetHasSameBaselineLabel ? 18 : 60),
  );
  const nearestTargetLabel = nearbyOptionLabels
    .filter((candidate) => candidate.selection === selection.selection)
    .sort((left, right) =>
      Math.abs(left.item.x - centerX) - Math.abs(right.item.x - centerX))[0];
  // For ordinary inline labels compare only their shared row. For a standard
  // ACORD column header, compare the header's own row instead of unrelated
  // inline controls below it.
  const comparableOptionLabels = nearestTargetLabel
    ? nearbyOptionLabels.filter((candidate) =>
      targetHasSameBaselineLabel ||
      Math.abs(candidate.item.y - nearestTargetLabel.item.y) <= 18,
    )
    : [];
  const nearestTargetDistance = nearestTargetLabel
    ? Math.abs(nearestTargetLabel.item.x - centerX)
    : null;
  const nearerDifferentOption = nearestTargetDistance !== null &&
    comparableOptionLabels.some((candidate) =>
      candidate.selection !== selection.selection &&
      Math.abs(candidate.item.x - centerX) + 3 < nearestTargetDistance,
    );
  if (nearerDifferentOption) return false;
  // ACORD widgets sit on the same horizontal baseline as their printed label.
  // A named field in another column/row is not adequate evidence on its own.
  if (labels.some((label) => Math.abs(label.y - centerY) <= 18 &&
    label.x >= left - 28 && label.x <= right + 220)) return true;
  // ACORD 25 prints ADDL INSD/SUBR WVD and auto-option labels once in a
  // column header, above the individual policy row. For explicit ACORD field
  // aliases, require that standardized column, not merely the field name.
  const inAcordColumn = (
    (selection.selection === "Additional Insured" && left >= 170 && right <= 200) ||
    (selection.selection === "Waiver of Subrogation" && left >= 190 && right <= 220) ||
    (selection.selection === "Occurrence" && left >= 105 && right <= 140) ||
    (selection.selection === "Claims-Made" && left >= 60 && right <= 105) ||
    (["Any Auto", "Owned Auto", "Scheduled Auto", "Hired Auto", "Non-Owned Auto"].includes(selection.selection) &&
      left >= 30 && right <= 125)
  );
  return inAcordColumn && page.text.some((item) => /coverage|policy\s+number/i.test(item.text));
}

function acroformCertificate(page: RunnerPage) {
  const text = page.text.map((item) => item.text).join(" ").replace(/\s+/g, " ");
  const hasAcord25Field = page.fields.some((field) =>
    ["formcompletiondate", "namedinsuredfullname", "policygeneralliabilitypolicynumberidentifier"]
      .includes(fieldAlias(field)),
  );
  return (/certificate\s+of\s+liability\s+insurance/i.test(text) ||
    (hasAcord25Field && /\binsured\b/i.test(text) && /\bcoverages\b/i.test(text))) &&
    page.fields.length > 0;
}

function buildCertificate(id: string, page: RunnerPage, allFields: StructuredCoiField[]) {
  const extraction = emptyExtraction();
  const issues: string[] = [];
  const pageFields = allFields.filter((field) => field.page === page.page);
  const evidence = (field: StructuredCoiField, value?: string | null) => ({
    page: page.page, text: fieldEvidence(page.page, field, value),
  });
  const insured = firstField(pageFields, ["insured", "insuredname", "namedinsured", "insuredlegalname", "namedinsuredfullname"]);
  const insuredAddress = firstField(pageFields, ["insuredaddress", "insuredaddr", "namedinsuredmailingaddresslineone"]);
  const holder = firstField(pageFields, ["certificateholder", "holder", "certificateholderfullname"]);
  const producer = firstField(pageFields, ["producer", "producername", "producerfullname"]);
  const agency = firstField(pageFields, ["agency", "agencyname"]);
  const agencyAddress = firstField(pageFields, ["agencyaddress", "agencyaddr", "produceraddress", "produceraddr", "producermailingaddresslineone"]);
  const date = firstField(pageFields, ["date", "issuedate", "certificatedate", "formcompletiondate"]);
  extraction.insuredLegalName = insured ? clean(insured.value) : null;
  extraction.insuredAddress = insuredAddress ? clean(insuredAddress.value) : null;
  extraction.certificateHolder = holder ? clean(holder.value) : null;
  extraction.producerName = producer ? clean(producer.value) : null;
  extraction.agencyName = agency ? clean(agency.value) : null;
  extraction.agencyAddress = agencyAddress ? clean(agencyAddress.value) : null;
  extraction.issueDate = date ? isoDate(clean(date.value)) : null;
  for (const field of [insured, insuredAddress, holder, producer, agency, agencyAddress, date]) {
    if (field && clean(field.value)) extraction.evidence.push(evidence(field));
  }

  const insurerRoster: Array<{
    letter: string;
    carrier: string; naic: string | null; evidence: { page: number; text: string };
  }> = [];
  for (const field of pageFields) {
    const letter = insurerRosterLetter(field);
    const value = clean(field.value);
    if (letter && value) {
      // Preserve duplicate letter rows rather than overwriting one in a Map.
      // The downstream resolver will fail closed on conflicting/duplicate
      // roster evidence; silently retaining the last field is unsafe.
      insurerRoster.push({ letter, carrier: value, naic: null, evidence: evidence(field) });
      extraction.insurers.push(value);
      extraction.evidence.push(evidence(field));
    }
  }
  for (const field of pageFields) {
    const letter = insurerNaicRosterLetter(field);
    if (!letter) continue;
    const naic = clean(field.value);
    const matching = insurerRoster.filter((entry) => entry.letter === letter);
    // NAIC is only attributable where the letter identifies exactly one
    // roster line. A duplicate line remains intentionally ambiguous.
    if (matching.length === 1 && naic) matching[0]!.naic = naic;
  }
  extraction.insurers = [...new Set(extraction.insurers)];
  extraction.insurerRoster = insurerRoster;
  const rosterObservation = insurerRosterObservation(page, pageFields);
  extraction.insurerRosterObservation = rosterObservation;

  const policyRows: Array<{
    policy: CoiExtraction["policies"][number];
    selections: Array<{
      field: StructuredCoiField;
      selection: CoiCheckboxSelection;
      state: CoiCheckboxAudit[number]["state"];
      aligned: boolean;
    }>;
  }> = [];
  for (const definition of coverageDefinitions) {
    const rowFields = fieldsForCoverage(page, pageFields, definition.coverage);
    const policyNumber = firstField(rowFields, ["policynumber", "policyno", "policynum", "policy", "policygeneralliabilitypolicynumberidentifier", "policyautomobileliabilitypolicynumberidentifier", "policyumbrellaliabilitypolicynumberidentifier", "policyworkerscompensationpolicynumberidentifier"]);
    const effective = firstField(rowFields, ["effectivedate", "effective", "effdate", "policygeneralliabilityeffectivedate", "policyautomobileliabilityeffectivedate", "policyumbrellaliabilityeffectivedate", "policyworkerscompensationeffectivedate"]);
    const expiration = firstField(rowFields, ["expirationdate", "expiration", "expirydate", "expiry", "expdate", "policygeneralliabilityexpirationdate", "policyautomobileliabilityexpirationdate", "policyumbrellaliabilityexpirationdate", "policyworkerscompensationexpirationdate"]);
    const insurerLetterAliases = [
      "insurerletter", "insrltr", "carrierletter",
      "policygeneralliabilityinsurerlettercode", "generalliabilityinsurerlettercode",
      "policyautomobileliabilityinsurerlettercode", "automobileliabilityinsurerlettercode",
      "vehicleinsurerlettercode",
      "policyumbrellaliabilityinsurerlettercode", "umbrellaliabilityinsurerlettercode",
      "policyworkerscompensationinsurerlettercode", "workerscompensationinsurerlettercode",
    ];
    // Unlike ordinary fields, a blank INSR LTR is material source evidence.
    const insurerLetter = rowFields.find((field) => hasFieldAlias(field, insurerLetterAliases));
    const carrier = firstField(rowFields, ["carrier", "carriername", "insurername"]);
    const directNaic = firstField(rowFields, [
      "naic", "naiccode", "naicnumber", "naicidentifier",
      "carriernaic", "carriernaiccode",
      "policynaic", "policynaiccode",
      "generalliabilitynaic", "generalliabilitynaiccode",
      "automobileliabilitynaic", "automobileliabilitynaiccode",
      "umbrellaliabilitynaic", "umbrellaliabilitynaiccode",
      "workerscompensationnaic", "workerscompensationnaiccode",
      "policygeneralliabilitynaiccode", "policygeneralliabilityinsurernaiccode",
      "policyautomobileliabilitynaiccode", "policyautomobileliabilityinsurernaiccode",
      "policyumbrellaliabilitynaiccode", "policyumbrellaliabilityinsurernaiccode",
      "policyworkerscompensationnaiccode", "policyworkerscompensationinsurernaiccode",
    ]);
    const directLimits: Array<{ field: StructuredCoiField; limit: CoiLimit }> = [];
    for (const { type, aliases } of limitLabels) {
      const limitField = rowFields.find((field) => hasFieldAlias(field, aliases) && clean(field.value));
      const value = limitField && clean(limitField.value);
      if (limitField && value) directLimits.push({
        field: limitField,
        limit: directLimit(value, type, limitField, page),
      });
    }
    const rowSelections = selections.flatMap((selection) => {
      const field = rowFields.find((candidate) => hasFieldAlias(candidate, selection.aliases));
      if (!field) return [];
      const aligned = selectionIsAligned(page, field, selection);
      return [{
        field,
        selection: selection.selection,
        aligned,
        state: aligned ? selectionState(field, selection.selection) : "unclear" as const,
      }];
    });
    // A preprinted ACORD row often has empty widgets. Do not manufacture a
    // policy from those template fields, but retain an actual limit (including
    // zero) or a directly supported affirmative selection even without a
    // policy number, dates, or carrier.
    const populated = [policyNumber, effective, expiration, carrier]
      .some((field) => field && clean(field.value)) ||
      directLimits.length > 0 ||
      rowSelections.some((item) => item.state === "checked");
    if (!populated) continue;
    const letterObservation = insurerLetter
      ? insurerLetterObservation(page.page, insurerLetter)
      : undefined;
    const rowEvidence = [
      policyNumber, effective, expiration, insurerLetter, carrier, directNaic,
      ...directLimits.map((item) => item.field),
      ...rowSelections.filter((item) => item.state === "checked").map((item) => item.field),
    ]
      .filter((field): field is StructuredCoiField => Boolean(field && (
        field === insurerLetter || clean(field.value)
      )))
      .map((field) => evidence(field))
      .filter((item, index, values) => values.findIndex((candidate) => candidate.text === item.text) === index)
      .slice(0, 20);
    if (letterObservation && !rowEvidence.some((item) => item.text === letterObservation.evidence.text)) {
      if (rowEvidence.length >= 20) rowEvidence.pop();
      rowEvidence.push(letterObservation.evidence);
    }
    const insurerLetterValue = clean(insurerLetter?.value);
    const rosterMatches = insurerLetterValue
      ? insurerRoster.filter((entry) => entry.letter === insurerLetterValue.toUpperCase())
      : [];
    const roster = rosterMatches.length === 1 ? rosterMatches[0] : undefined;
    const policy: StructuredCoiPolicy = {
      coverage: definition.coverage,
      // A populated INSR LTR is an explicit row-to-roster binding. Do not
      // infer one from a blank letter or roster order, and prefer a direct row
      // carrier field where the form supplies it.
      carrier: clean(carrier?.value) ?? roster?.carrier ?? null,
      // A row-level NAIC remains authoritative evidence even when INSR LTR is
      // blank; dropping it would hide a conflict the resolver must review.
      carrierIdentifier: clean(directNaic?.value) ?? roster?.naic ?? null,
      insurerLetter: insurerLetter ? (insurerLetterValue?.toUpperCase() ?? null) : undefined,
      ...(letterObservation ? { insurerLetterObservation: letterObservation } : {}),
      policyNumber: clean(policyNumber?.value) ?? null,
      effectiveDate: isoDate(clean(effective?.value) ?? null),
      expirationDate: isoDate(clean(expiration?.value) ?? null),
      formBasis: null,
      limits: directLimits.map((item) => item.limit),
      evidence: rowEvidence,
    };
    policyRows.push({ policy, selections: rowSelections });
  }
  extraction.policies = policyRows.map((item) => item.policy);

  const checkboxAudit: CoiCheckboxAudit = [];
  for (const [policyIndex, row] of policyRows.entries()) {
    for (const item of row.selections) {
      checkboxAudit.push({
        policyIndex, selection: item.selection,
        state: item.state,
        evidence: {
          page: page.page,
          text: `${item.selection}: ${fieldEvidence(page.page, item.field)}; structured state ${item.state}`.slice(0, 500),
        },
      });
      if (!item.aligned) {
        issues.push(`Field ${item.field.name ?? item.field.id} is not aligned with the printed ${item.selection} label; its state is not trusted.`);
      } else if (item.state === "unclear") {
        issues.push(`Field ${item.field.name ?? item.field.id} has an unrecognized or unverifiable value for ${item.selection}; visual fallback is required.`);
      }
    }
  }
  for (const field of pageFields.filter((item) => item.vAndAppearanceConflict)) {
    issues.push(field.checkBox || field.radioButton
      ? `Field ${field.name ?? field.id} has conflicting /V (${field.rawV}) and /AS (${field.rawAS}) states.`
      : `Field ${field.name ?? field.id} has a rendered appearance (${field.appearanceText}) that conflicts with /V (${field.rawV}).`);
  }
  if (!extraction.insuredLegalName) issues.push("Recognized ACORD form has no directly readable insured field.");
  if (!extraction.policies.length) issues.push("Recognized ACORD form has no safely mapped policy rows.");
  if (rosterObservation.status !== "complete") {
    issues.push(`Insurer roster A-F source proof is ${rosterObservation.status}; visual fallback is required.`);
  }
  for (const policy of extraction.policies) {
    if (
      policy.insurerLetterObservation?.state === "unreadable" ||
      policy.insurerLetterObservation?.state === "unknown"
    ) {
      issues.push(`Policy ${policy.coverage ?? "unknown"} has an unreadable INSR LTR field; visual fallback is required.`);
    }
  }
  return { id, pages: [page.page], extraction, checkboxAudit, method: "acroform" as const, issues };
}

function isBlank(page: RunnerPage) {
  return page.text.length === 0 && page.fields.length === 0 && !page.hasRasterContent && !page.hasOtherPaint;
}

function exactContinuationCertificate(page: RunnerPage, certificates: StructuredCoiDocument["certificates"]) {
  const text = page.text.map((item) => item.text).join(" ");
  if (!/\b(continuation|schedule|endorsement)\b/i.test(text)) return null;
  const matching = certificates.filter((certificate) => certificate.extraction.policies
    .map((policy) => policy.policyNumber)
    .filter((number): number is string => Boolean(number))
    .some((number) => text.includes(number)));
  return matching.length === 1 ? matching[0] : null;
}

function classify(result: RunnerResult): StructuredCoiDocument {
  const fields = result.pages.flatMap((page) => page.fields.map((field) => ({
    ...field,
    rect: field.rect as StructuredCoiField["rect"],
    page: page.page,
  })));
  const certificates: StructuredCoiDocument["certificates"] = [];
  const pages: StructuredCoiDocument["pages"] = [];
  const issues: string[] = [];
  for (const page of result.pages) {
    if (acroformCertificate(page)) {
      const certificate = buildCertificate(`certificate-${certificates.length + 1}`, page, fields);
      certificates.push(certificate);
      pages.push({ page: page.page, kind: "certificate", certificateId: certificate.id, evidence: "ACORD certificate title and AcroForm widgets." });
    } else if (isBlank(page)) {
      pages.push({ page: page.page, kind: "blank", certificateId: null, evidence: "No embedded text or AcroForm widgets." });
    } else {
      pages.push({ page: page.page, kind: "unknown", certificateId: null, evidence: "No recognized fillable ACORD certificate signature." });
    }
  }
  for (const page of result.pages) {
    const record = pages.find((item) => item.page === page.page);
    if (!record || record.kind !== "unknown") continue;
    const certificate = exactContinuationCertificate(page, certificates);
    if (certificate) {
      certificate.pages.push(page.page);
      record.kind = "continuation";
      record.certificateId = certificate.id;
      record.evidence = "Continuation/schedule text repeats exactly one extracted policy number.";
    }
  }
  const visuallyUnresolvedPages = pages.filter((page) =>
    page.kind === "unknown" || page.kind === "continuation",
  );
  if (visuallyUnresolvedPages.length) {
    // A direct roster read is a document-level claim. Even when the six
    // widgets on one certificate are perfect, an unknown or continuation page
    // can add insurer rows or policies that the structured reader did not see.
    // Keep certificates independent, but do not call any one of them complete
    // until visual extraction has read those pages.
    for (const certificate of certificates) {
      const observation = certificate.extraction.insurerRosterObservation;
      if (!observation || observation.status !== "complete") continue;
      certificate.extraction.insurerRosterObservation = {
        status: "unknown",
        evidence: [
          ...observation.evidence,
          ...visuallyUnresolvedPages.map((page) => ({
            page: page.page,
            text: `Structured insurer roster proof blocked: page ${page.page} is ${page.kind}; visual read required.`.slice(0, 500),
          })),
        ].slice(0, 25),
      };
      certificate.issues.push(
        "Insurer roster proof is incomplete because the document contains an unknown or continuation page; visual fallback is required.",
      );
    }
  }
  for (const field of fields.filter((field) => field.vAndAppearanceConflict)) {
    issues.push(field.checkBox || field.radioButton
      ? `PDF form conflict on page ${field.page}: ${field.name ?? field.id} has /V and /AS disagreement.`
      : `PDF form conflict on page ${field.page}: ${field.name ?? field.id} has a rendered appearance that differs from /V.`);
  }
  const unverifiableButtons = fields.filter((field) =>
    (field.checkBox || field.radioButton) &&
    (field.rawAS === null || (field.rawV === null && !/^off$/i.test(field.rawAS))),
  );
  if (unverifiableButtons.length) {
    issues.push(`${unverifiableButtons.length} checkbox/radio widget appearance state${unverifiableButtons.length === 1 ? "" : "s"} cannot be compared to /V; visual fallback is required.`);
  }
  const unavailableTextAppearances = fields.filter((field) =>
    field.type === "Tx" && field.hasAppearance && clean(field.value) !== null &&
    field.appearanceComparison === "unavailable",
  );
  if (unavailableTextAppearances.length) {
    issues.push(`${unavailableTextAppearances.length} populated text widget appearance${unavailableTextAppearances.length === 1 ? "" : "s"} cannot be compared to its value; visual fallback is required.`);
  }
  if (!certificates.length) issues.push("No recognized fillable ACORD certificate was found; preserve fields and use visual extraction.");
  // Association alone does not read a schedule's limits or endorsements.
  // Let the visual path read every continuation before treating the file as complete.
  const needsVisualFallback = pages.some((page) => page.kind === "unknown" || page.kind === "continuation") ||
    fields.some((field) => field.vAndAppearanceConflict) ||
    unverifiableButtons.length > 0 ||
    unavailableTextAppearances.length > 0 ||
    certificates.some((certificate) =>
      certificate.issues.length > 0 ||
      certificate.extraction.insurerRosterObservation?.status !== "complete" ||
      certificate.extraction.policies.some((policy) =>
        policy.insurerLetterObservation?.state === "unreadable" ||
        policy.insurerLetterObservation?.state === "unknown",
      ),
    );
  const document: StructuredCoiDocument = {
    certificates, pages, fields, needsVisualFallback, issues,
    documentPages: pages, readingProvenance: fields, documentIssues: issues,
    requiresDocumentReview: needsVisualFallback || certificates.some((certificate) => certificate.issues.length > 0),
  };
  return document;
}

export async function readStructuredCoiPdf(bytes: Buffer): Promise<StructuredCoiDocument> {
  if (!Buffer.isBuffer(bytes)) throw new TypeError("COI structured PDF reader requires a Buffer.");
  if (!bytes.length) throw new Error("COI structured PDF reader received an empty file.");
  if (bytes.length > MAX_STRUCTURED_PDF_BYTES) throw new Error("COI structured PDF exceeds the 50 MiB extraction limit.");
  const directory = await mkdtemp(join(tmpdir(), "coi-structured-"));
  try {
    const pdfPath = join(directory, "source.pdf");
    await writeFile(pdfPath, bytes);
    const { stdout } = await execFileAsync(process.execPath, [runnerPath(), pdfPath], {
      timeout: STRUCTURED_READER_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
    });
    return classify(JSON.parse(stdout) as RunnerResult);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}