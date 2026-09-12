# COI reading and validation

## Scope

The existing COI pipeline now inspects recognized AcroForm fields before using
the existing PDF renderer and configured visual model. This is not a general
OCR implementation or a change to Business matching, sending, scheduling,
carrier inference, or Risk Profile mapping.

Named text fields, checkbox states, and text-field selection marks share the
existing per-certificate extraction format. Review proposals retain field names,
original values, appearance comparisons, page coordinates, selection audits,
page inventory, and separate certificate results. Unsupported fields and layouts
use visual fallback rather than guessed field mappings.

The source insurer letter is used only to look up that certificate's own roster.
It is not a NAIC number. A blank insurer letter remains blank; a lone insurer on
the roster does not fill the association.

Single-certificate approval recalculates completeness using corrected values and
the server-stored selection audit. Client-provided data cannot grant itself
trusted structured-field status. Audits cannot be transferred to reordered or
different policy rows.

Multiple certificates and unresolved page associations remain document-level
reviews. All available results are retained and displayed, but the existing
single-certificate save and approval paths cannot persist only the first result.
There is no new multiple-certificate or partial-save implementation.

## Fixture coverage

The original `ACORD 25 fillable.pdf` and `ACORD 25 - Sams.pdf` are preserved as
byte-identical local test fixtures under
`artifacts/api-server/src/lib/fixtures/coi/`. Acceptance tests verify their
SHA-256 hashes before reading them. They test the actual PDF.js reader, not
prewritten extraction objects, and the integrated tests make a model call fail
if one is attempted for either recognized original.

The original fixture tests check insured names, policy numbers, dates, limits,
the roster, blank policy insurer associations, and positive and negative
selection states. Carrier values supplied by correction tests are explicitly
test-only operator input, not application inference.

Additional deterministic PDF fixtures cover widget/appearance disagreements,
stale text appearances, a neighboring-option mark, raster-only content,
flattened pages, continuations, and separate page groups. Visual-fallback tests
labeled **MOCKED AI ONLY** use actual PDF inspection and rendering but mocked
model responses. They test routing and validation, not real-model OCR accuracy.
Database-flow tests use synthetic namespaced development records and mocked
extraction responses to test persistence, review approval, and grouped-save
rejection.

This coverage does not establish accuracy on every scanned document, unfamiliar
COI layout, or XFA-only form. Source conflicts and genuinely unreadable or
ambiguous content can still require review.

## Verification commands

Run from the workspace root, with the existing development configuration.
Database tests create and clean up their own development fixtures. Never point
them at production.

```sh
pnpm --filter @workspace/scripts exec tsx --test ../artifacts/api-server/src/lib/coi-extraction.test.ts
pnpm --filter @workspace/scripts exec tsx --test ../artifacts/api-server/src/lib/coi-pdf-structured-reader.test.ts
pnpm --filter @workspace/scripts exec tsx --test ../artifacts/api-server/src/lib/coi-pdf-renderer.test.ts
pnpm --filter @workspace/scripts exec tsx --test ../artifacts/api-server/src/lib/coi-extraction-flow.db.test.ts
pnpm --filter @workspace/scripts exec tsx --test ../artifacts/api-server/src/lib/coi-extraction-matching.db.test.ts
pnpm --filter @workspace/scripts exec tsx --test ../artifacts/insurance-data/src/coi-document-reading-ui.test.ts ../artifacts/insurance-data/src/review-items-ui.test.ts
pnpm --filter @workspace/scripts exec tsx --tsconfig ../artifacts/insurance-data/tsconfig.json --test ../artifacts/insurance-data/src/coi-document-reading-render.test.ts
pnpm run typecheck
PORT=8080 BASE_PATH=/ pnpm run build
git diff --check
```

The explicit `PORT` and `BASE_PATH` above are local build-check inputs. They do
not change managed workflow or production settings. The full build runs the
existing renderer smoke check and the new structured-reader smoke check against
the copied production runtime, including its isolated child runner.

## Deployment boundary

No database migration, API code generation, engine-setting change, or separate
service is required. When the reviewed changes are eventually deployed, the
normal API build must include the new structured-reader child runner and its
existing PDF.js runtime closure; the web build includes the review display.

This change does not alter existing production reviews or automatically
reprocess their source files. Any later reprocessing is a separate operator
decision. Local verification is not production verification.

## Verification result

Final local verification on 2026-09-12:

| Suite | Result |
| --- | --- |
| Extraction and approval validation, including actual original PDFs and mocked visual fallback | 35 passed |
| Actual structured PDF reading | 9 passed |
| Existing PDF renderer | 3 passed |
| Development database extraction/review flow | 10 passed |
| Existing request-scoped matching | 1 passed |
| Review UI source checks and server-rendered component tests | 7 passed |
| Workspace typecheck (included in full build) | Passed |
| Full workspace build and packaged renderer/structured-reader smoke checks | Passed |
| Diff whitespace check | Passed |

Total: **65 focused tests passed**. The build reports non-blocking Vite
source-map and large-chunk warnings. The local Review Queue loads successfully;
this is not a production verification.

## Changed files

Under `artifacts/api-server/`:

- `build.mjs`
- `package.json`
- `src/lib/coi-extraction.ts`
- `src/lib/coi-extraction-grouping.ts`
- `src/lib/coi-extraction.test.ts`
- `src/lib/coi-extraction-flow.db.test.ts`
- `src/lib/coi-pdf-structured-reader.ts`
- `src/lib/coi-pdf-structured-page-runner.mjs`
- `src/lib/coi-pdf-structured-reader.test.ts`
- `src/lib/coi-pdf-structured-reader-smoke.ts`
- `src/lib/coi-pdf-structured-reader-smoke-runner.ts`
- `src/lib/fixtures/coi/bobs.pdf`
- `src/lib/fixtures/coi/sams.pdf`

Under `artifacts/insurance-data/src/`:

- `components/coi-extraction-review.tsx`
- `components/coi-document-reading.tsx`
- `coi-document-reading-ui.test.ts`
- `coi-document-reading-render.test.ts`

Documentation:

- `docs/coi-reading-validation.md`
- `.agents/memory/coi-checkbox-evidence-safety.md`

The user-supplied instruction attachment was read but not edited.