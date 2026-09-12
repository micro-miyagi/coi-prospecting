---
name: Integrity test fixture isolation
description: Shared integrity fixtures can cause a correct dependency conflict to mask the guard scenario a test intends to exercise.
---

Keep integrity test scenarios isolated when they mutate the same relationship graph: remove temporary Source References before exercising later COI, evidence, or relationship guards.

**Why:** The application intentionally reports the first applicable dependency conflict. A leftover Source Reference can therefore make a later test fail with a different, still-correct HTTP 409 response.

**How to apply:** When extending a route test with new dependency fixtures, clean those fixtures before the next independent scenario and verify the expected error remains specific to that scenario.

Queue-backed tests must track processing jobs and review items separately and delete those child rows before deleting their request fixtures, including in teardown after assertion failures.

**Why:** Removing the parent request first can leave orphaned queue state that makes a paused production queue appear to contain real work.

**How to apply:** Record every test job ID and request ID, delete linked reviews first, then jobs, then requests/entities; verify no test-prefixed queue rows remain after the suite.

Namespace Business names as well as record IDs in independent automatic-pipeline fixtures, and explicitly establish singleton preconditions instead of relying on a prior suite.

**Why:** Automatic identity creation leaves normalized Businesses that can legitimately make a later same-name Custodian fixture ambiguous. An empty isolated database also exposes bootstrap assumptions that a reused development database hides.

**How to apply:** Give unrelated fixture vendors distinct names, use a disposable database for integration suites, and distinguish tests of absent-settings bootstrap from tests of established-settings preservation.