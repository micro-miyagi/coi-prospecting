---
name: Policy Source Reference eligibility
description: Manual Policy Source References are constrained to evidence already connected through the exact Policy Record.
---

Manual Policy Source References must use Source Files reachable through the same Policy Record's COI relationship, not merely files on the broader profile or company.

**Why:** A profile can contain multiple independent evidence paths; allowing any profile file would create ambiguous or incorrect provenance for a policy value.

**How to apply:** Validate the exact policy-to-COI-to-Source File join on create and update, and keep the database foreign key restrictive so referenced evidence cannot be deleted.