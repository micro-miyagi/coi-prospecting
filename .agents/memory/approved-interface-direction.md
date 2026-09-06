---
name: Approved interface direction
description: Durable visual and navigation decisions approved for the Insurance Data application redesign.
---

Use a grayscale interface with Play for display typography and Inter for interface text. The primary navigation is a flat list in this order: Home, Custodians, Vendors, Vendor Lists, COIs, Requests, Review Queue, Risk Profiles. Accounts and Records are not visible navigation concepts. The root route is the real-data Home dashboard, and Custodians use the Public Entities route. Visible terminology cleanup is copy-only: never globally rename legacy model names because routes, types, hooks, fields, enum values, and test IDs intentionally retain them.

**Why:** The user replaced the earlier nested accordion direction with a simpler flat rail while retaining the existing destinations. Display names intentionally differ from technical identifiers; conflating them can break API wiring and stable test selectors.

**How to apply:** Preserve these choices when extending collection pages, details, and operational workflows. Keep existing routes, data models, and business safeguards even when visible labels differ from internal entity names.