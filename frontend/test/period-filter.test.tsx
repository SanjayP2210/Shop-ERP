import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ok, page } from "./support/api";
import { choose } from "./support/cash-bank";
import { openAs } from "./support/render-app";
import { documentRoutes, figure } from "./support/reports";
import { customer } from "./support/records";

/** Only the clock: timers have to keep running. */
const itIs = (now: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
afterEach(() => {
  vi.useRealTimers();
});

const inZone = (timezone: string) => ({
  ...documentRoutes,
  "GET /business/settings": () => ok({ timezone, salesPricesIncludeTax: true }),
});
const period = () => screen.findByRole("combobox", { name: "Period" });

describe("period of a report", () => {
  it.each([
    ["Today", "2026-12-28", "2026-12-28"],
    ["Yesterday", "2026-12-27", "2026-12-27"],
    ["Last 7 days", "2026-12-22", "2026-12-28"],
    ["Last 15 days", "2026-12-14", "2026-12-28"],
  ])("%s asks the API for the days from %s to %s", async (label, dateFrom, dateTo) => {
    itIs("2026-12-28T06:00:00Z");
    const { user, api, location } = await openAs(undefined, "/sales-report", documentRoutes);
    await figure("Net sales");
    await choose(user, "Period", label);
    await waitFor(() => {
      for (const route of ["GET /sales", "GET /sales-returns"]) {
        expect(api.to(route).at(-1)?.query).toMatchObject({ dateFrom, dateTo });
      }
    });
    expect(location()).toBe(`/sales-report?dateFrom=${dateFrom}&dateTo=${dateTo}`);
    expect(await period()).toHaveTextContent(label);
    expect(screen.getByLabelText("From")).toHaveValue(dateFrom);
    expect(screen.getByLabelText("To")).toHaveValue(dateTo);
  });

  it.each([
    // The same moment, late in the evening of New Year's Eve in UTC.
    ["Asia/Kolkata", "2026-12-31"],
    ["America/New_York", "2026-12-30"],
  ])("counts the days of the business in %s", async (zone, yesterday) => {
    itIs("2026-12-31T20:00:00Z");
    const { user, location } = await openAs(undefined, "/sales-report", inZone(zone));
    await choose(user, "Period", "Yesterday");
    await waitFor(() => expect(location()).toBe(`/sales-report?dateFrom=${yesterday}&dateTo=${yesterday}`));
  });

  it("keeps what was clicked if two periods are the same days", async () => {
    itIs("2026-12-07T06:00:00Z");
    const { user, location } = await openAs(undefined, "/sales-report", documentRoutes);
    expect(await period()).toHaveTextContent("This month");
    await choose(user, "Period", "Last 7 days");
    await waitFor(() => expect(location()).toContain("dateFrom=2026-12-01&dateTo=2026-12-07"));
    expect(await period()).toHaveTextContent("Last 7 days");
  });

  it("takes any two dates, and says that they are custom", async () => {
    itIs("2026-12-28T06:00:00Z");
    const { user, api } = await openAs(undefined, "/sales-report", documentRoutes);
    await choose(user, "Period", "Custom date range");
    expect(await period()).toHaveTextContent("Custom date range");
    await user.clear(screen.getByLabelText("From"));
    await user.type(screen.getByLabelText("From"), "2026-12-02");
    await waitFor(() =>
      expect(api.to("GET /sales").at(-1)?.query).toMatchObject({ dateFrom: "2026-12-02", dateTo: "2026-12-28" }),
    );
    expect(await period()).toHaveTextContent("Custom date range");
  });

  it("can be chosen with the keyboard", async () => {
    itIs("2026-12-28T06:00:00Z");
    const { user, location } = await openAs(undefined, "/sales-report", documentRoutes);
    (await period()).focus();
    await user.keyboard("{Enter}");
    const yesterday = await screen.findByRole("option", { name: "Yesterday" });
    await user.keyboard("Yes");
    await waitFor(() => expect(yesterday).toHaveFocus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(location()).toBe("/sales-report?dateFrom=2026-12-27&dateTo=2026-12-27"));
  });
});

const statement = {
  party: { id: "customer-1", code: "CUS-0001", name: "Example Hospital" },
  openingBalance: "0",
  totalDebit: "0",
  totalCredit: "0",
  closingBalance: "0",
  entries: [],
};
const ledger = {
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata" }),
  "GET /customers/:id": () => ok(customer),
  "GET /outstanding/customers/:id": () => ok({ balance: "0", dueAmount: "0", creditAmount: "0" }),
  "GET /customers": () => page([customer]),
  "GET /customer-ledgers": () => page([]),
  "GET /customer-ledgers/:id": () => ok(statement, { meta: { page: 1, pageSize: 25, total: 0 } }),
};
const LEDGER = "/customer-ledger?customerId=customer-1";

describe("period of a ledger", () => {
  it("is all dates until one is chosen, and can be all dates again", async () => {
    itIs("2026-12-28T06:00:00Z");
    const { user, api, location } = await openAs(undefined, LEDGER, ledger);
    expect(await period()).toHaveTextContent("All dates");
    await waitFor(async () => expect(await period()).toBeEnabled());
    await choose(user, "Period", "Last 15 days");
    // The entries and their sums are about the same days.
    for (const route of ["GET /customer-ledgers", "GET /customer-ledgers/customer-1"]) {
      await waitFor(() =>
        expect(api.to(route).at(-1)?.query).toMatchObject({ dateFrom: "2026-12-14", dateTo: "2026-12-28" }),
      );
    }
    await choose(user, "Period", "All dates");
    await waitFor(() => expect(location()).toBe(LEDGER));
  });

  it("asks for nothing while the dates are the wrong way round", async () => {
    const { api } = await openAs(undefined, `${LEDGER}&dateFrom=2026-12-03&dateTo=2026-12-01`, ledger);
    expect(await screen.findByText("These dates are the wrong way round")).toBeInTheDocument();
    expect(api.to("GET /customer-ledgers/customer-1")).toHaveLength(0);
    expect(api.to("GET /customer-ledgers")).toHaveLength(0);
  });
});

describe("period of an account statement", () => {
  it("asks for nothing while the dates are the wrong way round", async () => {
    const { api } = await openAs(
      undefined,
      "/account-statements?accountId=till&dateFrom=2026-12-03&dateTo=2026-12-01",
      ledger,
    );
    expect(await screen.findByText("These dates are the wrong way round")).toBeInTheDocument();
    expect(await period()).toHaveTextContent("Custom date range");
    expect(api.to("GET /financial-accounts/till/statement")).toHaveLength(0);
  });
});
