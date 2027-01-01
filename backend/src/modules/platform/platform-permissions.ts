import type { PlatformRole } from "../../generated/prisma/client.ts";

/**
 * What an administrator of the platform may do. Apart from the permissions of businesses, so that no role of a
 * business can hold one. The list is in docs/architecture/platform-super-admin-security-design.md.
 */
export const PLATFORM_PERMISSIONS = [
  "platform:dashboard:view",
  "platform:businesses:view",
  "platform:businesses:create",
  "platform:businesses:suspend",
  "platform:businesses:reactivate",
  "platform:owners:view",
  "platform:owners:create",
  "platform:owners:invite",
  "platform:owners:update",
  "platform:users:view",
  "platform:users:manage",
  "platform:audit-logs:view",
] as const;

export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

/** One role for now. A second one needs a line here, and no change to any route. */
export const PERMISSIONS_OF_ROLE: Record<PlatformRole, readonly PlatformPermission[]> = {
  PLATFORM_SUPER_ADMIN: PLATFORM_PERMISSIONS,
};
