import type { Server } from "node:http";
import app from "./app";
import { logger } from "./lib/logger";
import { logStageOneGmailSendSettingsAtStartup } from "./lib/stage-one-gmail-send-settings-startup";

export function startApiServer(): Server {
  const rawPort = process.env["PORT"];

  if (!rawPort) {
    throw new Error(
      "PORT environment variable is required but was not provided.",
    );
  }

  const port = Number(rawPort);

  if (Number.isNaN(port) || port <= 0) {
    throw new Error(`Invalid PORT value: "${rawPort}"`);
  }

  const server = app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }

    logger.info({ port }, "Server listening");
    void logStageOneGmailSendSettingsAtStartup();
  });
  return server;
}