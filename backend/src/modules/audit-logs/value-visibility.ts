import type { Prisma } from "../../generated/prisma/client.ts";

/**
 * Records whose values never hold a cost or an amount of a supplier, by entity type and action. Users without
 * `inventory:view-cost` see the values of these only (AL-06).
 *
 * Both have to match, because one alone does not say enough: `stock.post` puts the unit cost of every movement into
 * records of sales, and `payment-allocation.create` can belong to a customer or a supplier. What is not listed is
 * withheld, also an action added later. Before adding one, check everything that its module passes to `AuditService`.
 *
 * Left out on purpose, because they hold or can hold costs:
 * - `product`: the purchase price.
 * - `purchase`, `purchase_return`, `stock_adjustment`, and `stock.post` on any entity type.
 * - `payment`, `payment_allocation`, `opening_balance`: of a customer or a supplier. `payment.reverse` does not say which.
 * - `financial_account`, `account_transfer`, `account_adjustment`: need `inventory:view-cost` everywhere (CB-25).
 *
 * Some actions of these types hold no cost, such as `product.activate` and `customer-receipt.create`. They are
 * withheld as well, because the whole entity type is.
 */
const COST_FREE: ReadonlyMap<string, readonly string[]> = new Map([
  [
    "business",
    [
      ...["business.update", "business.update-settings", "business.deactivate", "business.reactivate"],
      // With only the last digits of the account number.
      ...["business.update-bank-details", "business.update-qr-image", "business.remove-qr-image"],
    ],
  ],
  ["business_membership", ["member.add", "member.change-role", "member.activate", "member.deactivate"]],
  ["product_category", masterData("category")],
  ["brand", masterData("brand")],
  ["unit", masterData("unit")],
  ["supplier", masterData("supplier")],
  ["customer", masterData("customer")],
  ["product_batch", ["batch.create", "batch.update"]],
  [
    "sale",
    ["sale.create", "sale.update", "sale.delete-draft", "sale.confirm", "sale.authorize-discount", "sale.cancel"],
  ],
  [
    "sales_return",
    [
      ...["sales-return.create", "sales-return.update", "sales-return.delete-draft", "sales-return.confirm"],
      // The credit of a sales return always belongs to a customer.
      ...["credit-note.create", "payment-allocation.create"],
    ],
  ],
  ["dispatch", ["dispatch.create", "dispatch.cancel"]],
  ["payment_method", [...masterData("payment-method"), "financial-account.set-default"]],
  ["expense_category", masterData("expense-category")],
  ["expense", ["expense.create", "expense.reverse"]],
]);

function masterData(subject: string): string[] {
  return ["create", "update", "activate", "deactivate"].map((verb) => `${subject}.${verb}`);
}

/** Second line of defence, for a field that somebody adds to a listed action. */
const COST_FIELD = /cost|purchaseprice|margin|profit|stockvalue/;
/** The audit log must never hold these. If one gets in, nobody receives it. `accountNumberLast4` is allowed (AD-68). */
const SECRET_FIELD = /password|passcode|secret|token|credential|apikey|privatekey|cardnumber|accountnumber$/;

/** The names of all fields, however deep, as lower-case letters. Not those in JSON that is stored as text. */
function fieldsOf(value: Prisma.JsonValue | undefined): string[] {
  if (Array.isArray(value)) return value.flatMap(fieldsOf);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([name, nested]) => [
    name.replace(/[^a-z0-9]/gi, "").toLowerCase(),
    ...fieldsOf(nested),
  ]);
}

/** Whether a user may see the values of a record. If not, all of them are withheld, because a part could still tell. */
export function mayShowValues(
  record: { action: string; entityType: string; before: Prisma.JsonValue; after: Prisma.JsonValue },
  mayViewCost: boolean,
): boolean {
  const fields = [...fieldsOf(record.before), ...fieldsOf(record.after)];
  if (fields.some((field) => SECRET_FIELD.test(field))) return false;
  if (mayViewCost) return true;
  const isCostFree = COST_FREE.get(record.entityType)?.includes(record.action) ?? false;
  return isCostFree && !fields.some((field) => COST_FIELD.test(field));
}
