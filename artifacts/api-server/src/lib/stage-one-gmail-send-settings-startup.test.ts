import assert from "node:assert/strict";
import test from "node:test";
import {
  databaseConnectionMetadata,
  type StageOneGmailSendSettings,
} from "@workspace/db";
import { logStageOneGmailSendSettingsAtStartup } from "./stage-one-gmail-send-settings-startup";

function captureLogger() {
  const entries: Array<{
    level: "info" | "error";
    data: object;
    message: string;
  }> = [];
  return {
    entries,
    logger: {
      info(data: object, message: string) {
        entries.push({ level: "info", data, message });
      },
      error(data: object, message: string) {
        entries.push({ level: "error", data, message });
      },
    },
  };
}

test("logs every persisted Stage 1 Gmail send setting", async () => {
  const settings: StageOneGmailSendSettings = {
    id: "stage-1-gmail",
    paused: false,
    dailyLimit: 17,
    sendingDays: ["Tuesday", "Thursday"],
    windowStart: "10:15",
    windowEnd: "14:45",
    timeZone: "America/New_York",
    minimumSpacingMinutes: 23,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    updatedAt: new Date("2025-01-02T00:00:00Z"),
  };
  const captured = captureLogger();

  await logStageOneGmailSendSettingsAtStartup(
    async () => settings,
    captured.logger,
  );

  assert.deepEqual(captured.entries, [{
    level: "info",
    data: {
      settingsState: "present",
      paused: false,
      dailyLimit: 17,
      sendingDays: ["Tuesday", "Thursday"],
      windowStart: "10:15",
      windowEnd: "14:45",
      timeZone: "America/New_York",
      minimumSpacingMinutes: 23,
      ...databaseConnectionMetadata,
    },
    message: "Loaded Stage 1 Gmail send settings from the database",
  }]);
});

test("logs an explicit absent state", async () => {
  const captured = captureLogger();

  await logStageOneGmailSendSettingsAtStartup(
    async () => null,
    captured.logger,
  );

  assert.deepEqual(captured.entries, [{
    level: "info",
    data: { settingsState: "absent", ...databaseConnectionMetadata },
    message: "Stage 1 Gmail send settings are absent from the database",
  }]);
});

test("logs query failure without rejecting startup", async () => {
  const captured = captureLogger();
  const queryError = new Error("query failed");

  await assert.doesNotReject(
    logStageOneGmailSendSettingsAtStartup(
      async () => {
        throw queryError;
      },
      captured.logger,
    ),
  );
  assert.deepEqual(captured.entries, [{
    level: "error",
    data: { err: queryError, ...databaseConnectionMetadata },
    message: "Failed to read Stage 1 Gmail send settings at startup",
  }]);
});