import { ForbiddenException } from "@nestjs/common";
import { requireTenant } from "../../common/context/request-context.ts";
import type { PermissionCode } from "../access/index.ts";
import type { PartyKind } from "../parties/index.ts";

const VIEW_COST: PermissionCode = "inventory:view-cost";

/**
 * What the business buys for reveals the margin. So, as on purchase bills (AD-27), users without the permission see
 * no amounts of suppliers, not even payments. Amounts of customers are not affected.
 */
export const mayViewAmounts = (kind: PartyKind): boolean =>
  kind === "customer" || requireTenant().permissions.has(VIEW_COST);

/** For changes whose errors would reveal what is owed. */
export function assertMayViewAmounts(kind: PartyKind): void {
  if (!mayViewAmounts(kind)) throw new ForbiddenException("You do not have permission to do this");
}
