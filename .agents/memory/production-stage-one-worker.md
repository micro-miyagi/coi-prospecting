---
name: Production Stage 1 worker
description: Durable deployment and safety boundary for recurring full Stage 1 processing.
---

Run the private API and the recurring full Stage 1/Stage 2 loop together on one Reserved VM. Recurrence must remain serialized and use the existing queue. The existing persisted Gmail paused flag is the single automatic-engine state for the whole pipeline. If settings are absent, initialize the existing safe paused defaults without overwriting established settings.

**Why:** The available deployment configurator controls one project target rather than an independent Scheduled artifact. A Reserved VM preserves the private API and reliable recurrence. One persisted flag prevents Stage 1, Stage 2, reply intake, file processing, Risk Profile creation, and Gmail sending from disagreeing about whether automation is enabled.

**How to apply:** Read persisted engine state before admitting every full pass. Paused blocks new passes; a pass admitted while Running finishes with its admission snapshot, even if the operator pauses during that pass. The next pass must stay blocked. Keep Dashboard as the sole Start/Pause control, poll persisted state, start immediately when the operator presses Start, and distinguish enabled from healthy. The send worker still enforces daily limit, spacing, recipient eligibility, approvals, idempotency, reconciliation, and uncertain outcomes. Eligible sends are allowed any day and hour while Running.