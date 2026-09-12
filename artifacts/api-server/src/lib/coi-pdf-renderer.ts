import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const MAX_RENDERED_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_RENDERED_PAGE_EDGE = 2600;
export const RENDER_PAGE_TIMEOUT_MS = 30_000;

const execFileAsync = promisify(execFile);

export class CoiPdfRendererUnavailableError extends Error {
  readonly code = "COI_PDF_RENDERER_UNAVAILABLE";

  constructor(message = "COI PDF renderer is unavailable.", options?: ErrorOptions) {
    super(message, options);
    this.name = "CoiPdfRendererUnavailableError";
  }
}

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
  /** Test-only runner override. Production uses the packaged adjacent runner. */
  pageRunnerPath?: string;
};

function rendererPageRunnerPath() {
  return join(dirname(fileURLToPath(import.meta.url)), "coi-pdf-renderer-page-runner.mjs");
}

function isRendererInfrastructureError(error: unknown) {
  const detail = error instanceof Error
    ? [
      error.message,
      (error as NodeJS.ErrnoException).code,
      (error as { stderr?: unknown }).stderr,
    ].filter(Boolean).join("\n")
    : String(error);
  return /ERR_MODULE_NOT_FOUND|Cannot find (?:package|module)|Failed to load native binding|native binding|MODULE_NOT_FOUND|ENOENT|EACCES/i
    .test(detail);
}

function rendererFailure(page: number, error: unknown) {
  if (isRendererInfrastructureError(error)) {
    return new CoiPdfRendererUnavailableError(
      "The packaged COI PDF renderer is unavailable. Verify the deployed artifact includes its PDF.js and native canvas runtime.",
      { cause: error },
    );
  }
  return new Error(`COI PDF renderer could not render page ${page}.`, { cause: error });
}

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
      const imagePath = join(directory, `page-${page}.png`);
      try {
        const { stdout } = await execFileAsync(
          process.execPath,
          [
            options.pageRunnerPath ?? rendererPageRunnerPath(),
            pdfPath,
            String(page),
            imagePath,
            String(MAX_RENDERED_PAGE_EDGE),
          ],
          { timeout: RENDER_PAGE_TIMEOUT_MS, maxBuffer: 64 * 1024 },
        );
        const result = JSON.parse(stdout) as { pageCount?: unknown };
        if (result.pageCount !== expectedPages) {
          throw new Error(
            `COI PDF page count changed during rendering (expected ${expectedPages}, got ${String(result.pageCount)}).`,
          );
        }
      } catch (error) {
        throw rendererFailure(page, error);
      }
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
