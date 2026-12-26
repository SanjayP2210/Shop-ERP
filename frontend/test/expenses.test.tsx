import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type GstAmounts, NO_AMOUNTS, billProblems, billTotal, gstOf, gstRequest } from "@/features/expenses/gst";
import { fail, ok } from "./support/api";
import { cashBankRoutes as routes, choose, expense, expenseCategory } from "./support/cash-bank";
import { openAs } from "./support/render-app";

type Opened = Awaited<ReturnType<typeof openAs>>;

describe("GST of a bill", () => {
  const typed = (values: Partial<GstAmounts>): GstAmounts => ({ ...NO_AMOUNTS, ...values });
  const bill = (values: object) => ({
    gst: "CENTRAL" as const,
    amount: "1180",
    billNumber: "B-1",
    billDate: "2026-12-01",
    payeeGstin: "24ABCDE1234F1Z5",
    taxableAmount: "1000",
    cgstAmount: "90",
    sgstAmount: "90",
    igstAmount: null,
    roundOff: "0",
    ...values,
  });

  it("adds up exactly, and not with floating-point numbers", () => {
    const amounts = typed({ taxableAmount: "0.10", cgstAmount: "0.20", sgstAmount: "0.20", roundOff: "-0.30" });
    expect(billTotal("CENTRAL", amounts)?.toFixed()).toBe("0.2");
    const large = typed({ taxableAmount: "9999999999999999.99", igstAmount: "0.01" });
    expect(billTotal("INTEGRATED", large)?.toFixed()).toBe("10000000000000000");
  });

  it("has no sum while an amount is missing", () => {
    expect(billTotal("CENTRAL", typed({ taxableAmount: "100", cgstAmount: "9" }))).toBeUndefined();
    expect(billTotal("INTEGRATED", typed({ taxableAmount: "1,000", igstAmount: "9" }))).toBeUndefined();
    expect(billTotal("NONE", typed({ taxableAmount: "100" }))).toBeUndefined();
  });

  it("finds what the API would refuse", () => {
    const fieldsOf = (values: object) => billProblems(bill(values)).map(({ field }) => field);
    expect(fieldsOf({})).toEqual([]);
    expect(fieldsOf({ amount: "1180.40", roundOff: "0.40" })).toEqual([]);
    expect(fieldsOf({ amount: "1180.01" })).toEqual(["amount"]);
    expect(fieldsOf({ payeeGstin: null, billNumber: null, billDate: null })).toEqual([
      "payeeGstin",
      "billNumber",
      "billDate",
    ]);
    expect(fieldsOf({ sgstAmount: "91", amount: "1181" })).toEqual(["sgstAmount"]);
    expect(fieldsOf({ cgstAmount: "0", sgstAmount: "0", amount: "1000" })).toEqual(["cgstAmount", "sgstAmount"]);
    expect(fieldsOf({ gst: "INTEGRATED", igstAmount: null })).toEqual(["igstAmount"]);
    expect(fieldsOf({ gst: "INTEGRATED", igstAmount: "180" })).toEqual([]);
    expect(fieldsOf({ gst: "" })).toEqual(["gst"]);
    expect(fieldsOf({ gst: "NONE", payeeGstin: null })).toEqual([]);
    expect(fieldsOf({ gst: "NONE", billDate: null })).toEqual(["billDate"]);
  });

  it("does not fail while other fields are wrong", () => {
    const wrong = { amount: "abc", taxableAmount: "1,000", cgstAmount: undefined, sgstAmount: "x", roundOff: "-" };
    expect(() => billProblems(bill(wrong))).not.toThrow();
  });

  it("sends 0 for the tax that is not on the bill, and nothing without GST", () => {
    const amounts = { taxableAmount: "1000", cgstAmount: "90", sgstAmount: "90", igstAmount: "180", roundOff: "0" };
    expect(gstRequest("CENTRAL", amounts)).toEqual({ ...amounts, igstAmount: "0" });
    expect(gstRequest("INTEGRATED", amounts)).toEqual({ ...amounts, cgstAmount: "0", sgstAmount: "0" });
    expect(Object.values(gstRequest("NONE", amounts))).toEqual([null, null, null, null, null]);
  });

  it("recognizes the GST of a recorded expense", () => {
    expect(gstOf({ taxableAmount: null, igstAmount: null })).toBe("NONE");
    expect(gstOf({ taxableAmount: "1000", igstAmount: "0.00" })).toBe("CENTRAL");
    expect(gstOf({ taxableAmount: "1000", igstAmount: "180" })).toBe("INTEGRATED");
  });
});

describe("expense categories", () => {
  const PATH = "/expense-categories";

  async function edit({ user }: Opened, name: string) {
    await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    return screen.findByRole("dialog", { name: "Rename category" });
  }

  it("searches and filters the list, and leads to the expenses of a category", async () => {
    const { user } = await openAs(undefined, PATH, routes);
    expect(await screen.findByRole("link", { name: "Rent" })).toHaveAttribute("href", "/expenses?categoryId=rent");
    await choose(user, "Status", "Inactive");
    await waitFor(() => expect(screen.queryByRole("link", { name: "Rent" })).not.toBeInTheDocument());
    expect(screen.getByRole("link", { name: "Old costs" })).toBeInTheDocument();
    await choose(user, "Status", "All statuses");
    await user.type(screen.getByRole("searchbox"), "ELEC");
    await waitFor(() => expect(screen.queryByRole("link", { name: "Rent" })).not.toBeInTheDocument());
    expect(screen.getByRole("link", { name: "Electricity" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
  });

  it("adds a category, and shows that a name is taken", async () => {
    const message = "Another expense category, possibly an inactive one, has this name";
    let attempts = 0;
    const { user, api } = await openAs(undefined, PATH, {
      ...routes,
      "POST /expense-categories": () =>
        (attempts += 1) === 1
          ? fail(409, "EXPENSE_CATEGORY_NAME_EXISTS", message, [{ field: "name", message }])
          : ok(expenseCategory({ id: "tea", name: "Tea" }), { message: "Category added" }),
    });
    await user.click(await screen.findByRole("button", { name: "Add category" }));
    const dialog = await screen.findByRole("dialog", { name: "Add category" });
    await user.type(within(dialog).getByLabelText(/^Name/), "Tea");
    await user.click(within(dialog).getByRole("button", { name: "Add category" }));
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Add category" }));
    expect(await screen.findByText("Category added")).toBeInTheDocument();
    expect(api.to("POST /expense-categories").at(-1)?.body).toEqual({ name: "Tea" });
  });

  it("renames a category that no expense uses", async () => {
    const opened = await openAs(undefined, PATH, {
      ...routes,
      "PATCH /expense-categories/:id": () => ok(expenseCategory({ name: "Shop rent" }), { message: "Saved" }),
    });
    const dialog = await edit(opened, "Rent");
    await opened.user.clear(within(dialog).getByLabelText(/^Name/));
    await opened.user.type(within(dialog).getByLabelText(/^Name/), "Shop rent{Enter}");
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(opened.api.to("PATCH /expense-categories/rent")[0]?.body).toEqual({ name: "Shop rent" });
  });

  it("explains why a used category keeps its name", async () => {
    const message = "Expenses use this category, so its name is part of them. Deactivate it and add another one";
    const opened = await openAs(undefined, PATH, {
      ...routes,
      "PATCH /expense-categories/:id": () => fail(409, "EXPENSE_CATEGORY_USED", message, [{ field: "name", message }]),
    });
    const dialog = await edit(opened, "Rent");
    expect(dialog).toHaveTextContent("only possible until an expense uses it");
    await opened.user.type(within(dialog).getByLabelText(/^Name/), " 2{Enter}");
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
  });

  it("deactivates a category after asking", async () => {
    const { user, api } = await openAs(undefined, PATH, {
      ...routes,
      "POST /expense-categories/:id/deactivate": () =>
        ok(expenseCategory({ status: "INACTIVE" }), { message: "Category deactivated" }),
    });
    await user.click(await screen.findByRole("button", { name: "Actions for Rent" }));
    await user.click(await screen.findByRole("menuitem", { name: "Deactivate" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Deactivate Rent?" });
    expect(dialog).toHaveTextContent("Expenses that use this category keep it");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate category" }));
    expect(await screen.findByText("Category deactivated")).toBeInTheDocument();
    expect(api.to("POST /expense-categories/rent/deactivate")).toHaveLength(1);
  });

  it("is read-only for users who may only record expenses", async () => {
    await openAs(["expenses:create"], PATH, routes);
    expect(await screen.findByText("Rent")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Rent" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add category|Actions/ })).not.toBeInTheDocument();
  });
});

describe("list of expenses", () => {
  it("shows the total of the API, and filters on the server", async () => {
    const { user, api } = await openAs(undefined, "/expenses", {
      ...routes,
      "GET /expenses": () =>
        ok([expense({ taxableAmount: "1000", cgstAmount: "90", sgstAmount: "90", igstAmount: "0", roundOff: "0" })], {
          // Of all pages, so not what this page adds up to.
          meta: { page: 1, pageSize: 25, total: 40, amount: "50000.10" },
        }),
    });
    const row = await screen.findByRole("row", { name: /Rent/ });
    for (const text of ["EXP/26-27/00001", "Example Landlord", "December", "UPI", "Current account", "Test User"]) {
      expect(row).toHaveTextContent(text);
    }
    expect(row).toHaveTextContent("₹1,000.00GST ₹180.00");
    expect(row).toHaveTextContent("₹1,180.00");
    expect(screen.getByText("₹50,000.10")).toBeInTheDocument();
    expect(screen.getByText(/without reversed ones/)).toBeInTheDocument();
    expect(api.to("GET /expenses")[0]?.query).toEqual({
      page: "1",
      pageSize: "25",
      sortBy: "expenseDate",
      sortOrder: "desc",
    });

    await choose(user, "Category", "Rent");
    await choose(user, "Payment method", "UPI");
    await choose(user, "Account", "Current account");
    await choose(user, "Status", "Recorded");
    await waitFor(() =>
      expect(api.to("GET /expenses").at(-1)?.query).toMatchObject({
        categoryId: "rent",
        paymentMethodId: "upi",
        financialAccountId: "bank",
        status: "POSTED",
      }),
    );
  });

  it("can look at the dates of the bills instead of the payments", async () => {
    const { user, api } = await openAs(undefined, "/expenses?dateFrom=2026-12-01&dateTo=2026-12-31", routes);
    await screen.findByRole("row", { name: /Rent/ });
    expect(api.to("GET /expenses")[0]?.query).toMatchObject({
      expenseDateFrom: "2026-12-01",
      expenseDateTo: "2026-12-31",
      sortBy: "expenseDate",
    });
    await choose(user, "Dates", "By date of the bill");
    await waitFor(() => expect(api.to("GET /expenses").at(-1)?.query).toHaveProperty("billDateFrom", "2026-12-01"));
    const query = api.to("GET /expenses").at(-1)?.query;
    expect(query).toMatchObject({ billDateTo: "2026-12-31", sortBy: "billDate" });
    expect(query).not.toHaveProperty("expenseDateFrom");
    expect(query).not.toHaveProperty("dateOf");
  });

  it("offers a new one to users who may record but not look", async () => {
    const { api } = await openAs(["expenses:create"], "/expenses", routes);
    expect(await screen.findByText("You can record an expense")).toBeInTheDocument();
    expect(api.to("GET /expenses")).toHaveLength(0);
  });
});

describe("expense details", () => {
  const PATH = "/expenses/expense-1";

  it("shows the bill, and is reversed instead of edited or deleted", async () => {
    let values: object = {
      billNumber: "B-77",
      billDate: "2026-12-01",
      payeeGstin: "24ABCDE1234F1Z5",
      taxableAmount: "1000",
      cgstAmount: "90",
      sgstAmount: "90",
      igstAmount: "0",
      roundOff: "0",
    };
    const { user, api } = await openAs(undefined, PATH, {
      ...routes,
      "GET /expenses/:id": () => ok(expense(values)),
      "POST /expenses/:id/reverse": () => {
        values = { ...values, status: "REVERSED", reversalReason: "Wrong category" };
        return ok(expense(values));
      },
    });
    expect(await screen.findByText("24ABCDE1234F1Z5")).toBeInTheDocument();
    expect(screen.getByText("SGST").parentElement).toHaveTextContent("₹90.00");
    expect(screen.queryByText("IGST")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit|Delete/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Edit/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reverse" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("It stays on record, and this cannot be undone");
    await user.type(screen.getByLabelText(/^Reason/), "Wrong category");
    await user.click(screen.getByRole("button", { name: "Reverse expense" }));
    expect(await screen.findByRole("link", { name: "Record the correct expense" })).toHaveAttribute(
      "href",
      "/expenses/new",
    );
    expect(api.to("POST /expenses/expense-1/reverse").map(({ body }) => body)).toEqual([{ reason: "Wrong category" }]);
    expect(screen.queryByRole("button", { name: "Reverse" })).not.toBeInTheDocument();
  });

  it("does not claim that a reversal failed when no answer arrived", async () => {
    const { user, api } = await openAs(undefined, PATH, {
      ...routes,
      "POST /expenses/:id/reverse": () => fail(504, "GATEWAY_TIMEOUT", "No answer"),
    });
    await user.click(await screen.findByRole("button", { name: "Reverse" }));
    await user.type(screen.getByLabelText(/^Reason/), "Wrong");
    await user.click(screen.getByRole("button", { name: "Reverse expense" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("It may be reversed all the same");
    expect(api.to("POST /expenses/expense-1/reverse")).toHaveLength(1);
  });

  it("offers only what the user may do", async () => {
    await openAs(["expenses:view"], PATH, routes);
    expect(await screen.findByRole("heading", { name: "EXP/26-27/00001" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reverse" })).not.toBeInTheDocument();
    expect(screen.getByText("Current account")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Current account/ })).not.toBeInTheDocument();
  });
});
