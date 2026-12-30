import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok, page, permissionsOf } from "./support/api";
import { customer, supplier } from "./support/records";
import { choose } from "./support/cash-bank";
import { openAs } from "./support/render-app";

const hospital = { id: "customer-1", code: "CUS-0001", name: "Example Hospital", status: "ACTIVE" };
const entry = (id: string, type: string, document: string, number: string | null, values: object = {}) => ({
  id,
  date: "2026-12-20",
  type,
  description: null,
  party: hospital,
  document: { type: document, id: `${id}-document`, number },
  createdAt: "2026-12-20T10:00:00.000Z",
  debit: "0",
  credit: "0",
  balance: "0",
  ...values,
});
const entries = [
  entry("opening", "OPENING_BALANCE", "OPENING_BALANCE", null, { debit: "500", balance: "500" }),
  entry("sale", "SALE", "SALE", "INV/26-27/00001", { debit: "2890", balance: "3390" }),
  entry("return", "SALES_RETURN", "SALES_RETURN", "CRN/26-27/00001", { credit: "578", balance: "2812" }),
  entry("receipt", "RECEIPT", "PAYMENT", "RCT/26-27/00001", { credit: "1000", balance: "1812" }),
];
const statement = {
  party: hospital,
  openingBalance: "0",
  totalDebit: "3390",
  totalCredit: "1578",
  closingBalance: "1812",
  entries: [],
};
const routes = {
  "GET /customers": () => page([customer]),
  "GET /customers/:id": () => ok(customer),
  "GET /outstanding/customers/:id": () => ok({ balance: "1812", dueAmount: "1812", creditAmount: "0" }),
  "GET /customer-ledgers": () => page(entries),
  "GET /customer-ledgers/:id": () => ok(statement, { meta: { page: 1, pageSize: 1, total: 4 } }),
};
const ONE = "/customer-ledger?customerId=customer-1";

describe("debtor ledger", () => {
  it("lists the entries of all debtors, the latest first, without sums of one", async () => {
    const { api } = await openAs(undefined, "/customer-ledger", routes);
    expect(await screen.findByRole("heading", { name: "Debtor ledger" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Ledger entries" });
    const names = within(table)
      .getAllByRole("columnheader")
      .map(({ textContent }) => textContent);
    expect(names).toEqual(
      expect.arrayContaining(["Debtor name", "Date", "Voucher number", "Type", "Debit", "Credit", "Running balance"]),
    );
    expect(await screen.findAllByRole("link", { name: "Example Hospital" })).toHaveLength(4);
    expect(api.to("GET /customer-ledgers")[0]?.query).toEqual({ page: "1", pageSize: "25", sortOrder: "desc" });
    expect(screen.queryByText("Closing balance")).not.toBeInTheDocument();
  });

  it("shows the balances of the API, and opens the document of each entry", async () => {
    const { api } = await openAs(undefined, ONE, routes);
    const sale = await screen.findByRole("row", { name: /INV\/26-27\/00001/ });
    expect(sale).toHaveTextContent("₹2,890.00");
    expect(sale).toHaveTextContent("₹3,390.00");
    const links = {
      "INV/26-27/00001": "/sales-bills/sale-document",
      "CRN/26-27/00001": "/sales-returns/return-document",
    };
    for (const [number, path] of Object.entries({ ...links, "RCT/26-27/00001": "/payments/receipt-document" })) {
      expect(screen.getByRole("link", { name: `View details of ${number}` })).toHaveAttribute("href", path);
    }
    const opening = screen.getByRole("link", { name: "View details of Opening balance" });
    expect(opening).toHaveAttribute("href", "/opening-balances/opening-document");
    expect((await screen.findByText("Closing balance")).parentElement).toHaveTextContent("₹1,812.00");
    expect(api.to("GET /customer-ledgers")[0]?.query).toMatchObject({ partyId: "customer-1", sortOrder: "asc" });
  });

  it("does not lead to documents that the user may not open", async () => {
    await openAs(["customer-ledgers:view", "sales:view"], ONE, routes);
    expect(await screen.findByRole("row", { name: /RCT/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View details of INV/26-27/00001" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /RCT|CRN/ })).not.toBeInTheDocument();
  });

  it("filters by type, date and number on the server, and keeps that in the URL", async () => {
    const { user, api, location } = await openAs(undefined, ONE, routes);
    await screen.findByRole("row", { name: /INV/ });
    const last = () => api.to("GET /customer-ledgers").at(-1)?.query;
    await choose(user, "Transaction type", "Receipt");
    await waitFor(() => expect(last()).toMatchObject({ type: "RECEIPT", partyId: "customer-1" }));
    await user.type(screen.getByLabelText("From"), "2026-12-01");
    await waitFor(() => expect(last()).toMatchObject({ dateFrom: "2026-12-01" }));
    await user.type(screen.getByRole("searchbox"), "RCT");
    await waitFor(() => expect(last()).toMatchObject({ search: "RCT", type: "RECEIPT" }));
    expect(location()).toContain("type=RECEIPT");
    // The sums are those of the dates, whatever else is filtered.
    expect(api.to("GET /customer-ledgers/customer-1").at(-1)?.query).toEqual({
      ...{ dateFrom: "2026-12-01", page: "1", pageSize: "1" },
    });
  });

  it("shows an error and no balance that was not read", async () => {
    const broken = () => fail(500, "INTERNAL_ERROR", "Something broke");
    await openAs(undefined, ONE, { ...routes, "GET /customer-ledgers/:id": broken, "GET /customer-ledgers": broken });
    expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent("Something broke");
    expect(screen.queryByText("Closing balance")).not.toBeInTheDocument();
  });

  it("is refused without the permission, and reachable for staff", async () => {
    await openAs(["customers:view"], "/customer-ledger", routes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(permissionsOf("STAFF")).toContain("customer-ledgers:view");
  });
});

describe("creditor ledger", () => {
  const distributor = { id: "supplier-1", code: "SUP-0001", name: "Sample Distributors", status: "ACTIVE" };
  const amounts = (values: object) =>
    entry("bill", "PURCHASE", "PURCHASE", "PUR/26-27/00001", { party: distributor, ...values });
  const supplierRoutes = (row: object) => ({
    "GET /suppliers": () => page([supplier]),
    "GET /supplier-ledgers": () => page([row]),
  });

  it("names the creditor and opens the purchase bill", async () => {
    const row = amounts({ credit: "840", balance: "840" });
    await openAs(undefined, "/supplier-ledger", supplierRoutes(row));
    const bill = await screen.findByRole("row", { name: /Sample Distributors/ });
    expect(bill).toHaveTextContent("₹840.00");
    expect(within(bill).getByRole("link", { name: /View details/ })).toHaveAttribute(
      "href",
      "/purchase-bills/bill-document",
    );
    expect(screen.getByRole("columnheader", { name: "Creditor name" })).toBeInTheDocument();
  });

  it("shows staff the entries without any amount", async () => {
    const row = amounts({ debit: undefined, credit: undefined, balance: undefined });
    await openAs(permissionsOf("STAFF"), "/supplier-ledger", supplierRoutes(row));
    expect(await screen.findByRole("row", { name: /PUR\/26-27/ })).not.toHaveTextContent("₹");
    expect(screen.getByText("Your role does not show amounts of creditors.")).toBeInTheDocument();
  });
});
