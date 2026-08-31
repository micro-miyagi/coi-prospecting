---
name: Empty JSON request bodies
description: Runtime behavior to account for when validating required Express JSON bodies.
---

Treat both an absent body and an empty parsed object as an empty request body at API boundaries.

**Why:** The current JSON parsing stack can expose a request with no payload as `{}` rather than only as `undefined`, allowing a body-presence guard to be bypassed.

**How to apply:** Before accessing body properties or relying on schema errors for endpoints that require a body, explicitly reject `undefined`, `null`, and empty plain objects with a clear client error.