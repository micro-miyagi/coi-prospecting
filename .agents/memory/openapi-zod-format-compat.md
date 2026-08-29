---
name: OpenAPI format compatibility
description: OpenAPI string format keywords may generate helpers unavailable in the workspace Zod runtime.
---

When adding OpenAPI contracts, keep runtime-compatible validation in mind: this workspace currently uses a Zod version whose generated API schemas do not expose `z.url()` or `z.email()`. Prefer string schemas in the contract and add any format checks explicitly in server code when needed.

**Why:** Code generation succeeded, but the chained library typecheck failed when URI and email formats were present.

**How to apply:** After changing an OpenAPI spec, run codegen and the library typecheck before building routes or frontend consumers.