import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type Call, fail, ok, page, permissionsOf } from "./support/api";
import { openAs } from "./support/render-app";

const sale = (id: number, grandTotal: string) => ({
  id: `sale-${id}`,
  invoiceNumber: `INV/${id}`,
  invoiceDate: "2026-12-26",
  customerName: "Example Hospital",
  grandTotal,
  status: "CONFIRMED",
});

const empty = () => page([]);
const routes = {
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata", currency: "INR", salesPricesIncludeTax: true }),
  "GET /products": () => page([{}], 1234),
  "GET /customers": () => page([{}], 5),
  "GET /suppliers": empty,
  "GET /sales": empty,
  "GET /purchase-bills": empty,
  "GET /payments": empty,
  "GET /inventory/stock-status": ({ query }: Call) => page([], query.availability === "LOW_STOCK" ? 2 : 7),
  "GET /inventory/low-stock": empty,
  "GET /inventory/batches": empty,
  "GET /inventory/expiry": empty,
  "GET /outstanding/customers": empty,
  "GET /outstanding/suppliers": empty,
};
const card = (name: string) => screen.findByRole("region", { name });

describe("dashboard", () => {
  it("adds up every page of today's confirmed sales exactly", async () => {
    const { api } = await openAs(undefined, "/", {
      ...routes,
      "GET /sales": ({ query }) => {
        if (query.pageSize !== "100") return page([sale(1, "0.1")], 150);
        const size = query.page === "1" ? 100 : 50;
        return page(
          Array.from({ length: size }, (_, index) => sale(index, "0.1")),
          150,
        );
      },
    });
    expect(await within(await card("Today's sales")).findByText("₹15.00")).toBeInTheDocument();
    expect(await card("Today's sales")).toHaveTextContent("150 confirmed invoices");
    const recent = within(await card("Recent activity"));
    expect(recent.getByRole("link", { name: "All sales" })).toHaveAttribute("href", "/sales-bills");
    expect(recent.getByRole("row", { name: /Example Hospital.*INV\/1.*₹0\.10.*Confirmed/ })).toBeInTheDocument();
    const { query } = api.to("GET /sales").find((call) => call.query.pageSize === "100") ?? {};
    expect(query).toMatchObject({ status: "CONFIRMED" });
    expect(query?.dateFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(query?.dateTo).toBe(query?.dateFrom);
  });

  it("shows the totals and outstanding amounts of the API", async () => {
    await openAs(undefined, "/", {
      ...routes,
      "GET /outstanding/customers": () =>
        page([
          { dueAmount: "100.10", creditAmount: "0" },
          { dueAmount: "0.20", creditAmount: "50" },
        ]),
    });
    expect(await within(await card("Total products")).findByText("1,234")).toBeInTheDocument();
    expect(await within(await card("Total stock items")).findByText("9")).toBeInTheDocument();
    const outstanding = await card("Customer outstanding");
    expect(await within(outstanding).findByText("₹100.30")).toBeInTheDocument();
    expect(outstanding).toHaveTextContent("₹50.00");
    expect(await screen.findByText("No sales yet.")).toBeInTheDocument();
  });

  it("shows what is still loading, and no figure for it", async () => {
    let answer: (response: Response) => void = () => undefined;
    await openAs(undefined, "/", {
      ...routes,
      "GET /customers": () => new Promise<Response>((resolve) => (answer = resolve)),
    });
    const customers = await card("Total customers");
    expect(within(customers).getByRole("status", { name: "Loading Total customers" })).toBeInTheDocument();
    expect(customers).not.toHaveTextContent(/\d/);
    expect(await within(await card("Total products")).findByText("1,234")).toBeInTheDocument();
    answer(page([{}], 5));
    expect(await within(customers).findByText("5")).toBeInTheDocument();
  });

  it("shows an error instead of a figure, and keeps the rest", async () => {
    await openAs(undefined, "/", { ...routes, "GET /outstanding/suppliers": () => fail(500, "ERROR", "Broken") });
    const outstanding = await card("Supplier outstanding");
    expect(await within(outstanding).findByRole("alert")).toHaveTextContent("Broken");
    expect(outstanding).not.toHaveTextContent("₹");
    expect(await within(await card("Total customers")).findByText("5")).toBeInTheDocument();
  });

  it("asks only for what staff may see, and shows no amounts of purchases", async () => {
    const bill = {
      id: "bill-1",
      purchaseNumber: "PUR/1",
      purchaseDate: "2026-12-26",
      supplierName: "Sample Distributors",
      status: "CONFIRMED",
    };
    const { api } = await openAs(permissionsOf("STAFF"), "/", { ...routes, "GET /purchase-bills": () => page([bill]) });
    expect(await within(await card("Today's purchases")).findByText("1 bill")).toBeInTheDocument();
    expect(await card("Today's purchases")).toHaveTextContent("Your role does not show amounts");
    expect(screen.queryByRole("region", { name: "Supplier outstanding" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Receipts" })).not.toBeInTheDocument();
    const asked = api.calls.map(({ path }) => path);
    for (const path of ["/outstanding/suppliers", "/payments", "/business/settings"]) expect(asked).not.toContain(path);
  });

  it("lists what waits for somebody, with the page that has exactly those records", async () => {
    await openAs(undefined, "/", {
      ...routes,
      "GET /inventory/batches": ({ query }) => page([], query.status === "EXPIRED" ? 1 : 0),
      "GET /purchase-bills": () => fail(500, "ERROR", "Broken"),
      "GET /sales": ({ query }) => page([], query.dispatchStatus === "PENDING" ? 6 : 0),
    });
    const attention = within(await card("Needs attention"));
    expect(await attention.findByRole("link", { name: /1 expired batch/ })).toHaveAttribute(
      "href",
      "/batches?status=EXPIRED",
    );
    expect(attention.getByRole("link", { name: /6 bills not dispatched/ })).toHaveAttribute(
      "href",
      "/sales-bills?status=CONFIRMED&dispatchStatus=PENDING",
    );
    // A failed count is named, and a count of zero is left out.
    expect(attention.getByText("Could not count draft purchase bills")).toBeInTheDocument();
    expect(attention.queryByText(/unpaid sales bill/)).not.toBeInTheDocument();
  });

  it("offers only actions that the user may take", async () => {
    await openAs(["products:view", "products:create"], "/", routes);
    const actions = within(await card("Quick actions")).getAllByRole("link");
    expect(actions.map((link) => link.getAttribute("href"))).toEqual(["/products/new"]);
    expect(screen.queryByRole("region", { name: "Needs attention" })).not.toBeInTheDocument();
  });
});
