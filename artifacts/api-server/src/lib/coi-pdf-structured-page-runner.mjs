import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [pdfPath] = process.argv.slice(2);
if (!pdfPath) throw new Error("COI structured PDF runner requires a PDF path.");

const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const bytes = await readFile(pdfPath);
const pdfjsRoot = dirname(fileURLToPath(import.meta.resolve("pdfjs-dist/package.json")));

function asText(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(String);
  return value == null ? null : String(value);
}

function objectForAnnotation(source, annotationId) {
  // Annotation ids are PDF indirect object references (for example "42R").
  // This deliberately supports only uncompressed objects. PDF.js remains the
  // authority for all values; this tiny inspection is solely to retain raw
  // /V and /AS provenance when the source makes them directly available.
  const match = /^(\d+)R$/.exec(annotationId ?? "");
  if (!match) return null;
  const expression = new RegExp(
    `(?:^|\\n)${match[1]}\\s+\\d+\\s+obj\\b([\\s\\S]*?)\\bendobj\\b`,
    "m",
  );
  return expression.exec(source)?.[1] ?? null;
}

function pdfToken(object, key) {
  if (!object) return null;
  const name = new RegExp(`/${key}\\s*/([^\\s<>()\\[\\]/]+)`).exec(object);
  if (name) return name[1];
  const literal = new RegExp(`/${key}\\s*\\(([^)]*)\\)`).exec(object);
  return literal ? literal[1].replace(/\\([()\\])/g, "$1") : null;
}

function inheritedValue(source, annotationId, key) {
  const visited = new Set();
  let current = annotationId;
  for (let depth = 0; current && depth < 8 && !visited.has(current); depth += 1) {
    visited.add(current);
    const object = objectForAnnotation(source, current);
    const value = pdfToken(object, key);
    if (value !== null) return value;
    const parent = /\/Parent\s+(\d+)\s+\d+\s+R/.exec(object ?? "");
    current = parent ? `${parent[1]}R` : null;
  }
  return null;
}

function normalizedState(value) {
  if (value == null || /^off$/i.test(value) || value === "") return "off";
  return String(value);
}

function textFromShowText(argument) {
  if (!Array.isArray(argument)) return "";
  return argument.map((glyph) => {
    if (typeof glyph === "string") return glyph;
    return typeof glyph?.unicode === "string" ? glyph.unicode : "";
  }).join("");
}

const sourceText = bytes.toString("latin1");
const sourceIsEncrypted = /\/Encrypt\b/.test(sourceText);
const loadingTask = pdfjs.getDocument({
  data: new Uint8Array(bytes),
  disableWorker: true,
  disableFontFace: true,
  useSystemFonts: false,
  isEvalSupported: false,
  stopAtErrors: true,
  verbosity: 0,
  cMapUrl: `${pathToFileURL(join(pdfjsRoot, "cmaps")).href}/`,
  cMapPacked: true,
  standardFontDataUrl: `${pathToFileURL(join(pdfjsRoot, "standard_fonts")).href}/`,
  wasmUrl: `${pathToFileURL(join(pdfjsRoot, "wasm")).href}/`,
});

let document;
try {
  document = await loadingTask.promise;
  if (document.numPages > 40) {
    throw new Error("COI structured PDF reader supports at most 40 pages.");
  }
  const pages = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const [annotations, textContent] = await Promise.all([
      page.getAnnotations({ intent: "display" }),
      page.getTextContent({ disableNormalization: false }),
    ]);
    // A raster-only scan has no text items or widgets. Inspect the PDF.js
    // operator list so it is never mislabeled as a blank page.
    const operatorList = await page.getOperatorList({ intent: "display" });
    const rasterOperators = [
      pdfjs.OPS.paintImageXObject,
      pdfjs.OPS.paintImageXObjectRepeat,
      pdfjs.OPS.paintJpegXObject,
      pdfjs.OPS.paintInlineImageXObject,
      pdfjs.OPS.paintInlineImageXObjectGroup,
      pdfjs.OPS.paintSolidColorImageMask,
      pdfjs.OPS.paintImageMaskXObject,
      pdfjs.OPS.paintImageMaskXObjectGroup,
      pdfjs.OPS.paintImageMaskXObjectRepeat,
    ].filter((operator) => Number.isInteger(operator));
    const vectorPaintOperators = [
      pdfjs.OPS.stroke, pdfjs.OPS.closeStroke, pdfjs.OPS.fill, pdfjs.OPS.eoFill,
      pdfjs.OPS.fillStroke, pdfjs.OPS.eoFillStroke, pdfjs.OPS.closeFillStroke,
      pdfjs.OPS.closeEOFillStroke, pdfjs.OPS.shadingFill,
      // PDF.js may fold painting into constructPath.
      pdfjs.OPS.constructPath,
    ].filter((operator) => Number.isInteger(operator));
    const appearanceText = new Map();
    const appearanceHasNonTextPaint = new Set();
    let annotationId = null;
    for (let index = 0; index < operatorList.fnArray.length; index += 1) {
      const operator = operatorList.fnArray[index];
      const args = operatorList.argsArray[index];
      if (operator === pdfjs.OPS.beginAnnotation) {
        annotationId = typeof args?.[0] === "string" ? args[0] : null;
      } else if (operator === pdfjs.OPS.endAnnotation) {
        annotationId = null;
      } else if (annotationId && operator === pdfjs.OPS.showText) {
        appearanceText.set(annotationId, `${appearanceText.get(annotationId) ?? ""}${textFromShowText(args?.[0])}`);
      } else if (annotationId &&
        (rasterOperators.includes(operator) || vectorPaintOperators.includes(operator))) {
        // An AP with no showText is not necessarily blank. Retain this small
        // source fact so consumers can distinguish a verified empty text
        // appearance from an image/path/paint AP they cannot read as text.
        appearanceHasNonTextPaint.add(annotationId);
      }
    }
    const fields = annotations
      .filter((annotation) => annotation.subtype === "Widget")
      .map((annotation) => {
        const sourceRawV = inheritedValue(sourceText, annotation.id, "V");
        const rawAS = inheritedValue(sourceText, annotation.id, "AS");
        const fieldValue = asText(annotation.fieldValue);
        const exportValue = asText(annotation.exportValue);
        const isButton = annotation.fieldType === "Btn";
        // Encrypted literal strings cannot be interpreted from source bytes.
        // PDF.js has already decrypted text /V values, so retain that exact
        // logical value rather than reporting ciphertext as a false conflict.
        const rawV = sourceIsEncrypted && !isButton ? fieldValue : sourceRawV;
        const renderedAppearanceText = appearanceText.get(annotation.id)?.replace(/\s+/g, " ").trim() || null;
        const vAndAppearanceConflict = isButton && rawV !== null && rawAS !== null &&
          normalizedState(rawV) !== normalizedState(rawAS) ||
          !isButton && fieldValue !== null && renderedAppearanceText !== null &&
            normalizedState(fieldValue) !== normalizedState(renderedAppearanceText);
        return {
          id: annotation.id,
          name: annotation.fieldName || null,
          type: annotation.fieldType || null,
          value: fieldValue,
          rawV,
          rawAS,
          exportValue,
          buttonValue: asText(annotation.buttonValue),
          appearanceText: renderedAppearanceText,
          appearanceHasNonTextPaint: appearanceHasNonTextPaint.has(annotation.id),
          checkBox: annotation.checkBox === true,
          radioButton: annotation.radioButton === true,
          hasAppearance: annotation.hasAppearance === true,
          rect: Array.isArray(annotation.rect) && annotation.rect.length === 4
            ? annotation.rect.map(Number)
            : null,
          vAndAppearanceConflict,
          // PDF.js resolves a checkbox's display state from /AS. It does not
          // expose a general rendered appearance comparison for text widgets.
          appearanceComparison: isButton
            ? rawAS === null ? "unavailable" : vAndAppearanceConflict ? "conflict" : "consistent"
            : !annotation.hasAppearance ? "not-applicable"
            : renderedAppearanceText === null || rawV === null ? "unavailable"
            : vAndAppearanceConflict ? "conflict" : "consistent",
        };
      });
    pages.push({
      page: pageNumber,
      width: page.view[2] - page.view[0],
      height: page.view[3] - page.view[1],
      hasRasterContent: operatorList.fnArray.some((operator) => rasterOperators.includes(operator)),
      hasOtherPaint: operatorList.fnArray.some((operator) => vectorPaintOperators.includes(operator)),
      text: textContent.items
        .filter((item) => typeof item.str === "string" && item.str.trim())
        .map((item) => ({
          text: item.str,
          x: Number(item.transform[4]),
          y: Number(item.transform[5]),
          width: Number(item.width),
          height: Number(item.height),
        })),
      fields,
    });
  }
  process.stdout.write(JSON.stringify({
    pageCount: document.numPages,
    pages,
    rawAppearanceInspection: /\/ObjStm\b/.test(sourceText)
      ? "partial-uncompressed-objects-only"
      : "available-for-uncompressed-widget-objects",
  }));
} finally {
  await document?.destroy();
  await loadingTask.destroy();
}