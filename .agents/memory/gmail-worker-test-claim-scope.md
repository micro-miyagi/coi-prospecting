---
name: Gmail worker test claim scope
description: Isolation rule for exercising production Gmail worker job types against a shared development database.
---

Tests that exercise a production Gmail send or reply-scan job type must restrict both pending-job claims and expired-claim recovery to jobs owned by the current test. Sending tests must also inject test settings and a fake pause action rather than reading or updating the shared queue settings row.

**Why:** Replacing Gmail methods with fakes prevents expected external calls, but it does not stop an unscoped worker from mutating operational jobs, requests, reviews, or settings before the fake handler runs. Partial fake setup can also fall through to live connector methods.

**How to apply:** Every Gmail worker invocation in a database-backed test must use a fail-fast isolation guard before database access, pass explicit fixture job IDs, and verify complete fake Gmail dependencies. Keep production calls unscoped and clean up only current-test IDs.