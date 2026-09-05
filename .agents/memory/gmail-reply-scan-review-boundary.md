---
name: Stage 1 Gmail reply review boundary
description: Safety and automation boundary for discovering inbound Stage 1 Gmail replies.
---

Stage 1 reply scans must run as explicit one-pass worker jobs. Every new candidate goes to the shared Review Queue; scans must not classify, import, download attachments, or respond automatically.

Review creation and manual import for the same Gmail message must serialize on one database lock, with imported evidence checked while that lock is held immediately before creating a review.

**Why:** Matching may be ambiguous, importing creates durable records, and an import/review race can otherwise leave an already-imported reply open in the queue.

**How to apply:** Keep browser actions enqueue-only, preserve message-level idempotency, share the per-message lock between scan and import, expose only review-safe metadata, resolve reviews through manual import, and keep scheduling separate.