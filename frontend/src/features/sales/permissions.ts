import type { Requirement } from "@/lib/permissions";

/** Entering a bill needs the lists of customers and products as well, because both are chosen from them. */
export const ENTER_SALES = ["sales:create", "customers:view", "products:view"] as const satisfies Requirement;
/** A customer at the counter is added to the debtors, or chosen from them. */
export const ENTER_COUNTER_SALES = [...ENTER_SALES, "customers:create"] as const satisfies Requirement;
export const EDIT_SALES = [
  "sales:view",
  "sales:update",
  "customers:view",
  "products:view",
] as const satisfies Requirement;

/** A bill is shared with the number that the customer has now. */
export const SHARE_SALES = ["sales:view", "customers:view"] as const satisfies Requirement;

/** A dispatch and a return are entered on the lines of their bill. */
export const ENTER_DISPATCHES = ["dispatches:create", "sales:view"] as const satisfies Requirement;
export const ENTER_RETURNS = ["sales-returns:create", "sales:view"] as const satisfies Requirement;
export const EDIT_RETURNS = ["sales-returns:view", "sales-returns:update", "sales:view"] as const satisfies Requirement;
