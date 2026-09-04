---
name: Approved interface direction
description: Durable visual and navigation decisions approved for the Insurance Data application redesign.
---

Use a grayscale interface with Play for display typography and Inter for interface text. The primary navigation is deliberately nested: Accounts contains Custodians and Vendors, while Records contains Requests, Vendor Lists, and COIs. Only the parent group is visually highlighted when one of its children is selected. The root route is the real-data Home dashboard, and Custodians use the Public Entities route.

**Why:** The user explicitly approved this structure as the Standard Record design direction and corrected earlier flat-navigation and separate-dashboard proposals.

**How to apply:** Preserve these choices when extending collection pages, details, and operational workflows. Keep existing routes, data models, and business safeguards even when visible labels differ from internal entity names.