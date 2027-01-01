import { Reflector } from "@nestjs/core";

/**
 * Marks a controller of the platform, not of a business. The guards of business users leave its routes to
 * PlatformGuard, which knows no business users.
 */
export const PlatformRoute = Reflector.createDecorator<void, true>({ transform: () => true });
