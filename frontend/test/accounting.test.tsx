import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  allocation,
  credit,
  customerParty,
  invoice,
  moneyRoutes,
  outstanding,
  payment,
  supplierParty,
} from "./support/accounting";
import { fail, ok, page, permissionsOf } from "./support/api";
import { openAs } from "./support/render-app";

type User = Awaited<ReturnType<typeof openAs>>["user"];

async function choose(user: User, label: string | RegExp, option: string | RegExp) {
  await user.click(await screen.findByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
}

const supplierPayment = (values: object = {}) =>
  payment({
    id: "payment-1",
    paymentNumber: "PAY/26-27/00001",
    paymentType: "SUPPLIER_PAYMENT",
    party: supplierParty,
    ...values,
  });
const bill = invoice({ type: "PURCHASE", id: "bill-1", number: "PUR/26-27/00001" });
const supplierRoutes = {
  ...moneyRoutes,
  "GET /outstanding/suppliers/:id": () => outstanding({ documents: [bill] }),
  "POST /supplier-payments": () => ok(supplierPayment()),
  "GET /payments": () => page([supplierPayment()]),
};

describe("creditor payments", () => {
  it("records a payment against a purchase bill", async () => {
    const { user, api } = await openAs(undefined, "/supplier-payments/new?supplierId=supplier-1", supplierRoutes);
    await user.type(await screen.findByLabelText(/^Amount/), "800");
    await choose(user, "Payment method", "Cash");
    await user.type(await screen.findByLabelText("Allocate to Purchase bill PUR/26-27/00001"), "800");
    await user.click(screen.getByRole("button", { name: "Review payment" }));
    await user.click(await screen.findByRole("button", { name: "Record payment" }));
    expect(await screen.findByText("PAY/26-27/00001 is recorded")).toBeInTheDocument();
    expect(api.to("POST /supplier-payments")[0]?.body).toMatchObject({
      supplierId: "supplier-1",
      financialAccountId: "till",
      allocations: [{ type: "PURCHASE", id: "bill-1", amount: "800" }],
    });
  });

  it("asks before the cash account goes below zero", async () => {
    const { user, api } = await openAs(undefined, "/supplier-payments/new?supplierId=supplier-1", {
      ...supplierRoutes,
      "POST /supplier-payments": ({ body }) =>
        (body as { confirmNegativeBalance?: boolean }).confirmNegativeBalance
          ? ok(supplierPayment())
          : fail(409, "NEGATIVE_CASH_BALANCE", "Below zero"),
    });
    await user.type(await screen.findByLabelText(/^Amount/), "800");
    await choose(user, "Payment method", "Cash");
    await user.click(screen.getByRole("button", { name: "Review payment" }));
    await user.click(await screen.findByRole("button", { name: "Record payment" }));
    await user.click(await screen.findByRole("button", { name: "Record it anyway" }));
    await screen.findByText("PAY/26-27/00001 is recorded");
    expect(api.to("POST /supplier-payments")[1]?.body).toMatchObject({ confirmNegativeBalance: true });
  });

  it("is closed to users who may not see what creditors are paid", async () => {
    const permissions = ["payments:view", "supplier-payments:create", "suppliers:view"];
    await openAs(permissions, "/supplier-payments/new", supplierRoutes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });

  it("lists payments without amounts for them", async () => {
    await openAs(["payments:view"], "/supplier-payments", {
      ...supplierRoutes,
      "GET /payments": () =>
        page([supplierPayment({ amount: undefined, allocatedAmount: undefined, unallocatedAmount: undefined })]),
    });
    const row = await screen.findByRole("row", { name: /Sample Distributors/ });
    expect(row).not.toHaveTextContent("₹");
  });
});

const refund = (values: object = {}) =>
  payment({
    id: "refund-1",
    paymentNumber: "CRF/26-27/00001",
    paymentType: "CUSTOMER_REFUND",
    amount: "200",
    allocatedAmount: "200",
    unallocatedAmount: "0",
    ...values,
  });
const creditNote = credit({
  type: "SALES_RETURN",
  id: "return-1",
  number: "CRN/26-27/00001",
  totalAmount: "578",
  availableAmount: "578",
});

const refundRoutes = (outstandingOnBill: string) => ({
  ...moneyRoutes,
  "GET /outstanding/customers/:id": () => outstanding({ credits: [creditNote, credit()] }),
  "GET /sales-returns/:id": () => ok({ saleId: "sale-1", appliedAmount: "0" }),
  "GET /sales/:id": () => ok({ id: "sale-1", invoiceNumber: "INV/26-27/00001", outstandingAmount: outstandingOnBill }),
  "POST /customer-refunds": () => ok(refund()),
});

const NEW_REFUND = "/customer-refunds/new?customerId=customer-1";

describe("refunds", () => {
  it("does not pay out a credit note while its invoice is unpaid", async () => {
    await openAs(undefined, NEW_REFUND, refundRoutes("100"));
    expect(await screen.findByText(/₹100.00 is still outstanding on its bill/)).toBeInTheDocument();
    expect(screen.getByLabelText("Refund from CRN/26-27/00001")).toBeDisabled();
    expect(screen.getByLabelText("Refund from RCT/26-27/00009")).toBeEnabled();
  });

  it("adds up what is refunded, and refuses more than is left", async () => {
    const { user, api } = await openAs(undefined, NEW_REFUND, refundRoutes("0"));
    const note = await screen.findByLabelText("Refund from CRN/26-27/00001");
    await waitFor(() => expect(note).toBeEnabled());
    await choose(user, "Payment method", "Cash");
    await user.type(note, "578.01");
    expect(screen.getByText("Only ₹578.00 is left")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review refund" }));
    expect(await screen.findByText("Correct the amounts to refund")).toBeInTheDocument();
    expect(api.to("POST /customer-refunds")).toHaveLength(0);

    await user.clear(note);
    await user.type(note, "0.10");
    await user.type(screen.getByLabelText("Refund from RCT/26-27/00009"), "0.20");
    expect(screen.getByText("Refund amount").parentElement).toHaveTextContent("₹0.30");
    await user.click(screen.getByRole("button", { name: "Review refund" }));
    await user.click(await screen.findByRole("button", { name: "Record refund" }));
    await screen.findByText("CRF/26-27/00001 is recorded");
    expect(api.to("POST /customer-refunds")[0]?.body).toMatchObject({
      customerId: "customer-1",
      credits: [
        { type: "SALES_RETURN", id: "return-1", amount: "0.10" },
        { type: "PAYMENT", id: "receipt-9", amount: "0.20" },
      ],
    });
    expect(api.to("POST /customer-refunds")[0]?.body).not.toHaveProperty("amount");
  });

  it("reverses only after an explicit answer that the money came back", async () => {
    const { user, api } = await openAs(undefined, "/payments/refund-1", {
      ...moneyRoutes,
      "GET /payments/:id": () => ok(refund()),
      "POST /payments/:id/reverse": () => ok(refund({ status: "REVERSED" })),
    });
    await user.click(await screen.findByRole("button", { name: "Reverse" }));
    const dialog = screen.getByRole("dialog");
    for (const radio of within(dialog).getAllByRole("radio")) expect(radio).not.toBeChecked();
    await user.type(screen.getByLabelText(/^Reason/), "Mistake");
    await user.click(screen.getByRole("button", { name: "Reverse refund" }));
    expect(await screen.findByText("Answer this question")).toBeInTheDocument();

    await user.click(screen.getByLabelText("No, the debtor still has the money"));
    await user.click(screen.getByRole("button", { name: "Reverse refund" }));
    expect(screen.getByRole("alert")).toHaveTextContent("cannot be reversed");
    expect(api.to("POST /payments/refund-1/reverse")).toHaveLength(0);

    await user.click(screen.getByLabelText("Yes, it came back or was never paid out"));
    await user.click(screen.getByRole("button", { name: "Reverse refund" }));
    await waitFor(() =>
      expect(api.to("POST /payments/refund-1/reverse")[0]?.body).toEqual({
        reason: "Mistake",
        confirmMoneyReturned: true,
      }),
    );
  });

  it("asks whether money moves when the API needs to know", async () => {
    const { user, api } = await openAs(undefined, "/payments/receipt-1", {
      ...moneyRoutes,
      "GET /payments/:id": () => ok(payment()),
      "POST /payments/:id/reverse": ({ body }) =>
        "moneyMoved" in (body as object)
          ? ok(payment({ status: "REVERSED" }))
          : fail(409, "MONEY_MOVED_REQUIRED", "Say whether money moves"),
    });
    await user.click(await screen.findByRole("button", { name: "Reverse" }));
    await user.type(screen.getByLabelText(/^Reason/), "Old entry");
    await user.click(screen.getByRole("button", { name: "Reverse receipt" }));
    await user.click(await screen.findByLabelText("No, the money never moved"));
    await user.click(screen.getByRole("button", { name: "Reverse receipt" }));
    await waitFor(() =>
      expect(api.to("POST /payments/receipt-1/reverse")[1]?.body).toEqual({ reason: "Old entry", moneyMoved: false }),
    );
  });
});

describe("outstanding and advances", () => {
  const list = {
    ...moneyRoutes,
    "GET /outstanding/customers": () =>
      page([
        {
          id: "customer-1",
          code: "CUS-0001",
          name: "Example Hospital",
          status: "ACTIVE",
          balance: "2390",
          dueAmount: "2890",
          creditAmount: "500",
          oldestDueDate: "2026-12-01",
        },
      ]),
    "GET /outstanding/customers/:id": () => outstanding({ credits: [credit()] }),
  };

  it("lists who has something open, with the figures of the API", async () => {
    const { user } = await openAs(undefined, "/customer-outstanding", list);
    const row = await screen.findByRole("row", { name: /Example Hospital/ });
    expect(row).toHaveTextContent("₹2,890.00");
    expect(row).toHaveTextContent("₹2,390.00");
    await user.click(within(row).getByRole("link", { name: "Example Hospital" }));
    const documents = await screen.findByRole("table", { name: "Unpaid documents" });
    expect(await within(documents).findByRole("row", { name: /INV/ })).toHaveTextContent("25 days");
    expect(within(documents).getByRole("link")).toHaveAttribute("href", "/sales-bills/sale-1");
  });

  it("shows what was used and what is left of an advance", async () => {
    await openAs(undefined, "/customer-advances?customerId=customer-1", {
      ...list,
      "GET /outstanding/customers/:id": () => outstanding({ credits: [credit({ availableAmount: "125.50" })] }),
    });
    const row = await screen.findByRole("row", { name: /RCT\/26-27\/00009/ });
    expect(row).toHaveTextContent("₹374.50");
    expect(row).toHaveTextContent("₹125.50");
    expect(within(row).getByRole("button", { name: "Allocate Advance RCT/26-27/00009" })).toBeInTheDocument();
  });

  it("lets staff read without offering to allocate or refund", async () => {
    await openAs(permissionsOf("STAFF"), "/customer-outstanding?customerId=customer-1", list);
    await screen.findByRole("row", { name: /RCT\/26-27\/00009/ });
    expect(screen.queryByRole("button", { name: /^Allocate/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Refund a credit" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New receipt" })).toBeInTheDocument();
  });

  it("keeps the amounts of creditors from staff", async () => {
    const { api } = await openAs(permissionsOf("STAFF"), "/supplier-outstanding", supplierRoutes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.calls.filter(({ path }) => path.startsWith("/outstanding"))).toHaveLength(0);
  });
});

describe("creditor ledger", () => {
  const supplierRoutes = {
    ...moneyRoutes,
    "GET /outstanding/suppliers/:id": () => ok({ balance: "600", dueAmount: "600", creditAmount: "0" }),
  };
  const entry = {
    id: "entry-1",
    date: "2026-12-20",
    type: "PAYMENT",
    description: "Payment PAY/26-27/00001",
    party: supplierParty,
    document: { type: "PAYMENT", id: "payment-1", number: "PAY/26-27/00001" },
  };
  const sums = { openingBalance: "1000", totalDebit: "400", totalCredit: "0", closingBalance: "600" };
  const ledger = (values: object, amounts: object) => ({
    "GET /supplier-ledgers": () => page([{ ...entry, ...amounts }]),
    "GET /supplier-ledgers/:id": () => ok({ party: supplierParty, ...values, entries: [] }),
  });

  it("shows the running balance of the API and opens the payment", async () => {
    await openAs(undefined, "/supplier-ledger?supplierId=supplier-1", {
      ...supplierRoutes,
      ...ledger(sums, { debit: "400", credit: "0", balance: "600" }),
    });
    expect(await screen.findByRole("row", { name: /PAY/ })).toHaveTextContent("₹600.00");
    expect(screen.getByRole("link", { name: "View details of PAY/26-27/00001" })).toHaveAttribute(
      "href",
      "/payments/payment-1",
    );
    expect((await screen.findByText("Closing balance")).parentElement).toHaveTextContent("₹600.00");
  });

  it("shows the entries without amounts to staff", async () => {
    const { api } = await openAs(permissionsOf("STAFF"), "/supplier-ledger?supplierId=supplier-1", {
      ...supplierRoutes,
      ...ledger({}, {}),
    });
    expect(await screen.findByRole("row", { name: /PAY/ })).not.toHaveTextContent("₹");
    expect(screen.queryByText("Closing balance")).not.toBeInTheDocument();
    expect(screen.getByText("Your role does not show amounts of creditors.")).toBeInTheDocument();
    expect(api.to("GET /outstanding/suppliers/supplier-1")).toHaveLength(0);
  });
});

const opening = (values: object = {}) => ({
  id: "opening-1",
  party: customerParty,
  kind: "DUE",
  balanceDate: "2026-12-01",
  amount: "1500",
  allocatedAmount: "0",
  remainingAmount: "1500",
  notes: null,
  status: "POSTED",
  reversedAt: null,
  reversalReason: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  createdById: "user-1",
  ...values,
});

describe("opening balances", () => {
  const routes = {
    ...moneyRoutes,
    "GET /opening-balances/:id": () => ok(opening()),
    "POST /opening-balances": () => ok(opening()),
    "GET /payment-allocations": () => page([]),
  };

  it("posts after a warning, and says which party already has one", async () => {
    const { user, api } = await openAs(undefined, "/opening-balances/new", {
      ...routes,
      "POST /opening-balances": () =>
        fail(409, "OPENING_BALANCE_EXISTS", "There already is one", [
          { field: "partyId", message: "There already is one" },
        ]),
    });
    await choose(user, /^Debtor/, /Example Hospital/);
    await choose(user, "Meaning", "The debtor owes it");
    await user.type(screen.getByLabelText(/^Amount/), "1500");
    await user.click(screen.getByRole("button", { name: "Review opening balance" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("can never be edited");
    expect(api.to("POST /opening-balances")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Post opening balance" }));
    expect((await screen.findAllByText("There already is one")).length).toBeGreaterThan(0);
    expect(api.to("POST /opening-balances")[0]?.body).toMatchObject({
      partyKind: "customer",
      partyId: "customer-1",
      kind: "DUE",
      amount: "1500",
    });
  });

  it("can be reversed but never edited", async () => {
    await openAs(undefined, "/opening-balances/opening-1", routes);
    expect(await screen.findByRole("button", { name: "Reverse" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Edit|Delete/ })).not.toBeInTheDocument();
  });

  it("is not reversed while something is allocated to it", async () => {
    await openAs(undefined, "/opening-balances/opening-1", {
      ...routes,
      "GET /opening-balances/:id": () => ok(opening({ allocatedAmount: "100", remainingAmount: "1400" })),
      "GET /payment-allocations": () => page([allocation()]),
    });
    expect(await screen.findByRole("button", { name: "Reverse" })).toBeDisabled();
  });
});

describe("accounting overview", () => {
  const rows = [
    { dueAmount: "0.10", creditAmount: "0" },
    { dueAmount: "0.20", creditAmount: "0" },
  ];
  const routes = {
    ...moneyRoutes,
    "GET /outstanding/customers": () => page(rows.map((row, id) => ({ id, ...row }))),
    "GET /outstanding/suppliers": () => fail(500, "INTERNAL_ERROR", "Something broke"),
    "GET /payments": () => page([]),
  };

  it("adds up the whole list exactly, and shows no figure that could not be read", async () => {
    await openAs(undefined, "/accounting", routes);
    expect(await screen.findByText("₹0.30")).toBeInTheDocument();
    const payable = screen.getByRole("region", { name: "Creditor payables" });
    await waitFor(() => expect(payable).toHaveTextContent("Something broke"), { timeout: 5000 });
    expect(payable).not.toHaveTextContent("₹");
  });

  it("shows staff only what they may see", async () => {
    const { api } = await openAs(permissionsOf("STAFF"), "/accounting", routes);
    await screen.findByRole("region", { name: "Debtor receivables" });
    expect(screen.queryByRole("region", { name: "Creditor payables" })).not.toBeInTheDocument();
    expect(api.to("GET /outstanding/suppliers")).toHaveLength(0);
    expect(api.to("GET /payments")).toHaveLength(0);
  });
});
