import { pool } from "@workspace/db";
import { logger } from "./lib/logger";
import { startApiServer } from "./server";

pool.on("error", (err) => {
  logger.error({ err }, "Unexpected idle PostgreSQL client error");
});

startApiServer();
