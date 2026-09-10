---
name: Production Stage 1 worker
description: Durable deployment and safety boundary for recurring full Stage 1 processing.
---

Run the private API and the recurring full Stage 1 loop together on one Reserved VM. Recurrence must remain serialized and use the existing queue. If settings are absent, initialize the existing safe paused defaults without overwriting established settings. The supervisor must run after restart whether settings are paused or resumed.

**Why:** The available deployment configurator controls one project target rather than an independent Scheduled artifact. An Autoscale-internal timer is not reliable, while replacing the web app with a Scheduled target would remove the API. A Reserved VM preserves both.

**How to apply:** Keep the API available while each pass performs reply scan/intake, accepted-batch preparation, and controlled sending. Do not duplicate send-policy logic in the supervisor: the send worker remains responsible for pause, daily limit, spacing, recipient eligibility, approvals, idempotency, and uncertain outcomes. Eligible sends are intentionally allowed any day and hour when the queue is running.