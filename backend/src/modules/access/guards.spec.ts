import { describe, expect, it, jest } from "@jest/globals";
import { type ExecutionContext, ForbiddenException, Logger } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { type ActiveTenant, runInRequestContext } from "../../common/context/request-context.ts";
import { AuthenticatedOnly, Permissions, Public, Roles } from "./access.decorators.ts";
import { PermissionsGuard } from "./permissions.guard.ts";
import { RolesGuard } from "./roles.guard.ts";

class Open {
  @Public()
  health() {}
  @AuthenticatedOnly()
  me() {}
  @Permissions(["sales:view", "sales:cancel"])
  cancel() {}
  @Roles(["BUSINESS_OWNER", "BUSINESS_ADMIN"])
  manage() {}
  @Roles(["BUSINESS_OWNER"])
  @Permissions(["sales:view"])
  both() {}
  forgotten() {}
}

@Permissions(["sales:view"])
class Protected {
  inherited() {}
  @Permissions(["sales:cancel"])
  stricter() {}
}

const reflector = new Reflector();
const guards = [new RolesGuard(reflector), new PermissionsGuard(reflector)];

function allowed(controller: typeof Open | typeof Protected, method: string, tenant?: Partial<ActiveTenant>): boolean {
  const context = {
    getClass: () => controller,
    getHandler: () => (controller.prototype as unknown as Record<string, () => void>)[method],
  } as unknown as ExecutionContext;
  const active = tenant && { id: "t", role: "STAFF", permissions: new Set<string>(), ...tenant };
  return runInRequestContext({ requestId: "r", tenant: active }, () => guards.every((g) => g.canActivate(context)));
}

const permissions = (...codes: string[]) => ({ permissions: new Set(codes) });

describe("access guards", () => {
  it("opens public and signed-in routes without a business", () => {
    expect(allowed(Open, "health")).toBe(true);
    expect(allowed(Open, "me")).toBe(true);
  });

  it("requires every listed permission", () => {
    expect(allowed(Open, "cancel", permissions("sales:view", "sales:cancel"))).toBe(true);
    expect(() => allowed(Open, "cancel", permissions("sales:view"))).toThrow(ForbiddenException);
    expect(() => allowed(Open, "cancel", { role: "BUSINESS_OWNER" })).toThrow(ForbiddenException);
  });

  it("requires one of the listed roles", () => {
    expect(allowed(Open, "manage", { role: "BUSINESS_ADMIN" })).toBe(true);
    expect(() => allowed(Open, "manage", { role: "STAFF" })).toThrow(ForbiddenException);
  });

  it("requires both when a role and a permission are declared", () => {
    expect(allowed(Open, "both", { role: "BUSINESS_OWNER", ...permissions("sales:view") })).toBe(true);
    expect(() => allowed(Open, "both", { role: "BUSINESS_OWNER" })).toThrow(ForbiddenException);
    expect(() => allowed(Open, "both", permissions("sales:view"))).toThrow(ForbiddenException);
  });

  it("uses the rule of the handler before that of the controller", () => {
    expect(allowed(Protected, "inherited", permissions("sales:view"))).toBe(true);
    expect(() => allowed(Protected, "stricter", permissions("sales:view"))).toThrow(ForbiddenException);
  });

  it("requires a selected business for roles and permissions", () => {
    for (const method of ["cancel", "manage"]) {
      expect(() => allowed(Open, method)).toThrow("Select a business to continue");
    }
  });

  it("closes a route without an access rule, even to the owner, and logs it", () => {
    const log = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    expect(() => allowed(Open, "forgotten", { role: "BUSINESS_OWNER" })).toThrow(ForbiddenException);
    expect(log).toHaveBeenCalledWith("Open.forgotten declares no access rule");
    log.mockRestore();
  });
});
