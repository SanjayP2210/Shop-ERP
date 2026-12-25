import { requireTenant } from "../../common/context/request-context.ts";
import type { PermissionCode } from "../access/index.ts";

const VIEW_COST: PermissionCode = "inventory:view-cost";

/** Costs reveal the margin, so what users without the permission receive is read without them (AD-27). */
export const mayViewCost = (): boolean => requireTenant().permissions.has(VIEW_COST);
