import { describe, expect, it, jest } from "@jest/globals";
import { type ExecutionContext, ForbiddenException, Logger, NotFoundException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { type RequestContext, runInRequestContext } from "../../common/context/request-context.ts";
import { Permissions, PermissionsGuard, Public } from "../access/index.ts";
import type { PlatformAuthService } from "./platform-auth.service.ts";
import type { PlatformDatabase } from "./platform-database.ts";
import { PlatformController, PlatformPermissions, PlatformPublic, PlatformSignedIn } from "./platform.decorators.ts";
import { PlatformGuard } from "./platform.guard.ts";

@PlatformPublic()
@PlatformController("open")
class Open {
  inherited() {}
  @PlatformPermissions(["platform:users:manage"])
  stricter() {}
  @PlatformSignedIn()
  signedIn() {}
}

@PlatformController("closed")
class Closed {
  forgotten() {}
  /** A rule for business users is no rule here. */
  @Public()
  publicForBusinesses() {}
  @Permissions(["sales:view"])
  permissionOfBusinesses() {}
}

class Business {
  forgotten() {}
}

const reflector = new Reflector();
const available = { assertAvailable: () => undefined } as unknown as PlatformDatabase;

function guardWith(permissions: string[], database = available): PlatformGuard {
  const administrator = { id: "a", sessionId: "s", permissions: new Set(permissions) };
  return new PlatformGuard(reflector, database, {
    authenticate: () => Promise.resolve(administrator),
  } as unknown as PlatformAuthService);
}

function contextOf(controller: new () => object, method: string, authorization?: string): ExecutionContext {
  return {
    getClass: () => controller,
    getHandler: () => (controller.prototype as Record<string, () => void>)[method],
    switchToHttp: () => ({ getRequest: () => ({ headers: { authorization } }) }),
  } as unknown as ExecutionContext;
}

describe("PlatformGuard", () => {
  const request: RequestContext = { requestId: "r" };
  const check = (guard: PlatformGuard, context: ExecutionContext) =>
    runInRequestContext(request, () => guard.canActivate(context));

  it("opens public routes, and lets a rule of the handler replace that of the controller", async () => {
    const guard = guardWith([]);
    await expect(check(guard, contextOf(Open, "inherited"))).resolves.toBe(true);
    await expect(check(guard, contextOf(Open, "signedIn"))).rejects.toThrow("Authentication required");
    await expect(check(guard, contextOf(Open, "stricter"))).rejects.toThrow("Authentication required");
    await expect(check(guard, contextOf(Open, "signedIn", "Bearer t"))).resolves.toBe(true);
  });

  it("requires the permission", async () => {
    const context = contextOf(Open, "stricter", "Bearer t");
    await expect(check(guardWith(["platform:users:view"]), context)).rejects.toThrow(ForbiddenException);
    await expect(check(guardWith(["platform:users:manage"]), context)).resolves.toBe(true);
  });

  it("closes a route without a rule of the platform, also with one for businesses", async () => {
    const log = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    for (const method of ["forgotten", "publicForBusinesses", "permissionOfBusinesses"]) {
      await expect(check(guardWith([]), contextOf(Closed, method, "Bearer t"))).rejects.toThrow(ForbiddenException);
      expect(log).toHaveBeenLastCalledWith(`Closed.${method} declares no access rule`);
    }
    log.mockRestore();
  });

  it("answers as if there were no such route while the platform is off", async () => {
    const off = {
      assertAvailable: () => {
        throw new NotFoundException();
      },
    } as unknown as PlatformDatabase;
    await expect(check(guardWith([], off), contextOf(Open, "inherited"))).rejects.toThrow(NotFoundException);
  });

  it("leaves business routes to the other guards, and they leave its routes to it", async () => {
    const log = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const business = new PermissionsGuard(reflector);
    await expect(check(guardWith([]), contextOf(Business, "forgotten"))).resolves.toBe(true);
    expect(() => business.canActivate(contextOf(Business, "forgotten"))).toThrow(ForbiddenException);
    expect(business.canActivate(contextOf(Closed, "forgotten"))).toBe(true);
    log.mockRestore();
  });
});
