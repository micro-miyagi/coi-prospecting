# COI Prospecting

COI Prospecting helps commercial insurance agents find businesses that work for public entities and research their insurance before the first call.

The app makes two public records requests. First, it asks a public entity for its vendor list. Then it asks for the certificates of insurance (COIs) on file for those vendors.

The app reads PDF form fields and uses AI to review the certificate. When the business and policy details are clear, it saves them in a **Commercial Risk Profile**. You can check the agency, producer, carriers, policy numbers, coverages, limits, and policy dates against the original PDF.

The expiration dates help you decide when to reach out. Check the issue date, too. The business may have changed carriers since the certificate was issued.

## How it works

> **Before you start**
>
> Confirming an automatic Stage 1 batch also authorizes Stage 2. When the engine is running, it can send both emails through Gmail without further approval. Both go to the public entity’s records custodian. The app doesn’t email the vendors.

1. **Add custodians.** Import a CSV of public entities and their records contacts under **Custodians**. Automation currently supports Ohio entities with a valid public records email address. Submit portal-only requests manually.
2. **Request the vendor list (Stage 1).** Select the custodians and a date range. The app asks for the names and IDs of vendors or payees with financial activity during that period.
3. **Request the COIs (Stage 2).** The app reads vendor lists returned as CSV, TSV, XLS, or XLSX files. It attaches the accepted rows as a CSV and asks the same custodian for all certificates on file for those vendors.
4. **Review the results.** Open **Risk Profiles** for policy details. Check the **Work Queue** for unclear spreadsheets, conflicting business or carrier matches, and PDFs containing multiple certificates.

### Custodian CSV

Use the following header and one row per public entity.

```csv
officialName,entityType,state,publicRecordsEmail,publicRecordsPortalUrl
```

The first three fields are required. Use a two-letter state code and include an email address, a portal URL, or both. Each file can contain up to 2,000 data rows and must be 2 MiB or smaller.

## Try the workflow without sending email

The [end-to-end test](artifacts/api-server/src/isolated-stage-one-to-coi.e2e.test.ts) follows a vendor from the first reply to a risk profile linked to the COI in the second reply. It renders a real PDF and simulates Gmail, storage, and AI responses.

Use Linux x64 with glibc, Node.js 24, pnpm, Bash, and PostgreSQL 16. Make sure `initdb` and `pg_ctl` are on your `PATH`. Run as a non-root user.

```bash
git clone https://github.com/micro-miyagi/coi-prospecting.git
cd coi-prospecting
pnpm install --frozen-lockfile
bash scripts/run-isolated-stage-one-to-coi-e2e.sh
```

The script removes the test database on exit. You don’t need live credentials.

## Run the app in development

The [React app](artifacts/insurance-data) appears as **Insurance Data** in the interface. It uses an [Express API](artifacts/api-server) and [PostgreSQL with Drizzle](lib/db/src/schema).

Set `DATABASE_URL` to the connection string for an empty development database. After installing dependencies, run these commands from the repository root.

```bash
pnpm --filter @workspace/db run push
PORT=8080 pnpm --filter @workspace/api-server run dev
```

In a second terminal, start the web app from the repository root.

```bash
PORT=20112 BASE_PATH=/ pnpm --filter @workspace/insurance-data run dev
```

Replit routes `/api` to port 8080 and everything else to port 20112. Outside Replit, use a reverse proxy with the same routes and preserve the `/api` prefix. Check `GET /api/healthz` through the proxy. It should return `{"status":"ok"}`.

### Background processing

The development API doesn’t start the [background worker](artifacts/api-server/src/worker.ts). The [Replit deployment](artifacts/api-server/src/reserved-vm.ts) checks for work every 10 minutes when the engine is running. New installations start paused.

Live processing uses the Replit Gmail connector (`google-mail`), Replit Object Storage (`PRIVATE_OBJECT_DIR`), and the OpenAI integration (`AI_INTEGRATIONS_OPENAI_BASE_URL` and `AI_INTEGRATIONS_OPENAI_API_KEY`). Keep the app private and use a separate development mailbox and database.

## Further reading

- [How the app reads PDF fields and checks the results](docs/coi-reading-validation.md)
- [How it matches businesses and insurers](docs/coi-automatic-matching.md)
- [How it assigns checkboxes to the right policy](docs/coi-row-association-validation.md)
