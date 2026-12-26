import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok, page } from "./support/api";
import {
  adjustment,
  bank,
  cashBankRoutes as routes,
  choose,
  expense,
  keyOf,
  till,
  transfer,
} from "./support/cash-bank";
import { openAs } from "./support/render-app";

type Opened = Awaited<ReturnType<typeof openAs>>;

const NEGATIVE = "The cash account would be below zero, so something is not recorded.";

describe("list of transfers", () => {
  it("filters on the server, which has no search", async () => {
    const { user, api } = await openAs(undefined, "/account-transfers", routes);
    const row = await screen.findByRole("row", { name: /TRF/ });
    expect(row).toHaveTextContent("Shop cash");
    expect(row).toHaveTextContent("Current account");
    expect(row).toHaveTextContent("₹500.00");
    expect(row).toHaveTextContent("Test User");
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(api.to("GET /account-transfers")[0]?.query).toEqual({ page: "1", pageSize: "25", sortOrder: "desc" });

    await choose(user, "Account", "Shop cash");
    await choose(user, "Status", "Reversed");
    await choose(user, "Order", "Oldest first");
    await waitFor(() =>
      expect(api.to("GET /account-transfers").at(-1)?.query).toEqual({
        page: "1",
        pageSize: "25",
        financialAccountId: "till",
        status: "REVERSED",
        sortOrder: "asc",
      }),
    );
  });

  it("names a reversed one next to its number too, where phones have no status", async () => {
    const reversed = transfer({ id: "transfer-2", transferNumber: "TRF/26-27/00002", status: "REVERSED" });
    await openAs(undefined, "/account-transfers", {
      ...routes,
      "GET /account-transfers": () => page([reversed, transfer()]),
    });
    expect(await screen.findByRole("row", { name: /00002/ })).toHaveTextContent("Reversed · TRF/26-27/00002");
    expect(screen.getByRole("row", { name: /00001/ })).not.toHaveTextContent("Reversed");
  });

  it("offers a new one to users who may record but not look", async () => {
    const { api } = await openAs(["account-transactions:create"], "/account-transfers", routes);
    expect(await screen.findByText("You can record a transfer")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New transfer" })).toHaveAttribute("href", "/account-transfers/new");
    expect(api.to("GET /account-transfers")).toHaveLength(0);
  });
});

describe("new transfer", () => {
  const NEW = "/account-transfers/new?fromAccountId=till";
  const post = "POST /account-transfers";
  const withPost = (answer: () => Response | Promise<Response> = () => ok(transfer())) => ({
    ...routes,
    [post]: answer,
  });

  async function record({ user }: Opened, amount = "500") {
    await choose(user, "To account", "Current account");
    await user.type(screen.getByLabelText(/^Amount/), amount);
    await user.click(screen.getByRole("button", { name: "Review transfer" }));
    await user.click(await screen.findByRole("button", { name: "Record transfer" }));
  }

  it("sends what was reviewed, and shows the new balances of the API", async () => {
    let isRecorded = false;
    const opened = await openAs(undefined, NEW, {
      ...withPost(() => {
        isRecorded = true;
        return ok(transfer());
      }),
      "GET /financial-accounts": () =>
        // Not what the page could work out: somebody else has recorded something too.
        ok(
          isRecorded
            ? [
                { ...till, balance: "990.50" },
                { ...bank, balance: "240" },
              ]
            : [till, bank],
        ),
    });
    const { user, api } = opened;
    expect(await screen.findByText("Balance now: ₹1,500.50")).toBeInTheDocument();
    await choose(user, "To account", "Current account");
    await user.type(screen.getByLabelText(/^Amount/), "500.00");
    await user.type(screen.getByLabelText("Reference number"), "SLIP 7");
    await user.click(screen.getByRole("button", { name: "Review transfer" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Record this transfer?" });
    expect(dialog).toHaveTextContent("₹500.00 from Shop cash to Current account");
    expect(dialog).toHaveTextContent("cannot be edited afterwards, only reversed");
    expect(api.to(post)).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Record transfer" }));
    expect(await screen.findByText("TRF/26-27/00001 is recorded")).toBeInTheDocument();
    expect(await screen.findByText("₹990.50")).toBeInTheDocument();
    expect(screen.getByText("₹240.00")).toBeInTheDocument();
    expect(api.to(post)[0]?.body).toEqual({
      transferDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string,
      fromAccountId: "till",
      toAccountId: "bank",
      amount: "500.00",
      referenceNumber: "SLIP 7",
      notes: null,
    });
    expect(keyOf(api.to(post)[0])).toMatch(/^[0-9a-f]{32}$/);
  });

  it("needs two different accounts and an amount above 0", async () => {
    const { user, api } = await openAs(undefined, "/account-transfers/new", withPost());
    await choose(user, "To account", "Current account");
    await choose(user, "From account", "Current account");
    // The same account cannot get what it gives.
    expect(screen.getByRole("combobox", { name: "To account" })).toHaveTextContent("Choose an account…");
    await user.click(screen.getByRole("combobox", { name: "To account" }));
    expect((await screen.findAllByRole("option")).map(({ textContent }) => textContent)).toEqual(["Shop cash"]);
    await user.keyboard("{Escape}");
    await user.type(screen.getByLabelText(/^Amount/), "0.00");
    await user.click(screen.getByRole("button", { name: "Review transfer" }));
    expect(await screen.findByText("Choose the account that got the money")).toBeInTheDocument();
    expect(screen.getByText("Enter a number above 0")).toBeInTheDocument();
    expect(api.to(post)).toHaveLength(0);
  });

  it("asks before cash goes below zero, and then sends another request", async () => {
    const opened = await openAs(undefined, NEW, {
      ...routes,
      [post]: ({ body }) =>
        (body as { confirmNegativeBalance?: boolean }).confirmNegativeBalance
          ? ok(transfer({ amount: "9000" }))
          : fail(409, "NEGATIVE_CASH_BALANCE", NEGATIVE),
    });
    const { user, api } = opened;
    await record(opened, "9000");
    const dialog = await screen.findByRole("alertdialog", { name: "The cash account would be below zero" });
    expect(dialog).toHaveTextContent("Nothing was saved now");
    expect(api.to(post)).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: "Record it anyway" }));
    expect(await screen.findByText("TRF/26-27/00001 is recorded")).toBeInTheDocument();
    const [first, second] = api.to(post);
    expect(first?.body).not.toHaveProperty("confirmNegativeBalance");
    expect(second?.body).toMatchObject({ amount: "9000", confirmNegativeBalance: true });
    expect(keyOf(second)).not.toBe(keyOf(first));
  });

  it("does not record it if the user does not confirm", async () => {
    const opened = await openAs(
      undefined,
      NEW,
      withPost(() => fail(409, "NEGATIVE_CASH_BALANCE", NEGATIVE)),
    );
    await record(opened, "9000");
    await opened.user.click(await screen.findByRole("button", { name: "Do not record" }));
    expect(opened.api.to(post)).toHaveLength(1);
    expect(screen.getByLabelText(/^Amount/)).toBeEnabled();
  });

  it("lets a bank account be overdrawn without a question of its own", async () => {
    const opened = await openAs(undefined, "/account-transfers/new?fromAccountId=bank", withPost());
    const { user, api } = opened;
    expect(await screen.findByText("Balance now: -₹250.00")).toBeInTheDocument();
    await choose(user, "To account", "Shop cash");
    await user.type(screen.getByLabelText(/^Amount/), "99999");
    await user.click(screen.getByRole("button", { name: "Review transfer" }));
    await user.click(await screen.findByRole("button", { name: "Record transfer" }));
    expect(await screen.findByText("TRF/26-27/00001 is recorded")).toBeInTheDocument();
    expect(api.to(post)).toHaveLength(1);
  });

  it("shows what looks the same before it records another one", async () => {
    const same = transfer({ id: "transfer-7", transferNumber: "TRF/26-27/00007" });
    const opened = await openAs(undefined, NEW, {
      ...routes,
      "GET /account-transfers": () => page([transfer(), same]),
      "GET /expenses": () => ok([], { meta: { page: 1, pageSize: 25, total: 0, amount: "0" } }),
      [post]: ({ body }) =>
        (body as { confirmDuplicate?: boolean }).confirmDuplicate
          ? ok(transfer())
          : fail(409, "POSSIBLE_DUPLICATE", "TRF/26-27/00007 looks the same. Send confirmDuplicate if …"),
    });
    const { user, api } = opened;
    await record(opened);
    const dialog = await screen.findByRole("alertdialog", { name: "Is this another one?" });
    const link = await within(dialog).findByRole("link", { name: "TRF/26-27/00007" });
    expect(link).toHaveAttribute("href", "/account-transfers/transfer-7");
    expect(link).toHaveAttribute("target", "_blank");
    expect(dialog).toHaveTextContent("₹500.00 · 20 Dec 2026 · Shop cash to Current account");
    await user.click(within(dialog).getByRole("button", { name: "Record it as another one" }));
    await screen.findByText("TRF/26-27/00001 is recorded");
    expect(api.to(post)[1]?.body).toMatchObject({ confirmDuplicate: true });
  });

  it("names an expense with the same bank reference, and only its number if it may not be seen", async () => {
    const refusal = () => fail(409, "POSSIBLE_DUPLICATE", "EXP/26-27/00001 looks the same. Send confirmDuplicate …");
    const opened = await openAs(undefined, NEW, withPost(refusal));
    await record(opened);
    const dialog = await screen.findByRole("alertdialog", { name: "Is this another one?" });
    expect(await within(dialog).findByRole("link", { name: "EXP/26-27/00001" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent("₹1,180.00 · 20 Dec 2026 · Rent, Example Landlord");
    expect(opened.api.to("GET /expenses")[0]?.query).toMatchObject({ search: "EXP/26-27/00001" });
  });

  it("names only the number to users who may not look it up", async () => {
    const opened = await openAs(
      ["account-transactions:create"],
      NEW,
      withPost(() => fail(409, "POSSIBLE_DUPLICATE", "EXP/26-27/00001 looks the same. Send confirmDuplicate …")),
    );
    await record(opened);
    const dialog = await screen.findByRole("alertdialog", { name: "Is this another one?" });
    expect(dialog).toHaveTextContent("EXP/26-27/00001");
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
    expect(opened.api.to("GET /expenses")).toHaveLength(0);
    expect(opened.api.to("GET /account-transfers")).toHaveLength(0);
    expect(opened.api.to("GET /financial-accounts")).toHaveLength(0);
  });

  it("sends nothing by itself after a lost answer, and then only the same request", async () => {
    let attempts = 0;
    const opened = await openAs(
      undefined,
      NEW,
      withPost(() => ((attempts += 1) === 1 ? fail(504, "GATEWAY_TIMEOUT", "No answer") : ok(transfer()))),
    );
    const { user, api } = opened;
    await record(opened);
    expect(await screen.findByText("This transfer may already be recorded")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "From account" })).toBeDisabled();
    expect(screen.getByLabelText(/^Amount/)).toBeDisabled();
    expect(screen.getByRole("link", { name: "Look in the statement" })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/account-statements\?accountId=till&dateFrom=/) as string,
    );
    expect(api.to(post)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Send the same transfer again" }));
    expect(await screen.findByText("TRF/26-27/00001 is recorded")).toBeInTheDocument();
    const [first, second] = api.to(post);
    expect(keyOf(second)).toBe(keyOf(first));
    expect(second?.body).toEqual(first?.body);
  });

  it("records once, however often the button is pressed", async () => {
    let answer: (response: Response) => void = () => undefined;
    const opened = await openAs(
      undefined,
      NEW,
      withPost(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    const { user, api } = opened;
    await record(opened);
    const button = screen.getByRole("button", { name: "Record transfer" });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(api.to(post)).toHaveLength(1);
    answer(ok(transfer()));
    expect(await screen.findByText("TRF/26-27/00001 is recorded")).toBeInTheDocument();
    expect(api.to(post)).toHaveLength(1);
  });

  it("puts a refusal next to its field", async () => {
    const message = "The business has no such active cash or bank account";
    const opened = await openAs(
      undefined,
      NEW,
      withPost(() => fail(400, "ACCOUNT_NOT_AVAILABLE", message, [{ field: "toAccountId", message }])),
    );
    await record(opened);
    // Also above the buttons, because the field may be out of sight.
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    const field = screen.getByRole("combobox", { name: "To account" });
    expect(field).toBeInvalid();
    expect(field).toHaveAccessibleDescription(message);
  });
});

describe("transfer details", () => {
  const PATH = "/account-transfers/transfer-1";
  const reverse = "POST /account-transfers/transfer-1/reverse";

  it("reverses with a reason, and never edits or deletes", async () => {
    let status = {};
    const { user, api } = await openAs(undefined, PATH, {
      ...routes,
      "GET /account-transfers/:id": () => ok(transfer(status)),
      "POST /account-transfers/:id/reverse": () => {
        status = {
          status: "REVERSED",
          reversedAt: "2026-12-26T10:00:00.000Z",
          reversedById: "user-1",
          reversalReason: "Typed twice",
        };
        return ok(transfer(status));
      },
    });
    await user.click(await screen.findByRole("button", { name: "Reverse" }));
    expect(screen.queryByRole("button", { name: /Edit|Delete/ })).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "Reverse TRF/26-27/00001?" });
    expect(dialog).toHaveTextContent("Current account goes down, and Shop cash goes up");
    expect(dialog).toHaveTextContent("It stays on record");
    await user.click(within(dialog).getByRole("button", { name: "Reverse transfer" }));
    expect(await within(dialog).findByText("This field is required")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Reason/), "Typed twice");
    await user.click(within(dialog).getByRole("button", { name: "Reverse transfer" }));
    expect(await screen.findByText(/Reversed on .* by Test User: Typed twice/)).toBeInTheDocument();
    expect(api.to(reverse).map(({ body }) => body)).toEqual([{ reason: "Typed twice" }]);
    expect(screen.queryByRole("button", { name: "Reverse" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "TRF/26-27/00001" })).toBeInTheDocument();
  });

  it("asks whether money moves now when the API needs to know", async () => {
    const { user, api } = await openAs(undefined, PATH, {
      ...routes,
      "POST /account-transfers/:id/reverse": ({ body }) =>
        "moneyMoved" in (body as object)
          ? ok(transfer({ status: "REVERSED" }))
          : fail(409, "MONEY_MOVED_REQUIRED", "Send moneyMoved"),
    });
    await user.click(await screen.findByRole("button", { name: "Reverse" }));
    expect(screen.queryByText(/Does money move now/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Reason/), "Never happened");
    await user.click(screen.getByRole("button", { name: "Reverse transfer" }));
    expect(await screen.findByText(/opening balance of one of its accounts/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reverse transfer" }));
    expect(await screen.findByText("Answer this question")).toBeInTheDocument();
    expect(api.to(reverse)).toHaveLength(1);
    await user.click(screen.getByRole("radio", { name: "No, the money never moved" }));
    await user.click(screen.getByRole("button", { name: "Reverse transfer" }));
    await waitFor(() => expect(api.to(reverse)).toHaveLength(2));
    expect(api.to(reverse)[1]?.body).toEqual({ reason: "Never happened", moneyMoved: false });
  });

  it("offers no reversal without its permission", async () => {
    await openAs(["financial-accounts:view", "inventory:view-cost"], PATH, routes);
    expect(await screen.findByRole("heading", { name: "TRF/26-27/00001" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reverse" })).not.toBeInTheDocument();
  });
});

describe("list of adjustments", () => {
  it("shows which way the money went, and filters on the server", async () => {
    const { user, api } = await openAs(undefined, "/account-adjustments", {
      ...routes,
      "GET /account-adjustments": () =>
        page([
          adjustment(),
          adjustment({ id: "in", adjustmentType: "OWNER_CONTRIBUTION", direction: "IN", amount: "5000" }),
        ]),
    });
    expect(await screen.findByRole("row", { name: /Count difference/ })).toHaveTextContent("-₹20.00");
    expect(screen.getByRole("row", { name: /Owner contribution/ })).toHaveTextContent("+₹5,000.00");
    await choose(user, "Type", "Owner withdrawal");
    await waitFor(() =>
      expect(api.to("GET /account-adjustments").at(-1)?.query).toMatchObject({ adjustmentType: "OWNER_WITHDRAWAL" }),
    );
  });
});

describe("new adjustment", () => {
  const NEW = "/account-adjustments/new?financialAccountId=till";
  const post = "POST /account-adjustments";
  const withPost = (values: object = {}) => ({ ...routes, [post]: () => ok(adjustment(values)) });

  async function record({ user }: Opened) {
    await user.click(screen.getByRole("button", { name: "Review adjustment" }));
    await user.click(await screen.findByRole("button", { name: "Record adjustment" }));
  }

  it("does not ask for a direction that the type decides", async () => {
    const opened = await openAs(undefined, NEW, withPost({ adjustmentType: "OWNER_WITHDRAWAL", amount: "300" }));
    const { user, api } = opened;
    await choose(user, "Type", "Owner withdrawal");
    expect(screen.getByText(/It always decreases the balance/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Which way" })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Amount/), "300");
    await user.type(screen.getByLabelText(/^Notes/), "For the house");
    await user.click(screen.getByRole("button", { name: "Review adjustment" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Record this adjustment?" });
    expect(dialog).toHaveTextContent("The balance of Shop cash goes down by ₹300.00.");
    await user.click(within(dialog).getByRole("button", { name: "Record adjustment" }));
    expect(await screen.findByText("CBA/26-27/00002 is recorded")).toBeInTheDocument();
    expect(await screen.findByText("Balance of Shop cash now")).toBeInTheDocument();
    expect(api.to(post)[0]?.body).toEqual({
      adjustmentType: "OWNER_WITHDRAWAL",
      adjustmentDate: expect.any(String) as string,
      financialAccountId: "till",
      amount: "300",
      notes: "For the house",
    });
    expect(keyOf(api.to(post)[0])).toMatch(/^[0-9a-f]{32}$/);
  });

  it("needs a direction, an amount and notes for a counted difference", async () => {
    const opened = await openAs(undefined, NEW, withPost());
    const { user, api } = opened;
    await user.click(await screen.findByRole("button", { name: "Review adjustment" }));
    expect(await screen.findByText("Choose the type")).toBeInTheDocument();
    await choose(user, "Type", "Count difference");
    await user.type(screen.getByLabelText(/^Difference/), "0");
    await user.click(screen.getByRole("button", { name: "Review adjustment" }));
    expect(await screen.findByText("Say why this is recorded")).toBeInTheDocument();
    expect(screen.getByText("Enter a number above 0")).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/^Difference/));
    await user.type(screen.getByLabelText(/^Difference/), "20");
    await user.type(screen.getByLabelText(/^Notes/), "Counted");
    await user.click(screen.getByRole("button", { name: "Review adjustment" }));
    expect(await screen.findByText("Choose which way the money went")).toBeInTheDocument();
    expect(api.to(post)).toHaveLength(0);
    await choose(user, "Which way", "There is less than recorded");
    await record(opened);
    await screen.findByText("CBA/26-27/00002 is recorded");
    expect(api.to(post)[0]?.body).toMatchObject({ direction: "OUT", amount: "20", notes: "Counted" });
  });

  it("records an empty opening balance, without a direction for cash", async () => {
    const PATH = "/account-adjustments/new?adjustmentType=OPENING_BALANCE&financialAccountId=till";
    const opened = await openAs(undefined, PATH, {
      ...withPost({ adjustmentType: "OPENING_BALANCE", direction: "IN", amount: "0", notes: null }),
      "GET /financial-accounts": () => ok([{ ...till, openingBalance: null }, bank]),
    });
    const { user, api } = opened;
    await user.type(await screen.findByLabelText(/^Amount/), "0");
    expect(screen.queryByRole("combobox", { name: "What the amount is" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review adjustment" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Shop cash starts that day with ₹0.00.");
    expect(dialog).toHaveTextContent("Everything before this day no longer counts");
    await user.click(within(dialog).getByRole("button", { name: "Record adjustment" }));
    await screen.findByText("CBA/26-27/00002 is recorded");
    expect(api.to(post)[0]?.body).toEqual({
      adjustmentType: "OPENING_BALANCE",
      adjustmentDate: expect.any(String) as string,
      financialAccountId: "till",
      amount: "0",
      notes: null,
    });
  });

  it("lets only a bank account start overdrawn", async () => {
    const PATH = "/account-adjustments/new?adjustmentType=OPENING_BALANCE&financialAccountId=bank";
    const opened = await openAs(undefined, PATH, withPost({ adjustmentType: "OPENING_BALANCE" }));
    const { user, api } = opened;
    await choose(user, "What the amount is", "The account was overdrawn");
    await user.type(screen.getByLabelText(/^Amount/), "0");
    await user.click(screen.getByRole("button", { name: "Review adjustment" }));
    expect(await screen.findByText("Enter how much the account was overdrawn")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Amount/), "{Backspace}250");
    await user.click(screen.getByRole("button", { name: "Review adjustment" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Current account starts that day with -₹250.00.");
    await user.click(screen.getByRole("button", { name: "Record adjustment" }));
    await waitFor(() => expect(api.to(post)[0]?.body).toMatchObject({ direction: "OUT", amount: "250" }));
  });

  it("warns about an opening balance that already exists", async () => {
    await openAs(
      undefined,
      "/account-adjustments/new?adjustmentType=OPENING_BALANCE&financialAccountId=till",
      withPost(),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "already has an opening balance of ₹1,000.00 from 1 Dec 2026",
    );
    expect(screen.getByRole("link", { name: "Reverse the first one" })).toHaveAttribute(
      "href",
      "/account-adjustments/adjustment-1",
    );
  });

  it("asks before cash goes below zero", async () => {
    const opened = await openAs(undefined, NEW, {
      ...routes,
      [post]: ({ body }) =>
        (body as { confirmNegativeBalance?: boolean }).confirmNegativeBalance
          ? ok(adjustment())
          : fail(409, "NEGATIVE_CASH_BALANCE", NEGATIVE),
    });
    const { user, api } = opened;
    await choose(user, "Type", "Owner withdrawal");
    await user.type(screen.getByLabelText(/^Amount/), "9999");
    await user.type(screen.getByLabelText(/^Notes/), "For the house");
    await record(opened);
    await user.click(await screen.findByRole("button", { name: "Record it anyway" }));
    await screen.findByText("CBA/26-27/00002 is recorded");
    expect(api.to(post)[1]?.body).toMatchObject({ confirmNegativeBalance: true });
  });

  it("lets a bank account go below zero without a question of its own", async () => {
    const opened = await openAs(undefined, "/account-adjustments/new?financialAccountId=bank", withPost());
    const { user, api } = opened;
    await choose(user, "Type", "Owner withdrawal");
    await user.type(screen.getByLabelText(/^Amount/), "9999");
    await user.type(screen.getByLabelText(/^Notes/), "For the house");
    await record(opened);
    await screen.findByText("CBA/26-27/00002 is recorded");
    expect(api.to(post)).toHaveLength(1);
  });
});

describe("adjustment details", () => {
  it("reverses an adjustment with a reason", async () => {
    const { user, api } = await openAs(undefined, "/account-adjustments/adjustment-2", {
      ...routes,
      "POST /account-adjustments/:id/reverse": () => ok(adjustment({ status: "REVERSED" })),
    });
    await user.click(await screen.findByRole("button", { name: "Reverse" }));
    expect(screen.queryByRole("button", { name: /Edit|Delete/ })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("The whole adjustment of -₹20.00 is taken back");
    await user.type(screen.getByLabelText(/^Reason/), "Counted again");
    await user.click(screen.getByRole("button", { name: "Reverse adjustment" }));
    await waitFor(() =>
      expect(api.to("POST /account-adjustments/adjustment-2/reverse")[0]?.body).toEqual({ reason: "Counted again" }),
    );
  });

  it("says what reversing an opening balance means, and leads to the next one", async () => {
    const opening = { adjustmentType: "OPENING_BALANCE", direction: "IN", amount: "1000", notes: null };
    let status = "POSTED";
    const { user } = await openAs(undefined, "/account-adjustments/adjustment-1", {
      ...routes,
      "GET /account-adjustments/:id": () => ok(adjustment({ ...opening, status, reversalReason: "Wrong" })),
      "POST /account-adjustments/:id/reverse": () => ok(adjustment({ ...opening, status: (status = "REVERSED") })),
    });
    await user.click(await screen.findByRole("button", { name: "Reverse" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("everything that was ever recorded in the account counts");
    await user.type(screen.getByLabelText(/^Reason/), "Wrong");
    await user.click(screen.getByRole("button", { name: "Reverse adjustment" }));
    expect(await screen.findByRole("link", { name: "Enter the correct opening balance" })).toHaveAttribute(
      "href",
      "/account-adjustments/new?adjustmentType=OPENING_BALANCE&financialAccountId=till",
    );
  });
});

describe("receipts and expenses with the same bank reference", () => {
  it("shows the expense that looks like a new receipt", async () => {
    const { user } = await openAs(undefined, "/customer-receipts/new?customerId=customer-1", {
      ...routes,
      "GET /expenses": () => ok([expense()], { meta: { page: 1, pageSize: 100, total: 1, amount: "1180" } }),
      "POST /customer-receipts": () =>
        fail(409, "POSSIBLE_DUPLICATE", "EXP/26-27/00001 looks the same. Send confirmDuplicate …"),
    });
    await user.type(await screen.findByLabelText(/^Amount/), "1180");
    await choose(user, "Payment method", "UPI");
    await user.type(screen.getByLabelText("Reference number"), "UTR9");
    await user.click(screen.getByRole("button", { name: "Review receipt" }));
    await user.click(await screen.findByRole("button", { name: "Record receipt" }));
    expect(await screen.findByRole("link", { name: "EXP/26-27/00001" })).toHaveAttribute("href", "/expenses/expense-1");
  });
});
