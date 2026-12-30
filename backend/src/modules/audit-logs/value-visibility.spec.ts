import { describe, expect, it } from "@jest/globals";
import type { Prisma } from "../../generated/prisma/client.ts";
import { mayShowValues } from "./value-visibility.ts";

const masterData = (subject: string) =>
  ["create", "update", "activate", "deactivate"].map((verb) => `${subject}.${verb}`);
const draft = (subject: string) => ["create", "update", "delete-draft", "confirm"].map((verb) => `${subject}.${verb}`);

// Every event that the application writes, written out from the modules instead of taken from the rule.
const COST_FREE: [string, string[]][] = [
  [
    "business",
    [
      ...["business.update", "business.update-settings", "business.deactivate", "business.reactivate"],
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
  ["sale", [...draft("sale"), "sale.authorize-discount", "sale.cancel"]],
  ["sales_return", [...draft("sales-return"), "credit-note.create", "payment-allocation.create"]],
  ["dispatch", ["dispatch.create", "dispatch.cancel"]],
  ["payment_method", [...masterData("payment-method"), "financial-account.set-default"]],
  ["expense", ["expense.create", "expense.reverse"]],
  ["expense_category", masterData("expense-category")],
];
const MAY_HOLD_COSTS: [string, string[]][] = [
  ["product", [...masterData("product"), "product.update-prices"]],
  ["sale", ["stock.post"]],
  ["sales_return", ["stock.post"]],
  ["purchase", [...draft("purchase"), "purchase.amend", "stock.post"]],
  ["purchase_return", [...draft("purchase-return"), "stock.post", "payment-allocation.create"]],
  ["stock_adjustment", [...draft("stock-adjustment"), "stock.post"]],
  [
    "payment",
    [
      ...["customer-receipt.create", "supplier-payment.create", "customer-refund.create", "supplier-refund.create"],
      ...["payment.reverse", "payment-allocation.create"],
    ],
  ],
  ["payment_allocation", ["payment-allocation.release"]],
  ["opening_balance", ["opening-balance.create", "opening-balance.reverse", "payment-allocation.create"]],
  ["financial_account", masterData("financial-account")],
  ["account_transfer", ["account-transfer.create", "account-transfer.reverse"]],
  ["account_adjustment", ["account-adjustment.create", "account-adjustment.reverse"]],
];
const events = (list: [string, string[]][]) =>
  list.flatMap(([entityType, actions]) => actions.map((action) => [entityType, action] as const));

const record = (
  entityType: string,
  action: string,
  after: Prisma.JsonValue = { status: "ACTIVE" },
  before: Prisma.JsonValue = null,
) => ({ entityType, action, before, after });

describe("mayShowValues", () => {
  it("knows all 93 actions on 24 entity types", () => {
    const all = [...events(COST_FREE), ...events(MAY_HOLD_COSTS)];
    expect(new Set(all.map(([, action]) => action)).size).toBe(93);
    expect(new Set(all.map(([entityType]) => entityType)).size).toBe(24);
  });

  it.each(events(COST_FREE))("shows %s %s to everybody", (entityType, action) => {
    expect(mayShowValues(record(entityType, action), false)).toBe(true);
    expect(mayShowValues(record(entityType, action), true)).toBe(true);
  });

  it.each(events(MAY_HOLD_COSTS))("shows %s %s only with the permission to see costs", (entityType, action) => {
    expect(mayShowValues(record(entityType, action), false)).toBe(false);
    expect(mayShowValues(record(entityType, action), true)).toBe(true);
  });

  it.each([
    ["an unknown entity type", "salary", "salary.create"],
    ["an unknown action on a known entity type", "sale", "sale.recalculate"],
    ["a known action on another entity type", "purchase", "sale.create"],
    ["a name that every object has", "constructor", "constructor.name"],
    ["nothing at all", "", ""],
  ])("withholds %s", (_what, entityType, action) => {
    expect(mayShowValues(record(entityType, action), false)).toBe(false);
    expect(mayShowValues(record(entityType, action), true)).toBe(true);
  });

  it.each<[string, Prisma.JsonObject]>([
    ["at the top", { unitCost: "80" }],
    ["in a list", { items: [{ quantity: "1" }, { quantity: "2", unitCost: "80" }] }],
    ["deep inside", { a: { b: [[{ c: { average_cost: null } }]] } }],
    ["under another name", { product: { purchasePrice: "80" } }],
    ["as a margin", { summary: { grossMargin: "20" } }],
    ["as a profit", { summary: { netProfit: "20" } }],
    ["as the value of the stock", { stock_value: "800" }],
  ])("withholds a listed action that has a cost %s, before or after", (_where, values) => {
    expect(mayShowValues(record("sale", "sale.update", values), false)).toBe(false);
    expect(mayShowValues(record("sale", "sale.update", null, values), false)).toBe(false);
    expect(mayShowValues(record("sale", "sale.update", values), true)).toBe(true);
  });

  it("looks at the names of fields, not at what users typed", () => {
    expect(mayShowValues(record("expense_category", "expense-category.create", { name: "Other costs" }), false)).toBe(
      true,
    );
  });

  it.each([
    "password",
    "passwordHash",
    "passcode",
    "accessToken",
    "refresh_token",
    "clientSecret",
    "credentials",
    "apiKey",
    "private_key",
    "cardNumber",
    "accountNumber",
    "bank_account_number",
  ])("shows nobody a record with the field %s, before or after", (field) => {
    const values = { details: [{ [field]: "x" }] };
    for (const mayViewCost of [true, false]) {
      expect(mayShowValues(record("supplier", "supplier.update", values), mayViewCost)).toBe(false);
      expect(mayShowValues(record("supplier", "supplier.update", null, values), mayViewCost)).toBe(false);
    }
  });

  it("allows the last four digits of a bank account", () => {
    const values = { name: "Bank", accountNumberLast4: "1234" };
    expect(mayShowValues(record("financial_account", "financial-account.create", values), true)).toBe(true);
  });
});
