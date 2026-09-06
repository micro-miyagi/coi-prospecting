---
name: Vendor List review granularity
description: The approved proposal and approval boundary for Stage 1 CSV Vendor Lists.
---

A preserved Stage 1 CSV produces one Review Queue item for the complete Vendor List, not one item per vendor. Blank rows are counted, invalid rows remain visible, and any invalid row blocks approval.

**Why:** Per-vendor review items would overwhelm the shared queue and lose the operator's whole-list review context.

**How to apply:** Keep preparation idempotent per immutable Source File. Approval creates all valid Returned Business Records atomically; rejection creates none. Do not add individual row approval unless the product direction explicitly changes.