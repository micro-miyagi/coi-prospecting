---
name: Approved interface direction
description: Durable visual and navigation decisions approved for the Insurance Data application redesign.
---

Use a grayscale interface with Play for display typography and Inter for interface text. The primary navigation is a flat list in this order: Dashboard, Custodians, Vendors, COIs, Requests, Review Queue, Risk Profiles. Accounts, Records, and Vendor Lists are not visible navigation concepts. Dashboard keeps the existing root route and internal Home identifiers, and Custodians use the Public Entities route. Vendors is the single working list: normalized Vendors appear once with explicitly linked returned entries underneath, while unlinked approved entries remain visible. Never combine entries by similar names. Manual exclusion affects only the normal Vendors view, not source records, relationships, or Stage 2 eligibility. Visible terminology cleanup is copy-only: never globally rename legacy model names because routes, types, hooks, fields, enum values, and test IDs intentionally retain them.

**Why:** The user replaced the earlier nested accordion direction with a simpler flat rail and later consolidated business work under Vendors without merging the normalized identity and returned-evidence layers. Display names intentionally differ from technical identifiers; conflating them can lose Custodian lineage or break API wiring and stable test selectors.

**How to apply:** Preserve these choices when extending collection pages, details, and operational workflows. Keep existing routes, data models, source lineage, and business safeguards even when visible labels differ from internal entity names. Group only through explicit Vendor relationships.