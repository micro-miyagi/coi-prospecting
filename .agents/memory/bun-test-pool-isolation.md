---
name: Bun test pool isolation
description: API route test files may close their shared database pool during teardown.
---

Run database-backed Bun test files in separate processes when each file owns teardown of the shared pool.

**Why:** Running multiple such files in one Bun process can make later suites reuse a pool that an earlier suite already ended, producing misleading database failures.

**How to apply:** Execute each test file independently and aggregate the exit codes when validating the API route suite.