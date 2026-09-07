---
name: Stage 1 Gmail reply intake boundary
description: Safety and automation boundary for discovering and importing inbound Stage 1 Gmail replies.
---

Stage 1 reply scans run in the existing one-pass worker independently of the outgoing send pause. A uniquely and strongly matched inbound reply may be imported automatically with supported attachments. Fallback or ambiguous matches, questions or fee/access decisions, unsupported or unavailable files, and unresolved intake failures go to the shared Review Queue. Intake never sends a Gmail response.

Review creation plus manual and automatic import for the same Gmail message must serialize on one database lock. Attachment object writes need a durable pre-write stage; source-file creation and the stage's committed transition belong in one database transaction.

**Why:** Strong deterministic matches can remove routine Gmail work, but guessing a Request or silently losing a partial object write would corrupt evidence. Import/review races can also leave duplicate or stale work.

**How to apply:** Revalidate inbound eligibility and a single strong match at execution time, preserve message/attachment idempotency, resume only noncommitted staged files, expose review-safe metadata, and keep recurring execution in Replit Scheduled Deployments.