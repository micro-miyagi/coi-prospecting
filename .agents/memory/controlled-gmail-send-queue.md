---
name: Controlled Gmail send queue
description: Safety boundary for Stage 1 outbound Gmail sending.
---

Stage 1 Gmail delivery must remain a paused-by-default worker queue. Browser/API actions may create and approve drafts or enqueue jobs, but only the one-job worker pass may call Gmail send.

**Why:** Gmail delivery is externally irreversible and exactly-once delivery cannot be guaranteed after an uncertain provider response.

**How to apply:** Preserve reconciliation-before-retry, exclusive worker execution, pause/daily-limit/spacing checks before claim, and automatic pause plus linked review for uncertain, authentication, or sending-limit failures. Do not reintroduce weekday or time-window restrictions.