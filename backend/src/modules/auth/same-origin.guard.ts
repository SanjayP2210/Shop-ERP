import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import type { Request } from "express";

/**
 * For endpoints that set or use the refresh cookie. Together with SameSite=Strict it stops other
 * sites from acting with a user's cookie. Clients that are not browsers send no Origin header.
 */
@Injectable()
export class SameOriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const { origin } = request.headers;
    if (origin !== undefined && (!URL.canParse(origin) || new URL(origin).host !== request.host)) {
      throw new ForbiddenException({
        code: "ORIGIN_NOT_ALLOWED",
        message: "Requests from this origin are not allowed",
      });
    }
    return true;
  }
}
