import { eq } from "drizzle-orm";
import {
  db,
  databaseConnectionMetadata,
  stageOneGmailSendSettingsTable,
  STAGE_ONE_GMAIL_SEND_SETTINGS_ID,
  type StageOneGmailSendSettings,
} from "@workspace/db";
import { logger } from "./logger";

type SettingsReader = () => Promise<StageOneGmailSendSettings | null>;
interface StartupLogger {
  info(data: object, message: string): void;
  error(data: object, message: string): void;
}

/** Read the deployed database value without creating or changing settings. */
export async function readStageOneGmailSendSettings():
Promise<StageOneGmailSendSettings | null> {
  const [settings] = await db
    .select({
      id: stageOneGmailSendSettingsTable.id,
      paused: stageOneGmailSendSettingsTable.paused,
      dailyLimit: stageOneGmailSendSettingsTable.dailyLimit,
      sendingDays: stageOneGmailSendSettingsTable.sendingDays,
      windowStart: stageOneGmailSendSettingsTable.windowStart,
      windowEnd: stageOneGmailSendSettingsTable.windowEnd,
      timeZone: stageOneGmailSendSettingsTable.timeZone,
      minimumSpacingMinutes:
        stageOneGmailSendSettingsTable.minimumSpacingMinutes,
      createdAt: stageOneGmailSendSettingsTable.createdAt,
      updatedAt: stageOneGmailSendSettingsTable.updatedAt,
    })
    .from(stageOneGmailSendSettingsTable)
    .where(
      eq(
        stageOneGmailSendSettingsTable.id,
        STAGE_ONE_GMAIL_SEND_SETTINGS_ID,
      ),
    )
    .limit(1);

  return settings ?? null;
}

export async function logStageOneGmailSendSettingsAtStartup(
  readSettings: SettingsReader = readStageOneGmailSendSettings,
  startupLogger: StartupLogger = logger,
): Promise<void> {
  try {
    const settings = await readSettings();
    if (!settings) {
      startupLogger.info(
        { settingsState: "absent", ...databaseConnectionMetadata },
        "Stage 1 Gmail send settings are absent from the database",
      );
      return;
    }

    startupLogger.info(
      {
        settingsState: "present",
        paused: settings.paused,
        dailyLimit: settings.dailyLimit,
        sendingDays: settings.sendingDays,
        windowStart: settings.windowStart,
        windowEnd: settings.windowEnd,
        timeZone: settings.timeZone,
        minimumSpacingMinutes: settings.minimumSpacingMinutes,
        ...databaseConnectionMetadata,
      },
      "Loaded Stage 1 Gmail send settings from the database",
    );
  } catch (err) {
    startupLogger.error(
      { err, ...databaseConnectionMetadata },
      "Failed to read Stage 1 Gmail send settings at startup",
    );
  }
}