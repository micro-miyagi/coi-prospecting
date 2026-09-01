---
name: GitHub remote naming
description: The workspace-specific Git remote and branch convention used for repository synchronization.
---

Use the `github` remote and its `main` branch when synchronizing project commits; do not assume the conventional `origin` remote exists.

**Why:** The connected repository is configured under the remote name `github`, and assuming `origin` causes an avoidable push failure.

**How to apply:** Check `git remote -v` when a push is needed, then push to the configured GitHub remote's `main` branch and verify the remote-tracking ref matches local `HEAD`.