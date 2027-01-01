import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { requestContext } from "../../common/context/request-context.ts";
import { PlatformRoute } from "../../common/decorators/platform-route.ts";
import { Public } from "../access/index.ts";
import { AuthService } from "./auth.service.ts";

/**
 * Requires a valid access token on every route that is not public, and fills the request context. Routes of the
 * platform are left to PlatformGuard.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride(PlatformRoute, targets)) return true;
    if (this.reflector.getAllAndOverride(Public, targets)) return true;

    const { authorization } = context.switchToHttp().getRequest<Request>().headers;
    const token = /^Bearer (\S+)$/i.exec(authorization ?? "")?.[1];
    if (!token) throw new UnauthorizedException("Authentication required");
    Object.assign(requestContext(), await this.auth.authenticate(token));
    return true;
  }
}
