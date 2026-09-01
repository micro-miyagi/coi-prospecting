---
name: Policy Source Reference eligibility
description: Manual Policy Source References are constrained to evidence already connected through the exact Policy Record.
---

Manual Policy Source References must use Source Files reachable through the same Policy Record's COI relationship, not merely files on the broader profile or company. Relationship changes must not remove a reference's last eligible COI; reject the operation rather than changing or deleting the reference. If another linked COI supports the same Source File, the disconnect remains valid.

**Why:** A profile can contain multiple independent evidence paths; allowing any profile file or silently leaving references attached to disconnected evidence would create ambiguous or incorrect provenance for a policy value.

**How to apply:** Validate the exact policy-to-COI-to-Source File join on create and update. Before unlinking COIs or editing their evidence relationships, confirm each affected reference still has eligible support. Keep the database foreign key restrictive so referenced evidence cannot be deleted.