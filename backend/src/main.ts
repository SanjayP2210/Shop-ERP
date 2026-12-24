import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.ts";
import { EnvironmentError, loadEnvironment } from "./config/environment.ts";
import { createLogger } from "./config/logger.ts";
import { configureApp } from "./configure-app.ts";

const logger = new Logger("Bootstrap");
let app: NestExpressApplication | undefined;

try {
  // Read before Nest starts, so that the first log line already follows the configuration.
  const environment = loadEnvironment();
  app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: createLogger(environment),
    abortOnError: false,
  });
  configureApp(app);
  await app.listen(environment.PORT);
  logger.log(`Listening on port ${environment.PORT} (${environment.NODE_ENV})`);
} catch (error) {
  if (error instanceof EnvironmentError) logger.fatal(error.message);
  else logger.fatal("Startup failed", error instanceof Error ? error.stack : String(error));
  // Not process.exit(), which could cut off the log output.
  process.exitCode = 1;
  await app?.close();
}
