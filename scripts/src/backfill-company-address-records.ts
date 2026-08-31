import { pool } from "@workspace/db";
import { backfillCompanyAddressRecords } from "./lib/company-address-records-backfill";

const inserted = await backfillCompanyAddressRecords();
console.log(`Backfilled ${inserted} company address record(s).`);
await pool.end();