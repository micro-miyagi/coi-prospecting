import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export const MAX_RENDERED_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_RENDERED_PAGE_EDGE = 2600;
export const RENDER_PAGE_TIMEOUT_MS = 30_000;

const execFileAsync = promisify(execFile);

export function addRenderedPageBytes(totalBytes: number, pageBytes: number) {
  const nextTotal = totalBytes + pageBytes;
  if (nextTotal > MAX_RENDERED_PDF_BYTES) {
    throw new Error("COI PDF page renders exceed the 50 MiB extraction limit.");
  }
  return nextTotal;
}

export type PdfRendererOptions = {
  /**
   * Test-only directory override. Production callers use the operating
   * system's temporary directory.
   */
  tempDirectory?: string;
};

export async function renderPdfPages(
  bytes: Buffer,
  expectedPages: number,
  options: PdfRendererOptions = {},
) {
  const directory = await mkdtemp(join(options.tempDirectory ?? tmpdir(), "coi-pages-"));
  try {
    const pdfPath = join(directory, "source.pdf");
    await writeFile(pdfPath, bytes);
    const images: string[] = [];
    let totalBytes = 0;
    for (let page = 1; page <= expectedPages; page += 1) {
      const outputPrefix = join(directory, `page-${page}`);
      const imagePath = `${outputPrefix}.png`;
      await execFileAsync(
        "pdftoppm",
        [
          "-png", "-r", "220", "-scale-to", String(MAX_RENDERED_PAGE_EDGE),
          "-f", String(page), "-l", String(page), "-singlefile",
          pdfPath, outputPrefix,
        ],
        { timeout: RENDER_PAGE_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
      );
      const size = (await stat(imagePath)).size;
      totalBytes = addRenderedPageBytes(totalBytes, size);
      const image = await readFile(imagePath);
      images.push(`data:image/png;base64,${image.toString("base64")}`);
    }
    return images;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
