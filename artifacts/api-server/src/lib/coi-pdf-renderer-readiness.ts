import { runCoiPdfRendererSmoke } from "./coi-pdf-renderer-smoke";
import { COI_RENDERER_BUILD_ID } from "./coi-pdf-renderer-build-info";

export const COI_RENDERER_READINESS_TTL_MS = 60_000;

export type CoiRendererReadiness = {
  ready: boolean;
  checkedAt: Date | null;
  retryAfter: Date | null;
  error: string | null;
  buildId: string;
};

let cached: CoiRendererReadiness | null = null;
let checking: Promise<boolean> | null = null;

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function getCoiRendererReadiness(): Readonly<CoiRendererReadiness> {
  return cached ?? {
    ready: false,
    checkedAt: null,
    retryAfter: null,
    error: null,
    buildId: COI_RENDERER_BUILD_ID,
  };
}

/**
 * Verifies the native renderer with a real, deterministic PDF fixture. A
 * failed check is deliberately short-lived: workers defer work and retry the
 * check after the TTL rather than consuming extraction attempts.
 */
export async function ensureCoiRendererReady(options: { force?: boolean } = {}) {
  const now = Date.now();
  if (!options.force && cached?.retryAfter && now < cached.retryAfter.getTime()) {
    return cached.ready;
  }
  if (checking) return checking;
  checking = (async () => {
    try {
      await runCoiPdfRendererSmoke();
      const checkedAt = new Date();
      cached = {
        ready: true,
        checkedAt,
        retryAfter: new Date(checkedAt.getTime() + COI_RENDERER_READINESS_TTL_MS),
        error: null,
        buildId: COI_RENDERER_BUILD_ID,
      };
      return true;
    } catch (error) {
      markCoiRendererUnavailable(error);
      return false;
    } finally {
      checking = null;
    }
  })();
  return checking;
}

/**
 * Invalidates a prior success after a mid-flight infrastructure failure. The
 * next claim observes false until the bounded readiness TTL has elapsed.
 */
export function markCoiRendererUnavailable(error: unknown = new Error("COI PDF renderer is unavailable.")) {
  const checkedAt = new Date();
  cached = {
    ready: false,
    checkedAt,
    retryAfter: new Date(checkedAt.getTime() + COI_RENDERER_READINESS_TTL_MS),
    error: errorMessage(error),
    buildId: COI_RENDERER_BUILD_ID,
  };
}