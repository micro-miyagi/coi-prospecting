# COI visual coverage-row correction

## Verified source

This narrowly scoped correction follows completed checkpoint
`84622c184fe8d0b2d62be34d3c2507f3477ef43e`.

Final tests and full workspace build ran with a clean working tree at source commit
`50da10f6a72c3e0774e3010c509dcad3f2804d16`, tree
`ee0d766dc85e550ca7f18845a9b8a87f6521e63f`.
The subsequent documentation-only commit contains this report. No application
or test source changed after the recorded final verification.

## Behavior

- An explicitly GL-row Additional Insured observation cannot support an Auto
  policy on the same page, and the reverse mismatch is rejected.
- Coverage aliases and equivalent explanation wording remain supported.
- A generic or invented row description is not authority to choose between
  policies on one page. Resolve using unique existing policy evidence or
  unambiguous coverage/page association; otherwise surface an actionable review
  uncertainty. Duplicate coverage rows need unique source evidence.
- Existing opaque source-row tokens, source evidence, and independently retained
  audits remain enforced. Policy numbers remain correctable on the same row.
- The shared checkbox validator applies this rule during extraction,
  stored-audit validation, and corrected approval. No extra model reader,
  renderer change, service, migration, or configuration change was introduced.

The exact in-memory regression has GL and Auto policies on page 1. The positive
audit is Additional Insured, checked, with optionLabel ADDL INSD, mark X,
markRelationship aligned-option, and policyRow Commercial General Liability.
Assigning it to GL passes extraction and approval; assigning it to Auto produces
a different-coverage uncertainty and rejects approval. The reverse case, arbitrary
row ambiguity, contradictory prose, duplicate-coverage ambiguity, equivalent
wording, and legitimate same-row number correction are also covered.
Database tests exercise the actual review approval path and assert rejection
does not persist policies.

## Final commands

Executed from the repository root:

```sh
bash scripts/run-isolated-stage-one-to-coi-e2e.sh \
  artifacts/api-server/src/lib/coi-checkbox-row-association.test.ts \
  artifacts/api-server/src/lib/coi-pdf-structured-reader.test.ts \
  artifacts/api-server/src/lib/coi-extraction.test.ts \
  artifacts/api-server/src/lib/coi-extraction-flow.db.test.ts \
  artifacts/api-server/src/lib/coi-extraction-matching.db.test.ts \
  artifacts/api-server/src/lib/coi-pdf-renderer.test.ts

env -i PATH="$PATH" HOME="$HOME" PORT=8080 BASE_PATH=/ pnpm run build
git diff --check
```

The existing harness creates and disposes a local PostgreSQL cluster, strips
integration credentials, blocks outbound network access, and isolates test files
in separate processes. No operational database is used. Build verification is
credential-free. Worker-function regressions run only inside this isolated test
harness, not as production/background workers.

## Results — 2026-09-13 UTC

| Suite | Passed | Failed |
| --- | ---: | ---: |
| New coverage-row association regressions | 7 | 0 |
| Structured PDF reader | 16 | 0 |
| Extraction / validation | 42 | 0 |
| Isolated database approval / persistence | 19 | 0 |
| Request-scoped matching regression | 1 | 0 |
| PDF renderer | 3 | 0 |
| **Total** | **88** | **0** |

- Final isolated tests exited 0. Log modification time: 23:23:56 UTC.
- Full workspace typecheck and build exited 0. Log modification time: 23:24:16 UTC.
- Packaged renderer/structured-reader smoke checks passed. Build identifier:
  `50da10f6a72c-442bece99a3a`.
- Existing nonblocking Vite sourcemap and large-chunk warnings remain.
- No frontend source changed; the earlier seven UI results are not counted as
  newly executed tests here.
- Original Bob/Sam PDFs still pass actual reading and isolated review,
  number correction, explicit test-operator carrier input, and repeated approval.
  Missing insurer letters remain unresolved.
- Actual PDFs are read/rendered; external AI outcomes are mocked. This is not
  production verification or a live-model accuracy claim.

Temporary local logs:
`/tmp/coi-row-final-tests.log` and `/tmp/coi-row-final-build.log`.

## Changed implementation and tests

- `artifacts/api-server/src/lib/coi-checkbox-row-association.ts`
- `artifacts/api-server/src/lib/coi-checkbox-row-association.test.ts`
- `artifacts/api-server/src/lib/coi-extraction.ts`
- `artifacts/api-server/src/lib/coi-extraction.test.ts`
- `artifacts/api-server/src/lib/coi-extraction-flow.db.test.ts`

The existing positive Occurrence test now uses a GL policy, not Auto. The
mocked visual-reading fixture now supplies actual coverage-row descriptors
instead of invented row indices.

No renderer, configured model, insurer inference, Business matching, database
mapping, inbox timing, partial-saving behavior, engine settings, or production
records were changed. Nothing was pushed or published.