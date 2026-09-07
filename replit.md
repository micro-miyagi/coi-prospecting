## Stage 1 Gmail worker activation

The repository does not configure a production schedule. After publishing, use
the Replit Publishing UI to create and activate a Scheduled Deployment with:

- Build: `pnpm --filter @workspace/api-server run build`
- Run: `pnpm --filter @workspace/api-server run worker`
- Recommended cadence: every 10 minutes
- Connections: the same production database and Gmail connection as the API
- Default pass: scan/import eligible inbound Stage 1 replies first, then prepare
  and process controlled outbound jobs. Inbound intake continues while outbound
  sending is paused.

Activation requires Publish/Publishing UI work and is unverified until a
production pass completes. Keep the Stage 1 queue paused until an operator
intentionally resumes it.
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
