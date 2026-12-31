import { Injectable } from "@nestjs/common";
import type { CookieOptions, Request, Response } from "express";
import { Environment } from "../../config/environment.ts";

/** Carries a refresh token where scripts cannot read it, and only to the endpoints below `path`. */
export class TokenCookie {
  private readonly options: CookieOptions;
  private readonly pattern: RegExp;

  constructor(
    { API_PREFIX, NODE_ENV }: Environment,
    private readonly name: string,
    { path, sameSite }: { path: string; sameSite: "lax" | "strict" },
  ) {
    this.pattern = new RegExp(`(?:^|;\\s*)${name}=([\\w-]{43})(?:;|$)`);
    // Local development uses http, where browsers may refuse Secure cookies.
    const secure = NODE_ENV === "production";
    this.options = { httpOnly: true, secure, sameSite, path: `/${API_PREFIX}/v1/${path}` };
  }

  read(request: Request): string | undefined {
    return this.pattern.exec(request.headers.cookie ?? "")?.[1];
  }

  write(response: Response, token: string, expires: Date): void {
    response.cookie(this.name, token, { ...this.options, expires });
  }

  clear(response: Response): void {
    response.clearCookie(this.name, this.options);
  }
}

@Injectable()
export class RefreshCookie extends TokenCookie {
  constructor(environment: Environment) {
    super(environment, "shop_erp_refresh", { path: "auth", sameSite: "lax" });
  }
}
