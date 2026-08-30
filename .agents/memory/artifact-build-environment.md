---
name: Artifact build environment
description: Why standalone artifact builds need workflow-style environment variables
---

Managed artifact workflows inject `PORT` and, for routed web artifacts, `BASE_PATH`. Running an artifact build directly from the shell may fail before compilation if those variables are absent.

**Why:** The mockup sandbox and routed Vite artifacts validate their runtime configuration while loading the Vite config, even for a production build.

**How to apply:** When validating builds outside a managed workflow, provide explicit non-production preview values for `PORT` and the artifact’s `BASE_PATH`; do not change application behavior just to satisfy the standalone command.