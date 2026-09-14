---
name: Stored COI proof versions
description: Recovery must never upgrade legacy evidence merely by rechecking it.
---

Treat the source proof version as immutable during saved-review recovery.
Keep raw extraction distinct from derived matching results.
Recompute value completeness on every recovery attempt; a current proof
version and an empty saved warning list are not evidence of completeness.

**Why:** A recovery attempt that stamps the current version onto an unresolved
legacy proposal can bypass the evidence gate on the next attempt, even though
no new source evidence was obtained.
Likewise, saved warnings can have been cleared independently of null required
values. Treating warning absence as validation lets recovery bypass checks
that fresh intake performed.

**How to apply:** Test repeated recheck and identity-refresh sequences, not
only the first refusal. Legacy or insufficient evidence must remain blocked
across every recovery entry point. Include current-version proposals with
cleared warnings and missing required values, not just legacy proposals.