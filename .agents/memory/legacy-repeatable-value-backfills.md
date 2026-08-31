---
name: Legacy repeatable-value backfills
description: How additive legacy-to-child migrations handle invalid source values.
---

Validate the complete legacy candidate set before inserting additive child records. If a legacy value cannot satisfy the child record's validation contract, fail explicitly while leaving the legacy source unchanged.

**Why:** Silently copying invalid source data breaks the new child-table invariant, while silently skipping it makes a successful backfill misleading and incomplete.

**How to apply:** Use this rule for migrations from preserved flat legacy columns into validated repeatable child tables. Report the owning record that blocks the run, remediate intentionally, then rerun the idempotent backfill.