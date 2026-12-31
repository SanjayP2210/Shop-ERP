import { Injectable } from "@nestjs/common";
import type { Request } from "express";
import { RateLimiterMemory } from "rate-limiter-flexible";
import { requestContext } from "../../common/context/request-context.ts";
import { RateLimitGuard } from "../../common/guards/rate-limit.guard.ts";
import { normalizeIdentifier } from "../../common/identifier.ts";

/** Stricter by address than for a shop, where many people share one. The lock of the account comes on top. */
@Injectable()
export class PlatformRateLimitGuard extends RateLimitGuard {
  protected override readonly byAddress = new RateLimiterMemory({ points: 20, duration: 60 });

  protected override accountOf(request: Request): string | undefined {
    const body = request.body as { email?: unknown } | undefined;
    return typeof body?.email === "string" ? normalizeIdentifier(body.email) : requestContext().administrator?.id;
  }
}
