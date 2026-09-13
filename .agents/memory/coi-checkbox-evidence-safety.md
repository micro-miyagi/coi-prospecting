---
name: COI checkbox evidence safety
description: Safety rule for accepting checkbox-derived COI form selections.
---

Read recognized structured PDF fields before using bounded page rendering and visual extraction. Direct selection evidence may bypass model adjudication only when the field, policy row, label/geometry, and appearance are consistent. Unfamiliar fields or unavailable comparisons require visual fallback; actual source conflicts remain review issues.

Do not make equivalent selection evidence pass or fail because of the wording of an AI explanation. Use server-owned structured evidence where available; visual evidence still needs a positive mark belonging to the exact option and policy row, or an unambiguously affirmative endorsement. Never infer a positive selection from an omission. Accept an aligned ACORD `Y` only for the ADDL INSD and SUBR WVD cells it conventionally represents; it must not support ordinary coverage checkboxes such as Any Auto. Text fields containing selection marks count as form evidence, not only checkbox widgets.

Corrected-review approvals must pass the same retention, follow-form, policy-number, evidence, and completeness normalization used by automatic intake before persistence.

Treat an explicit coverage-row contradiction as invalid even when the option,
mark, and page agree. A free-text row name is not an independent identity.
Resolve same-page observations using named coverage or unique existing source
evidence; ambiguous associations remain reviews. A generic description is
sufficient only when existing source information leaves one candidate row.

**Why:** Visual audits found both nearby-option misreadings and unnecessary review warnings caused solely by explanation wording. Native form values can resolve the latter without model calls, but their appearance and row binding still matter. Bounded reading/rendering protects workers from hostile documents. Independent visual adjudication remains useful when source evidence is incomplete or disputed. An extracted policy number is a correctable reading, not a reliable source-row identity: making it immutable blocks legitimate corrections, while using only array position can transfer an audit when rows move. A reviewer acknowledging a disagreement does not supply new source evidence that resolves it.

**How to apply:** Keep reading/rendering limits explicit. Test original PDFs as well as positive, negative, neighboring-mark, stale-appearance, and equivalent-wording cases. Never trust a client-supplied provenance claim or transfer an audit to a different policy row. Preserve separate certificate results; unsupported multi-certificate saving must stop at document review rather than silently saving the first result.