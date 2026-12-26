import { type Membership, useSession } from "./session";

/**
 * The permissions of the API that this application asks about. The catalogue is in
 * backend/src/modules/access/permission-catalogue.ts; a test compares the two.
 */
export const PERMISSION_CODES = [
  "ownership:backdate",
  "business:view",
  "settings:view",
  "users:view",
  "roles:view",
  "audit-logs:view",
  "suppliers:view",
  "suppliers:create",
  "suppliers:update",
  "suppliers:deactivate",
  "customers:view",
  "customers:create",
  "customers:update",
  "customers:deactivate",
  "products:view",
  "products:create",
  "products:update",
  "products:update-prices",
  "products:deactivate",
  "categories:view",
  "categories:create",
  "categories:update",
  "categories:deactivate",
  "inventory:view",
  "inventory:view-cost",
  "inventory:adjust",
  "purchases:view",
  "purchases:create",
  "purchases:update",
  "purchases:delete-draft",
  "purchases:confirm",
  "purchase-returns:view",
  "purchase-returns:create",
  "purchase-returns:update",
  "purchase-returns:delete-draft",
  "purchase-returns:confirm",
  "sales:view",
  "sales:create",
  "sales:update",
  "sales:delete-draft",
  "sales:confirm",
  "sales:cancel",
  "sales:authorize-discount",
  "sales-returns:view",
  "sales-returns:create",
  "sales-returns:update",
  "sales-returns:delete-draft",
  "sales-returns:confirm",
  "dispatches:view",
  "dispatches:create",
  "dispatches:cancel",
  "payments:view",
  "customer-receipts:create",
  "supplier-payments:create",
  "refunds:create",
  "payments:allocate",
  "payments:reverse",
  "opening-balances:create",
  "opening-balances:reverse",
  "customer-ledgers:view",
  "supplier-ledgers:view",
  "financial-accounts:view",
  "expenses:view",
  "reports:view-operational",
  "reports:view-financial",
] as const;

export type PermissionCode = (typeof PERMISSION_CODES)[number];

/** All of the listed permissions, or with `any` at least one of them. */
export type Requirement = readonly PermissionCode[] | { any: readonly PermissionCode[] };

export function isAllowed(granted: readonly string[], requirement: Requirement): boolean {
  if ("any" in requirement) return requirement.any.some((code) => granted.includes(code));
  return requirement.every((code) => granted.includes(code));
}

/** The membership in the selected business. Undefined until one is selected. */
export function useMembership(): Membership | undefined {
  const state = useSession();
  if (state.status !== "signed-in") return undefined;
  const { memberships, activeBusinessId } = state.profile;
  return memberships.find(({ businessId }) => businessId === activeBusinessId);
}

/** What to offer the user. This is convenience only: the API decides about every request. */
export function useCan(): (...codes: PermissionCode[]) => boolean {
  const granted = useMembership()?.permissions ?? [];
  return (...codes) => isAllowed(granted, codes);
}

export function useAllowed(requirement: Requirement): boolean {
  return isAllowed(useMembership()?.permissions ?? [], requirement);
}
