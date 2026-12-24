import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { requireTenant } from "../../common/context/request-context.ts";
import { Roles } from "./access.decorators.ts";

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride(Roles, [context.getHandler(), context.getClass()]);
    if (roles) {
      const { role } = requireTenant();
      if (!roles.some((allowed) => allowed === role)) {
        throw new ForbiddenException("You do not have permission to do this");
      }
    }
    return true;
  }
}
