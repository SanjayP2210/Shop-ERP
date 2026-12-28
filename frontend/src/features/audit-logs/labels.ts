import type { Option } from "@/components/shared/options";

/*
 * The API sends codes only, and has no list of them. These are the events that the backend writes, as in
 * docs/audit-log-read-api-scope.md. A code that is missing here is shown as it is.
 */
const masterData = (subject: string) =>
  ["create", "update", "activate", "deactivate"].map((verb) => `${subject}.${verb}`);
const draft = (subject: string) => ["create", "update", "delete-draft", "confirm"].map((verb) => `${subject}.${verb}`);

export const RECORD_TYPES: Readonly<Record<string, { label: string; actions: readonly string[] }>> = {
  business: {
    label: "Business",
    actions: [
      ...["business.update", "business.update-settings", "business.deactivate", "business.reactivate"],
      ...["business.update-bank-details", "business.update-qr-image", "business.remove-qr-image"],
    ],
  },
  business_membership: {
    label: "Member",
    actions: ["member.add", "member.change-role", "member.activate", "member.deactivate"],
  },
  product: { label: "Product", actions: [...masterData("product"), "product.update-prices"] },
  product_category: { label: "Category", actions: masterData("category") },
  brand: { label: "Brand", actions: masterData("brand") },
  unit: { label: "Unit", actions: masterData("unit") },
  product_batch: { label: "Batch", actions: ["batch.create", "batch.update"] },
  supplier: { label: "Creditor", actions: masterData("supplier") },
  customer: { label: "Debtor", actions: masterData("customer") },
  stock_adjustment: { label: "Stock adjustment", actions: [...draft("stock-adjustment"), "stock.post"] },
  purchase: { label: "Purchase bill", actions: [...draft("purchase"), "purchase.amend", "stock.post"] },
  purchase_return: {
    label: "Purchase return",
    actions: [...draft("purchase-return"), "stock.post", "payment-allocation.create"],
  },
  sale: {
    label: "Sales bill",
    actions: [...draft("sale"), "sale.authorize-discount", "sale.cancel", "stock.post"],
  },
  sales_return: {
    label: "Sales return",
    actions: [...draft("sales-return"), "credit-note.create", "payment-allocation.create", "stock.post"],
  },
  dispatch: { label: "Dispatch", actions: ["dispatch.create", "dispatch.cancel"] },
  payment: {
    label: "Payment",
    actions: [
      "customer-receipt.create",
      "supplier-payment.create",
      "customer-refund.create",
      "supplier-refund.create",
      "payment.reverse",
      "payment-allocation.create",
    ],
  },
  payment_allocation: { label: "Payment allocation", actions: ["payment-allocation.release"] },
  opening_balance: {
    label: "Opening balance",
    actions: ["opening-balance.create", "opening-balance.reverse", "payment-allocation.create"],
  },
  payment_method: {
    label: "Payment method",
    actions: [...masterData("payment-method"), "financial-account.set-default"],
  },
  financial_account: { label: "Financial account", actions: masterData("financial-account") },
  account_transfer: { label: "Account transfer", actions: ["account-transfer.create", "account-transfer.reverse"] },
  account_adjustment: {
    label: "Account adjustment",
    actions: ["account-adjustment.create", "account-adjustment.reverse"],
  },
  expense: { label: "Expense", actions: ["expense.create", "expense.reverse"] },
  expense_category: { label: "Expense category", actions: masterData("expense-category") },
};

/** By the first part of the action: what it is called, and the module that records it. */
const SUBJECTS: Readonly<Record<string, readonly [name: string, module: string]>> = {
  business: ["Business", "Business"],
  member: ["Member", "Members"],
  category: ["Category", "Catalog"],
  brand: ["Brand", "Catalog"],
  unit: ["Unit", "Catalog"],
  product: ["Product", "Catalog"],
  supplier: ["Creditor", "Creditors"],
  customer: ["Debtor", "Debtors"],
  batch: ["Batch", "Inventory"],
  "stock-adjustment": ["Stock adjustment", "Inventory"],
  stock: ["Stock", "Inventory"],
  purchase: ["Purchase bill", "Purchases"],
  "purchase-return": ["Purchase return", "Purchases"],
  sale: ["Sales bill", "Sales"],
  "sales-return": ["Sales return", "Sales"],
  "credit-note": ["Credit note", "Sales"],
  dispatch: ["Dispatch", "Sales"],
  "customer-receipt": ["Debtor receipt", "Payments"],
  "supplier-payment": ["Creditor payment", "Payments"],
  "customer-refund": ["Debtor refund", "Payments"],
  "supplier-refund": ["Creditor refund", "Payments"],
  payment: ["Payment", "Payments"],
  "payment-allocation": ["Payment allocation", "Payments"],
  "opening-balance": ["Opening balance", "Accounting"],
  "payment-method": ["Payment method", "Settings"],
  "financial-account": ["Financial account", "Cash & bank"],
  "account-transfer": ["Account transfer", "Cash & bank"],
  "account-adjustment": ["Account adjustment", "Cash & bank"],
  expense: ["Expense", "Expenses"],
  "expense-category": ["Expense category", "Expenses"],
};

const VERBS: Readonly<Record<string, string>> = {
  create: "created",
  update: "updated",
  "update-settings": "settings changed",
  "update-bank-details": "bank details changed",
  "update-qr-image": "payment QR code changed",
  "remove-qr-image": "payment QR code removed",
  "update-prices": "prices changed",
  add: "added",
  "change-role": "role changed",
  activate: "activated",
  deactivate: "deactivated",
  reactivate: "reactivated",
  "delete-draft": "draft deleted",
  confirm: "confirmed",
  amend: "corrected",
  "authorize-discount": "discount authorized",
  cancel: "cancelled",
  post: "moved",
  reverse: "reversed",
  release: "released",
  "set-default": "set as default",
};

/** A code such as "constructor" must not find what every object inherits. */
const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

export function actionLabel(action: string): string {
  const [subject = "", verb = ""] = action.split(".");
  const name = own(SUBJECTS, subject)?.[0];
  const done = own(VERBS, verb);
  return name && done ? `${name} ${done}` : action;
}

export const moduleOf = (action: string): string | undefined => own(SUBJECTS, action.split(".")[0] ?? "")?.[1];

/** The actions of a record type. None for a type that is not known. */
export const actionsOf = (entityType: string): readonly string[] => own(RECORD_TYPES, entityType)?.actions ?? [];

export const recordTypeLabel = (entityType: string): string => own(RECORD_TYPES, entityType)?.label ?? entityType;

const byLabel = (first: Option, second: Option) => first.label.localeCompare(second.label);

export const RECORD_TYPE_OPTIONS: readonly Option[] = Object.entries(RECORD_TYPES)
  .map(([value, { label }]) => ({ value, label }))
  .sort(byLabel);

/** Every action, or only those of one record type. */
export function actionOptions(entityType?: string): Option[] {
  const actions = new Set(
    entityType === undefined ? Object.values(RECORD_TYPES).flatMap((type) => type.actions) : actionsOf(entityType),
  );
  return [...actions].map((value) => ({ value, label: actionLabel(value), detail: value })).sort(byLabel);
}
