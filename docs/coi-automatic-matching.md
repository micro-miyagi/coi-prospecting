# COI automatic insurer and Business matching

## Safety rules

- A carrier is inferred only when one complete, non-conflicting roster entry
  supports a policy row with a retained, genuinely blank `INSR LTR` field.
- Typed source observations distinguish a visibly blank cell from unreadable
  or unknown information and a complete readable roster from an incomplete
  list. New visual reading and verification requests gather these facts;
  the application alone decides inference. A bare label is not proof.
- Duplicate roster letters, competing insurer names, a conflicting populated
  insurer letter/carrier/NAIC, omitted letter evidence, and any unresolved
  carrier leave the COI in review.
- Direct carrier/NAIC contradictions also block inference when the conflicting
  policy's insurer letter is blank. Evidence must belong to its certificate.
- The raw source extraction remains `proposedData.extraction`; the derived
  result is `resolvedExtraction`, with inference evidence in
  `carrierAssociations`.
- Business resolution is constrained to the originating Stage 1 candidates:
  exact names precede aliases, which precede one unambiguous legal-suffix
  difference. Known conflicting addresses remain reviewable.
- Equivalent legal-form spellings are recognized without merging different
  legal forms or dropping meaningful name words. The complete candidate
  identity, including existing aliases, is checked for contradictory legal
  forms. Exact/alias ambiguity never falls through to suffix matching.
- Address checks compare corresponding available components, not total string
  length. Missing components are not contradictions; no fuzzy matching or
  address enrichment is performed.
- Stored-only recheck never reads PDF bytes, renders, calls AI, creates jobs,
  retries, or sends email. Legacy/unversioned proposals remain actionable
  review rather than becoming automatic saves.
- Both stored-recovery paths recompute required values and retain independent
  audit/document-association problems even when saved warnings are empty.
  Approved and Resolved reviews are not changed by matching recheck.

## Durable fields

- `coi_records.business_match_method` records `exact`, `alias`, or
  `legal-suffix`.
- Carrier and Carrier Identifier source-reference rows retain inference
  provenance in `resolution_data`, the original blank-letter description, and
  the supporting roster location.

## Deployment

The schema changes have not been applied to an operational database. After
schema review, apply them to the development database before publishing:

```sh
pnpm --filter @workspace/db run push
```

For Replit-managed PostgreSQL, production schema changes go through the
Publish schema-diff review, not a shell command pointed at production.
No startup migration or automatic backlog recheck is added.

The corrective build adds no further database columns or migrations. Source
observations are optional additions to existing extraction JSON and generated
API contracts. Existing saved proposals are not upgraded or backfilled:
without adequate retained proof they remain in review, even at the current
matching schema version. Release the regenerated contracts and API together.
No new packages, services, secrets, or worker settings are required.

The isolated test harness uses its own disposable PostgreSQL database and its
`push-force` action must not be treated as operational deployment.

## Verification

The corrective build's regression suites use:

```sh
bash scripts/run-isolated-stage-one-to-coi-e2e.sh \
  artifacts/api-server/src/lib/coi-extraction-flow.db.test.ts \
  artifacts/api-server/src/lib/coi-extraction-matching.db.test.ts \
  artifacts/api-server/src/lib/coi-pdf-structured-reader.test.ts \
  artifacts/api-server/src/lib/coi-extraction.test.ts \
  artifacts/api-server/src/lib/coi-business-corrections.test.ts \
  artifacts/api-server/src/lib/coi-visual-proof.test.ts \
  artifacts/api-server/src/review-items.test.ts \
  artifacts/api-server/src/routes/review-items-stage-two-recover.test.ts \
  artifacts/api-server/src/lib/coi-pdf-renderer.test.ts
pnpm --filter @workspace/insurance-data exec tsx --test src/coi-document-reading-ui.test.ts src/review-items-ui.test.ts
pnpm run typecheck
PORT=5000 BASE_PATH=/ pnpm run build
env -i PATH="$PATH" HOME=/tmp NODE_ENV=test \
  node artifacts/api-server/dist/coi-pdf-structured-reader-smoke.mjs
```

Original PDFs are read by the actual reader; visual-model responses and other
external services are mocked. Bob's and Sam's pinned original fields are
checked independently of the automatic-saving assertions. The visual-proof
tests exercise the full mocked reading/verification/adjudication path, not
live model accuracy. All database-backed tests use the disposable cluster
with external networking blocked.

The full build runs the packaged renderer smoke check; the command above
separately exercises the packaged structured reader. Review-screen checks
are source-level tests plus a read-only Review Queue screenshot, not an
operational recheck or approval.

### Corrective-build results

| Suite | Passed | Failed |
| --- | ---: | ---: |
| Extraction flow / saved recovery / real PDFs | 24 | 0 |
| Originating-request matching | 1 | 0 |
| Structured PDF reader | 19 | 0 |
| Extraction and insurer rules | 53 | 0 |
| Business corrections | 6 | 0 |
| Mocked visual proof continuity / page association | 3 | 0 |
| Review API | 5 | 0 |
| Stage 2 recovery route | 1 | 0 |
| PDF renderer | 3 | 0 |
| Review-screen source checks | 6 | 0 |

Total: 121 passed, zero final failures. Workspace typecheck, full build,
packaged renderer smoke, and packaged structured-reader smoke passed.
The read-only Review Queue preview rendered without browser errors.

The final checks ran in separate isolated batches. New test fixtures initially
had an incorrectly arranged alias-query mock, missing duplicated row evidence,
and an overly strict error-message assertion; these fixtures were corrected
and their suites rerun successfully. Application code was unchanged by those
fixture corrections, so the already-passing flow/reader/typecheck/build results
remain applicable. The build emits non-blocking frontend sourcemap and chunk-size
warnings. No operational database schema, production data/settings, live model,
email, or production worker/recheck was exercised by this verification.