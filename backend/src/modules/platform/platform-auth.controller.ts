import { Body, Get, Header, HttpCode, HttpException, Injectable, Post, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import { requireAdministrator } from "../../common/context/request-context.ts";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Environment } from "../../config/environment.ts";
import { CsrfGuard, SameOriginGuard, TokenCookie } from "../auth/index.ts";
import { ChangePasswordDto } from "../auth/dto/change-password.dto.ts";
import { CompleteSetupDto } from "./dto/complete-setup.dto.ts";
import { PlatformLoginDto } from "./dto/platform-login.dto.ts";
import {
  PlatformAuthService,
  type PlatformGrant,
  type PlatformProfile,
  type PlatformSignedInResult,
} from "./platform-auth.service.ts";
import { PlatformRateLimitGuard } from "./platform-rate-limit.guard.ts";
import { PlatformController, PlatformPublic, PlatformSignedIn } from "./platform.decorators.ts";

/** Another name and path than the cookie of business users, so that a browser can hold both and never mixes them. */
@Injectable()
export class PlatformRefreshCookie extends TokenCookie {
  constructor(environment: Environment) {
    super(environment, "shop_erp_platform_refresh", { path: "platform/auth", sameSite: "strict" });
  }
}

@PlatformSignedIn()
@PlatformController("auth")
export class PlatformAuthController {
  constructor(
    private readonly auth: PlatformAuthService,
    private readonly cookie: PlatformRefreshCookie,
  ) {}

  @PlatformPublic()
  @UseGuards(SameOriginGuard, PlatformRateLimitGuard)
  @Post("login")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async login(
    @Body() { email, password }: PlatformLoginDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ApiSuccess<PlatformGrant>> {
    return this.respond(response, await this.auth.login(email, password), "Signed in");
  }

  @PlatformPublic()
  @UseGuards(CsrfGuard, PlatformRateLimitGuard)
  @Post("refresh")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ApiSuccess<PlatformGrant>> {
    try {
      return this.respond(response, await this.auth.refresh(this.cookie.read(request)), "Session refreshed");
    } catch (error) {
      // Not after a conflict: by then the browser may already hold the next token.
      if (error instanceof HttpException && error.getStatus() === 401) this.cookie.clear(response);
      throw error;
    }
  }

  /** Works without an access token, which may have expired. Repeating it is harmless. */
  @PlatformPublic()
  @UseGuards(CsrfGuard, PlatformRateLimitGuard)
  @Post("logout")
  @HttpCode(200)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<ApiSuccess<null>> {
    await this.auth.logout(this.cookie.read(request));
    this.cookie.clear(response);
    return new ApiSuccess(null, { message: "Signed out" });
  }

  @PlatformPublic()
  @UseGuards(SameOriginGuard, PlatformRateLimitGuard)
  @Post("setup")
  @HttpCode(200)
  async completeSetup(@Body() { token, newPassword }: CompleteSetupDto): Promise<ApiSuccess<null>> {
    await this.auth.completeSetup(token, newPassword);
    return new ApiSuccess(null, { message: "Your password is set. Sign in with it" });
  }

  @Post("logout-all")
  @HttpCode(200)
  async logoutAll(@Res({ passthrough: true }) response: Response): Promise<ApiSuccess<null>> {
    await this.auth.logoutAll(requireAdministrator());
    this.cookie.clear(response);
    return new ApiSuccess(null, { message: "Signed out of all sessions" });
  }

  @Get("me")
  @Header("Cache-Control", "no-store")
  async me(): Promise<PlatformProfile> {
    return this.auth.profile(requireAdministrator().id);
  }

  @UseGuards(PlatformRateLimitGuard)
  @Post("change-password")
  @HttpCode(200)
  async changePassword(@Body() { currentPassword, newPassword }: ChangePasswordDto): Promise<ApiSuccess<null>> {
    await this.auth.changePassword(requireAdministrator(), currentPassword, newPassword);
    return new ApiSuccess(null, { message: "Password changed" });
  }

  private respond(response: Response, { grant, refreshToken, expiresAt }: PlatformSignedInResult, message: string) {
    this.cookie.write(response, refreshToken, expiresAt);
    return new ApiSuccess(grant, { message });
  }
}
