---
name: Stored COI proof versions
description: Recovery must never upgrade legacy evidence merely by rechecking it.
---

Treat the source proof version as immutable during saved-review recovery.
Keep raw extraction distinct from derived matching results.

**Why:** A recovery attempt that stamps the current version onto an unresolved
legacy proposal can bypass the evidence gate on the next attempt, even though
no new source evidence was obtained.

**How to apply:** Test repeated recheck and identity-refresh sequences, not
only the first refusal. Legacy or insufficient evidence must remain blocked
across every recovery entry point.