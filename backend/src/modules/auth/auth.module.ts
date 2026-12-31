import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { Environment } from "../../config/environment.ts";
import { DatabaseModule } from "../../database/database.module.ts";
import { AccessModule } from "../access/index.ts";
import { AuthController } from "./auth.controller.ts";
import { AuthService } from "./auth.service.ts";
import { PasswordResetService } from "./password-reset.service.ts";
import { PasswordService } from "./password.service.ts";
import { RefreshCookie } from "./refresh-cookie.ts";
import { SessionService } from "./session.service.ts";

@Module({
  imports: [
    AccessModule,
    DatabaseModule,
    JwtModule.registerAsync({
      inject: [Environment],
      useFactory: ({ JWT_ACCESS_SECRET, JWT_ACCESS_EXPIRES_IN }: Environment) => ({
        secret: JWT_ACCESS_SECRET,
        signOptions: { algorithm: "HS256", expiresIn: JWT_ACCESS_EXPIRES_IN },
        // Pinned, so that a token cannot choose how it is verified.
        verifyOptions: { algorithms: ["HS256"] },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, PasswordResetService, PasswordService, RefreshCookie, SessionService],
  exports: [AuthService, PasswordResetService, PasswordService],
})
export class AuthModule {}
