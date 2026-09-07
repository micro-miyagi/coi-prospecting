import { once } from "node:events";
import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import { pool, type StageOneGmailSendSettings } from "@workspace/db";
import { startApiServer } from "./server";
import { logger } from "./lib/logger";
import {
  readStageOneGmailSendSettings,
} from "./lib/stage-one-gmail-send-settings-startup";
import { runStageOneInboundReplyPass } from "./worker";

export const INBOUND_REPLY_PASS_INTERVAL_MS = 10 * 60 * 1000;

interface SupervisorLogger {
  info(data: object, message: string): void;
  error(data: object, message: string): void;
}

export interface InboundReplySupervisorOptions {
  readSettings?: () => Promise<StageOneGmailSendSettings | null>;
  runPass?: () => Promise<{ processed: number }>;
  wait?: (milliseconds: number) => Promise<void>;
  now?: () => Date;
  logger?: SupervisorLogger;
  intervalMs?: number;
  isStopping?: () => boolean;
  signal?: AbortSignal;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function defaultWait(milliseconds: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, milliseconds);
    const onAbort = () => done();
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Serially schedules inbound work. The remaining interval is applied after
 * every pass, so starts cannot overlap and are at least intervalMs apart.
 * Settings are read
 * only and must explicitly leave outgoing Gmail sending paused.
 */
export async function runInboundReplySupervisor(
  options: InboundReplySupervisorOptions = {},
) {
  const readSettings = options.readSettings ?? readStageOneGmailSendSettings;
  const runPass = options.runPass ?? runStageOneInboundReplyPass;
  const wait = options.wait ?? ((milliseconds: number) =>
    defaultWait(milliseconds, options.signal));
  const now = options.now ?? (() => new Date());
  const supervisorLogger = options.logger ?? logger;
  const intervalMs = options.intervalMs ?? INBOUND_REPLY_PASS_INTERVAL_MS;
  const isStopping = options.isStopping ?? (() => options.signal?.aborted === true);

  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new Error("intervalMs must be a positive finite number.");
  }

  const settings = await readSettings();
  if (!settings || settings.paused !== true) {
    throw new Error(
      "Inbound reply supervisor requires an existing Stage 1 Gmail send settings row with paused=true.",
    );
  }

  while (!isStopping()) {
    const startedAt = now();
    const startedMs = startedAt.getTime();
    supervisorLogger.info(
      { event: "pass-start", timestamp: startedAt.toISOString() },
      "Reserved VM inbound reply pass started",
    );
    let finishedAt: Date;
    try {
      const result = await runPass();
      const completedAt = now();
      finishedAt = completedAt;
      supervisorLogger.info(
        {
          event: "pass-complete",
          timestamp: completedAt.toISOString(),
          durationMs: completedAt.getTime() - startedMs,
          outcome: "completed",
          processed: result.processed,
        },
        "Reserved VM inbound reply pass completed",
      );
    } catch (error) {
      const failedAt = now();
      finishedAt = failedAt;
      supervisorLogger.error(
        {
          event: "pass-failed",
          timestamp: failedAt.toISOString(),
          durationMs: failedAt.getTime() - startedMs,
          outcome: "failed",
          error: errorMessage(error),
        },
        "Reserved VM inbound reply pass failed",
      );
    }
    if (!isStopping()) {
      await wait(Math.max(0, intervalMs - (finishedAt.getTime() - startedMs)));
    }
  }
}

async function closeServer(server: Server) {
  server.close();
  await once(server, "close");
}

async function main() {
  let stopping = false;
  const controller = new AbortController();
  let server: Server | undefined;
  let shutdown: Promise<void> | undefined;
  const stop = () => {
    if (shutdown) return;
    stopping = true;
    controller.abort();
    shutdown = (async () => {
      logger.info({ event: "shutdown" }, "Reserved VM supervisor shutting down");
      if (server) await closeServer(server);
      await pool.end();
    })().catch((error) => {
      logger.error({ err: error }, "Reserved VM supervisor shutdown failed");
      process.exitCode = 1;
    });
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);

  server = startApiServer();
  try {
    await runInboundReplySupervisor({
      isStopping: () => stopping,
      signal: controller.signal,
    });
  } catch (error) {
    logger.error(
      { err: error, event: "supervisor-refused" },
      "Reserved VM inbound reply supervisor refused to start",
    );
  }
  if (stopping) {
    await shutdown;
  }
}

const isMainModule = process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
  void main();
}