import { Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Environment } from "../../config/environment.ts";

/** Seconds. Short, because whoever has the token can use it. */
export const ACCESS_TOKEN_LIFETIME = 10 * 60;

const TYPE = "platform-access+jwt";
const ISSUER = "shop-erp/platform-auth";
const AUDIENCE = "shop-erp-platform";

/** Claims of an access token. They identify; the session, status and permissions are read from the database. */
export interface PlatformClaims {
  sub: string;
  sid: string;
}

/**
 * Access tokens of administrators. A token of a business user fails here for four reasons: the key, the issuer, the
 * audience and the type. One of these fails there because of the key, and because its session is in another table.
 */
@Injectable()
export class PlatformTokens {
  private readonly jwt: JwtService;

  constructor({ PLATFORM_JWT_SECRET }: Environment) {
    // A client of its own, not the one of the auth module. Without a key it can neither sign nor verify.
    this.jwt = new JwtService({ secret: PLATFORM_JWT_SECRET });
  }

  sign({ sub, sid }: PlatformClaims): Promise<string> {
    return this.jwt.signAsync(
      { sid },
      {
        subject: sub,
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithm: "HS256",
        expiresIn: ACCESS_TOKEN_LIFETIME,
        header: { alg: "HS256", typ: TYPE },
      },
    );
  }

  /** The claims, or undefined for any token that is not a valid one of the platform. */
  async verify(token: string): Promise<PlatformClaims | undefined> {
    try {
      const claims = await this.jwt.verifyAsync<PlatformClaims>(token, {
        algorithms: ["HS256"],
        issuer: ISSUER,
        audience: AUDIENCE,
      });
      const header = this.jwt.decode<{ header: { typ?: string } } | null>(token, { complete: true })?.header;
      return header?.typ === TYPE ? claims : undefined;
    } catch {
      return undefined;
    }
  }
}
