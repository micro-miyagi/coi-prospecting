import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createCanvas,
  DOMMatrix,
  ImageData,
  Path2D,
} from "@napi-rs/canvas";

// PDF.js expects these browser canvas globals in Node. The shipped
// @napi-rs/canvas platform package supplies them without Poppler or PATH.
globalThis.DOMMatrix ??= DOMMatrix;
globalThis.ImageData ??= ImageData;
globalThis.Path2D ??= Path2D;

const [pdfPath, rawPage, outputPath, rawMaxEdge] = process.argv.slice(2);
const pageNumber = Number(rawPage);
const maxEdge = Number(rawMaxEdge);
if (!pdfPath || !outputPath || !Number.isSafeInteger(pageNumber) || pageNumber < 1 ||
  !Number.isFinite(maxEdge) || maxEdge <= 0) {
  throw new Error("COI PDF renderer runner requires a PDF path, page number, output path, and maximum edge.");
}

const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const bytes = await readFile(pdfPath);
const pdfjsRoot = dirname(fileURLToPath(import.meta.resolve("pdfjs-dist/package.json")));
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
  const page = await document.getPage(pageNumber);
  const atRendererDpi = page.getViewport({ scale: 220 / 72 });
  const scale = Math.min(1, maxEdge / Math.max(atRendererDpi.width, atRendererDpi.height));
  const viewport = page.getViewport({ scale: (220 / 72) * scale });
  const width = Math.max(1, Math.ceil(viewport.width));
  const height = Math.max(1, Math.ceil(viewport.height));
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  await page.render({ canvasContext: context, viewport }).promise;
  await writeFile(outputPath, canvas.toBuffer("image/png"));
  process.stdout.write(JSON.stringify({ pageCount: document.numPages }));
} finally {
  await document?.destroy();
  await loadingTask.destroy();
}