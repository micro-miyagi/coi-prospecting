# Insurance Data Admin

## Current-State and New-Thread Handoff

Snapshot date: September 6, 2026

This file is the working handoff for continuing the Insurance Data Admin project in a new chat. It combines the current GitHub code, the Replit application state that could be verified, the v1 and v2 product handoffs, the approved design direction, the completed build history, live acceptance tests, and Mike's operating decisions.

Use this file as the starting context. Do not assume an older prompt, design mockup, or build note is more current than this handoff.

---

## 1. Start here in the new chat

Copy this into the new chat and attach this handoff:

```text
This is the current handoff for the Insurance Data Admin application.

Read the full handoff before proposing or making changes. Then inspect the current Replit workspace and GitHub main branch to confirm nothing changed after the snapshot.

Keep the application private. Preserve the existing data model, evidence chain, Gmail safeguards, review gates, and working features. Visible product terms may differ from technical route, API, type, and database names. Do not globally rename technical identifiers.

Use plain, simple language. Optimize for clarity. Do not overbuild.

Before making changes, tell me:
1. The current Replit and GitHub sync state.
2. Any differences from this handoff.
3. The smallest next piece of work you recommend.
4. Whether you recommend finishing the UI cleanup first or proceeding with Build 12.

Do not publish unless I explicitly ask.
```

---

## 2. Project purpose

Insurance Data is a private operator application for building and maintaining evidence-backed commercial insurance risk data from public records.

The intended operating loop is:

1. Import Custodians.
2. Create Stage 1 Requests for vendor or payee lists.
3. Create and approve Gmail drafts.
4. Send approved drafts at a controlled pace.
5. Monitor Gmail for replies.
6. Match replies to Requests.
7. Preserve attachments as Source Files.
8. Extract and approve Vendor Lists.
9. Match Vendor List entries to normalized Vendors.
10. Create Stage 2 Requests for COIs.
11. Send and monitor Stage 2 Requests.
12. Preserve and process returned COIs.
13. Extract insurance information.
14. Match Vendors, COIs, and Policies.
15. Normalize approved information into Risk Profiles.
16. Identify businesses approaching renewal dates.
17. Export or deliver reviewed opportunities to a separate outreach and sales process.

The long-term goal is a continuously operating data pipeline. The near-term system is intentionally human-supervised. Automation should remove repetitive work while approvals remain at important decision points.

### Product boundary

This is an internal data operations application. It is not currently:

- A public marketplace
- A buyer portal
- A CRM
- An outreach or sales engagement system
- A warm-transfer platform
- A consent system
- A multi-agent platform

Risk Profiles are internal records prepared for later delivery to downstream buyers or sales operations. There is no public profile publishing workflow in the current application.

---

## 3. Current verified snapshot

### GitHub

| Item | Current value |
|---|---|
| Repository | `micro-miyagi/insurance-data` |
| Visibility | Private |
| Default branch | `main` |
| GitHub main commit | `c035b618db076ba7d3ca13bd962b71f325987d52` |
| Commit subject | `Simplify Vendors result count` |
| Commit time | September 6, 2026 at 20:19:04 UTC |
| Commit tree | `ce1eb36ef28f5f1f0fc4a0a507669099474fba3a` |
| Files in recursive tree | 540 |
| OpenAPI path templates | 68 |
| OpenAPI operations | 100 |
| Database tables declared | 35 |
| Frontend routes | 26 plus the not-found fallback |
| Tracked test files | 27 |

### Replit

| Item | Current verified value |
|---|---|
| App | Insurance Data Admin |
| Replit app ID | `53748bdd-c611-4e49-b85b-9918d74cb8d1` |
| Deployment type | Autoscale application deployment |
| Deployment status | Published and live |
| Deployment ID | `24ae0a5b-f48a-4775-9261-969dc909bb56` |
| Live URL | `https://insurance-data-1979-rubeus-hagrid.replit.app` |
| Visibility | Private |
| Access | Invited collaborators only |
| Local Replit HEAD | `77a7e13faafd7cf87adf15d7401a954cc185fdef` |
| Local HEAD subject | `Published your App` |
| Local HEAD parent | GitHub main `c035b618db076ba7d3ca13bd962b71f325987d52` |
| Local ahead or behind | 1 ahead, 0 behind |
| Local HEAD file changes | None |
| Replit and GitHub tracked-file trees | Match |
| Uncommitted Replit files | None |

The one local commit ahead of GitHub is an empty Replit publication marker. It changes no tracked files. The application code is synchronized because the tracked-file trees match. Do not create another empty commit merely to make the commit counts match.

### Live Stage 1 Gmail queue

| Item | Verified live value |
|---|---|
| Paused | Yes |
| Daily limit | 25 |
| Sending days | Monday through Friday |
| Sending window | 09:00 to 16:00 |
| Time zone | `America/New_York` |
| Minimum spacing | 10 minutes |
| Confirmed today | 0 |
| Pending jobs | 0 |
| Running jobs | 0 |
| Completed jobs | 3 |
| Failed jobs | 0 |
| Open send-review items | 0 |

Completed send jobs exist for Requests `OH-PRR-000148`, `OH-PRR-000149`, and `OH-PRR-000199`.

### Item that remains unverified

The current Autoscale deployment is not a Scheduled Deployment, and no schedule exists in tracked configuration. The available Replit inspection could not list separate Scheduled Deployment resources created only in the Replit Publishing UI. Confirm that screen before relying on continuous workers.

---

## 4. Source of truth and document priority

Use sources in this order:

1. Current code on GitHub main and the matching Replit tracked-file tree
2. This handoff
3. `Insurance Data Operator Engine v2.docx`
4. Current `.agents/memory` files in the repository
5. `Insurance Data Operator Engine v1.docx`
6. The original Standard Record design and code handoffs

Later product decisions override earlier design or operating notes.

### Important superseded design rules

The original design handoff is useful for colors, fonts, spacing, and overall tone, but several interaction rules were changed later:

| Older handoff rule | Current rule |
|---|---|
| Only the parent rail item is active | The active parent and active child are both highlighted |
| Accounts and Records are collapsed by default | The group matching the current route opens automatically |
| Both expandable groups may remain open | Accounts and Records work as an exclusive accordion |
| Header shows Search and MC | The Home header shows the timeframe selector in the upper-right corner |
| MC account menu is present | MC was removed from the current shell |
| Dashboard period options were limited | Current options include Today, Yesterday, week, month, quarter, year, and Custom ranges |

Do not reintroduce the older behavior without Mike's approval.

---

## 5. Approved visible terminology

Visible labels must follow the left rail.

| Technical or older name | Visible product term |
|---|---|
| Public Entity | Custodian |
| Public Entities | Custodians |
| Company | Vendor |
| Companies | Vendors |
| Records Request | Request |
| Records Requests | Requests |
| Returned Business Record | Vendor List entry |
| Returned Business Records | Vendor Lists |
| COI Record | COI |
| COI Records | COIs |
| Commercial Risk Profile | Risk Profile |
| Commercial Risk Profiles | Risk Profiles |
| Review Items | Review Queue |

Technical names may remain in:

- Database tables and columns
- API paths
- OpenAPI operation IDs
- Generated clients and types
- React hooks
- Internal variables
- Test IDs
- File names

Do not globally rename these technical identifiers. Visible copy cleanup is separate from internal naming.

---

## 6. Approved navigation and visual direction

### Left rail

```text
HOME
ACCOUNTS
  Custodians
  Vendors
RECORDS
  Requests
  Vendor Lists
  COIs
REVIEW QUEUE
RISK PROFILES
```

Current behavior:

- Accounts opens and routes to Custodians.
- Records opens and routes to Requests.
- Accounts and Records are an exclusive accordion.
- Clicking the open parent collapses it without changing the route.
- The active parent and active child both use the active background.
- Hover uses a slightly lighter gray than active.
- Keyboard focus uses a visible black focus ring.
- Mobile uses a left-side drawer with the same navigation.

### Visual system

- Strict grayscale
- White backgrounds
- Primary text `#111111`
- Borders `#DDDDDD`
- Active background `#F0F0F0`
- Hover background `#F5F5F5`
- Play for display and navigation text
- Inter for body and form text
- Six-pixel corner radius
- No decorative imagery
- No gradients
- No colored status system
- Minimal functional motion

### Dashboard timeframe

- Located in the upper-right corner of the Home header
- Defaults to `Today`
- Uses New York calendar time
- Supports standard relative periods and a confirmed Custom range
- Only shown on Home

---

## 7. Current UI cleanup status

The cleanup moved the application in the right direction, but Mike has not approved it as finished.

### What changed

The cleanup added or improved:

- A reusable accessible Help control
- Less descriptive copy on several collection pages
- Fewer duplicate breadcrumbs, footers, empty-state actions, and result summaries
- Visible term cleanup on Custodians, Requests, Vendor Lists, Vendors, COIs, Review Queue, and Risk Profiles
- Simpler form and detail-section descriptions
- Consistent use of the grayscale visual system

The cleanup from the Build 11 handoff commit to the current GitHub commit spans 22 commits and touches frontend files only, plus internal design memory and two screenshots.

### Remaining UI and copy issues

The new thread should treat these as open, not resolved:

- Some screens still contain too much explanatory copy.
- Some detail pages use too many bordered cards and duplicate section labels.
- Spacing and information density are not yet consistent across lists, details, forms, Gmail workflows, and Risk Profiles.
- The Stage 1 Gmail page is still dense and copy-heavy.
- Some visible older terms remain, including examples such as:
  - `Company name is required.`
  - `Choose a public entity.`
  - `Choose a records request.`
  - `COI records`
  - `Add COI record`
  - `No COI records`
  - A removal confirmation that refers to the `company` instead of the `Vendor`
- Help content is not yet consistently moved behind the accessible Help control.
- Required safety warnings, validation, status, evidence, source information, and confirmation consequences must remain visible where action depends on them.

### Cleanup rule

Do not start a broad redesign. Work page by page in small passes. Preserve all working elements and behavior. Remove or hide only redundant instructional copy. Any hidden Help content must work by click, tap, and keyboard, not hover alone.

---

## 8. Repository architecture

The application is a pnpm monorepo using Node.js 24 and TypeScript 5.9.

| Path | Purpose |
|---|---|
| `artifacts/api-server` | Express API and one-pass workers |
| `artifacts/insurance-data` | Main React operator application |
| `artifacts/mockup-sandbox` | Development mockup sandbox, not the production app |
| `lib/api-spec` | OpenAPI source and Orval configuration |
| `lib/api-client-react` | Generated React Query client and custom fetch transport |
| `lib/api-zod` | Generated Zod request and response schemas |
| `lib/db` | PostgreSQL connection and Drizzle schema |
| `scripts` | Explicit legacy Vendor data backfills and shared test runner access |

### Main stack

Backend:

- Express 5
- PostgreSQL 16
- Drizzle ORM
- Zod
- Pino logging
- esbuild
- Replit connector SDK
- Google Cloud Storage client for Replit Object Storage

Frontend:

- React
- Vite
- TanStack React Query
- Wouter
- React Hook Form
- Tailwind CSS 4
- Radix UI components
- Lucide icons
- Sonner notifications

### Runtime

- `/api/*` is handled by Express.
- Other routes serve the React SPA.
- The application uses same-origin `/api` calls.
- Production uses Replit application routing and Autoscale deployment.
- The API health path is `/api/healthz`.
- The health response is `{ "status": "ok" }`.
- Health confirms the API process is running. It does not test the database, Gmail, or Object Storage.

---

## 9. API contract process

The API is contract-first.

Required sequence for API changes:

1. Update `lib/api-spec/openapi.yaml`.
2. Run API code generation.
3. Use the generated Zod schemas in Express.
4. Use the generated React Query hooks in the frontend.
5. Typecheck before continuing.

Current contract size:

| Method | Operations |
|---|---:|
| GET | 31 |
| POST | 38 |
| PATCH | 16 |
| DELETE | 14 |
| PUT | 1 |
| Total | 100 |

The generated client has optional bearer-token support, but the current web app does not configure a token provider.

### OpenAPI compatibility warning

The current generated Zod runtime does not support some helpers that Orval can emit for URI, email, and integer formats. Keep new schemas runtime-compatible and add explicit route-boundary validation where needed. Run code generation and the library typecheck immediately after contract changes.

---

## 10. Frontend route map

| Visible area | Current route |
|---|---|
| Home | `/` |
| Custodians | `/public-entities` |
| Import Custodians | `/public-entities/import` |
| New Custodian | `/public-entities/new` |
| Custodian detail | `/public-entities/:id` |
| Requests | `/records-requests` |
| Create Stage 1 Requests | `/records-requests/stage-1-batch` |
| Stage 1 Gmail | `/records-requests/gmail-drafts` |
| New Request | `/records-requests/new` |
| Request detail | `/records-requests/:id` |
| New Delivery | `/records-requests/:requestId/deliveries/new` |
| Delivery detail | `/deliveries/:id` |
| Vendor Lists | `/returned-business-records` |
| New Vendor List entry | `/returned-business-records/new` |
| Vendor List entry detail | `/returned-business-records/:id` |
| COIs | `/coi-records` |
| New COI | `/coi-records/new` |
| COI detail | `/coi-records/:id` |
| Vendors | `/companies` |
| New Vendor | `/companies/new` |
| Vendor detail | `/companies/:id` |
| Risk Profiles | `/commercial-risk-profiles` |
| New Risk Profile | `/commercial-risk-profiles/new` |
| Risk Profile detail | `/commercial-risk-profiles/:id` |
| Review Queue | `/review-items` |
| Review detail | `/review-items/:id` |

There is also a not-found fallback.

---

## 11. Data model

The current Drizzle schema declares 35 PostgreSQL tables.

### Evidence and request tables

| Table | Purpose |
|---|---|
| `public_entities` | Custodians |
| `records_request_counters` | State-based permanent Request number allocation |
| `records_requests` | Requests and Gmail audit fields |
| `records_request_deliveries` | Meaningful inbound responses and delivery history |
| `delivery_source_files` | Immutable Source File metadata |
| `source_file_upload_intents` | Short-lived, one-time upload authorization |
| `returned_business_records` | Vendor List entries exactly as returned |
| `coi_records` | COI evidence linked to a Vendor List entry and Source File |

### Normalized Vendor tables

| Table | Purpose |
|---|---|
| `companies` | Normalized Vendor identity |
| `company_alternate_names` | DBA and alternate names |
| `company_business_classification_records` | NAICS and other classifications |
| `company_address_records` | Repeatable addresses |
| `company_contact_records` | Repeatable representatives |
| `company_contact_phones` | Repeatable contact phone values |
| `company_contact_emails` | Repeatable contact email values |
| `company_websites` | Repeatable website values |

### Risk Profile tables

| Table group | Purpose |
|---|---|
| `commercial_risk_profiles` | One internal Risk Profile per Vendor |
| Profile to Vendor List and COI junctions | Direct evidence relationships |
| Insurance Information aggregate and repeated child tables | Agency, producer, named insured, phones, and emails |
| Policy Records | Coverage, carrier, identifier, policy number, effective date, X-Date, and form or basis |
| Deductibles and Limit Records | Repeatable policy values |
| Policy to COI junction | Supporting certificate relationship |
| Policy Source References and Source Reference Locations | Field-level provenance and review state |

### Operations tables

| Table | Purpose |
|---|---|
| `processing_jobs` | Durable PostgreSQL job queue |
| `review_items` | Shared human review queue |
| `stage_one_gmail_send_settings` | One Stage 1 Gmail settings record |

---

## 12. Evidence and normalized records

The source evidence chain is:

```text
Custodian
  Request
    Delivery
      Source File
        Vendor List entry
          COI
```

The normalized record chain is:

```text
Vendor
  Risk Profile
    Insurance Information
      Policy
        Deductibles
        Limits
        Source References
```

Connections between these chains are explicit. A Vendor List entry is evidence of a business name as returned. A Vendor is the normalized identity. They are not the same object.

### Why Vendors and Vendor Lists both exist

Vendor Lists preserve source evidence:

- Original business name
- Vendor number
- Custodian
- Request
- Delivery
- Source File
- Source location

Vendors consolidate normalized identity and operating details across one or more source observations.

The Vendor Lists page should remain anchored on the hierarchy:

```text
Custodian
  Vendor List
    Source evidence and entries
```

The current physical model stores each Vendor List row as a Returned Business Record. The list-level processing and approval review is stored through the processing job and Review Queue. Do not add a new batch table unless a real need appears.

---

## 13. Permanent IDs

| Record | Format |
|---|---|
| Custodian | `PE-` plus uppercase UUID |
| Request | `<STATE>-PRR-<6-digit sequence>` |
| Delivery | `DLV-` plus uppercase UUID |
| Upload Intent | `UPL-` plus uppercase UUID |
| Source File | `SRC-` plus uppercase UUID |
| Vendor | `COM-` plus uppercase UUID |
| Vendor List entry | `RBR-` plus uppercase UUID |
| COI | `COI-` plus uppercase UUID |
| Risk Profile | `CRP-` plus uppercase UUID |
| Insurance Information and repeated values | `CRI-` plus uppercase UUID |
| Policy | `POL-` plus six decimal digits |
| Deductible | `DED-` plus uppercase UUID |
| Limit Record | `LIMIT-000000` through `LIMIT-999999` |
| Policy Source Reference | `SR-` plus uppercase UUID |
| Source Reference Location | `SRL-` plus uppercase UUID |
| Processing Job | `JOB-` plus uppercase UUID |
| Review item | `REV-` plus uppercase UUID |

Request numbers are allocated atomically by state. Do not create IDs in the browser.

---

## 14. Current implemented workflow

### 14.1 Custodian import

Current behavior:

- CSV preview before import
- Confirmed transactional import
- Duplicate detection within the CSV
- Existing-record detection by normalized official name and state
- State is required and must be a two-letter code
- City is optional
- At least one of public-records email or portal URL is required
- Email and URL are validated when present
- Portal-only Custodians are imported and receive a Review Queue item for manual portal handling

Required CSV columns:

- `officialName`
- `entityType`
- `state`

Optional contact and descriptive columns are accepted by the current importer.

### 14.2 Stage 1 Request creation

Current behavior:

- Individual Request creation
- Ohio Stage 1 batch preview and confirmation
- Searchable Custodian selection
- Email-eligible Custodians can be selected
- Portal-only rows are disabled for the email workflow
- Ordinary code generates the fixed Ohio Request text
- Request date range is validated
- Batch creation is transactional
- Existing matching Stage 1 Requests are skipped
- A database unique index prevents duplicate Stage 1 Custodian and date-range identities
- Permanent IDs use the atomic Ohio counter

New batch Requests start as:

- Stage: `Stage 1`
- Status: `Draft`
- Title: `Vendor/payee list`
- Next action: `Create Gmail draft`
- Gmail send fields: empty

### 14.3 Gmail draft creation and approval

Current behavior:

- Create or update unsent Gmail drafts
- Single and batch workflows
- Preview full message content
- Draft subject uses `<Request ID> - <short title>` with the interface's typographic separator
- Draft body uses the stored Request text
- Approval changes an eligible draft to `Ready to send`
- Draft creation does not send email
- Draft audit time is preserved

The Gmail connector name is `google-mail` through Replit connectors.

### 14.4 Controlled Stage 1 Gmail send queue

The system uses the existing PostgreSQL `processing_jobs` queue. It does not use a second queue.

Default settings in code:

| Setting | Default |
|---|---|
| Paused | Yes |
| Daily limit | 25 |
| Sending days | Monday through Friday |
| Sending window | 09:00 to 16:00 |
| Time zone | `America/New_York` |
| Minimum spacing | 10 minutes |

Queue rules:

- Queueing never sends directly from the browser.
- Only Stage 1 Requests with status `Ready to send`, a valid recipient, a draft ID, and a Gmail thread ID are eligible.
- One active job per Request is enforced through idempotency.
- Queueing does not mark the Request `Sent`.
- One Gmail worker pass sends no more than one eligible email.
- A PostgreSQL advisory lock prevents concurrent send workers.
- The worker checks pause, day, window, daily limit, and spacing before claiming work.
- Confirmed Gmail send time controls daily-limit and spacing calculations.
- The worker reconciles Gmail before uncertain retries.
- The Request changes to `Sent` only after Gmail confirms the send.
- Confirmed send stores the Gmail message ID and time, clears the active draft ID, preserves the original draft creation time, and sets the next action to monitor for response.
- An uncertain send, Gmail authentication error, or Gmail sending-limit error pauses the queue and creates one linked Review Queue item.

### 14.5 Gmail reply scanning and import

Current behavior:

- A one-pass scan is queued and run outside Express.
- A scan never imports, downloads attachments, changes Gmail, or replies automatically.
- Candidate replies always go to the Review Queue.
- Matching uses saved Gmail thread, exact Request ID token, exact external case number, or a restricted fallback search.
- Ambiguous candidates require explicit Request selection.
- Review creation and manual import share a message-level database lock to prevent an import and review race.
- Manual import creates one Delivery and preserves Gmail attachments as Source Files.
- Importing does not automatically change the Request status.
- Gmail state is not modified.

### 14.6 Source Files

Accepted upload formats:

- PDF
- CSV
- TSV
- XLS
- XLSX
- ZIP

Maximum size is 100 MiB.

The upload process uses a 15-minute one-time upload intent. Upload URL issuance is limited to 30 per IP per 15 minutes in the current API process.

Stored Source File metadata includes:

- Original filename
- Content type
- Size
- SHA-256
- Storage generation
- Delivery relationship
- Optional Gmail message and attachment IDs

Before download, the API verifies storage generation, size, and SHA-256. Changed bytes return a conflict instead of being served.

### 14.7 Vendor List extraction and approval

Current automated parsing supports CSV only, even though other formats may be stored.

Current behavior:

- Inspect CSV headers before preparing a proposal
- Select a Vendor name column and a different Vendor number column
- Exact `vendorName` and `vendorNumber` headers are preselected when present
- Extra columns are ignored
- Original values and CSV row numbers are preserved
- One Source File produces one complete Vendor List review item
- Blank rows are counted
- Invalid rows remain visible and block approval
- Approval creates every valid Vendor List entry in one transaction
- Rejection creates no entries
- Approved Source Files cannot be processed again
- One open review or active job per Source File is enforced
- A rejected review may be prepared again only with a different mapping
- Source File integrity is checked before processing

Do not change to one review item per vendor. The approved review boundary is one complete list.

### 14.8 Vendor matching

The application already supports:

- Manual Vendor creation and editing
- Repeatable alternate names, classifications, addresses, contacts, phones, emails, and websites
- Explicit connection and disconnection between a Vendor List entry and one Vendor
- Relationship guards that protect dependent COIs and Risk Profiles

The application does not yet provide automated Vendor matching proposals. It must never silently merge or assign uncertain records.

### 14.9 COIs and Risk Profiles

The application already supports manual maintenance of:

- COI records linked to a Vendor List entry and eligible Source File
- One Risk Profile per Vendor
- Direct Risk Profile links to Vendor List entries and COIs
- Insurance Information
- Policies
- Deductibles
- Limits
- Policy to COI relationships
- Seven field-level Policy Source Reference types
- Per-reference review status
- Computed internal readiness

The seven supported Policy Source Reference fields are:

- Coverage
- Carrier
- Carrier Identifier
- Policy Number
- Effective Date
- X-Date
- Policy Form / Basis

Source References preserve original and normalized values separately and require at least one Source Location.

The current system does not automatically extract COI data, normalize it, match Policies, create Source References, or update Risk Profiles.

---

## 15. Current responsibility split

| Pipeline step | Current responsibility |
|---|---|
| Import Custodians | Human starts preview and confirms. System validates and imports. |
| Create Stage 1 Requests | Human selects Custodians and confirms. System creates Requests and text. |
| Create Gmail drafts | Human starts the action. System creates drafts. |
| Approve Gmail drafts | Human approves. |
| Queue Stage 1 sends | Human selects and confirms. |
| Send at controlled pace | Worker can send when the queue is resumed and a scheduled or manual worker pass runs. |
| Monitor Gmail | Worker can scan one pass. External scheduling is required for continuous checks. |
| Match replies | System proposes candidates. Human reviews and selects when needed. |
| Preserve reply attachments | Human confirms import. System downloads, verifies, and stores files. |
| Extract CSV Vendor Lists | Human chooses or confirms columns and starts processing. System parses. |
| Approve Vendor Lists | Human approves the complete proposal. System creates entries atomically. |
| Match entries to Vendors | Human only today. |
| Stage 2 Requests | Not built. |
| Stage 2 sending and monitoring | Not built. |
| Automated COI extraction | Not built. |
| Automated Vendor and Policy matching | Not built. |
| Automated Risk Profile normalization | Not built. |
| Renewal-window identification | Not built. |
| Export to outreach or sales | Not built. |

---

## 16. Background jobs and commands

Job types currently implemented:

| Job type | Purpose |
|---|---|
| `stage-one.gmail.send` | Send one approved Stage 1 Gmail draft safely |
| `stage-one-gmail-reply-scan` | Scan Gmail for new Stage 1 reply candidates |
| `stage-one-vendor-list` | Parse one preserved CSV into a Vendor List proposal |

One-pass commands:

```bash
pnpm --filter @workspace/api-server run build
pnpm --filter @workspace/api-server run worker
pnpm --filter @workspace/api-server run worker:reply-scan
pnpm --filter @workspace/api-server run worker:vendor-list
```

Command meanings:

- `worker` processes at most one eligible Stage 1 Gmail send.
- `worker:reply-scan` queues and processes at most one Stage 1 reply scan.
- `worker:vendor-list` processes queued Vendor List work. Its job limit uses the worker default unless changed by environment.

There is no in-process Express timer. Replit Scheduled Deployments, when enabled, are the external scheduler.

The repository does not declare a schedule. The current active deployment is Autoscale, not Scheduled. A separate schedule created only in the Replit Publishing UI could not be enumerated by the available inspection, so confirm that screen before relying on continuous operation.

---

## 17. Review and safety model

The shared Review Queue is the boundary for uncertain or material decisions.

Current review types include:

- Portal-only Custodian handling
- Stage 1 Gmail send problems
- Stage 1 Gmail reply candidates
- Stage 1 Vendor List proposals

Important rules:

- Automated results remain proposals until approved.
- Original files and original values are preserved.
- Source locations are preserved.
- No uncertain Vendor or Policy match is silently accepted.
- No live email is sent by browser requests.
- At-least-once job delivery requires idempotent handlers.
- Uncertain external side effects stop and create review work.

---

## 18. Live acceptance tests completed

### Stage 1 Gmail round trip

A real Stage 1 Request was sent from the application to `mchap100@protonmail.com`, received in Proton Mail, replied to from Proton Mail with a CSV attachment, discovered by the application, reviewed, imported, and preserved.

Verified records:

| Record | ID |
|---|---|
| Request | `OH-PRR-000149` |
| Delivery | `DLV-3D24A9E8-2528-4D2C-8D71-FFBADA201C3B` |
| Source File | `SRC-14BB1449-0DD3-4E70-9836-D5D763797273` |
| Resolved reply review | `REV-CE5776D0-7518-45A9-B26E-56D86314BFA6` |

Observed results:

- Outbound email was received.
- The reply was matched by Gmail thread and Request ID.
- The attachment `test-vendor-list.csv` was preserved.
- Source File size, hash, source identity, and download were shown in the app.
- Import created a Delivery without changing Gmail.

### Vendor List acceptance

The preserved test CSV was processed and approved.

| Record | ID |
|---|---|
| Processing Job | `JOB-BCF8E360-204C-4F7E-8BC3-3061DEDDE1B3` |
| Approved review | `REV-C11A3094-7DC5-42B8-A572-524F98D86D97` |
| Vendor List entry | `RBR-9B5EF8E8-0E3F-4FBB-B638-40E914FDB10D` |

Observed result:

- One valid row
- No blank or invalid rows
- Vendor name `Test Vendor LLC`
- Vendor number `TEST-001`
- Source location recorded as CSV row 2
- Custodian, Request, Delivery, and Source File relationships preserved
- No duplicate entry created

---

## 19. Test and validation state

Latest retained full Build 11 result:

```text
27 tracked test files
132 assertions passed
0 failed
```

Also passed:

```text
pnpm run typecheck
PORT=4173 BASE_PATH=/ NODE_ENV=production pnpm run build
GET /api/healthz
```

The recent UI cleanup did not change any tracked test file, API file, database file, or generated contract file. The latest retained typecheck, production build, and health checks passed after the cleanup.

### Important test isolation defect

The retained full test run passed, but it showed that a Gmail worker test can claim a non-fixture operational job from the connected database. No live Gmail email was sent during that run, and the live queue currently has no pending jobs, but the isolation defect is unresolved.

Do not run the full database-backed suite against live operational queue data until this is fixed. The smallest safe fix is to ensure Gmail worker tests can claim only test-owned jobs and then verify that no fixture or operational jobs are changed outside the test namespace.

### Current tracked tests

API and worker:

- Queue behavior
- Gmail draft behavior
- Gmail reply parsing and discovery
- Stage 1 batch Request creation
- Controlled Gmail sending
- Reply scanning and race protection
- Vendor List parsing, mapping, review, approval, and idempotency
- Custodian import
- Vendor CRUD and relationship guards
- COI and returned-record relationship guards
- Risk Profile readiness and policy provenance
- Review Queue behavior

Frontend helpers and workflows:

- Gmail draft batch and single workflows
- Gmail reply preview
- Home dashboard periods
- Custodian list contact logic
- Review Queue UI helpers
- Stage 1 Request helpers
- Server error parsing

Scripts:

- Vendor alternate-name, classification, address, contact, and website backfills

### Test command convention

Run each database-backed TypeScript test file in a separate process:

```bash
for file in $(git ls-files '*.test.ts' | sort); do
  pnpm --filter @workspace/scripts exec tsx --test "../$file"
done
```

Do not combine database-backed files into one process. Some files close the shared pool during teardown.

---

## 20. Security, privacy, and secrets

### Application access

There is no application-level authentication in the current code.

There is no:

- Login screen
- Session middleware
- Frontend route guard
- Express authentication middleware
- OpenAPI security scheme
- Active bearer-token provider in the web app

Privacy therefore depends on Replit deployment access controls. The application was last confirmed private through Replit Shield or workspace access. Confirm private visibility in the Replit UI at the start of the new thread and before every publish.

### Main runtime configuration

- `DATABASE_URL` is required.
- `PRIVATE_OBJECT_DIR` is required for private Source Files.
- `PORT` is required for the API process.
- `LOG_LEVEL` is optional.
- Gmail access is provided by the Replit Google Mail connector.

Do not print, move, or repurpose credentials.

### Source File privacy

Source Files use private Object Storage paths and are served with private, no-store download headers after integrity checks.

---

## 21. Known warnings and technical debt

These are known and not current release blockers unless their behavior changes:

- No application-level authentication. Private deployment controls are critical.
- No versioned SQL migration directory. Schema changes use Drizzle push.
- No GitHub Actions or repository status checks.
- `replit.md` still contains placeholder sections and is not a complete project guide.
- The frontend production bundle has been reported near 986 KB and exceeds Vite's 500 KB warning threshold. This is a future optimization, not a reason to split the app now.
- Build tooling may show size advisories and source-map labeling warnings.
- PostgreSQL connection parsing has emitted a nonfatal SSL compatibility warning about future behavior.
- Negative Gmail tests intentionally log simulated errors.
- A Gmail worker test can claim a non-fixture operational job. Fix this isolation defect before the next full database-backed test run.
- Health does not verify database, Gmail, or Object Storage.
- Upload rate limiting is in-process, not distributed.
- Current Vendor List automation parses CSV only.
- Old flat Vendor fields remain preserved while repeatable child tables are used.
- The mockup sandbox is not the production application.
- Original design handoffs contain superseded navigation and header rules.
- `.agents/memory/MEMORY.md` has a one-line summary saying parent-only navigation highlighting, while the detailed approved-interface file and current code correctly highlight both parent and child.

Do not build new infrastructure merely to remove these warnings. Address them only when they block real operation or the next approved feature.

---

## 22. What is not built

- Stage 2 Request creation
- Stage 2 Gmail templates and sending
- Stage 2 Gmail monitoring
- Automatic follow-up drafting or sending
- Portal automation
- Automated XLS, XLSX, PDF, OCR, or ZIP Vendor List extraction
- Automated Vendor matching proposals
- Automated COI extraction
- Automated Policy matching
- Automated Risk Profile normalization
- OpenAI processing
- Generalized source-reference generation
- Daily 60-day renewal trigger
- Reviewed opportunity export
- Outreach workflows
- Sales handoff integration
- Public or buyer-facing Risk Profiles
- A general scheduling framework
- Redis, Kafka, or a second job queue
- A generalized settings framework
- A multi-agent orchestration layer

---

## 23. Recommended next decision

Before Build 12, make one small safety fix: isolate the Gmail worker tests so they cannot claim operational jobs. This is the immediate next task because future verification should never touch live queue work.

Build 12 was not found as a complete approved prompt in the available records. Do not invent its scope.

The next chat should choose between two small options:

1. Finish one more bounded UI cleanup pass on the highest-friction screens.
2. Continue the pipeline with controlled Vendor matching after approved Vendor Lists.

The recommended product sequence is Vendor matching before Stage 2 because Stage 2 Requests need a normalized Vendor identity and contact path.

If Build 12 is Vendor matching, keep it narrow:

- Start with one approved Vendor List entry at a time.
- Search existing Vendors.
- Show exact or strong suggestions as proposals only.
- Let the operator connect an existing Vendor or create a new Vendor.
- Preserve the original Vendor List entry unchanged.
- Never silently merge or connect uncertain identities.
- Do not add fuzzy matching infrastructure, external enrichment, a general entity-resolution engine, or new job infrastructure.

The new thread must first ask Mike whether this is the intended Build 12 scope.

---

## 24. Roadmap after Vendor matching

Keep each step small and proven with real data before moving on.

1. Controlled Vendor matching
2. Stage 2 Request template and creation for matched Vendors
3. Stage 2 Gmail draft approval and controlled sending using the current queue patterns
4. Stage 2 reply scanning and Source File preservation using current Gmail patterns
5. COI proposal extraction with human approval
6. Approved normalization into Risk Profiles and Policy Source References
7. Daily 60-day renewal identification
8. Reviewed CSV or API handoff to the separate outreach and sales process

Do not build the full sequence in one task.

---

## 25. Working rules for Replit and future agents

### Before work

1. Read current code before changing it.
2. Confirm the exact Replit app and GitHub repository.
3. Confirm branch `main`.
4. Fetch the `github` remote.
5. Check local `HEAD`, `github/main`, working tree, and file-tree identity.
6. Preserve unrelated user changes.
7. Report any blocker before expanding scope.

### During work

- Use plain, simple language.
- Optimize for clarity.
- Do not overbuild.
- Reuse current tables, queue, worker, Gmail services, review items, OpenAPI process, generated hooks, and UI components.
- Keep source evidence separate from normalized records.
- Keep irreversible or uncertain actions behind human confirmation.
- Never send live email during automated tests.
- Do not enable scheduled live sending during development without explicit approval.
- Do not publish unless explicitly asked.
- Do not change deployment privacy.
- Do not create prompt, report, or handoff files in the repository unless Mike specifically wants them there.

### Database changes

- Use the normal non-force schema process.
- Stop and report destructive schema warnings.
- Never use force push for schema changes.
- Validate legacy candidates before additive backfills.
- Do not silently skip invalid legacy values.
- Await queries sequentially inside one PostgreSQL transaction. Do not use `Promise.all` on one transaction client.

### Git rules

- The configured remote is named `github`, not `origin`.
- Do not use destructive reset, checkout, or history rewriting.
- Push real code-bearing commits to `github/main`.
- At the end of each task, fetch and compare the tracked file trees.
- A Replit `Published your App` commit with no file changes is harmless if its tree exactly matches GitHub main.
- Do not create another empty commit just to make commit counts match.
- If file trees differ, identify and push the real file changes before reporting sync.

### Final verification

First confirm the Gmail worker test-isolation defect has been fixed. Until then, do not run the full database-backed suite against a database that contains operational queue jobs.

Run:

```bash
for file in $(git ls-files '*.test.ts' | sort); do
  pnpm --filter @workspace/scripts exec tsx --test "../$file"
done

pnpm run typecheck
PORT=4173 BASE_PATH=/ NODE_ENV=production pnpm run build
```

Then verify:

- `/api/healthz`
- Application remains private
- No unintended live email was sent
- Gmail queue pause state is correct
- No test fixture jobs or reviews remain
- Replit and GitHub tracked file trees match

### Final report

Report only useful facts:

- What changed
- Tests passed
- Current code-bearing commit SHA
- Replit and GitHub file-tree sync state
- Deployment privacy
- Queue pause state when Gmail is involved
- Any real remaining issue
- Whether it is safe to publish

---

## 26. Build history

The build labels below describe the product sequence. Several builds span multiple commits.

| Build | Delivered capability |
|---|---|
| Foundation / Build 1 | Core Custodian, Request, Delivery, Source File, Vendor List entry, COI, Vendor, Risk Profile, Policy, Limit, and Source Reference records with relationship guards |
| Build 2 | Durable PostgreSQL processing queue and shared Review Queue |
| Build 3 | Custodian CSV preview and import, including portal-only review handling |
| Build 4 | Ohio Stage 1 batch Request preview and transactional creation |
| Build 5 | Stage 1 Gmail draft creation and approval workflows |
| Build 6 | Safe Gmail sending and reconciliation protections |
| Design build | Standard Record grayscale shell, Home dashboard, left rail, active states, and timeframe control |
| Build 8 | Controlled Stage 1 Gmail send queue and one-pass send worker |
| Build 9 | Stage 1 Gmail reply scan, review, manual import, and attachment preservation |
| Build 10 | CSV Vendor List parsing, one-list review, and atomic approval |
| Build 11 | Operator-selected CSV Vendor name and Vendor number column mapping |
| UI cleanup after Build 11 | Reduced copy and repeated elements across many screens, still incomplete |

---

## 27. Key Git commits

| Purpose | Commit |
|---|---|
| Build 11 code | `68d8e00cf83af08054724b9a799afca10791198b` |
| Build 11 notes | `4964f580e226a9f7bc562ca7ab0aad3e8fc14461` |
| Main UI cleanup pass | `a6705bb157` |
| Current GitHub main | `c035b618db076ba7d3ca13bd962b71f325987d52` |

From the Build 11 notes commit to current main, GitHub reports 22 commits ahead and zero behind. All product-code changes in that range are frontend changes. Two screenshot assets and one interface-memory edit were also added.

---

## 28. Final product principles

Keep these rules even as automation grows:

- The application is a private internal operating system.
- Source evidence is immutable and traceable.
- Normalized records do not replace source records.
- Original and normalized values remain separate.
- Every material extracted value should be traceable to a Source File and location.
- Automated outputs are proposals until approved.
- Email sends use controlled worker queues and reconciliation.
- Browser requests do not perform irreversible external side effects.
- Uncertainty stops automation and creates Review Queue work.
- Start narrow, prove the real workflow, then automate the next repeated step.
- Use plain, simple language.
- Optimize for clarity.
- Do not overbuild.
