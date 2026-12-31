/**
 * Every permission the application checks, as `resource:action`. Decided on 2026-12-24 (OQ-03); the
 * matrix is in docs/requirements/business-requirements.md.
 *
 * A module that needs another permission adds it here and to the default roles below. `npm run
 * db:seed` then creates it. There is deliberately none to edit or delete a confirmed financial record.
 */
export const PERMISSIONS = {
  "ownership:transfer": "Transfer the ownership of the business",
  "ownership:manage-owners": "Give the owner role to a user, and change or remove an owner",
  "ownership:manage-settings": "Change ownership-level settings",
  "ownership:backdate": "Confirm documents dated more than 7 days ago",
  "business:deactivate": "Deactivate the business",

  "business:view": "View the business profile",
  "business:update": "Change the business profile",
  "settings:view": "View financial years, document numbering and payment methods",
  "settings:update": "Change financial years, document numbering and payment methods",

  "users:view": "View users and their roles",
  "users:create": "Add users",
  "users:update": "Change users and assign roles other than owner",
  "users:deactivate": "Deactivate users other than owners",
  "roles:view": "View roles and their permissions",
  "roles:manage": "Create and change roles",
  "audit-logs:view": "View the audit log",

  "suppliers:view": "View creditors",
  "suppliers:create": "Create creditors",
  "suppliers:update": "Edit creditors",
  "suppliers:deactivate": "Deactivate creditors",
  "customers:view": "View debtors",
  "customers:create": "Create debtors",
  "customers:update": "Edit debtors",
  "customers:deactivate": "Deactivate debtors",

  "products:view": "View products",
  "products:create": "Create products",
  "products:update": "Edit products, except prices and tax rate",
  "products:update-prices": "Change product prices and tax rate",
  "products:deactivate": "Deactivate products",
  "categories:view": "View product categories, brands and units",
  "categories:create": "Create product categories, brands and units",
  "categories:update": "Edit product categories, brands and units",
  "categories:deactivate": "Deactivate product categories, brands and units",

  "inventory:view": "View stock quantities, batches and movements",
  "inventory:view-cost": "View stock cost, stock value and margin",
  "inventory:adjust": "Post stock adjustments and opening stock",

  "purchases:view": "View purchases",
  "purchases:create": "Create draft purchases",
  "purchases:update": "Edit draft purchases",
  "purchases:delete-draft": "Delete draft purchases",
  "purchases:confirm": "Confirm purchases",
  "purchases:cancel": "Correct confirmed purchases (with edit and confirm)",
  "purchase-returns:view": "View purchase returns",
  "purchase-returns:create": "Create draft purchase returns",
  "purchase-returns:update": "Edit draft purchase returns",
  "purchase-returns:delete-draft": "Delete draft purchase returns",
  "purchase-returns:confirm": "Confirm purchase returns",
  "purchase-returns:cancel": "Cancel confirmed purchase returns",

  "sales:view": "View sales",
  "sales:create": "Create draft sales",
  "sales:update": "Edit draft sales",
  "sales:delete-draft": "Delete draft sales",
  "sales:confirm": "Confirm sales",
  "sales:cancel": "Cancel confirmed sales",
  "sales:authorize-discount": "Authorize an exceptional discount on a sale",
  "dispatches:view": "View dispatches",
  "dispatches:create": "Record dispatches of sales",
  "dispatches:cancel": "Cancel dispatches",
  "sales-returns:view": "View sales returns",
  "sales-returns:create": "Create draft sales returns",
  "sales-returns:update": "Edit draft sales returns",
  "sales-returns:delete-draft": "Delete draft sales returns",
  "sales-returns:confirm": "Confirm sales returns",
  "sales-returns:cancel": "Cancel confirmed sales returns",

  "payments:view": "View receipts, creditor payments and refunds",
  "customer-receipts:create": "Record debtor receipts",
  "supplier-payments:create": "Record creditor payments",
  "refunds:create": "Record refunds to debtors and from creditors",
  "payments:allocate": "Change the allocation of payments",
  "payments:reverse": "Reverse payments",
  "opening-balances:create": "Post opening balances",
  "opening-balances:reverse": "Reverse opening balances",
  "customer-ledgers:view": "View debtor ledgers",
  "supplier-ledgers:view": "View creditor ledgers",

  "financial-accounts:view": "View cash and bank accounts with balances and statements, transfers and adjustments",
  "financial-accounts:manage": "Create, edit and deactivate cash and bank accounts, and set default accounts",
  "account-transactions:create": "Record transfers, opening balances and other money in cash and bank accounts",
  "account-transactions:reverse": "Reverse transfers and adjustments of cash and bank accounts",
  "expenses:view": "View expenses",
  "expenses:create": "Record expenses",
  "expenses:reverse": "Reverse expenses",
  "expense-categories:manage": "Create, rename and deactivate expense categories",

  "reports:view-operational": "View sales, stock quantity and debtor outstanding reports",
  "reports:view-financial": "View purchase, creditor outstanding, payment, stock value and profit reports",
} as const satisfies Record<`${string}:${string}`, string>;

export type PermissionCode = keyof typeof PERMISSIONS;

/** The initial roles. A business may define more, which need only a set of permissions. */
export type RoleCode = "BUSINESS_OWNER" | "BUSINESS_ADMIN" | "STAFF";

const ALL = Object.keys(PERMISSIONS) as PermissionCode[];

/** Reserved for the owner. {@link effectivePermissions} ignores them on any other role. */
export const OWNERSHIP_PERMISSIONS: readonly PermissionCode[] = [
  "ownership:transfer",
  "ownership:manage-owners",
  "ownership:manage-settings",
  "ownership:backdate",
  "business:deactivate",
];

/** What the seed gives the roles of each business. A business may change its admin and staff roles. */
export const DEFAULT_ROLES: Record<RoleCode, { name: string; permissions: readonly PermissionCode[] }> = {
  BUSINESS_OWNER: { name: "Owner", permissions: ALL },
  BUSINESS_ADMIN: { name: "Admin", permissions: ALL.filter((code) => !OWNERSHIP_PERMISSIONS.includes(code)) },
  STAFF: {
    name: "Staff",
    permissions: [
      "suppliers:view",
      "customers:view",
      "customers:create",
      "customers:update",
      "products:view",
      "categories:view",
      "purchases:view",
      "inventory:view",
      "sales:view",
      "sales:create",
      "sales:update",
      "sales:confirm",
      "dispatches:view",
      "dispatches:create",
      "customer-receipts:create",
      "customer-ledgers:view",
      "supplier-ledgers:view",
      "reports:view-operational",
    ],
  },
};

/** The permissions a role really has, given those assigned to it in the database. */
export function effectivePermissions(role: string, assigned: readonly string[]): string[] {
  const owner: RoleCode = "BUSINESS_OWNER";
  if (role === owner) return [...assigned];
  return assigned.filter((code) => !OWNERSHIP_PERMISSIONS.some((reserved) => reserved === code));
}
