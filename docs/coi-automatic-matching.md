# COI automatic insurer and Business matching

## Safety rules

- A carrier is inferred only when one complete, non-conflicting roster entry
  supports a policy row with a retained, genuinely blank `INSR LTR` field.
- Duplicate roster letters, competing insurer names, a conflicting populated
  insurer letter/carrier/NAIC, omitted letter evidence, and any unresolved
  carrier leave the COI in review.
- The raw source extraction remains `proposedData.extraction`; the derived
  result is `resolvedExtraction`, with inference evidence in
  `carrierAssociations`.
- Business resolution is constrained to the originating Stage 1 candidates:
  exact names precede aliases, which precede one unambiguous legal-suffix
  difference. Known conflicting addresses remain reviewable.
- Stored-only recheck never reads PDF bytes, renders, calls AI, creates jobs,
  retries, or sends email. Legacy/unversioned proposals remain actionable
  review rather than becoming automatic saves.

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

The isolated test harness uses its own disposable PostgreSQL database and its
`push-force` action must not be treated as operational deployment.

## Verification

The completed regression run used:

```sh
bash scripts/run-isolated-stage-one-to-coi-e2e.sh \
  artifacts/api-server/src/lib/coi-extraction-flow.db.test.ts \
  artifacts/api-server/src/lib/coi-extraction-matching.db.test.ts \
  artifacts/api-server/src/lib/coi-pdf-structured-reader.test.ts \
  artifacts/api-server/src/lib/coi-extraction.test.ts \
  artifacts/api-server/src/review-items.test.ts \
  artifacts/api-server/src/routes/review-items-stage-two-recover.test.ts
pnpm --filter @workspace/insurance-data exec tsx --test src/coi-document-reading-ui.test.ts src/review-items-ui.test.ts
pnpm run typecheck
PORT=5000 BASE_PATH=/ pnpm run build
```

Backend results: 22 + 1 + 16 + 48 + 5 + 1 = 93 passing, zero failures.
Frontend source-level checks: 6 passing, zero failures.
After the final recovery-version fix, the 22-test isolated flow suite,
workspace typecheck, and full build were rerun successfully. The other
checks cover unchanged code. The build includes packaged PDF smoke checks.
Original PDFs are read by the actual reader; external model/service responses
are mocked. These results do not establish production or live-model accuracy.