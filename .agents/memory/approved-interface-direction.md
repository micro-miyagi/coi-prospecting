---
name: Approved interface direction
description: Durable visual and navigation decisions approved for the Insurance Data application redesign.
---

Use a grayscale interface with Play for display typography and Inter for interface text. The primary navigation is deliberately nested: Accounts contains Custodians and Vendors, while Records contains Requests, Vendor Lists, and COIs. The active parent and active child are both visually highlighted. Clicking Accounts opens and routes to Custodians; clicking Records opens and routes to Requests. Accounts and Records behave as an exclusive accordion: only one may be expanded, and clicking the open parent collapses it without changing the route. The root route is the real-data Home dashboard, and Custodians use the Public Entities route. Visible terminology cleanup is copy-only: never globally rename legacy model names because routes, types, hooks, fields, enum values, and test IDs intentionally retain them.

**Why:** The user explicitly approved this structure as the Standard Record design direction, then clarified that navigation should expose both the active section and its active destination. Display names intentionally differ from technical identifiers; conflating them can break API wiring and stable test selectors.

**How to apply:** Preserve these choices when extending collection pages, details, and operational workflows. Keep existing routes, data models, and business safeguards even when visible labels differ from internal entity names.