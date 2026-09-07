import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDatabasePoolConfiguration,
  DATABASE_CONNECTION_TIMEOUT_MS,
} from "./pool-config";

test("production uses explicit TLS and removes conflicting URL TLS parameters", () => {
  const original =
    "postgres://app:secret@example.invalid:5432/data?application_name=worker&sslmode=require&sslcert=client.pem&SSLROOTCERT=root.pem";
  const result = buildDatabasePoolConfiguration(original, "production");
  const configuredUrl = new URL(result.poolConfig.connectionString!);

  assert.equal(configuredUrl.searchParams.get("application_name"), "worker");
  assert.equal(configuredUrl.searchParams.has("sslmode"), false);
  assert.equal(configuredUrl.searchParams.has("sslcert"), false);
  assert.equal(configuredUrl.searchParams.has("SSLROOTCERT"), false);
  assert.deepEqual(result.poolConfig.ssl, { rejectUnauthorized: false });
  assert.equal(
    result.poolConfig.connectionTimeoutMillis,
    DATABASE_CONNECTION_TIMEOUT_MS,
  );
  assert.deepEqual(result.metadata, {
    databaseFingerprint: result.metadata.databaseFingerprint,
    tlsEnabled: true,
    tlsRejectUnauthorized: false,
    connectionTimeoutMillis: DATABASE_CONNECTION_TIMEOUT_MS,
  });
  assert.match(result.metadata.databaseFingerprint, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(result.metadata).includes("secret"), false);
});

test("development preserves the URL and has a stable sanitized fingerprint", () => {
  const url = "postgres://local:password@localhost/example?sslmode=disable";
  const first = buildDatabasePoolConfiguration(url, "development");
  const second = buildDatabasePoolConfiguration(url, undefined);

  assert.equal(first.poolConfig.connectionString, url);
  assert.equal(first.poolConfig.ssl, undefined);
  assert.equal(first.metadata.databaseFingerprint, second.metadata.databaseFingerprint);
  assert.equal(first.metadata.tlsEnabled, false);
  assert.equal(first.metadata.tlsRejectUnauthorized, null);
  assert.equal(JSON.stringify(first.metadata).includes("local"), false);
  assert.equal(JSON.stringify(first.metadata).includes("example"), false);
});