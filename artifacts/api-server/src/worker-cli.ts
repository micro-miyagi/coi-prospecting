import { logger } from "./lib/logger";
import { runWorkerProcess } from "./worker";

runWorkerProcess()
  .then((result) => {
    logger.info(result, "Worker pass completed");
  })
  .catch((error: unknown) => {
    logger.fatal({ err: error }, "Worker pass could not complete safely");
    process.exitCode = 1;
  });