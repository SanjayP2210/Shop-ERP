import { AsyncLocalStorage } from "node:async_hooks";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";

export interface AuthenticatedUser {
  readonly id: string;
  readonly sessionId: string;
}

/** The business a request works in, set only after the user's membership has been verified. */
export interface ActiveTenant {
  readonly id: string;
  readonly role: string;
  readonly permissions: ReadonlySet<string>;
}

/** Someone who operates the platform. Never also a user of a business in the same request. */
export interface PlatformAdministratorContext {
  readonly id: string;
  readonly sessionId: string;
  readonly permissions: ReadonlySet<string>;
}

export interface RequestContext {
  readonly requestId: string;
  user?: AuthenticatedUser;
  tenant?: ActiveTenant;
  administrator?: PlatformAdministratorContext;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Everything `work` starts, including asynchronous work, sees this context and no other. */
export function runInRequestContext<T>(context: RequestContext, work: () => T): T {
  return storage.run(context, work);
}

export function requestContext(): RequestContext {
  const context = storage.getStore();
  if (!context) throw new Error("There is no request context here");
  return context;
}

export function requireUser(): AuthenticatedUser {
  const { user } = requestContext();
  if (!user) throw new UnauthorizedException("Authentication required");
  return user;
}

export function requireTenant(): ActiveTenant {
  const { tenant } = requestContext();
  if (!tenant) {
    throw new ForbiddenException({ code: "BUSINESS_NOT_SELECTED", message: "Select a business to continue" });
  }
  return tenant;
}

export function requireAdministrator(): PlatformAdministratorContext {
  const { administrator } = requestContext();
  if (!administrator) throw new UnauthorizedException("Authentication required");
  return administrator;
}
