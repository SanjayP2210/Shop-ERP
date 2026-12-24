import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { SameOriginGuard } from "./same-origin.guard.ts";

export const CSRF_HEADER = "x-csrf-protection";

/**
 * For endpoints that the browser authenticates by itself, with the refresh cookie. Besides the
 * origin check it requires a header that forms and links cannot send, and that a script of another
 * origin may send only if CORS allows it, which it never does. SameSite is a third barrier, but it
 * does not cover other hosts of the same site.
 */
@Injectable()
export class CsrfGuard extends SameOriginGuard implements CanActivate {
  override canActivate(context: ExecutionContext): boolean {
    super.canActivate(context);
    if (context.switchToHttp().getRequest<Request>().headers[CSRF_HEADER] !== "1") {
      throw new ForbiddenException({
        code: "CSRF_HEADER_REQUIRED",
        message: "The X-CSRF-Protection header is required",
      });
    }
    return true;
  }
}
