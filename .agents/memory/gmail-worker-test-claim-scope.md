---
name: Gmail worker test claim scope
description: Isolation rule for exercising production Gmail worker job types against a shared development database.
---

Tests that exercise a production Gmail job type must restrict both pending-job claims and expired-claim recovery to jobs owned by the current test. They must also inject test sending settings and a fake pause action rather than updating the shared queue settings row.

**Why:** Replacing Gmail with a fake prevents external email, but an unscoped worker can still claim an operational job and mutate its request, job status, reviews, or queue settings.

**How to apply:** Every Gmail worker invocation in a database-backed test must pass its explicit fixture job IDs. Keep production calls unscoped, and make test cleanup target only IDs created by that test process.