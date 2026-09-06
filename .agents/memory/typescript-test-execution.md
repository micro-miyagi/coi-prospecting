---
name: TypeScript test execution
description: The workspace test runner and fixture behavior needed for TypeScript database tests.
---

Run workspace TypeScript tests through the scripts package's tsx binary rather than direct Node type stripping.

**Why:** Direct Node execution cannot resolve the monorepo's extensionless workspace directory imports, while the existing tsx setup does. Node's test runner also runs top-level tests concurrently, so shared fixture identifiers can make one test observe another test's rows.

**How to apply:** From the repository root, invoke each database-backed test as `pnpm --filter @workspace/scripts exec tsx --test ../artifacts/.../file.test.ts`. pnpm runs from `scripts/`, so paths need the leading `../`. Use unique fixture namespaces and clean only rows created by that file.