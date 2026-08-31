import { pool } from "@workspace/db";
import { backfillCompanyAlternateNames } from "./lib/company-alternate-names-backfill";

const inserted = await backfillCompanyAlternateNames();
console.log(`Backfilled ${inserted} company alternate name(s).`);
await pool.end();