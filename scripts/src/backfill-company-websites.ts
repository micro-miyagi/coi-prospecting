import { pool } from "@workspace/db";
import { backfillCompanyWebsites } from "./lib/company-websites-backfill";

try {
  const inserted = await backfillCompanyWebsites();
  console.log(`Backfilled ${inserted} Company Website value(s).`);
} finally {
  await pool.end();
}