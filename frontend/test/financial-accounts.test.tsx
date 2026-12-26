import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { METHODS } from "./support/accounting";
import { fail, ok, permissionsOf } from "./support/api";
import { bank, cashBankRoutes as routes, choose, entry, statement, till } from "./support/cash-bank";
import { openAs } from "./support/render-app";

const VIEW = ["financial-accounts:view", "inventory:view-cost"];

describe("list of accounts", () => {
  it("shows the balances of the API and never a total of its own", async () => {
    const { user, api } = await openAs(undefined, "/financial-accounts", routes);
    const cash = await screen.findByRole("row", { name: /Shop cash/ });
    expect(cash).toHaveTextContent("₹1,500.50");
    expect(cash).toHaveTextContent("₹1,000.00");
    const current = screen.getByRole("row", { name: /Current account/ });
    expect(current).toHaveTextContent("Bank account · Example Bank · •••• 4321");
    expect(current).toHaveTextContent("UPI, Cheque");
    expect(current).toHaveTextContent("-₹250.00");
    expect(screen.queryByText(/total/i)).not.toBeInTheDocument();
    expect(screen.queryByText("₹1,250.50")).not.toBeInTheDocument();

    await choose(user, "Type", "Bank account");
    await waitFor(() => expect(screen.queryByText("Shop cash")).not.toBeInTheDocument());
    expect(api.to("GET /financial-accounts").at(-1)?.query).toEqual({ kind: "BANK" });
  });

  it("searches names, banks and last digits", async () => {
    const { user } = await openAs(undefined, "/financial-accounts", routes);
    await screen.findByRole("link", { name: "Shop cash" });
    await user.type(screen.getByRole("searchbox"), "4321");
    await waitFor(() => expect(screen.queryByRole("link", { name: "Shop cash" })).not.toBeInTheDocument());
    expect(screen.getByRole("link", { name: "Current account" })).toBeInTheDocument();
  });

  it("offers a user who may only look nothing to change", async () => {
    const { user } = await openAs(VIEW, "/financial-accounts", routes);
    await user.click(await screen.findByRole("button", { name: "Actions for Shop cash" }));
    expect(await screen.findByRole("menuitem", { name: "Statement" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Edit|Deactivate/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add account" })).not.toBeInTheDocument();
  });
});

describe("account form", () => {
  it("keeps only the last digits of a number that is typed as a whole", async () => {
    const { user, api, location } = await openAs(undefined, "/financial-accounts/new", {
      ...routes,
      "POST /financial-accounts": () => ok(bank, { message: "Account added" }),
    });
    expect(screen.queryByLabelText(/^Last 4 digits/)).not.toBeInTheDocument();
    await choose(user, "Type", "Bank account");
    await user.type(screen.getByLabelText(/^Account name/), "Current account");
    await user.type(screen.getByLabelText("Bank name"), "Example Bank");
    const digits = screen.getByLabelText(/^Last 4 digits/);
    await user.type(digits, "12345678904321");
    expect(digits).toHaveValue("4321");
    await user.click(screen.getByRole("button", { name: "Add account" }));
    await waitFor(() => expect(location()).toBe("/financial-accounts/bank"));
    expect(api.to("POST /financial-accounts")[0]?.body).toEqual({
      kind: "BANK",
      name: "Current account",
      bankName: "Example Bank",
      accountNumberLast4: "4321",
    });
  });

  it("needs a type and all 4 digits", async () => {
    const { user, api } = await openAs(undefined, "/financial-accounts/new", routes);
    await user.click(await screen.findByRole("button", { name: "Add account" }));
    expect(await screen.findByText("Choose the type")).toBeInTheDocument();
    await choose(user, "Type", "Bank account");
    await user.type(screen.getByLabelText(/^Account name/), "Savings");
    await user.type(screen.getByLabelText(/^Last 4 digits/), "12");
    await user.click(screen.getByRole("button", { name: "Add account" }));
    expect(await screen.findByText(/never the whole number$/)).toBeInTheDocument();
    expect(api.to("POST /financial-accounts")).toHaveLength(0);
  });

  it("asks for no bank details of a cash account", async () => {
    const { user, api } = await openAs(undefined, "/financial-accounts/new", {
      ...routes,
      "POST /financial-accounts": () => ok(till, { message: "Account added" }),
    });
    await choose(user, "Type", "Bank account");
    await user.type(screen.getByLabelText("Bank name"), "Example Bank");
    await choose(user, "Type", "Cash account");
    expect(screen.queryByLabelText("Bank name")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Account name/), "Shop cash");
    await user.click(screen.getByRole("button", { name: "Add account" }));
    await waitFor(() =>
      expect(api.to("POST /financial-accounts")[0]?.body).toEqual({ kind: "CASH", name: "Shop cash" }),
    );
  });

  it("sends only what was changed, and shows a refusal next to its field", async () => {
    const message = "Another cash or bank account, possibly an inactive one, has this name";
    const { user, api } = await openAs(undefined, "/financial-accounts/bank/edit", {
      ...routes,
      "PATCH /financial-accounts/:id": () => fail(409, "ACCOUNT_NAME_EXISTS", message, [{ field: "name", message }]),
    });
    const name = await screen.findByLabelText(/^Account name/);
    expect(screen.getByLabelText("Type")).toBeDisabled();
    expect(screen.queryByLabelText(/balance/i)).not.toBeInTheDocument();
    await user.clear(name);
    await user.type(name, "Shop cash");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(name).toBeInvalid();
    expect(api.to("PATCH /financial-accounts/bank")[0]?.body).toEqual({ name: "Shop cash" });
  });
});

describe("activating and deactivating accounts", () => {
  it("says what stands in the way, and keeps the reason of the API", async () => {
    const message = "The balance of the account is not zero. Transfer the money first";
    const { user, api } = await openAs(undefined, "/financial-accounts/till", {
      ...routes,
      "POST /financial-accounts/:id/deactivate": () => fail(409, "ACCOUNT_NOT_EMPTY", message),
    });
    await user.click(await screen.findByRole("button", { name: "Deactivate" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Deactivate Shop cash?" });
    expect(dialog).toHaveTextContent("Its balance is ₹1,500.50. It has to be zero first");
    expect(dialog).toHaveTextContent("It is the default account of Cash");
    expect(api.to("POST /financial-accounts/till/deactivate")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Deactivate account" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Deactivate" })).toBeInTheDocument();
  });

  it("shows the status that the API saved", async () => {
    let status = "ACTIVE";
    const { user } = await openAs(undefined, "/financial-accounts/till", {
      ...routes,
      "GET /financial-accounts/till": () => ok({ ...till, balance: "0", defaultFor: [], status }),
      "POST /financial-accounts/:id/deactivate": () => ok({ ...till, status: (status = "INACTIVE") }),
      "POST /financial-accounts/:id/activate": () => ok({ ...till, status: (status = "ACTIVE") }),
    });
    await user.click(await screen.findByRole("button", { name: "Deactivate" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).not.toHaveTextContent("has to be zero");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate account" }));
    await user.click(await screen.findByRole("button", { name: "Activate" }));
    expect(await screen.findByRole("button", { name: "Deactivate" })).toBeInTheDocument();
  });
});

describe("account details", () => {
  it("shows the balance of the API and the last entries, newest first", async () => {
    const entries = Array.from({ length: 12 }, (_, index) =>
      entry({ id: `entry-${index}`, documentNumber: `RCT/26-27/000${10 + index}`, balance: String(100 + index) }),
    );
    const { api } = await openAs(undefined, "/financial-accounts/till", {
      ...routes,
      "GET /financial-accounts/:id/statement": ({ query }) => {
        const [page, size] = [Number(query.page), Number(query.pageSize)];
        return statement(entries.slice((page - 1) * size, page * size), entries.length);
      },
    });
    expect(await screen.findByText("Balance now")).toBeInTheDocument();
    expect(screen.getAllByText("₹1,500.50")).not.toHaveLength(0);
    expect(screen.getByText("Opening balance on 1 Dec 2026")).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Recent transactions" });
    await waitFor(() => expect(within(table).getAllByRole("link")).toHaveLength(10));
    const names = within(table)
      .getAllByRole("link")
      .map(({ textContent }) => textContent);
    expect(names[0]).toBe("RCT/26-27/00021");
    expect(names[9]).toBe("RCT/26-27/00012");
    expect(api.to("GET /financial-accounts/till/statement").at(-1)?.query).not.toHaveProperty("search");
  });

  it("leads to the opening balance that is missing", async () => {
    await openAs(undefined, "/financial-accounts/bank", routes);
    expect(await screen.findByRole("link", { name: "Enter the opening balance" })).toHaveAttribute(
      "href",
      "/account-adjustments/new?adjustmentType=OPENING_BALANCE&financialAccountId=bank",
    );
    expect(screen.getByText("•••• 4321")).toBeInTheDocument();
  });

  it("offers a user who may only look nothing to change", async () => {
    await openAs(VIEW, "/financial-accounts/bank", routes);
    expect(await screen.findByRole("link", { name: "Statement" })).toHaveAttribute(
      "href",
      "/account-statements?accountId=bank",
    );
    expect(screen.queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();
    const page = within(screen.getByRole("main"));
    expect(page.queryByRole("link", { name: /Edit|Transfer|opening balance|default/i })).not.toBeInTheDocument();
  });
});

describe("statement", () => {
  const PATH = "/account-statements?accountId=till";

  it("shows everything that moved money once, and leads to its document", async () => {
    const entries = [
      ["OPENING_BALANCE", "CBA/1", "ACCOUNT_ADJUSTMENT", "/account-adjustments/id-0", "Opening balance"],
      ["CUSTOMER_RECEIPT", "RCT/1", "PAYMENT", "/payments/id-1", "Customer receipt"],
      ["SUPPLIER_PAYMENT", "PAY/1", "PAYMENT", "/payments/id-2", "Supplier payment"],
      ["CUSTOMER_REFUND", "CRF/1", "PAYMENT", "/payments/id-3", "Customer refund"],
      ["SUPPLIER_REFUND", "SRF/1", "PAYMENT", "/payments/id-4", "Supplier refund"],
      ["EXPENSE", "EXP/1", "EXPENSE", "/expenses/id-5", "Expense"],
      ["TRANSFER", "TRF/1", "ACCOUNT_TRANSFER", "/account-transfers/id-6", "Transfer"],
      ["OWNER_WITHDRAWAL", "CBA/2", "ACCOUNT_ADJUSTMENT", "/account-adjustments/id-7", "Owner withdrawal"],
      ["REVERSAL", "EXP/2", "EXPENSE", "/expenses/id-8", "Reversal"],
    ] as const;
    await openAs(undefined, PATH, {
      ...routes,
      "GET /financial-accounts/:id/statement": () =>
        statement(
          entries.map(([type, documentNumber, document], index) =>
            entry({ id: `entry-${index}`, type, documentNumber, document: { type: document, id: `id-${index}` } }),
          ),
        ),
    });
    const table = await screen.findByRole("table", { name: "Statement entries" });
    await within(table).findByRole("link", { name: "CBA/1" });
    for (const [, number, , path, label] of entries) {
      const link = within(table).getByRole("link", { name: number });
      expect(link).toHaveAttribute("href", path);
      expect(link.closest("tr")).toHaveTextContent(label);
    }
    expect(within(table).getAllByRole("row")).toHaveLength(entries.length + 1);
  });

  it("shows the balances of the API for the whole period, and says that it is one page of it", async () => {
    const { user, api } = await openAs(undefined, `${PATH}&dateFrom=2026-12-01`, {
      ...routes,
      "GET /financial-accounts/:id/statement": ({ query }) =>
        statement([entry({ id: `entry-${query.page}`, balance: query.page === "2" ? "1500.50" : "777" })], 26),
    });
    // The balance after an entry is not worked out from the entries of the page.
    const row = await screen.findByRole("row", { name: /RCT/ });
    expect(row).toHaveTextContent("₹500.00");
    expect(row).toHaveTextContent("₹777.00");
    for (const [label, value] of [
      ["Opening balance", "₹1,000.00"],
      ["Money in", "₹700.50"],
      ["Money out", "₹200.00"],
      ["Closing balance", "₹1,500.50"],
    ] as const) {
      const term = screen.getByText(label, { selector: "dt" });
      expect(term.parentElement).toHaveTextContent(value);
    }
    expect(screen.getByText(/These figures cover all pages/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(api.to("GET /financial-accounts/till/statement").at(-1)?.query).toEqual({
        page: "2",
        pageSize: "25",
        dateFrom: "2026-12-01",
      }),
    );
  });

  it("marks what is from before the opening balance as not counted", async () => {
    await openAs(undefined, PATH, {
      ...routes,
      "GET /financial-accounts/:id/statement": () =>
        statement([entry({ counted: false, balance: null }), entry({ id: "entry-2" })]),
    });
    expect(await screen.findByText("Not counted")).toBeInTheDocument();
    expect(screen.getByText(/from before the opening balance, which already contains them/)).toBeInTheDocument();
  });

  it("shows an account that started empty as neither money in nor money out", async () => {
    await openAs(undefined, PATH, {
      ...routes,
      "GET /financial-accounts/:id/statement": () =>
        statement([entry({ type: "OPENING_BALANCE", documentNumber: "CBA/1", moneyIn: "0", balance: "0" })]),
    });
    const row = await screen.findByRole("row", { name: /CBA/ });
    expect(row).toHaveTextContent("₹0.00");
    expect(row).not.toHaveTextContent(/In ₹|Out ₹/);
  });

  it("starts with choosing an account, and offers no filter that the API does not have", async () => {
    const { user, api, location } = await openAs(undefined, "/account-statements", routes);
    expect(await screen.findByText("No account chosen")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /type/i })).not.toBeInTheDocument();
    await choose(user, "Account", "Shop cash");
    expect(await screen.findByRole("link", { name: "RCT/26-27/00001" })).toBeInTheDocument();
    expect(location()).toBe(PATH);
    expect(api.to("GET /financial-accounts/till/statement")).toHaveLength(1);
  });

  it("names documents without a link for users who may not open them", async () => {
    await openAs(VIEW, PATH, routes);
    expect(await screen.findByText("RCT/26-27/00001")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "RCT/26-27/00001" })).not.toBeInTheDocument();
  });
});

describe("default accounts", () => {
  const other = { id: "wallet", name: "Wallet", kind: "OTHER", status: "ACTIVE" };
  const withOther = { ...routes, "GET /payment-methods": () => ok([...METHODS, other]) };

  it("offers a method only the accounts that fit it", async () => {
    const { user } = await openAs(undefined, "/default-accounts", withOther);
    const row = await screen.findByRole("row", { name: /^UPI/ });
    expect(row).toHaveTextContent("Needs a bank account");
    expect(row).toHaveTextContent("Current account");
    expect(screen.getByRole("row", { name: /^Wallet/ })).toHaveTextContent("No active account");

    const optionsOf = async (method: string) => {
      await user.click(screen.getByRole("button", { name: `Change the default account of ${method}` }));
      await user.click(await screen.findByRole("combobox", { name: "Cash or bank account" }));
      const names = (await screen.findAllByRole("option")).map(({ textContent }) => textContent);
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      return names;
    };
    expect(await optionsOf("Cash")).toEqual(["Shop cash"]);
    expect(await optionsOf("UPI")).toEqual(["Current account"]);
    expect(await optionsOf("Wallet")).toEqual(["Shop cash", "Current account"]);
  });

  it("does not offer to change an inactive method", async () => {
    await openAs(undefined, "/default-accounts", withOther);
    const row = await screen.findByRole("row", { name: /^Old wallet/ });
    expect(row).toHaveTextContent("Inactive");
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  });

  it("saves the choice, and shows why the API refuses one", async () => {
    const message = "The business has no such active cash or bank account";
    let attempts = 0;
    const { user, api } = await openAs(undefined, "/default-accounts", {
      ...withOther,
      "PUT /financial-accounts/defaults/:id": () =>
        (attempts += 1) === 1
          ? fail(400, "ACCOUNT_NOT_AVAILABLE", message, [{ field: "financialAccountId", message }])
          : ok(till, { message: "Default account set" }),
    });
    await user.click(await screen.findByRole("button", { name: "Change the default account of Wallet" }));
    await user.click(screen.getByRole("button", { name: "Save default account" }));
    expect(await screen.findByText("Choose an account")).toBeInTheDocument();
    await choose(user, "Cash or bank account", "Shop cash");
    await user.click(screen.getByRole("button", { name: "Save default account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await user.click(screen.getByRole("button", { name: "Save default account" }));
    expect(await screen.findByText("Default account set")).toBeInTheDocument();
    expect(api.to("PUT /financial-accounts/defaults/wallet").at(-1)?.body).toEqual({ financialAccountId: "till" });
  });
});

describe("staff", () => {
  const STAFF = permissionsOf("STAFF");

  it.each([
    "/financial-accounts",
    "/financial-accounts/till",
    "/financial-accounts/new",
    "/account-statements?accountId=till",
    "/default-accounts",
    "/account-transfers",
    "/account-transfers/new",
    "/account-transfers/transfer-1",
    "/account-adjustments",
    "/account-adjustments/new",
    "/expenses",
    "/expenses/new",
    "/expenses/expense-1",
    "/expense-categories",
  ])("cannot open %s, and nothing is asked of the API", async (path) => {
    const { api } = await openAs(STAFF, path, routes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    const asked = api.calls.filter(({ path }) => /financial|account-|expense/.test(path));
    expect(asked).toEqual([]);
  });

  it("can choose an account for a receipt, without seeing what is in it", async () => {
    const { user, api } = await openAs(STAFF, "/customer-receipts/new?customerId=customer-1", routes);
    await choose(user, "Payment method", "UPI");
    expect(screen.getByRole("combobox", { name: "Cash or bank account" })).toHaveTextContent("Current account");
    expect(screen.queryByText(/Balance now/)).not.toBeInTheDocument();
    expect(api.to("GET /financial-accounts")).toHaveLength(0);
  });
});
