declare const __COI_RENDERER_BUILD_ID__: string | undefined;

/**
 * Defined by build.mjs from the checked-out revision plus a dirty marker.
 * The source fallback keeps direct TypeScript tests deterministic.
 */
export const COI_RENDERER_BUILD_ID =
  typeof __COI_RENDERER_BUILD_ID__ === "string"
    ? __COI_RENDERER_BUILD_ID__
    : "development-unknown";