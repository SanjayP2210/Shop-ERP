import { Body, Controller, Get, Header, HttpCode, HttpException, Post, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import { type AuthenticatedUser, requestContext } from "../../common/context/request-context.ts";
import { RateLimitGuard } from "../../common/guards/rate-limit.guard.ts";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { AuthenticatedOnly, Public } from "../access/index.ts";
import { type AccessGrant, AuthService, type Profile, type SignedIn } from "./auth.service.ts";
import { CsrfGuard } from "./csrf.guard.ts";
import { CurrentUser } from "./current-user.decorator.ts";
import { ChangePasswordDto } from "./dto/change-password.dto.ts";
import { LoginDto } from "./dto/login.dto.ts";
import { SelectBusinessDto } from "./dto/select-business.dto.ts";
import { RefreshCookie } from "./refresh-cookie.ts";
import { SameOriginGuard } from "./same-origin.guard.ts";

@AuthenticatedOnly()
@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly cookie: RefreshCookie,
  ) {}

  @Public()
  @UseGuards(SameOriginGuard, RateLimitGuard)
  @Post("login")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ApiSuccess<AccessGrant>> {
    return this.respond(response, await this.auth.login(body.identifier, body.password), "Signed in");
  }

  @Public()
  @UseGuards(CsrfGuard, RateLimitGuard)
  @Post("refresh")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ApiSuccess<AccessGrant>> {
    try {
      return this.respond(response, await this.auth.refresh(this.cookie.read(request)), "Session refreshed");
    } catch (error) {
      // Not after a conflict: by then the browser may already hold the next token.
      if (error instanceof HttpException && error.getStatus() === 401) this.cookie.clear(response);
      throw error;
    }
  }

  /** Works without an access token, which may have expired. Repeating it is harmless. */
  @Public()
  @UseGuards(CsrfGuard, RateLimitGuard)
  @Post("logout")
  @HttpCode(200)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<ApiSuccess<null>> {
    await this.auth.logout(this.cookie.read(request));
    this.cookie.clear(response);
    return new ApiSuccess(null, { message: "Signed out" });
  }

  @Post("logout-all")
  @HttpCode(200)
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ApiSuccess<null>> {
    await this.auth.logoutAll(user);
    this.cookie.clear(response);
    return new ApiSuccess(null, { message: "Signed out of all sessions" });
  }

  @Get("me")
  @Header("Cache-Control", "no-store")
  async me(@CurrentUser() user: AuthenticatedUser): Promise<Profile> {
    return this.auth.profile(user.id, requestContext().tenant?.id ?? null);
  }

  @Post("select-business")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async selectBusiness(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SelectBusinessDto,
  ): Promise<ApiSuccess<AccessGrant>> {
    return new ApiSuccess(await this.auth.selectBusiness(user, body.businessId), { message: "Business selected" });
  }

  @UseGuards(RateLimitGuard)
  @Post("change-password")
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ChangePasswordDto,
  ): Promise<ApiSuccess<null>> {
    await this.auth.changePassword(user, body.currentPassword, body.newPassword);
    return new ApiSuccess(null, { message: "Password changed" });
  }

  private respond(response: Response, { grant, refreshToken, expiresAt }: SignedIn, message: string) {
    this.cookie.write(response, refreshToken, expiresAt);
    return new ApiSuccess(grant, { message });
  }
}
