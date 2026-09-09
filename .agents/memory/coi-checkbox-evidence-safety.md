---
name: COI checkbox evidence safety
description: Safety rule for accepting checkbox-derived COI form selections.
---

Render source documents within explicit per-page and cumulative resource bounds, then verify checkbox-sensitive fields from high-detail pages. Before an otherwise-clear certificate auto-saves, require an independent adjudication when checkbox evidence is incomplete or disputed.

Treat every checkbox-derived insurance selection as uncertain unless its evidence contains the exact aligned checked label or an unambiguously affirmative endorsement or remark. Never infer a positive selection from an omission. Accept an aligned ACORD `Y` only for the ADDL INSD and SUBR WVD cells it conventionally represents; it must not support ordinary coverage checkboxes such as Any Auto. Exact printed form-basis row text can qualify only when it directly associates the coverage with that basis.

Corrected-review approvals must pass the same retention, follow-form, policy-number, evidence, and completeness normalization used by automatic intake before persistence.

**Why:** Visual audits found that extraction models can confidently choose a nearby unchecked label, while loosely matched endorsements and column values can turn negative or unrelated marks into false coverage. Bounded rendering prevents hostile or malformed documents from exhausting worker resources. Independent adjudication reduces the chance that one model's confident visual mistake silently becomes persisted insurance data.

**How to apply:** Keep rendering limits explicit and fail closed when they are exceeded. For every supported form selection, add deterministic positive and negative evidence checks for the same wording variants, including negation tests. Route unresolved or disagreeing checkbox evidence to review, and normalize corrected reviews before validating or writing records.