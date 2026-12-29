import { VersioningType } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import { REQUEST_ID_HEADER, requestId } from "./common/middleware/request-id.middleware.ts";
import { Environment } from "./config/environment.ts";
import { QR_IMAGE_MAX_BYTES, QR_IMAGE_TYPES } from "./modules/tenants/index.ts";

/** HTTP setup shared by the server and the end-to-end tests. */
export function configureApp(app: NestExpressApplication): void {
  const { API_PREFIX, CORS_ORIGIN, TRUST_PROXY_HOPS } = app.get(Environment);

  // Decides the client address used for rate limits. Trusting too many hops lets clients forge it.
  app.set("trust proxy", TRUST_PROXY_HOPS);
  app.use(requestId, helmet());
  // The only uploads. Every other route expects JSON, so its validation refuses such a body.
  app.useBodyParser("raw", { type: [...QR_IMAGE_TYPES], limit: QR_IMAGE_MAX_BYTES });
  // Production is same-origin (see security-architecture.md), so CORS stays off unless origins are listed.
  if (CORS_ORIGIN.length > 0) {
    app.enableCors({
      origin: CORS_ORIGIN,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Authorization", "Content-Type", "Idempotency-Key"],
      exposedHeaders: [REQUEST_ID_HEADER],
      credentials: false,
    });
  }
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
  app.enableShutdownHooks();
}
