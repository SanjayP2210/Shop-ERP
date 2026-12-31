import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/index.ts";
import { PlatformAuthController, PlatformRefreshCookie } from "./platform-auth.controller.ts";
import { PlatformAuthService } from "./platform-auth.service.ts";
import { PlatformDatabase } from "./platform-database.ts";
import { PlatformSessionService } from "./platform-session.service.ts";
import { PlatformTokens } from "./platform-tokens.ts";

/** Administration of the platform: who operates it, not who works in a business. */
@Module({
  imports: [AuthModule],
  controllers: [PlatformAuthController],
  providers: [PlatformAuthService, PlatformDatabase, PlatformRefreshCookie, PlatformSessionService, PlatformTokens],
  // For PlatformGuard, which the application registers for all routes.
  exports: [PlatformAuthService, PlatformDatabase],
})
export class PlatformModule {}
