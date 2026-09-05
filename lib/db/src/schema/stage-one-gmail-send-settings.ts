import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import {
  boolean,
  check,
  integer,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const STAGE_ONE_GMAIL_SEND_SETTINGS_ID = "stage-1-gmail";

export const stageOneGmailSendSettingsTable = pgTable(
  "stage_one_gmail_send_settings",
  {
    id: text("id").primaryKey(),
    paused: boolean("paused").notNull().default(true),
    dailyLimit: integer("daily_limit").notNull().default(25),
    sendingDays: text("sending_days")
      .array()
      .notNull()
      .default(sql`ARRAY['Monday','Tuesday','Wednesday','Thursday','Friday']::text[]`),
    windowStart: text("window_start").notNull().default("09:00"),
    windowEnd: text("window_end").notNull().default("16:00"),
    timeZone: text("time_zone").notNull().default("America/New_York"),
    minimumSpacingMinutes: integer("minimum_spacing_minutes")
      .notNull()
      .default(10),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    singletonIdCheck: check(
      "stage_one_gmail_send_settings_singleton_id_check",
      sql`${table.id} = 'stage-1-gmail'`,
    ),
    dailyLimitCheck: check(
      "stage_one_gmail_send_settings_daily_limit_check",
      sql`${table.dailyLimit} > 0`,
    ),
    spacingCheck: check(
      "stage_one_gmail_send_settings_spacing_check",
      sql`${table.minimumSpacingMinutes} >= 0`,
    ),
    timeZoneCheck: check(
      "stage_one_gmail_send_settings_time_zone_check",
      sql`${table.timeZone} = 'America/New_York'`,
    ),
    windowStartCheck: check(
      "stage_one_gmail_send_settings_window_start_check",
      sql`${table.windowStart} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    windowEndCheck: check(
      "stage_one_gmail_send_settings_window_end_check",
      sql`${table.windowEnd} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  }),
);

export const insertStageOneGmailSendSettingsSchema = createInsertSchema(
  stageOneGmailSendSettingsTable,
).omit({ createdAt: true, updatedAt: true });

export type InsertStageOneGmailSendSettings = z.infer<
  typeof insertStageOneGmailSendSettingsSchema
>;
export type StageOneGmailSendSettings =
  typeof stageOneGmailSendSettingsTable.$inferSelect;