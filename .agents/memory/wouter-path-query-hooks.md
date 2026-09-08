---
name: Wouter path and query hooks
description: Installed Wouter 3 behavior for pathname navigation and query-string state.
---

With Wouter 3, `useLocation()` returns the pathname and navigation function; it does not include `location.search`. Read query parameters through `useSearch()` or `useSearchParams()`.

**Why:** Splitting the `useLocation()` pathname on `?` silently loses query-driven edit and return flags even though links and browser URLs contain them.

**How to apply:** Any page behavior driven by query parameters must subscribe to Wouter's search hook separately. Keep pathname-based route matching and search-parameter parsing as distinct concerns.