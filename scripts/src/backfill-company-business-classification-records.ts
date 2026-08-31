import { pool } from "@workspace/db";
import { backfillCompanyBusinessClassificationRecords } from "./lib/company-business-classification-records-backfill";

const inserted = await backfillCompanyBusinessClassificationRecords();
console.log(`Backfilled ${inserted} company business classification record(s).`);
await pool.end();