import { pool } from "@workspace/db";
import { backfillCompanyContactRecords } from "./lib/company-contact-records-backfill";

const inserted = await backfillCompanyContactRecords();
console.log(`Inserted ${inserted} Company Contact Record(s).`);
await pool.end();
