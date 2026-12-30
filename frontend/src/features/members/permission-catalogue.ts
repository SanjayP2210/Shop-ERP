/**
 * Every permission of the API in groups, for showing what a role includes. The API sends only the codes that one's own
 * role has, so the rest and the descriptions are copied from backend/src/modules/access/permission-catalogue.ts. A test
 * compares the two.
 */
export const PERMISSION_GROUPS: readonly { label: string; permissions: Readonly<Record<string, string>> }[] = [
  {
    label: "Business and settings",
    permissions: {
      "business:view": "View the business profile",
      "business:update": "Change the business profile",
      "settings:view": "View financial years, document numbering and payment methods",
      "settings:update": "Change financial years, document numbering and payment methods",
    },
  },
  {
    label: "Members and roles",
    permissions: {
      "users:view": "View users and their roles",
      "users:create": "Add users",
      "users:update": "Change users and assign roles other than owner",
      "users:deactivate": "Deactivate users other than owners",
      "roles:view": "View roles and their permissions",
      "roles:manage": "Create and change roles",
    },
  },
  {
    label: "Audit log",
    permissions: {
      "audit-logs:view": "View the audit log",
    },
  },
  {
    label: "Products and categories",
    permissions: {
      "products:view": "View products",
      "products:create": "Create products",
      "products:update": "Edit products, except prices and tax rate",
      "products:update-prices": "Change product prices and tax rate",
      "products:deactivate": "Deactivate products",
      "categories:view": "View product categories, brands and units",
      "categories:create": "Create product categories, brands and units",
      "categories:update": "Edit product categories, brands and units",
      "categories:deactivate": "Deactivate product categories, brands and units",
    },
  },
  {
    label: "Creditors",
    permissions: {
      "suppliers:view": "View creditors",
      "suppliers:create": "Create creditors",
      "suppliers:update": "Edit creditors",
      "suppliers:deactivate": "Deactivate creditors",
    },
  },
  {
    label: "Debtors",
    permissions: {
      "customers:view": "View debtors",
      "customers:create": "Create debtors",
      "customers:update": "Edit debtors",
      "customers:deactivate": "Deactivate debtors",
    },
  },
  {
    label: "Purchases",
    permissions: {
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
    },
  },
  {
    label: "Inventory",
    permissions: {
      "inventory:view": "View stock quantities, batches and movements",
      "inventory:view-cost": "View stock cost, stock value and margin",
      "inventory:adjust": "Post stock adjustments and opening stock",
    },
  },
  {
    label: "Sales",
    permissions: {
      "sales:view": "View sales",
      "sales:create": "Create draft sales",
      "sales:update": "Edit draft sales",
      "sales:delete-draft": "Delete draft sales",
      "sales:confirm": "Confirm sales",
      "sales:cancel": "Cancel confirmed sales",
      "sales:authorize-discount": "Authorize an exceptional discount on a sale",
      "sales-returns:view": "View sales returns",
      "sales-returns:create": "Create draft sales returns",
      "sales-returns:update": "Edit draft sales returns",
      "sales-returns:delete-draft": "Delete draft sales returns",
      "sales-returns:confirm": "Confirm sales returns",
      "sales-returns:cancel": "Cancel confirmed sales returns",
    },
  },
  {
    label: "Dispatches",
    permissions: {
      "dispatches:view": "View dispatches",
      "dispatches:create": "Record dispatches of sales",
      "dispatches:cancel": "Cancel dispatches",
    },
  },
  {
    label: "Receipts and payments",
    permissions: {
      "payments:view": "View receipts, creditor payments and refunds",
      "customer-receipts:create": "Record debtor receipts",
      "supplier-payments:create": "Record creditor payments",
      "refunds:create": "Record refunds to debtors and from creditors",
      "payments:allocate": "Change the allocation of payments",
      "payments:reverse": "Reverse payments",
    },
  },
  {
    label: "Ledgers and opening balances",
    permissions: {
      "opening-balances:create": "Post opening balances",
      "opening-balances:reverse": "Reverse opening balances",
      "customer-ledgers:view": "View debtor ledgers",
      "supplier-ledgers:view": "View creditor ledgers",
    },
  },
  {
    label: "Cash and bank accounts",
    permissions: {
      "financial-accounts:view": "View cash and bank accounts with balances and statements, transfers and adjustments",
      "financial-accounts:manage": "Create, edit and deactivate cash and bank accounts, and set default accounts",
      "account-transactions:create": "Record transfers, opening balances and other money in cash and bank accounts",
      "account-transactions:reverse": "Reverse transfers and adjustments of cash and bank accounts",
    },
  },
  {
    label: "Expenses",
    permissions: {
      "expenses:view": "View expenses",
      "expenses:create": "Record expenses",
      "expenses:reverse": "Reverse expenses",
      "expense-categories:manage": "Create, rename and deactivate expense categories",
    },
  },
  {
    label: "Reports",
    permissions: {
      "reports:view-operational": "View sales, stock quantity and debtor outstanding reports",
      "reports:view-financial": "View purchase, creditor outstanding, payment, stock value and profit reports",
    },
  },
  {
    label: "Ownership",
    permissions: {
      "ownership:transfer": "Transfer the ownership of the business",
      "ownership:manage-owners": "Give the owner role to a user, and change or remove an owner",
      "ownership:manage-settings": "Change ownership-level settings",
      "ownership:backdate": "Confirm documents dated more than 7 days ago",
      "business:deactivate": "Deactivate the business",
    },
  },
];
