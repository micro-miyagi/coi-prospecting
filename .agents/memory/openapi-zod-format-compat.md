---
name: OpenAPI schema compatibility
description: Some OpenAPI schema keywords generate helpers unavailable in the workspace Zod runtime.
---

When adding OpenAPI contracts, keep runtime-compatible validation in mind: this workspace currently uses a Zod version whose generated API schemas do not expose `z.url()`, `z.email()`, or top-level `z.int()`. Prefer plain string schemas for URI/email values and `type: number` for JSON numeric fields; add explicit boundary validation when stricter checks are needed.

**Why:** Code generation succeeded, but the chained library typecheck failed when URI/email formats or OpenAPI integer fields generated unavailable Zod helpers.

**How to apply:** After changing an OpenAPI spec, run codegen and the library typecheck before building routes or frontend consumers.