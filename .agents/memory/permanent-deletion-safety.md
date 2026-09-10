---
name: Permanent deletion safety
description: Concurrency and evidence-preservation constraints for Custodian and Request deletion.
---

Deletion must preserve evidence-backed records or explicitly block; never rely on cascading foreign keys to imply a safe deletion scope. Retain minimal source-specific suppression for deleted Stage 2 requests while preserving their originating Stage 1.

**Why:** COIs can reference returned records independently of source-file ownership. Surviving Stage 1 producer work can recreate a deleted Stage 2 unless its exact source identity remains suppressed.

**How to apply:** Stabilize the Custodian with its row lock before request discovery. Acquire parent Request lifecycle locks before re-querying and locking children, then acquire row locks. Producers must use compatible Custodian-before-parent ordering. Scanner and importer must share message-before-request ordering. Never clear active job claims to make deletion possible. Test late child creation, not merely already-known request scopes.