---
name: Operator recovery and worker leases
description: Concurrency rule for safely requeueing blocked work from an operator review.
---

Do not reset a Running processing job while its claim is unexpired or has no trustworthy expiry. Keep the review open and ask the operator to retry after the lease expires.

**Why:** Clearing a live claim can make the same job claimable by another worker while the first execution is still doing storage or preparation work, creating duplicate side effects even when database inserts are otherwise idempotent.

**How to apply:** Any review-based retry or recovery path must inspect the job under the same transaction lock used for its state change. Requeue only a non-running job or a job whose lease has expired under the queue's normal recovery semantics.