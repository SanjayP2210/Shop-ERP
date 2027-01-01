import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, Logger } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { requireTenant } from "../../common/context/request-context.ts";
import { PlatformRoute } from "../../common/decorators/platform-route.ts";
import { AnyPermission, AuthenticatedOnly, Permissions, Public, Roles } from "./access.decorators.ts";

/**
 * Checks {@link Permissions} and {@link AnyPermission}, and closes routes that declare no access rule at all. Routes of
 * the platform are left to PlatformGuard, which does the same for them.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  private readonly logger = new Logger(PermissionsGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride(PlatformRoute, targets)) return true;
    const required = this.reflector.getAllAndOverride(Permissions, targets);
    const alternatives = this.reflector.getAllAndOverride(AnyPermission, targets);
    if (required || alternatives) {
      const { permissions } = requireTenant();
      const has = (permission: string) => permissions.has(permission);
      if ((!required || required.every(has)) && (!alternatives || alternatives.some(has))) return true;
    } else if ([Public, AuthenticatedOnly, Roles].some((rule) => this.reflector.getAllAndOverride(rule, targets))) {
      return true;
    } else {
      this.logger.error(`${context.getClass().name}.${context.getHandler().name} declares no access rule`);
    }
    throw new ForbiddenException("You do not have permission to do this");
  }
}
