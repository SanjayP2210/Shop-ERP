import { ConsoleLogger } from "@nestjs/common";
import type { Environment } from "./environment.ts";

/** Logs LOG_LEVEL and anything more severe: JSON lines in production, readable text elsewhere. */
export function createLogger({ LOG_LEVEL, NODE_ENV }: Pick<Environment, "LOG_LEVEL" | "NODE_ENV">): ConsoleLogger {
  return new ConsoleLogger({ logLevels: [LOG_LEVEL], json: NODE_ENV === "production" });
}
