import type { ReactNode } from "react";
import { type Requirement, useAllowed } from "@/lib/permissions";

/** Shows its content only to users with the permissions. The API enforces them; this only avoids dead ends. */
export function PermissionGuard({
  require,
  fallback = null,
  children,
}: {
  require: Requirement;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  return useAllowed(require) ? children : fallback;
}
