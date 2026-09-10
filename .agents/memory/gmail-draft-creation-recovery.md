---
name: Gmail draft creation recovery
description: Reliability rules for retrying Gmail draft creation across crashes and concurrent starts.
---

Do not assume Gmail draft creation is idempotent, and do not use a search query on `users.drafts.list`; that endpoint does not support `q`. Persist accepted preparation as jobs in the existing durable queue before Gmail I/O. Build one shared draft-correlation index per preparation pass through supported pagination, and confirm drafts locally using exact recipient and exact subject. When an approved draft disappears, reconcile Sent before replacement: record a uniquely confirmed send, fail uncertain evidence to review, and replace only when absence is safely established.

**Why:** A timeout or crash can occur after Gmail accepts a draft but before its ID reaches the database. Blind retries create duplicates, synchronous HTTP preparation loses later items on restart, and scanning the full mailbox for every Request does not scale. A permanent “preparing” flag also wedges work after crashes.

**How to apply:** Schedule every accepted Request in the existing processing queue. Use a renewable preparation lease with an owner/fencing token, defer leased jobs without consuming attempts, and make claims outlast the bounded preparation pass. Reconcile stale work before creation, share the mailbox index across the pass, and fail closed to review when absence or uniqueness cannot be proven. Missing-draft replacement must preserve active preparation leases, require existing automatic authorization with no attention flag, use a unique recovery key, and cap automatic recoveries.