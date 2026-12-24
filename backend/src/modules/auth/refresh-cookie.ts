import { Injectable } from "@nestjs/common";
import type { CookieOptions, Request, Response } from "express";
import { Environment } from "../../config/environment.ts";

const NAME = "shop_erp_refresh";
const PATTERN = new RegExp(`(?:^|;\\s*)${NAME}=([\\w-]{43})(?:;|$)`);

/** Carries the refresh token where scripts cannot read it, and only to the auth endpoints. */
@Injectable()
export class RefreshCookie {
  private readonly options: CookieOptions;

  constructor({ API_PREFIX, NODE_ENV }: Environment) {
    // Local development uses http, where browsers may refuse Secure cookies.
    const secure = NODE_ENV === "production";
    this.options = { httpOnly: true, secure, sameSite: "strict", path: `/${API_PREFIX}/v1/auth` };
  }

  read(request: Request): string | undefined {
    return PATTERN.exec(request.headers.cookie ?? "")?.[1];
  }

  write(response: Response, token: string, expires: Date): void {
    response.cookie(NAME, token, { ...this.options, expires });
  }

  clear(response: Response): void {
    response.clearCookie(NAME, this.options);
  }
}
