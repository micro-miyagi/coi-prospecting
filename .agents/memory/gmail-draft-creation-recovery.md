---
name: Gmail draft creation recovery
description: Reliability rules for retrying Gmail draft creation across crashes and concurrent starts.
---

Do not assume Gmail draft creation is idempotent, and do not use a search query on `users.drafts.list`; that endpoint does not support `q`. Persist the owning operation before Gmail I/O, list drafts through supported bounded pagination, and confirm an existing draft locally using exact recipient and exact subject correlation.

**Why:** A timeout or crash can occur after Gmail accepts a draft but before its ID reaches the database. Blind retries create duplicates, while an unsupported search fails every real start. A permanent “preparing” flag also wedges work after crashes.

**How to apply:** Use a renewable preparation lease with an owner/fencing token. Recheck and renew ownership immediately before creation, reject stale owners, reconcile stale leases before creating, and fail closed to a review item when absence or uniqueness cannot be proven.