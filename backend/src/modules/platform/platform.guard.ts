import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { requestContext } from "../../common/context/request-context.ts";
import { PlatformRoute } from "../../common/decorators/platform-route.ts";
import { PlatformAuthService } from "./platform-auth.service.ts";
import { PlatformDatabase } from "./platform-database.ts";
import { PlatformPermissions, PlatformPublic, PlatformSignedIn } from "./platform.decorators.ts";

/**
 * The only guard of the routes of the platform. It knows no business user, never sets a user or a business, and closes
 * a route that declares no rule. Business routes are left to the other guards.
 */
@Injectable()
export class PlatformGuard implements CanActivate {
  private readonly logger = new Logger(PlatformGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly database: PlatformDatabase,
    private readonly auth: PlatformAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (!this.reflector.getAllAndOverride(PlatformRoute, targets)) return true;
    this.database.assertAvailable();

    // The rule that is closest to the handler decides alone, and of several there the strictest.
    const rules = targets.map((target) => ({
      required: this.reflector.get(PlatformPermissions, target),
      isSignedIn: this.reflector.get(PlatformSignedIn, target),
      isPublic: this.reflector.get(PlatformPublic, target),
    }));
    const rule = rules.find(({ required, isSignedIn, isPublic }) => required ?? isSignedIn ?? isPublic);
    if (!rule) {
      this.logger.error(`${context.getClass().name}.${context.getHandler().name} declares no access rule`);
      throw new ForbiddenException("You do not have permission to do this");
    }
    if (!rule.required && !rule.isSignedIn) return true;

    const { authorization } = context.switchToHttp().getRequest<Request>().headers;
    const token = /^Bearer (\S+)$/i.exec(authorization ?? "")?.[1];
    if (!token) throw new UnauthorizedException("Authentication required");
    const administrator = await this.auth.authenticate(token);
    requestContext().administrator = administrator;
    if (rule.required && !rule.required.every((permission) => administrator.permissions.has(permission))) {
      throw new ForbiddenException("You do not have permission to do this");
    }
    return true;
  }
}
