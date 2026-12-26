import { moneyRoutes } from "./accounting";
import { type Call, ok, page } from "./api";
import type { openAs } from "./render-app";
import { screen } from "@testing-library/react";

type User = Awaited<ReturnType<typeof openAs>>["user"];

export async function choose(user: User, label: string | RegExp, option: string) {
  await user.click(await screen.findByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
}

export const keyOf = (call: Call | undefined) => call?.headers.get("Idempotency-Key");

const saved = {
  notes: null,
  status: "ACTIVE",
  createdAt: "2026-12-01T10:00:00.000Z",
  createdById: "user-1",
  updatedAt: "2026-12-02T10:00:00.000Z",
  updatedById: null,
};

export const till = {
  ...saved,
  id: "till",
  name: "Shop cash",
  kind: "CASH",
  bankName: null,
  accountNumberLast4: null,
  defaultFor: [{ id: "cash", name: "Cash" }],
  balance: "1500.50",
  openingBalance: { id: "adjustment-1", date: "2026-12-01", direction: "IN", amount: "1000" },
};
export const bank = {
  ...saved,
  id: "bank",
  name: "Current account",
  kind: "BANK",
  bankName: "Example Bank",
  accountNumberLast4: "4321",
  defaultFor: [
    { id: "upi", name: "UPI" },
    { id: "cheque", name: "Cheque" },
  ],
  balance: "-250",
  openingBalance: null as object | null,
};

const posting = {
  notes: null,
  status: "POSTED",
  reversedAt: null,
  reversedById: null,
  reversalReason: null,
  createdAt: "2026-12-20T10:00:00.000Z",
  createdById: "user-1",
};
const named = ({ id, name, kind }: { id: string; name: string; kind: string }) => ({ id, name, kind });

export const transfer = (values: object = {}) => ({
  ...posting,
  id: "transfer-1",
  transferNumber: "TRF/26-27/00001",
  transferDate: "2026-12-20",
  fromAccount: named(till),
  toAccount: named(bank),
  amount: "500",
  referenceNumber: null,
  ...values,
});

export const adjustment = (values: object = {}) => ({
  ...posting,
  id: "adjustment-2",
  adjustmentNumber: "CBA/26-27/00002",
  adjustmentType: "COUNT_DIFFERENCE",
  adjustmentDate: "2026-12-20",
  financialAccount: named(till),
  direction: "OUT",
  amount: "20",
  notes: "Counted in the evening",
  ...values,
});

export const expense = (values: object = {}) => ({
  ...posting,
  id: "expense-1",
  expenseNumber: "EXP/26-27/00001",
  expenseDate: "2026-12-20",
  billDate: null,
  category: { id: "rent", name: "Rent" },
  amount: "1180",
  paymentMethod: { id: "upi", name: "UPI", kind: "UPI" },
  financialAccount: named(bank),
  payeeName: "Example Landlord",
  payeeGstin: null,
  billNumber: null,
  taxableAmount: null,
  cgstAmount: null,
  sgstAmount: null,
  igstAmount: null,
  roundOff: null,
  referenceNumber: "UTR9",
  chequeDate: null,
  description: "December",
  ...values,
});

export const expenseCategory = (values: object = {}) => ({
  id: "rent",
  name: "Rent",
  status: "ACTIVE",
  createdAt: "2026-12-01T10:00:00.000Z",
  createdById: null,
  updatedAt: "2026-12-02T10:00:00.000Z",
  updatedById: null,
  ...values,
});

export const entry = (values: object = {}) => ({
  id: "entry-1",
  date: "2026-12-20",
  type: "CUSTOMER_RECEIPT",
  moneyIn: "500",
  moneyOut: "0",
  counted: true,
  balance: "1500.50",
  documentNumber: "RCT/26-27/00001",
  referenceNumber: null,
  document: { type: "PAYMENT", id: "receipt-1" },
  createdAt: "2026-12-20T10:00:00.000Z",
  ...values,
});

/** As the API sends it: the balances and totals are those of all pages. */
export const statement = (entries: object[], total = entries.length, values: object = {}) =>
  ok(
    {
      account: named(till),
      openingBalance: "1000",
      totalMoneyIn: "700.50",
      totalMoneyOut: "200",
      closingBalance: "1500.50",
      entries,
      ...values,
    },
    { meta: { page: 1, pageSize: 25, total } },
  );

/** What the screens of cash, bank and expenses read. */
export const cashBankRoutes = {
  ...moneyRoutes,
  "GET /financial-accounts": ({ query }: Call) =>
    ok([till, bank].filter(({ kind, status }) => (query.kind ?? kind) === kind && (query.status ?? status) === status)),
  "GET /financial-accounts/till": () => ok(till),
  "GET /financial-accounts/bank": () => ok(bank),
  "GET /financial-accounts/:id/statement": () => statement([entry()]),
  "GET /account-transfers": () => page([transfer()]),
  "GET /account-transfers/:id": () => ok(transfer()),
  "GET /account-adjustments": () => page([adjustment()]),
  "GET /account-adjustments/:id": () => ok(adjustment()),
  "GET /expense-categories": () =>
    ok([
      expenseCategory({ id: "power", name: "Electricity" }),
      expenseCategory({ id: "old", name: "Old costs", status: "INACTIVE" }),
      expenseCategory(),
    ]),
  "GET /expenses": () => ok([expense()], { meta: { page: 1, pageSize: 25, total: 1, amount: "1180" } }),
  "GET /expenses/:id": () => ok(expense()),
  "GET /payments": () => page([]),
};
