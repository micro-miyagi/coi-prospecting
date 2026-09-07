import { createHash } from "node:crypto";
import type { PoolConfig } from "pg";

export const DATABASE_CONNECTION_TIMEOUT_MS = 15_000;

export interface DatabaseConnectionMetadata {
  databaseFingerprint: string;
  tlsEnabled: boolean;
  tlsRejectUnauthorized: boolean | null;
  connectionTimeoutMillis: number;
}

export interface DatabasePoolConfiguration {
  poolConfig: PoolConfig;
  metadata: DatabaseConnectionMetadata;
}

const CONFLICTING_TLS_PARAMETERS = new Set([
  "sslmode",
  "sslcert",
  "sslkey",
  "sslrootcert",
  "sslcrl",
  "sslpassword",
]);

/**
 * Purely constructs the pool inputs. The fingerprint is deliberately the only
 * stable connection identifier exposed for logging.
 */
export function buildDatabasePoolConfiguration(
  databaseUrl: string,
  nodeEnv: string | undefined,
): DatabasePoolConfiguration {
  let connectionString = databaseUrl;
  const production = nodeEnv === "production";
  const identityUrl = new URL(databaseUrl);
  const fingerprintInput = [
    identityUrl.hostname,
    identityUrl.port || "5432",
    identityUrl.pathname,
  ].join(":");

  if (production) {
    const url = new URL(databaseUrl);
    for (const key of [...url.searchParams.keys()]) {
      if (CONFLICTING_TLS_PARAMETERS.has(key.toLowerCase())) {
        url.searchParams.delete(key);
      }
    }
    connectionString = url.toString();
  }

  return {
    poolConfig: {
      connectionString,
      connectionTimeoutMillis: DATABASE_CONNECTION_TIMEOUT_MS,
      ...(production ? { ssl: { rejectUnauthorized: false } } : {}),
    },
    metadata: {
      databaseFingerprint: createHash("sha256")
        .update(fingerprintInput)
        .digest("hex"),
      tlsEnabled: production,
      tlsRejectUnauthorized: production ? false : null,
      connectionTimeoutMillis: DATABASE_CONNECTION_TIMEOUT_MS,
    },
  };
}