import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";
import { buildDatabasePoolConfiguration } from "./pool-config";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

const databasePoolConfiguration = buildDatabasePoolConfiguration(
  process.env.DATABASE_URL,
  process.env.NODE_ENV,
);

export const databaseConnectionMetadata = Object.freeze(
  databasePoolConfiguration.metadata,
);
export const pool = new Pool(databasePoolConfiguration.poolConfig);
export const db = drizzle(pool, { schema });

export * from "./pool-config";
export * from "./schema";
