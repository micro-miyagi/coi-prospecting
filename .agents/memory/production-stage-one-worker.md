---
name: Production Stage 1 worker
description: Durable deployment and safety boundary for recurring Stage 1 inbound processing.
---

Run the private API and the recurring Stage 1 inbound reply scan/intake loop together on one Reserved VM. Recurrence must remain serialized, use the existing queue, and refuse to start unless the deployment-bound sending settings explicitly report paused.

**Why:** The available deployment configurator controls one project target rather than an independent Scheduled artifact. An Autoscale-internal timer is not reliable, while replacing the web app with a Scheduled target would remove the API. A Reserved VM preserves both.

**How to apply:** Keep the API available even if worker preflight refuses. The recurring path may scan and intake replies but must not invoke outgoing preparation/sending, Vendor List processing, or unrelated job types.