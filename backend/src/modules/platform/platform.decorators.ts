import { applyDecorators, Controller } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PlatformRoute } from "../../common/decorators/platform-route.ts";
import type { PlatformPermission } from "./platform-permissions.ts";

/** A controller below `/platform`. Every route of it needs one of the three rules below. Without any it is closed. */
export const PlatformController = (path: string): ClassDecorator =>
  applyDecorators(PlatformRoute(), Controller(`platform/${path}`));

/** No sign-in needed. Not the `@Public()` of business routes, which has no effect here. */
export const PlatformPublic = Reflector.createDecorator<void, true>({ transform: () => true });

/** Any signed-in administrator. */
export const PlatformSignedIn = Reflector.createDecorator<void, true>({ transform: () => true });

/** Requires every listed permission. The normal choice. */
export const PlatformPermissions = Reflector.createDecorator<[PlatformPermission, ...PlatformPermission[]]>();
