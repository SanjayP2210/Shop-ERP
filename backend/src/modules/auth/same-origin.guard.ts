import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import type { Request } from "express";

/**
 * For sign-in, so that another site cannot sign a visitor in to an account of its choice. Clients
 * that are not browsers send no Origin header. Endpoints that act on the cookie use CsrfGuard.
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
