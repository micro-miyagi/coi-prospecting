---
name: PostgreSQL transaction query sequencing
description: Queries sharing one node-postgres transaction connection must not be launched concurrently.
---

Do not use `Promise.all` for independent-looking Drizzle queries inside one transaction; await them sequentially.

**Why:** A node-postgres transaction is tied to one client connection, and concurrent queries on that client can emit deprecation warnings or produce unsafe sequencing.

**How to apply:** In queue claims, recovery, and other transactional code, sequence updates and reads explicitly even when their SQL statements do not depend on one another.