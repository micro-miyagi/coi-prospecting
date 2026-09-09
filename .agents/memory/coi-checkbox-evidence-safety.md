---
name: COI checkbox evidence safety
description: Safety rule for accepting checkbox-derived COI form selections.
---

Treat every checkbox-derived insurance selection as uncertain unless its evidence contains the exact aligned checked label or an unambiguously affirmative endorsement or remark.

**Why:** Visual audits found that extraction models can confidently choose a nearby unchecked label. Loose endorsement matching can also mistake negated language for support.

**How to apply:** When adding a supported form selection, add deterministic positive and negative evidence checks for the same wording variants, including negation tests.