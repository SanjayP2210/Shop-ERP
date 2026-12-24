import { Reflector } from "@nestjs/core";

/** The initial roles. A business may define more, which need only a set of permissions. */
export type RoleCode = "BUSINESS_OWNER" | "BUSINESS_ADMIN" | "STAFF";

/** `resource:action`, as stored in the `permissions` table. */
export type PermissionCode = `${string}:${string}`;

// Every route needs one of these four, on its handler or controller. Without any it is closed.

/** No sign-in needed. */
export const Public = Reflector.createDecorator<void, true>({ transform: () => true });

/** Any signed-in user, even without a selected business. */
export const AuthenticatedOnly = Reflector.createDecorator<void, true>({ transform: () => true });

/** Requires every listed permission in the selected business. The normal choice. */
export const Permissions = Reflector.createDecorator<[PermissionCode, ...PermissionCode[]]>();

/** Requires one of the listed roles in the selected business. Prefer {@link Permissions}. */
export const Roles = Reflector.createDecorator<[RoleCode, ...RoleCode[]]>();
