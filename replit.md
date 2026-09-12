## Stage 1 and Stage 2 Gmail worker activation

Production uses one private Reserved VM process for the API and the recurring
Stage 1/Stage 2 background worker. The API artifact builds and runs
`artifacts/api-server/dist/reserved-vm.mjs`.

- The API remains available on port 8080.
- One bounded full pass starts every 10 minutes: reply scan/intake, automatic
  Vendor List processing, linked Stage 2 request creation, draft preparation,
  then controlled sending.
- Passes are serialized and use the existing processing queue.
- If the settings row is absent, startup creates it with the safe paused defaults;
  an established settings row is never overwritten.
- The supervisor runs while paused or resumed. The send worker enforces pause,
  limits, sending days/window/spacing, recipient eligibility, approvals,
  idempotency, and uncertain-outcome handling on every pass.
- Clear CSV, TSV, XLS, and XLSX Vendor Lists import through the existing
  source-integrity and approval transaction. Confirmed automatic Stage 1 starts
  authorize one linked Stage 2 COI request with an exact persisted CSV
  attachment; Stage 2 uses the same send controls and reply/file intake.
  Uncertain or invalid work creates idempotent Review Queue items.

Keep the Stage 1 queue paused until an operator intentionally changes the
production sending policy.
# [Project name]

_Replace the heading above with the project's name, and this line with one sentence describing what this app does for users._

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run build` — build the API and one-pass worker
- `pnpm --filter @workspace/api-server run worker` — run one worker pass
- Required env: `DATABASE_URL` — Postgres connection string

## COI PDF rendering validation

COI extraction renders bounded PDF pages with PDF.js and the permissively licensed
`@napi-rs/canvas` prebuilt platform package. `build.mjs` copies that selected
platform package, PDF.js, and its runtime optional dependencies into
`artifacts/api-server/dist/node_modules`, beside the isolated page runner. The
renderer therefore does not use Poppler, PATH, or a Nix store location at runtime.

- `pnpm --filter @workspace/scripts exec tsx --test "../artifacts/api-server/src/lib/coi-pdf-renderer.test.ts"` — real multipage rendering with the same child-per-page helper used by extraction; verifies PNG validity/order, malformed-PDF failure, missing renderer handling, and cleanup.
- `pnpm --filter @workspace/api-server run build` — emits the standalone
  `dist/coi-pdf-renderer-smoke.mjs` command and executes it with a clean
  production-like environment against the copied runtime closure.
- `pnpm --filter @workspace/api-server run coi-renderer-smoke` — manually reruns
  the shipped artifact command after a build. At Reserved VM startup, look for
  `event=coi-renderer-check`, its revision/dirty build ID, and `result=ready`.
  `result=unavailable` leaves the API running and requires artifact/runtime
  investigation; workers defer COI work rather than consuming retry attempts.

## Accepted Vendor Lists and Business identity

Accepted rows, whether automatically accepted or approved through the existing
review flow, enqueue `returned-business.resolve` work in the same transaction.
The normal pass resolves that work before preparing Stage 2. Stage 2 includes
every accepted row, including identity exceptions.

- Preserve existing connections. Reuse unambiguous, non-conflicting established
  Custodian/vendor identities; vendor numbers are not global identifiers.
- Without a vendor number, a clear new name can create a minimal Business.
  A source name is not independently verified legal identity; automatically
  created records explicitly document that limitation.
- Global name-only candidates and conflicting scoped identities require an
  actionable Work Queue decision, not fuzzy merging or overwriting a Business.
- Business-only COI waits do not consume document retries. Clear saved
  extraction proposals can resume after identity resolution without another
  AI call; genuine extraction uncertainty and insurance conflicts remain reviews.

No database schema migration is needed for this implementation. Queue payloads
and existing review records retain durable work and recovery information.

### Isolated pipeline verification

`bash scripts/run-isolated-stage-one-to-coi-e2e.sh` creates a disposable local
PostgreSQL cluster, applies the current schema only there, and runs the full
fixture pipeline. It uses fake Gmail/storage/AI responses and real PDF
rendering. Its process environment excludes live integration credentials, and
a network guard allows local test fixtures while denying external hosts and the
credential sidecar. The cluster is stopped and removed on exit.

Pass explicit `artifacts/api-server/src/...test.ts` arguments to run additional
regressions in separate processes against the isolated cluster. Do not run
database-backed suites against operational development or production data.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

_Populate as you build — short repo map plus pointers to the source-of-truth file for DB schema, API contracts, theme files, etc._

## Architecture decisions

_Populate as you build — non-obvious choices a reader couldn't infer from the code (3-5 bullets)._

## Product

_Describe the high-level user-facing capabilities of this app once they exist._

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details

## Background processing

- Background work must run through the separate worker command, not an Express timer.
- Processing jobs provide at-least-once execution; each future handler must protect itself against duplicate delivery.
