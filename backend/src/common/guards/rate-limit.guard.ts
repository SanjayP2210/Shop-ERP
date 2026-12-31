import { createHash } from "node:crypto";
import { isIPv6 } from "node:net";
import { type CanActivate, type ExecutionContext, HttpException, HttpStatus, Injectable } from "@nestjs/common";
import type { Request, Response } from "express";
import { RateLimiterMemory, RateLimiterRes } from "rate-limiter-flexible";
import { requestContext } from "../context/request-context.ts";
import { normalizeIdentifier } from "../identifier.ts";

/** The address, or for IPv6 its /64 network, because one client usually has all of that. */
export function clientNetwork(address: string): string {
  const mapped = /^::ffff:([\d.]+)$/i.exec(address)?.[1];
  if (mapped || !isIPv6(address)) return mapped ?? address;
  const [head = [], tail = []] = address.split("::").map((part) => part.split(":").filter(Boolean));
  const zeros = Array<string>(8 - head.length - tail.length).fill("0");
  return [...head, ...zeros, ...tail].slice(0, 4).join(":");
}

/**
 * Limits attempts per route, by client address and by account. Successful ones count too. Counted
 * in the memory of this process: several instances need the shared store planned with Redis.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  /** Everyone in a shop usually shares one address. */
  protected readonly byAddress = new RateLimiterMemory({ points: 60, duration: 60 });
  protected readonly byAccount = new RateLimiterMemory({ points: 10, duration: 15 * 60 });

  /** The account an attempt is aimed at: the one named at sign-in, otherwise the signed-in user's. */
  protected accountOf(request: Request): string | undefined {
    const body = request.body as { identifier?: unknown } | undefined;
    return typeof body?.identifier === "string" ? normalizeIdentifier(body.identifier) : requestContext().user?.id;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const route = context.getHandler().name;
    const account = this.accountOf(request);
    try {
      await this.byAddress.consume(`${route}:${clientNetwork(request.ip ?? "")}`);
      // Hashed, because the body has not been validated yet and may be long.
      if (account) await this.byAccount.consume(createHash("sha256").update(`${route}:${account}`).digest("hex"));
    } catch (error) {
      if (!(error instanceof RateLimiterRes)) throw error;
      http.getResponse<Response>().setHeader("Retry-After", Math.ceil(error.msBeforeNext / 1_000));
      throw new HttpException("Too many attempts. Try again later", HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
