/**
 * Test-runner preload: validation may reach only test fixtures on loopback.
 * In particular, never permit the Replit credential/object-storage sidecar.
 */
import net from "node:net";

const originalConnect = net.Socket.prototype.connect;
const originalCreateConnection = net.createConnection;

function connectionTarget(args) {
  // Node sometimes passes its normalized [options, callback] tuple as the
  // first argument (notably through TLS). Inspect the actual options too.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof first === "number") return { host: args[1] ?? "localhost", port: first };
  if (typeof first === "object" && first !== null) {
    return { host: first.host ?? first.hostname ?? "localhost", port: first.port };
  }
  return { host: "localhost", port: undefined };
}

function isLoopback(host) {
  return host === "localhost" || host === "::1" ||
    host === "127.0.0.1" || host.startsWith("127.");
}

net.Socket.prototype.connect = function guardedConnect(...args) {
  const { host, port } = connectionTarget(args);
  if (!isLoopback(String(host)) || Number(port) === 1106) {
    throw new Error(
      `Isolated validation blocked outbound connection to ${String(host)}:${String(port)}`,
    );
  }
  return originalConnect.apply(this, args);
};

function guardedCreateConnection(...args) {
  const { host, port } = connectionTarget(args);
  if (!isLoopback(String(host)) || Number(port) === 1106) {
    throw new Error(
      `Isolated validation blocked outbound connection to ${String(host)}:${String(port)}`,
    );
  }
  return originalCreateConnection.apply(net, args);
}

net.createConnection = guardedCreateConnection;
net.connect = guardedCreateConnection;