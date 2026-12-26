import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok } from "./support/api";
import { cashBankRoutes as routes, expense, keyOf } from "./support/cash-bank";
import { POST, fill, record, withPost } from "./support/expense-form";
import { openAs } from "./support/render-app";

describe("recording an expense", () => {
  it("shows the expense that looks the same, and records another one only when told to", async () => {
    const opened = await openAs(undefined, "/expenses/new", {
      ...routes,
      "GET /expenses": () =>
        ok([expense({ id: "expense-2", expenseNumber: "EXP/26-27/00002" }), expense()], {
          meta: { page: 1, pageSize: 100, total: 2, amount: "2360" },
        }),
      [POST]: ({ body }) =>
        (body as { confirmDuplicate?: boolean }).confirmDuplicate
          ? ok(expense())
          : fail(409, "POSSIBLE_DUPLICATE", "EXP/26-27/00001 looks the same. Send confirmDuplicate …"),
    });
    const { user, api } = opened;
    await fill(opened);
    await record(opened);
    const dialog = await screen.findByRole("alertdialog", { name: "Is this another one?" });
    expect(dialog).toHaveTextContent("An expense that looks the same");
    const link = await within(dialog).findByRole("link", { name: "EXP/26-27/00001" });
    expect(link).toHaveAttribute("href", "/expenses/expense-1");
    expect(dialog).toHaveTextContent("₹1,180.00 · 20 Dec 2026 · Rent, Example Landlord");
    expect(api.to(POST)).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: "Record it as another one" }));
    await screen.findByText("EXP/26-27/00001 is recorded");
    expect(api.to(POST)[0]?.body).not.toHaveProperty("confirmDuplicate");
    expect(api.to(POST)[1]?.body).toMatchObject({ confirmDuplicate: true });
  });

  it("asks before cash goes below zero, also after a duplicate was confirmed", async () => {
    type Confirmed = { confirmDuplicate?: boolean; confirmNegativeBalance?: boolean };
    const opened = await openAs(undefined, "/expenses/new", {
      ...routes,
      [POST]: ({ body }) => {
        const { confirmDuplicate, confirmNegativeBalance } = body as Confirmed;
        if (!confirmDuplicate) return fail(409, "POSSIBLE_DUPLICATE", "EXP/26-27/00001 looks the same. Send …");
        if (!confirmNegativeBalance) return fail(409, "NEGATIVE_CASH_BALANCE", "The cash account would be below zero");
        return ok(expense());
      },
    });
    const { user, api } = opened;
    await fill(opened, "9000", "Cash");
    await record(opened);
    await user.click(await screen.findByRole("button", { name: "Record it as another one" }));
    await user.click(await screen.findByRole("button", { name: "Record it anyway" }));
    await screen.findByText("EXP/26-27/00001 is recorded");
    expect(api.to(POST)[2]?.body).toMatchObject({ confirmDuplicate: true, confirmNegativeBalance: true });
    expect(new Set(api.to(POST).map(keyOf)).size).toBe(3);
  });

  it("sends only the same request again after a lost answer", async () => {
    let attempts = 0;
    const opened = await openAs(
      undefined,
      "/expenses/new",
      withPost(() => ((attempts += 1) === 1 ? fail(504, "GATEWAY_TIMEOUT", "No answer") : ok(expense()))),
    );
    const { user, api } = opened;
    await fill(opened);
    await record(opened);
    expect(await screen.findByText("This expense may already be recorded")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Amount paid/)).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Category" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "GST on the bill" })).toBeDisabled();
    expect(api.to(POST)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Send the same expense again" }));
    await screen.findByText("EXP/26-27/00001 is recorded");
    const [first, second] = api.to(POST);
    expect(keyOf(second)).toBe(keyOf(first));
    expect(second?.body).toEqual(first?.body);
  });
});
