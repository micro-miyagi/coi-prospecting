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

COI extraction renders bounded PDF pages with Poppler's `pdftoppm`. The checked-in
`.replit` `[nix]` configuration includes `packages = ["poppler"]`, which provides
the renderer and its runtime libraries for future environments and deployments;
installing a Node package or relying on a development shell does not provide this
production dependency.

- `pnpm --filter @workspace/scripts exec tsx --test "../artifacts/api-server/src/lib/coi-pdf-renderer.test.ts"` — render a deterministic local PDF with the same helper used by extraction, verify a nonempty valid PNG, and verify temporary-file cleanup after both successful and failed rendering.
- `pnpm --filter @workspace/api-server run build` — bundles and executes the isolated renderer smoke test before reporting a successful API build, so a missing `pdftoppm` fails the build before the API can start.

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
