import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok, page, permissionsOf } from "./support/api";
import { customer } from "./support/records";
import { openAs } from "./support/render-app";

const entry = (id: string, type: string, document: string, values: object) => ({
  id,
  date: "2026-12-20",
  type,
  description: null,
  document: { type: document, id: `${id}-document` },
  debit: "0",
  credit: "0",
  balance: "0",
  ...values,
});
const statement = {
  party: { id: "customer-1", code: "CUS-0001", name: "Example Hospital" },
  openingBalance: "0",
  totalDebit: "2890",
  totalCredit: "1578",
  closingBalance: "1312",
  entries: [
    entry("sale", "SALE", "SALE", { description: "INV/26-27/00001", debit: "2890", balance: "2890" }),
    entry("return", "SALES_RETURN", "SALES_RETURN", { description: "CRN/26-27/00001", credit: "578", balance: "2312" }),
    entry("receipt", "RECEIPT", "PAYMENT", { description: "RCT/26-27/00001", credit: "1000", balance: "1312" }),
  ],
};
const routes = {
  "GET /customers": () => page([customer]),
  "GET /customers/:id": () => ok(customer),
  "GET /outstanding/customers/:id": () => ok({ balance: "1312", dueAmount: "1312", creditAmount: "0" }),
  "GET /customer-ledgers/:id": () => ok(statement, { meta: { page: 1, pageSize: 25, total: 3 } }),
};

describe("customer ledger", () => {
  it("asks for a customer before anything is read", async () => {
    const { api } = await openAs(undefined, "/customer-ledger", routes);
    expect(await screen.findByText("No customer chosen")).toBeInTheDocument();
    expect(api.to("GET /customer-ledgers/customer-1")).toHaveLength(0);
  });

  it("shows the balances of the API and links the invoice and the credit note", async () => {
    const { api } = await openAs(undefined, "/customer-ledger?customerId=customer-1", routes);
    const invoice = await screen.findByRole("row", { name: /INV\/26-27\/00001/ });
    expect(within(invoice).getByRole("link")).toHaveAttribute("href", "/sales-bills/sale-document");
    expect(screen.getByRole("link", { name: "CRN/26-27/00001" })).toHaveAttribute(
      "href",
      "/sales-returns/return-document",
    );
    expect(screen.getByRole("row", { name: /RCT/ })).toHaveTextContent("₹1,312.00");
    expect(screen.getByRole("link", { name: "RCT/26-27/00001" })).toHaveAttribute("href", "/payments/receipt-document");
    expect(screen.getByText("Closing balance").parentElement).toHaveTextContent("₹1,312.00");
    expect(api.to("GET /customer-ledgers/customer-1")[0]?.query).toEqual({ page: "1", pageSize: "25" });
  });

  it("does not link a receipt for a user who may not open it", async () => {
    await openAs(["customer-ledgers:view"], "/customer-ledger?customerId=customer-1", routes);
    expect(await screen.findByRole("row", { name: /RCT/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /RCT/ })).not.toBeInTheDocument();
  });

  it("filters by date on the server", async () => {
    const { user, api } = await openAs(undefined, "/customer-ledger?customerId=customer-1", routes);
    await screen.findByRole("row", { name: /INV/ });
    await user.type(screen.getByLabelText("From"), "2026-12-01");
    await waitFor(() =>
      expect(api.to("GET /customer-ledgers/customer-1").at(-1)?.query).toMatchObject({ dateFrom: "2026-12-01" }),
    );
  });

  it("shows an error and no balance that was not read", async () => {
    await openAs(undefined, "/customer-ledger?customerId=customer-1", {
      ...routes,
      "GET /customer-ledgers/:id": () => fail(500, "INTERNAL_ERROR", "Something broke"),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Something broke");
    expect(screen.queryByText("Closing balance")).not.toBeInTheDocument();
  });

  it("is refused without the permission, and reachable for staff", async () => {
    await openAs(["customers:view"], "/customer-ledger", routes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(permissionsOf("STAFF")).toContain("customer-ledgers:view");
  });
});
