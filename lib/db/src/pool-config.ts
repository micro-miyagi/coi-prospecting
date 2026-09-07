import { createHash } from "node:crypto";
import type { PoolConfig } from "pg";

export const DATABASE_CONNECTION_TIMEOUT_MS = 15_000;

export interface DatabaseConnectionMetadata {
  databaseFingerprint: string;
  connectionTimeoutMillis: number;
}

export interface DatabasePoolConfiguration {
  poolConfig: PoolConfig;
  metadata: DatabaseConnectionMetadata;
}

/**
 * Purely constructs the pool inputs. The fingerprint is deliberately the only
 * stable connection identifier exposed for logging.
 */
export function buildDatabasePoolConfiguration(
  databaseUrl: string,
  _nodeEnv: string | undefined,
): DatabasePoolConfiguration {
  const identityUrl = new URL(databaseUrl);
  const fingerprintInput = [
    identityUrl.hostname,
    identityUrl.port || "5432",
    identityUrl.pathname,
  ].join(":");

  return {
    poolConfig: {
      connectionString: databaseUrl,
      connectionTimeoutMillis: DATABASE_CONNECTION_TIMEOUT_MS,
    },
    metadata: {
      databaseFingerprint: createHash("sha256")
        .update(fingerprintInput)
        .digest("hex"),
      connectionTimeoutMillis: DATABASE_CONNECTION_TIMEOUT_MS,
    },
  };
}