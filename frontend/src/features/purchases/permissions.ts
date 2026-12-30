import type { Requirement } from "@/lib/permissions";

/** Entering a bill needs the lists of suppliers and products as well, because both are chosen from them. */
export const ENTER_BILLS = ["purchases:create", "suppliers:view", "products:view"] as const satisfies Requirement;
export const EDIT_BILLS = [
  "purchases:view",
  "purchases:update",
  "suppliers:view",
  "products:view",
] as const satisfies Requirement;

/** A correction takes back what a confirmed bill said and confirms the rest again. Its prices are needed for that. */
export const AMEND_BILLS = [
  ...EDIT_BILLS,
  "purchases:cancel",
  "purchases:confirm",
  "inventory:view-cost",
] as const satisfies Requirement;

/** A bill is shared with its amounts, and with the number that the supplier has now. */
export const SHARE_BILLS = ["purchases:view", "suppliers:view", "inventory:view-cost"] as const satisfies Requirement;

/** A return is entered on the lines of its bill. */
export const ENTER_RETURNS = ["purchase-returns:create", "purchases:view"] as const satisfies Requirement;
export const EDIT_RETURNS = [
  "purchase-returns:view",
  "purchase-returns:update",
  "purchases:view",
] as const satisfies Requirement;
