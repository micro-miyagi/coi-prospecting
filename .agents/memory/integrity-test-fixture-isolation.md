---
name: Integrity test fixture isolation
description: Shared integrity fixtures can cause a correct dependency conflict to mask the guard scenario a test intends to exercise.
---

Keep integrity test scenarios isolated when they mutate the same relationship graph: remove temporary Source References before exercising later COI, evidence, or relationship guards.

**Why:** The application intentionally reports the first applicable dependency conflict. A leftover Source Reference can therefore make a later test fail with a different, still-correct HTTP 409 response.

**How to apply:** When extending a route test with new dependency fixtures, clean those fixtures before the next independent scenario and verify the expected error remains specific to that scenario.