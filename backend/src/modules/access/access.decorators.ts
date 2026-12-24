import { Reflector } from "@nestjs/core";
import type { PermissionCode, RoleCode } from "./permission-catalogue.ts";

// Every route needs one of these four, on its handler or controller. Without any it is closed.

/** No sign-in needed. */
export const Public = Reflector.createDecorator<void, true>({ transform: () => true });

/** Any signed-in user, even without a selected business. */
export const AuthenticatedOnly = Reflector.createDecorator<void, true>({ transform: () => true });

/** Requires every listed permission in the selected business. The normal choice. */
export const Permissions = Reflector.createDecorator<[PermissionCode, ...PermissionCode[]]>();

/** Requires one of the listed roles in the selected business. Prefer {@link Permissions}. */
export const Roles = Reflector.createDecorator<[RoleCode, ...RoleCode[]]>();
