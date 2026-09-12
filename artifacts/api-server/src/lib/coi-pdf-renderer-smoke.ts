import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderPdfPages } from "./coi-pdf-renderer";

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

/**
 * Build a small, deterministic, valid multi-page PDF without requiring a
 * fixture binary or a PDF package in the test environment.
 */
export function createRendererFixturePdf() {
  const firstContent = ["BT", "/F1 24 Tf", "72 720 Td", "(First smoke page) Tj", "ET", ""].join("\n");
  const secondContent = ["BT", "/F1 24 Tf", "72 540 Td", "(Second smoke page) Tj", "ET", ""].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>\n",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\n",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>\n",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 612] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>\n",
    `<< /Length ${Buffer.byteLength(firstContent, "ascii")} >>\nstream\n${firstContent}endstream\n`,
    `<< /Length ${Buffer.byteLength(secondContent, "ascii")} >>\nstream\n${secondContent}endstream\n`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\n",
  ].map((body, index) => `${index + 1} 0 obj\n${body}endobj\n`);
  const header = "%PDF-1.4\n";
  let pdf = header;
  const offsets = ["0000000000"];
  for (const object of objects) {
    offsets.push(String(Buffer.byteLength(pdf, "ascii")).padStart(10, "0"));
    pdf += object;
  }
  const xrefOffset = Buffer.byteLength(pdf, "ascii");
  pdf += [
    `xref\n0 ${objects.length + 1}\n`,
    `${offsets[0]} 65535 f \n`,
    ...offsets.slice(1).map((offset) => `${offset} 00000 n \n`),
    "trailer\n",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>\n`,
    "startxref\n",
    `${xrefOffset}\n`,
    "%%EOF\n",
  ].join("");
  return Buffer.from(pdf, "ascii");
}

function assertValidPng(image: Buffer) {
  assert.ok(image.byteLength > PNG_SIGNATURE.byteLength, "rendered PNG must be nonempty");
  assert.deepEqual(image.subarray(0, PNG_SIGNATURE.byteLength), PNG_SIGNATURE);

  let offset = PNG_SIGNATURE.byteLength;
  let sawHeader = false;
  let sawEnd = false;
  while (offset + 12 <= image.byteLength) {
    const chunkLength = image.readUInt32BE(offset);
    const chunkType = image.subarray(offset + 4, offset + 8).toString("ascii");
    const chunkEnd = offset + 12 + chunkLength;
    assert.ok(chunkEnd <= image.byteLength, `PNG ${chunkType} chunk must be complete`);
    if (chunkType === "IHDR") {
      assert.equal(chunkLength, 13);
      assert.ok(image.readUInt32BE(offset + 8) > 0, "PNG width must be positive");
      assert.ok(image.readUInt32BE(offset + 12) > 0, "PNG height must be positive");
      sawHeader = true;
    }
    if (chunkType === "IEND") {
      sawEnd = true;
      break;
    }
    offset = chunkEnd;
  }
  assert.ok(sawHeader, "rendered PNG must contain an IHDR chunk");
  assert.ok(sawEnd, "rendered PNG must contain an IEND chunk");
}

function pngDimensions(image: Buffer) {
  return {
    width: image.readUInt32BE(PNG_SIGNATURE.byteLength + 8),
    height: image.readUInt32BE(PNG_SIGNATURE.byteLength + 12),
  };
}

async function assertRendererTempDirectoryIsEmpty(directory: string) {
  assert.deepEqual(
    await readdir(directory),
    [],
    "renderer must remove temporary files after each attempt",
  );
}

export async function runCoiPdfRendererSmoke() {
  const directory = await mkdtemp(join(tmpdir(), "coi-renderer-smoke-"));
  try {
    const imageUrls = await renderPdfPages(
      createRendererFixturePdf(),
      2,
      { tempDirectory: directory },
    );
    assert.equal(imageUrls.length, 2);
    const images = imageUrls.map((imageUrl) => {
      assert.ok(imageUrl.startsWith("data:image/png;base64,"));
      const image = Buffer.from(imageUrl.slice("data:image/png;base64,".length), "base64");
      assertValidPng(image);
      return image;
    });
    const first = pngDimensions(images[0]!);
    const second = pngDimensions(images[1]!);
    assert.ok(first.height > first.width, "first page must remain first (portrait)");
    assert.ok(second.width > second.height, "second page must remain second (landscape)");
    await assertRendererTempDirectoryIsEmpty(directory);

    await assert.rejects(
      () => renderPdfPages(
        Buffer.from("%PDF-1.4\n%%EOF\n", "ascii"),
        2,
        { tempDirectory: directory },
      ),
    );
    await assertRendererTempDirectoryIsEmpty(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
