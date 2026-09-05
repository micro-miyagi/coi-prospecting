---
name: Stage 1 Gmail reply review boundary
description: Safety and automation boundary for discovering inbound Stage 1 Gmail replies.
---

Stage 1 reply scans must run as explicit one-pass worker jobs. Every new candidate goes to the shared Review Queue; scans must not classify, import, download attachments, or respond automatically.

**Why:** Matching may be ambiguous, and importing email or files creates durable records that require operator review.

**How to apply:** Keep browser actions enqueue-only, preserve message-level idempotency, expose only review-safe metadata, resolve the review through the existing manual import flow, and keep scheduling separate from application code.