import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type Call, fail, ok, permissionsOf } from "./support/api";
import { choose } from "./support/cash-bank";
import { openAs } from "./support/render-app";
import { CREDIT_NOTES, SALES, catchDownloads, documentRoutes, figure, listOf, sale } from "./support/reports";

const PERIOD = "dateFrom=2026-12-01&dateTo=2026-12-03";
const STAFF = permissionsOf("STAFF");

describe("sales report", () => {
  it("adds up every confirmed bill and credit note of the period", async () => {
    const { api } = await openAs(undefined, `/sales-report?${PERIOD}`, documentRoutes);
    expect(await figure("Sales")).toHaveTextContent("₹1,468.00");
    expect(await figure("Sales")).toHaveTextContent("3 bills, with GST");
    expect(await figure("Credit notes")).toHaveTextContent("₹560.00");
    expect(await figure("Net sales")).toHaveTextContent("₹908.00");
    expect(await figure("Net taxable amount")).toHaveTextContent("₹800.10");
    expect(await figure("Net taxable amount")).toHaveTextContent("GST ₹108.02");
    expect(screen.getByText("1 Dec 2026 to 3 Dec 2026")).toBeInTheDocument();
    const query = {
      status: "CONFIRMED",
      dateFrom: "2026-12-01",
      dateTo: "2026-12-03",
      sortBy: "createdAt",
      sortOrder: "asc",
      page: "1",
      pageSize: "100",
    };
    expect(api.to("GET /sales").map((call) => call.query)).toEqual([query]);
    expect(api.to("GET /sales-returns").map((call) => call.query)).toEqual([query]);
  });

  it("shows each day with the documents behind it, also one on which more came back than was sold", async () => {
    await openAs(undefined, `/sales-report?${PERIOD}`, documentRoutes);
    const table = await screen.findByRole("table", { name: "By day" });
    const [first, second, ...more] = within(table).getAllByRole("row").slice(1);
    expect(more).toHaveLength(0);
    expect(first).toHaveTextContent("1 Dec 2026");
    expect(first).toHaveTextContent("₹1,356.00");
    expect(within(first as HTMLElement).getByRole("link", { name: "2 bills" })).toHaveAttribute(
      "href",
      "/sales-bills?status=CONFIRMED&dateFrom=2026-12-01&dateTo=2026-12-01",
    );
    expect(second).toHaveTextContent("-₹448.00");
    expect(within(second as HTMLElement).getByRole("link", { name: "1 credit note" })).toHaveAttribute(
      "href",
      "/sales-returns?status=CONFIRMED&dateFrom=2026-12-03&dateTo=2026-12-03",
    );
    expect(screen.getByRole("img", { name: /Chart of net sales by day/ })).toBeInTheDocument();
  });

  it("can be divided by customer, the largest first", async () => {
    const { user, location } = await openAs(undefined, `/sales-report?${PERIOD}`, documentRoutes);
    await choose(user, "Show", "By customer");
    expect(location()).toContain("view=party");
    const table = await screen.findByRole("table", { name: "By customer" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Example Hospital");
    expect(rows[0]).toHaveTextContent("₹672.00");
    expect(rows[1]).toHaveTextContent("Care Clinic");
    expect(rows[1]).toHaveTextContent("₹236.00");
    expect(within(table).getByRole("link", { name: "Care Clinic" })).toHaveAttribute("href", "/customers/customer-2");
    expect(within(rows[1] as HTMLElement).getByRole("link", { name: "1 bill" })).toHaveAttribute(
      "href",
      `/sales-bills?status=CONFIRMED&${PERIOD}&customerId=customer-2`,
    );
    expect(screen.queryByRole("img", { name: /Chart/ })).not.toBeInTheDocument();
  });

  it("lists every document in pages and downloads all of them", async () => {
    const files = catchDownloads();
    const many = Array.from({ length: 130 }, (_, index) =>
      sale(`INV-${index}`, "2026-12-02", "customer-1", ["100", "6", "6", "0", "0", "112"]),
    );
    const { user, api } = await openAs(undefined, `/sales-report?${PERIOD}&view=document`, {
      ...documentRoutes,
      "GET /sales": listOf(many),
    });
    expect(await figure("Sales")).toHaveTextContent("₹14,560.00");
    expect(api.to("GET /sales").map(({ query }) => query.page)).toEqual(["1", "2"]);
    const table = screen.getByRole("table", { name: "Every bill and credit note" });
    expect(within(table).getAllByRole("row")).toHaveLength(26);
    expect(screen.getByText("1 to 25 of 131")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("26 to 50 of 131")).toBeInTheDocument();
    expect(api.to("GET /sales")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    const [file] = files;
    expect(file?.name).toBe("sales-report-every-bill-and-credit-note-2026-12-01-to-2026-12-03.csv");
    const lines = (await file?.text)?.trimEnd().split("\r\n") ?? [];
    expect(lines).toHaveLength(132);
    expect(lines[0]).toBe(
      "Type,Number,Date,Against bill,Customer,GSTIN,Taxable amount,CGST,SGST,IGST,Total GST,Round-off,Total",
    );
    expect(lines[1]).toBe("bill,INV-0,2026-12-02,,Example Hospital,,100.00,6.00,6.00,0.00,12.00,0.00,112.00");
    expect(lines.at(-1)).toBe(
      "credit note,CRN-1,2026-12-03,INV-1,Example Hospital,,-500.00,-30.00,-30.00,0.00,-60.00,0.00,-560.00",
    );
  });

  it("reads other dates and never shows the old figures for them", async () => {
    let answer: (response: Response) => void = () => undefined;
    const { user, api, location } = await openAs(undefined, `/sales-report?${PERIOD}`, {
      ...documentRoutes,
      "GET /sales": (call: Call) =>
        call.query.dateFrom === "2026-12-01"
          ? listOf(SALES)(call)
          : new Promise<Response>((resolve) => {
              answer = resolve;
            }),
    });
    expect(await figure("Net sales")).toHaveTextContent("₹908.00");
    await choose(user, "Period", "Last financial year");
    expect(await screen.findByRole("status", { name: "Loading the report" })).toBeInTheDocument();
    expect(screen.queryByText("₹908.00")).not.toBeInTheDocument();
    const year = new URLSearchParams(location().split("?")[1]);
    expect(year.get("dateFrom")).toMatch(/-04-01$/);
    expect(year.get("dateTo")).toMatch(/-03-31$/);
    expect(api.to("GET /sales").at(-1)?.query).toMatchObject({
      dateFrom: year.get("dateFrom"),
      dateTo: year.get("dateTo"),
    });
    answer(ok([], { meta: { page: 1, pageSize: 100, total: 0 } }));
    expect(await figure("Sales")).toHaveTextContent("₹0.00");
    // A year is divided by month until the user chooses days.
    expect(screen.getByRole("combobox", { name: "Show" })).toHaveTextContent("By month");
  });

  it("asks for nothing while the dates are the wrong way round", async () => {
    const { api } = await openAs(undefined, "/sales-report?dateFrom=2026-12-03&dateTo=2026-12-01", documentRoutes);
    expect(await screen.findByText("These dates are the wrong way round")).toBeInTheDocument();
    expect(api.to("GET /sales")).toHaveLength(0);
  });

  it("says that nothing was sold, with zeros that are true", async () => {
    await openAs(undefined, `/sales-report?${PERIOD}`, {
      ...documentRoutes,
      "GET /sales": listOf([]),
      "GET /sales-returns": listOf([]),
    });
    expect(await figure("Net sales")).toHaveTextContent("₹0.00");
    expect(screen.getByText("No confirmed bill or credit note has a date in this period.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download CSV" })).not.toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Chart/ })).not.toBeInTheDocument();
  });

  it("shows no figure if one of the lists cannot be read, and tries again", async () => {
    let isBroken = true;
    const { user } = await openAs(undefined, `/sales-report?${PERIOD}`, {
      ...documentRoutes,
      "GET /sales-returns": (call: Call) =>
        isBroken ? fail(500, "INTERNAL_ERROR", "Something went wrong") : listOf(CREDIT_NOTES)(call),
    });
    expect(await screen.findByText("This could not be loaded")).toBeInTheDocument();
    expect(screen.queryByText("₹1,468.00")).not.toBeInTheDocument();
    isBroken = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await figure("Net sales")).toHaveTextContent("₹908.00");
  });

  it("does not add up a part of too many records", async () => {
    const { api } = await openAs(undefined, `/sales-report?${PERIOD}`, {
      ...documentRoutes,
      "GET /sales": listOf(SALES, { total: 10_001 }),
    });
    expect(await screen.findByText("Too many records to add up here")).toBeInTheDocument();
    expect(screen.getByText(/These dates have 10,001 records/)).toBeInTheDocument();
    expect(screen.queryByText(/₹/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download CSV" })).not.toBeInTheDocument();
    expect(api.to("GET /sales")).toHaveLength(1);
  });

  it("can be about one customer, and says so", async () => {
    const files = catchDownloads();
    const { user, api } = await openAs(undefined, `/sales-report?${PERIOD}&customerId=customer-2`, {
      ...documentRoutes,
      "GET /sales": ({ query }: Call) =>
        listOf(SALES.filter(({ customerId }) => customerId === query.customerId))({ query } as Call),
      "GET /sales-returns": listOf([]),
    });
    expect(await figure("Net sales")).toHaveTextContent("₹236.00");
    expect(screen.getByText("1 Dec 2026 to 3 Dec 2026, one customer")).toBeInTheDocument();
    expect(api.to("GET /sales-returns")[0]?.query.customerId).toBe("customer-2");
    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    expect(files[0]?.name).toBe("sales-report-by-day-one-customer-2026-12-01-to-2026-12-03.csv");
  });

  it("ignores a customer in the link for a user who cannot see the filter", async () => {
    const { api } = await openAs(
      ["reports:view-operational", "sales:view", "sales-returns:view"],
      `/sales-report?${PERIOD}&customerId=customer-2`,
      documentRoutes,
    );
    expect(await figure("Net sales")).toHaveTextContent("₹908.00");
    expect(api.to("GET /sales")[0]?.query).not.toHaveProperty("customerId");
    expect(screen.queryByRole("combobox", { name: "Customer" })).not.toBeInTheDocument();
  });

  it("does not call sales without their credit notes net", async () => {
    const { api } = await openAs(STAFF, `/sales-report?${PERIOD}`, documentRoutes);
    expect(await figure("Sales")).toHaveTextContent("₹1,468.00");
    expect(screen.getByText(/Your role does not show sales returns/)).toBeInTheDocument();
    expect(screen.queryByText("Net sales")).not.toBeInTheDocument();
    expect(screen.queryByText("Credit notes")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Chart of sales by day/ })).toBeInTheDocument();
    expect(api.to("GET /sales-returns")).toHaveLength(0);
  });

  it("reads everything again when asked to", async () => {
    let sales = SALES;
    const { user } = await openAs(undefined, `/sales-report?${PERIOD}`, {
      ...documentRoutes,
      "GET /sales": (call: Call) => listOf(sales)(call),
    });
    expect(await figure("Net sales")).toHaveTextContent("₹908.00");
    sales = [...SALES, sale("INV-4", "2026-12-02", "customer-1", ["100", "0", "0", "0", "0", "100"])];
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(async () => expect(await figure("Net sales")).toHaveTextContent("₹1,008.00"));
  });
});

describe("purchase report", () => {
  it("takes returns off and downloads names safely", async () => {
    const files = catchDownloads();
    const { user } = await openAs(undefined, `/purchase-report?${PERIOD}&view=party`, documentRoutes);
    expect(await figure("Purchases")).toHaveTextContent("₹955.00");
    expect(await figure("Returns")).toHaveTextContent("₹89.60");
    expect(await figure("Net purchases")).toHaveTextContent("₹865.40");
    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    const lines = (await files[0]?.text)?.trimEnd().split("\r\n");
    expect(lines).toEqual([
      "Supplier,GSTIN,Bills,Purchases with GST,Number of returns,Returns with GST,Net taxable amount,Net GST,Net purchases with GST",
      "Sample Distributors,,1,896.00,1,89.60,720.00,86.40,806.40",
      // Not a formula.
      "'=Bright Devices,,1,59.00,0,0.00,50.00,9.00,59.00",
    ]);
  });

  it("is not for users who may not see costs", async () => {
    const { api } = await openAs(STAFF, `/purchase-report?${PERIOD}`, documentRoutes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.to("GET /purchase-bills")).toHaveLength(0);
  });
});

describe("list of reports", () => {
  it("offers an owner every report", async () => {
    await openAs(undefined, "/reports", documentRoutes);
    const taxes = await screen.findByRole("region", { name: "Tax" });
    expect(within(taxes).getByRole("link", { name: "GST summary" })).toHaveAttribute("href", "/gst-summary");
    const main = screen.getByRole("main");
    for (const name of ["Sales report", "Purchase report", "Payment report", "Expense report", "Stock value report"]) {
      expect(within(main).getByRole("link", { name })).toBeInTheDocument();
    }
  });

  it("offers staff only what they may open", async () => {
    await openAs(STAFF, "/reports", documentRoutes);
    const main = await screen.findByRole("main");
    expect(await within(main).findByRole("link", { name: "Sales report" })).toBeInTheDocument();
    expect(within(main).getByRole("link", { name: "Low stock" })).toBeInTheDocument();
    for (const name of ["Purchase report", "GST summary", "Payment report", "Expense report", "Stock value report"]) {
      expect(within(main).queryByRole("link", { name })).not.toBeInTheDocument();
    }
    expect(within(main).queryByRole("region", { name: "Tax" })).not.toBeInTheDocument();
  });
});
