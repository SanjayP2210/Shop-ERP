import { Reflector } from "@nestjs/core";
import type { PermissionCode, RoleCode } from "./permission-catalogue.ts";

// Every route needs one of these five, on its handler or controller. Without any it is closed.

/** No sign-in needed. */
export const Public = Reflector.createDecorator<void, true>({ transform: () => true });

/** Any signed-in user, even without a selected business. */
export const AuthenticatedOnly = Reflector.createDecorator<void, true>({ transform: () => true });

/** Requires every listed permission in the selected business. The normal choice. */
export const Permissions = Reflector.createDecorator<[PermissionCode, ...PermissionCode[]]>();

/**
 * Requires at least one of the listed permissions in the selected business. For a route where the
 * content of the request decides which: the service must then check that.
 */
export const AnyPermission = Reflector.createDecorator<[PermissionCode, PermissionCode, ...PermissionCode[]]>();

/** Requires one of the listed roles in the selected business. Prefer {@link Permissions}. */
export const Roles = Reflector.createDecorator<[RoleCode, ...RoleCode[]]>();
