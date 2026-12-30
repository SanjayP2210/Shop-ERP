import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { payment, supplierParty } from "./support/accounting";
import { type Call, permissionsOf } from "./support/api";
import { choose, expense } from "./support/cash-bank";
import { openAs } from "./support/render-app";
import { catchDownloads, documentRoutes, figure, listOf, purchase } from "./support/reports";

const PERIOD = "dateFrom=2026-12-01&dateTo=2026-12-31";
const without = (...codes: string[]) => permissionsOf("BUSINESS_OWNER").filter((code) => !codes.includes(code));
const rowsOf = (name: string) => within(screen.getByRole("table", { name })).getAllByRole("row").slice(1);

describe("payment report", () => {
  const cash = {
    paymentMethod: { id: "cash", name: "Cash", kind: "CASH" },
    financialAccount: { id: "till", name: "Till" },
  };
  const PAYMENTS = [
    payment({ id: "1", amount: "1000.10", paymentDate: "2026-12-01" }),
    payment({ id: "2", amount: "500.20", paymentDate: "2026-12-05", ...cash }),
    payment({ id: "3", amount: "250", paymentDate: "2026-12-05", paymentType: "CUSTOMER_REFUND", ...cash }),
    payment({
      id: "4",
      amount: "700",
      paymentDate: "2026-12-05",
      paymentType: "SUPPLIER_PAYMENT",
      party: supplierParty,
    }),
  ];
  const routes = { ...documentRoutes, "GET /payments": listOf(PAYMENTS) };

  it("adds up each kind of money on its own", async () => {
    const { api } = await openAs(undefined, `/payment-report?${PERIOD}`, routes);
    expect(await figure("Debtor receipts")).toHaveTextContent("₹1,500.30");
    expect(await figure("Debtor receipts")).toHaveTextContent("2 receipts");
    expect(await figure("Creditor payments")).toHaveTextContent("₹700.00");
    expect(await figure("Debtor refunds")).toHaveTextContent("₹250.00");
    expect(await figure("Creditor refunds")).toHaveTextContent("₹0.00");
    expect(api.to("GET /payments").map(({ query }) => query)).toEqual([
      {
        status: "POSTED",
        dateFrom: "2026-12-01",
        dateTo: "2026-12-31",
        sortOrder: "asc",
        page: "1",
        pageSize: "100",
      },
    ]);
  });

  it("can be divided by payment method and by account", async () => {
    const files = catchDownloads();
    const { user } = await openAs(undefined, `/payment-report?${PERIOD}&view=method`, routes);
    await screen.findByRole("table", { name: "By payment method" });
    const [first, second, ...more] = rowsOf("By payment method");
    expect(more).toHaveLength(0);
    expect(first).toHaveTextContent(/^Cash/);
    expect(first).toHaveTextContent("₹500.20");
    expect(second).toHaveTextContent(/^UPI/);
    expect(second).toHaveTextContent("₹1,000.10");
    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    expect((await files[0]?.text)?.split("\r\n")).toEqual([
      "Payment method,Number of debtor receipts,Debtor receipts,Number of creditor payments,Creditor payments," +
        "Number of debtor refunds,Debtor refunds,Number of creditor refunds,Creditor refunds",
      "Cash,1,500.20,0,0.00,1,250.00,0,0.00",
      "UPI,1,1000.10,1,700.00,0,0.00,0,0.00",
      "",
    ]);
    await choose(user, "Show", "By account");
    expect(await screen.findByRole("row", { name: /Current account/ })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Till/ })).toBeInTheDocument();
  });

  it("shows no amount of a creditor, not even zero, to a user who may not see costs", async () => {
    // The API leaves these amounts out.
    const hidden = PAYMENTS.map((each) =>
      each.paymentType === "SUPPLIER_PAYMENT" ? { ...each, amount: undefined } : each,
    );
    await openAs(without("inventory:view-cost"), `/payment-report?${PERIOD}`, {
      ...routes,
      "GET /payments": listOf(hidden),
    });
    expect(await figure("Debtor receipts")).toHaveTextContent("₹1,500.30");
    expect(await figure("Creditor payments")).toHaveTextContent("—");
    expect(await figure("Creditor payments")).toHaveTextContent("1 payment");
    // There was none, but this user cannot know that it is really zero.
    expect(await figure("Creditor refunds")).toHaveTextContent("—");
    expect(screen.getByText(/does not show what creditors are paid/)).toBeInTheDocument();
  });

  it("is not for staff", async () => {
    const { api } = await openAs(permissionsOf("STAFF"), "/payment-report", routes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.to("GET /payments")).toHaveLength(0);
  });
});

describe("expense report", () => {
  const wages = { category: { id: "wages", name: "Wages" }, paymentMethod: { id: "cash", name: "Cash", kind: "CASH" } };
  const EXPENSES = [
    expense({ id: "1", amount: "1180", expenseDate: "2026-12-01" }),
    expense({ id: "2", amount: "2500.50", expenseDate: "2026-12-20", ...wages }),
    expense({ id: "3", amount: "1319.50", expenseDate: "2026-12-20" }),
  ];
  const routes = { ...documentRoutes, "GET /expenses": listOf(EXPENSES, { amount: "5000" }) };

  it("shows the total of the API and what each category has of it", async () => {
    const files = catchDownloads();
    const { api, user } = await openAs(undefined, `/expense-report?${PERIOD}&view=category`, routes);
    expect(await figure("Expenses")).toHaveTextContent("₹5,000.00");
    expect(await figure("Expenses")).toHaveTextContent("3 expenses, with GST");
    const [first, second] = rowsOf("By category");
    expect(first).toHaveTextContent("Wages");
    expect(first).toHaveTextContent("₹2,500.50");
    expect(first).toHaveTextContent("50%");
    expect(second).toHaveTextContent("Rent");
    expect(second).toHaveTextContent("₹2,499.50");
    expect(screen.getByRole("link", { name: "Wages" })).toHaveAttribute(
      "href",
      `/expenses?status=POSTED&${PERIOD}&categoryId=wages`,
    );
    expect(api.to("GET /expenses")[0]?.query).toMatchObject({
      status: "POSTED",
      expenseDateFrom: "2026-12-01",
      expenseDateTo: "2026-12-31",
    });
    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    expect(files[0]?.name).toBe("expense-report-by-category-2026-12-01-to-2026-12-31.csv");
    expect((await files[0]?.text)?.split("\r\n")).toEqual([
      "Category,Expenses,Amount,Share in %",
      "Wages,1,2500.50,50",
      "Rent,2,2499.50,50",
      "",
    ]);
  });

  it("is divided by day, without a share", async () => {
    await openAs(undefined, `/expense-report?${PERIOD}`, routes);
    await screen.findByRole("table", { name: "By day" });
    const [first, second, ...more] = rowsOf("By day");
    expect(more).toHaveLength(0);
    expect(first).toHaveTextContent("1 Dec 2026");
    expect(second).toHaveTextContent("₹3,820.00");
    expect(screen.queryByRole("columnheader", { name: "Share" })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Chart of expenses by day/ })).toBeInTheDocument();
  });

  it("still shows the total of the API if there are too many to divide", async () => {
    await openAs(undefined, `/expense-report?${PERIOD}`, {
      ...routes,
      "GET /expenses": listOf(EXPENSES, { amount: "987654.30", total: 12_000 }),
    });
    expect(await figure("Expenses")).toHaveTextContent("₹9,87,654.30");
    expect(await figure("Expenses")).toHaveTextContent("12,000 expenses");
    expect(screen.getByText("Too many records to add up here")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows nothing if the expenses do not add up to the total of the API", async () => {
    await openAs(undefined, `/expense-report?${PERIOD}`, {
      ...routes,
      "GET /expenses": listOf(EXPENSES, { amount: "4999.99" }),
    });
    expect(await screen.findByText(/do not add up to the total of the server/)).toBeInTheDocument();
    expect(screen.queryByText("₹4,999.99")).not.toBeInTheDocument();
  });
});

describe("GST summary", () => {
  const taxed = { taxableAmount: "1000", cgstAmount: "90", sgstAmount: "90", igstAmount: "0", billDate: "2026-12-02" };
  const routes = {
    ...documentRoutes,
    "GET /expenses": listOf([
      expense({ id: "1", amount: "1180", ...taxed }),
      expense({ id: "2", billDate: "2026-12-03" }),
    ]),
  };
  const row = (name: string) => within(screen.getByRole("table")).getByRole("row", { name: new RegExp(`^${name}`) });

  it("divides the GST of sales, purchases and expenses", async () => {
    const files = catchDownloads();
    const { api, user } = await openAs(undefined, `/gst-summary?${PERIOD}`, routes);
    expect(await figure("GST on net sales")).toHaveTextContent("₹108.02");
    expect(await figure("GST on net purchases")).toHaveTextContent("₹95.40");
    expect(await figure("GST on expenses")).toHaveTextContent("₹180.00");
    expect(row("Credit notes")).toHaveTextContent("-₹60.00");
    expect(row("Expenses with GST")).toHaveTextContent("1 document");
    expect(api.to("GET /expenses")[0]?.query).toMatchObject({
      status: "POSTED",
      billDateFrom: "2026-12-01",
      billDateTo: "2026-12-31",
    });
    expect(screen.getByText(/It is not a GST return/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    expect((await files[0]?.text)?.trimEnd().split("\r\n")).toEqual([
      "Documents,Number,Taxable amount,CGST,SGST,IGST,Total GST",
      "Sales bills,3,1300.10,66.01,66.01,36.00,168.02",
      "Credit notes,1,-500.00,-30.00,-30.00,0.00,-60.00",
      "Net sales,,800.10,36.01,36.01,36.00,108.02",
      "Purchase bills,2,850.00,48.00,48.00,9.00,105.00",
      "Purchase returns,1,-80.00,-4.80,-4.80,0.00,-9.60",
      "Net purchases,,770.00,43.20,43.20,9.00,95.40",
      "Expenses with GST,1,1000.00,90.00,90.00,0.00,180.00",
    ]);
  });

  it("says which purchase bills were corrected later, and leaves the GST return to an accountant", async () => {
    const changed = {
      ...purchase("PUR-9", "2026-12-05", "supplier-1", ["100", "6", "6", "0", "0", "112"]),
      modifiedBillDate: "2027-01-04",
    };
    await openAs(undefined, `/gst-summary?${PERIOD}`, { ...routes, "GET /purchase-bills": listOf([changed]) });
    const notice = await screen.findByText(/1 purchase bill of this period was corrected later/);
    expect(notice).toHaveTextContent("PUR-9 on 4 Jan 2027");
    expect(notice).toHaveTextContent("A GST return that was already filed is not changed by this. Ask your accountant");
    expect(within(notice).getByRole("link", { name: "PUR-9" })).toHaveAttribute("href", "/purchase-bills/PUR-9");
  });

  it("names what a role does not show, and calls nothing net without it", async () => {
    const { api } = await openAs(without("sales-returns:view", "expenses:view"), `/gst-summary?${PERIOD}`, routes);
    expect(await figure("GST on sales bills")).toHaveTextContent("₹168.02");
    expect(screen.getByText(/Your role does not show credit notes and expenses/)).toBeInTheDocument();
    expect(screen.queryByText("Net sales")).not.toBeInTheDocument();
    expect(await figure("GST on net purchases")).toHaveTextContent("₹95.40");
    expect(api.to("GET /sales-returns")).toHaveLength(0);
    expect(api.to("GET /expenses")).toHaveLength(0);
  });
});

describe("stock value report", () => {
  const CATEGORIES = [
    { id: "gloves", name: "Gloves" },
    { id: "masks", name: "Masks" },
    { id: "beds", name: "Beds" },
  ];
  const VALUES: Record<string, [products: number, value: string]> = {
    gloves: [2, "750.25"],
    masks: [1, "249.75"],
    beds: [0, "0"],
  };
  const valuation = ({ query }: Call, all: [number, string] = [3, "1000"]) => {
    const [total, totalValue] = query.categoryId ? (VALUES[query.categoryId] ?? [0, "0"]) : all;
    return listOf([], { total, totalValue })({ query } as Call);
  };
  const routes = {
    ...documentRoutes,
    "GET /product-categories": listOf(CATEGORIES),
    "GET /inventory/valuation": (call: Call) => valuation(call),
  };

  it("shows the value of the API for each category that has stock", async () => {
    const { api } = await openAs(undefined, "/stock-value-report", routes);
    expect(await figure("Stock value")).toHaveTextContent("₹1,000.00");
    expect(await figure("Products in stock")).toHaveTextContent("3");
    const rows = rowsOf("By category");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Gloves");
    expect(rows[0]).toHaveTextContent("₹750.25");
    expect(rows[0]).toHaveTextContent("75%");
    expect(screen.getByRole("link", { name: "Masks" })).toHaveAttribute("href", "/stock-valuation?categoryId=masks");
    expect(api.to("GET /inventory/valuation")).toHaveLength(4);
  });

  it("reads again if something was sold between the categories", async () => {
    let isFirst = true;
    const { api } = await openAs(undefined, "/stock-value-report", {
      ...routes,
      "GET /inventory/valuation": (call: Call) => {
        if (call.query.categoryId || !isFirst) return valuation(call);
        isFirst = false;
        return valuation(call, [3, "1100"]);
      },
    });
    expect(await figure("Stock value")).toHaveTextContent("₹1,000.00");
    expect(api.to("GET /inventory/valuation")).toHaveLength(8);
  });

  it("shows nothing if the categories never add up to the whole", async () => {
    await openAs(undefined, "/stock-value-report", {
      ...routes,
      "GET /inventory/valuation": (call: Call) => valuation(call, [3, "1100"]),
    });
    expect(await screen.findByText(/changed while this was read/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("₹1,100.00")).not.toBeInTheDocument());
  });

  it("is not for users who may not see costs", async () => {
    const { api } = await openAs(without("inventory:view-cost"), "/stock-value-report", routes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.to("GET /inventory/valuation")).toHaveLength(0);
  });
});
