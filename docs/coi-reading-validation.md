# COI reading and validation

The subsequent same-page visual coverage-row correction and its final,
commit-bound verification are recorded in
[COI visual coverage-row correction](coi-row-association-validation.md).
The results and Git-state notes below describe the earlier completed correction.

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
all server-stored selection audits. Client-provided data cannot grant itself
trusted structured-field status. Policy numbers remain correctable; source-row
references and original evidence stay bound to the saved review. Audits cannot
be transferred to reordered or different policy rows. Acknowledging a warning
does not resolve contradictory independent readings.

Aligned ADDL INSD/SUBR WVD textual `Y` is affirmative, as are supported existing
positive status values. Recognized negatives and blank cells remain unmarked;
unknown nonblank values remain unresolved. Entered limits, including `$0`, and
selected coverage retain an incomplete policy row rather than disappearing.
Truly blank template rows do not create policies.

Direct and visual readings are associated by compatible certificate/page
identity, not by array count or position. Both complete readings and their own
page memberships remain inspectable. Conflicting values and states are explicit
review issues. A top-level non-COI/cover reading cannot hide a later certificate.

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
Database-flow tests use a disposable local PostgreSQL cluster, never the
operational development or production database. Most use mocked extraction
responses. The tests labeled **REAL ORIGINAL** instead read both original PDFs
through the actual reader and isolated review/approval flow. They deliberately
inject a misread policy number after parsing, then supply its correction and
missing carriers as explicit test-operator input. They assert row-transfer
rejection, repeat-approval idempotence, and no duplicate COI/policy/limit/source
records. Separate original-PDF tests mock contradictory independent audits and
assert that acknowledgment cannot make those records persist.

This coverage does not establish accuracy on every scanned document, unfamiliar
COI layout, or XFA-only form. Source conflicts and genuinely unreadable or
ambiguous content can still require review.

## Verification commands

Run from the workspace root. The harness creates and disposes its own local
PostgreSQL cluster, applies schema only there, removes integration credentials,
blocks outbound network access, and runs each file in a separate process.
Never run the database suites directly against the development configuration.

```sh
bash scripts/run-isolated-stage-one-to-coi-e2e.sh \
  artifacts/api-server/src/lib/coi-pdf-structured-reader.test.ts \
  artifacts/api-server/src/lib/coi-extraction.test.ts \
  artifacts/api-server/src/lib/coi-extraction-flow.db.test.ts \
  artifacts/api-server/src/lib/coi-extraction-matching.db.test.ts \
  artifacts/api-server/src/lib/coi-pdf-renderer.test.ts
env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test \
  NODE_OPTIONS="--import=$PWD/scripts/isolated-network-guard.mjs" \
  pnpm --filter @workspace/scripts exec tsx \
  --tsconfig ../artifacts/insurance-data/tsconfig.json --test \
  ../artifacts/insurance-data/src/coi-document-reading-ui.test.ts \
  ../artifacts/insurance-data/src/review-items-ui.test.ts \
  ../artifacts/insurance-data/src/coi-document-reading-render.test.ts
env -i PATH="$PATH" HOME="$HOME" PORT=8080 BASE_PATH=/ pnpm run build
git diff --check
```

The explicit `PORT` and `BASE_PATH` above are local build-check inputs. They do
not change managed workflow or production settings. The full build runs the
existing renderer smoke check and the new structured-reader smoke check against
the copied production runtime, including its isolated child runner.

## Deployment boundary

No database migration, engine-setting change, new secret, or separate service is
required. The OpenAPI contract and generated clients include the optional
source-row reference; deploy API and web builds from the same tree. The normal
API build must include the existing structured-reader child runner and PDF.js
runtime closure; packaged renderer and reader smoke checks exercise that closure.

This change does not alter existing production reviews or automatically
reprocess their source files. Any later reprocessing is a separate operator
decision. Local verification is not production verification.

Source-bound evidence is read-only in the correction form. Policy numbers and
missing policy fields can be corrected without changing source identity, but
reassigning/removing source rows and resolving source disagreements do not gain a
new automatic approval or re-audit service. Grouped documents remain review-only.

## Verification result

Final isolated/local verification on 2026-09-13, after the corrections:

| Suite | Result |
| --- | --- |
| Extraction and approval validation, including actual original PDFs and mocked visual fallback | 42 passed |
| Actual structured PDF reading | 16 passed |
| Existing PDF renderer | 3 passed |
| Disposable database extraction/review flow, including all three persistence paths | 16 passed |
| Existing request-scoped matching | 1 passed |
| Review UI source checks and server-rendered component tests | 7 passed |
| Workspace typecheck (included in full build) | Passed |
| Full workspace build and packaged renderer/structured-reader smoke checks | Passed |
| Diff whitespace check | Passed |

Total: **85 focused tests passed** (78 backend and 7 UI). The build reports non-blocking Vite
source-map and large-chunk warnings. The local Review Queue loads successfully;
this is not a production verification.

Successful final run logs were `/tmp/coi-correction-acceptance.log`,
`/tmp/coi-correction-ui.log`, and `/tmp/coi-correction-acceptance-build.log`
(temporary workspace logs, not retained test assets). Earlier failures were
fixed before these results: synthetic geometry fixtures, stale test assertions,
TypeScript typing, and audit/inventory checks at the final persistence boundaries.
The final tests include stale-clear-flag rejection during automatic intake,
identity refresh, and manual approval. No extraction-model call was made.

## Changed files in this correction

Under `artifacts/api-server/`:

- `src/lib/coi-extraction.ts`
- `src/lib/coi-extraction-grouping.ts`
- `src/lib/coi-extraction.test.ts`
- `src/lib/coi-extraction-flow.db.test.ts`
- `src/lib/coi-pdf-structured-reader.ts`
- `src/lib/coi-pdf-structured-reader.test.ts`

Under `artifacts/insurance-data/src/`:

- `components/coi-extraction-review.tsx`
- `components/coi-document-reading.tsx`
- `coi-document-reading-ui.test.ts`

Shared API contract:

- `lib/api-spec/openapi.yaml`
- `lib/api-client-react/src/generated/api.schemas.ts`
- `lib/api-zod/src/generated/api.ts`
- `lib/api-zod/src/generated/types/coiPolicy.ts`

Documentation:

- `docs/coi-reading-validation.md`
- `.agents/memory/coi-checkbox-evidence-safety.md`

The original PDF fixtures, PDF page runner, build/runtime packaging, dependency
files, worker scheduling, Business matching, inbox handling, and profile mapping
were not changed in this correction.

## Git state

Verification started from and remains based on
`2b07a0f8bd39c8fbb7bf1dcca7827a9c73629861` on `main`. The correction is in 15
tracked working-tree files; no manual commit, push, or publication was performed.
The local tracking comparison was four commits ahead of `github/main`; no remote
fetch was performed during implementation, so this is not a fresh remote-state
claim. No new platform checkpoint identifier is asserted here.