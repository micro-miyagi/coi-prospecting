import { once } from "node:events";
import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import {
  databaseConnectionMetadata,
  pool,
  type StageOneGmailSendSettings,
} from "@workspace/db";
import { startApiServer } from "./server";
import { logger } from "./lib/logger";
import {
  readStageOneGmailSendSettings,
} from "./lib/stage-one-gmail-send-settings-startup";
import {
  getStageOneGmailSendSettings,
  pauseStageOneGmailSendSettings,
} from "./lib/stage-one-gmail-send";
import { runDefaultStageOneBackgroundPass } from "./worker";

export const STAGE_ONE_PASS_INTERVAL_MS = 10 * 60 * 1000;
export const STAGE_ONE_SETTINGS_PREFLIGHT_TIMEOUT_MS = 30 * 1000;

interface SupervisorLogger {
  info(data: object, message: string): void;
  error(data: object, message: string): void;
}

export interface StageOneSupervisorOptions {
  readSettings?: () => Promise<StageOneGmailSendSettings | null>;
  initializeSettings?: () => Promise<StageOneGmailSendSettings>;
  pauseSettings?: () => Promise<StageOneGmailSendSettings>;
  forceActivationPause?: boolean;
  runPass?: () => Promise<{ processed: number }>;
  wait?: (milliseconds: number) => Promise<void>;
  now?: () => Date;
  logger?: SupervisorLogger;
  intervalMs?: number;
  settingsPreflightTimeoutMs?: number;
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

class SettingsPreflightTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Stage 1 settings preflight timed out after ${timeoutMs}ms.`);
    this.name = "SettingsPreflightTimeoutError";
  }
}

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new SettingsPreflightTimeoutError(timeoutMs)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Serially schedules the full Stage 1 background pass. The remaining interval
 * is applied after every pass, so starts cannot overlap and are at least
 * intervalMs apart. Send policy is enforced by the existing send worker.
 */
export async function runStageOneSupervisor(
  options: StageOneSupervisorOptions = {},
) {
  const readSettings = options.readSettings ?? readStageOneGmailSendSettings;
  const initializeSettings =
    options.initializeSettings ?? getStageOneGmailSendSettings;
  const runPass = options.runPass ?? runDefaultStageOneBackgroundPass;
  const pauseSettings = options.pauseSettings ?? pauseStageOneGmailSendSettings;
  const forceActivationPause =
    process.env.STAGE_ONE_WORKER_ACTIVATION_FORCE_PAUSE === "true" ||
    options.forceActivationPause === true;
  const wait = options.wait ?? ((milliseconds: number) =>
    defaultWait(milliseconds, options.signal));
  const now = options.now ?? (() => new Date());
  const supervisorLogger = options.logger ?? logger;
  const intervalMs = options.intervalMs ?? STAGE_ONE_PASS_INTERVAL_MS;
  const settingsPreflightTimeoutMs =
    options.settingsPreflightTimeoutMs ?? STAGE_ONE_SETTINGS_PREFLIGHT_TIMEOUT_MS;
  const isStopping = options.isStopping ?? (() => options.signal?.aborted === true);

  const confirmActivationPause = async () => {
    await withTimeout(pauseSettings(), settingsPreflightTimeoutMs);
    const confirmed = await withTimeout(
      readSettings(),
      settingsPreflightTimeoutMs,
    );
    if (!confirmed?.paused) {
      throw new Error("Stage 1 activation pause could not be confirmed.");
    }
    supervisorLogger.info(
      {
        event: "activation-pause-confirmed",
        paused: confirmed.paused,
        dailyLimit: confirmed.dailyLimit,
        sendingDays: confirmed.sendingDays,
        windowStart: confirmed.windowStart,
        windowEnd: confirmed.windowEnd,
        timeZone: confirmed.timeZone,
        minimumSpacingMinutes: confirmed.minimumSpacingMinutes,
        ...databaseConnectionMetadata,
      },
      "Reserved VM Stage 1 activation pause confirmed",
    );
  };

  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new Error("intervalMs must be a positive finite number.");
  }
  if (!Number.isFinite(settingsPreflightTimeoutMs) ||
    settingsPreflightTimeoutMs <= 0) {
    throw new Error("settingsPreflightTimeoutMs must be a positive finite number.");
  }

  // Do not start a pass until settings have been read (and safely initialized
  // when absent). Timed-out work is abandoned before the next serial retry.
  while (!isStopping()) {
    try {
      const settings = await withTimeout(readSettings(), settingsPreflightTimeoutMs);
      if (!settings) {
        await withTimeout(initializeSettings(), settingsPreflightTimeoutMs);
      }
      break;
    } catch (error) {
      supervisorLogger.error(
        {
          event: "settings-preflight-failed",
          error: errorMessage(error),
          timeoutMs: settingsPreflightTimeoutMs,
        },
        "Reserved VM Stage 1 settings preflight failed",
      );
      if (!isStopping()) await wait(intervalMs);
    }
  }

  while (!isStopping()) {
    if (forceActivationPause) {
      try {
        await confirmActivationPause();
      } catch (error) {
        supervisorLogger.error(
          {
            event: "activation-pause-failed",
            error: errorMessage(error),
            timeoutMs: settingsPreflightTimeoutMs,
          },
          "Reserved VM Stage 1 activation pause failed; pass skipped",
        );
        if (!isStopping()) await wait(intervalMs);
        continue;
      }
    }
    const startedAt = now();
    const startedMs = startedAt.getTime();
    supervisorLogger.info(
      { event: "pass-start", timestamp: startedAt.toISOString() },
      "Reserved VM Stage 1 background pass started",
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
        "Reserved VM Stage 1 background pass completed",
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
        "Reserved VM Stage 1 background pass failed",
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
    await runStageOneSupervisor({
      isStopping: () => stopping,
      signal: controller.signal,
    });
  } catch (error) {
    logger.error(
      { err: error, event: "supervisor-refused" },
      "Reserved VM Stage 1 supervisor refused to start",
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