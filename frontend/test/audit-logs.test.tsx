import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RECORD_TYPES, actionLabel, actionOptions, moduleOf } from "@/features/audit-logs/labels";
import { today } from "@/lib/format";
import { fail, ok, page, permissionsOf } from "./support/api";
import { openAs } from "./support/render-app";

const PATH = "/audit-logs";
const LIST = "GET /audit-logs";
const ONE = "GET /audit-logs/:id";
const VIEW = ["audit-logs:view"];
const SALE = "0193f39e-2222-7000-8000-000000000002";
const OTHER = "0193f39e-3333-7000-8000-000000000003";

const record = (id: string, values: Record<string, unknown> = {}) => ({
  id,
  createdAt: "2026-12-27T09:14:03.512Z",
  userId: "user-1",
  action: "sale.cancel",
  entityType: "sale",
  entityId: SALE,
  ...values,
});
const details = (values: Record<string, unknown> = {}) => ({
  ...record("log-1"),
  requestId: "request-7",
  valuesWithheld: false,
  before: { status: "CONFIRMED" },
  after: { status: "CANCELLED" },
  ...values,
});
const listOf = (...rows: unknown[]) => ({ [LIST]: () => page(rows) });

/** Once it has rows, not while it is loading. */
const table = async () => {
  await screen.findAllByRole("link", { name: /History of record/ });
  return screen.getByRole("table", { name: "Audit log" });
};
const values = () => screen.findByRole("table", { name: "Values" });
const rowOf = (within_: HTMLElement, field: string) =>
  within(within_)
    .getByRole("rowheader", { name: new RegExp(`^${field}`) })
    .closest("tr")!;
const daysAgo = (days: number) => today(undefined, new Date(Date.now() - days * 24 * 60 * 60 * 1000));
/** The query of the latest request for the list. */
const lastQuery = (api: { to: (route: string) => { query: Record<string, string> }[] }) => api.to(LIST).at(-1)?.query;

describe("audit log list", () => {
  it("asks for the last 30 days, and shows each record with readable names", async () => {
    const { api } = await openAs(VIEW, PATH, listOf(record("log-1"), record("log-2", { userId: null })));
    const rows = within(await table())
      .getAllByRole("row")
      .slice(1);
    expect(lastQuery(api)).toEqual({ page: "1", pageSize: "25", from: daysAgo(29) });
    expect(rows[0]).toHaveTextContent("Test User");
    expect(rows[0]).toHaveTextContent("Sales bill cancelled");
    expect(rows[0]).toHaveTextContent("Sales");
    expect(rows[1]).toHaveTextContent("Operator");
    expect(within(rows[0]!).getAllByRole("link")[0]).toHaveAttribute("href", "/audit-logs/log-1");
    // Without the permission to see users, their names are not asked for and cannot be chosen.
    expect(api.calls.map(({ path }) => path)).not.toContain("/business/members");
    expect(screen.queryByRole("combobox", { name: /^User/ })).not.toBeInTheDocument();
  });

  it("names other users, and filters by one of them", async () => {
    const { api, user } = await openAs(["audit-logs:view", "users:view"], PATH, {
      ...listOf(record("log-1", { userId: "0193e0aa-1111-7000-8000-000000000001" })),
      "GET /business/members": () =>
        page([{ user: { id: "0193e0aa-1111-7000-8000-000000000001", name: "Asha Mehta" } }]),
    });
    expect(await within(await table()).findByText("Asha Mehta")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "User" }));
    await user.click(await screen.findByRole("option", { name: "Asha Mehta" }));
    await waitFor(() => expect(lastQuery(api)?.userId).toBe("0193e0aa-1111-7000-8000-000000000001"));
  });

  it("combines the filters of record type, action and record ID", async () => {
    const { api, user, location } = await openAs(VIEW, PATH, listOf(record("log-1")));
    await table();
    const id = screen.getByRole("textbox", { name: "Record ID" });
    expect(id).toBeDisabled();

    await user.click(screen.getByRole("combobox", { name: "Record type" }));
    await user.click(await screen.findByRole("option", { name: "Sales bill" }));
    await user.click(screen.getByRole("combobox", { name: "Action" }));
    expect(screen.queryByRole("option", { name: /Product created/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /Sales bill cancelled/ }));
    await waitFor(() => expect(lastQuery(api)).toMatchObject({ entityType: "sale", action: "sale.cancel" }));

    const before = api.to(LIST).length;
    await user.type(id, "0193");
    expect(id).toHaveAttribute("aria-invalid", "true");
    expect(api.to(LIST)).toHaveLength(before);
    await user.clear(id);
    await user.click(id);
    await user.paste(SALE);
    // The history of one record is wanted as a whole, so the last 30 days are not applied to it.
    await waitFor(() =>
      expect(lastQuery(api)).toEqual({
        page: "1",
        pageSize: "25",
        entityType: "sale",
        action: "sale.cancel",
        entityId: SALE,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    await waitFor(() => expect(location()).toBe(PATH));
    expect(screen.getByLabelText("From")).toHaveValue(daysAgo(29));
    expect(id).toBeDisabled();
  });

  it("drops an action and an ID that do not fit another record type", async () => {
    const { api, user } = await openAs(
      VIEW,
      `${PATH}?entityType=sale&action=sale.cancel&entityId=${SALE}`,
      listOf(record("log-1")),
    );
    await table();
    await user.click(screen.getByRole("combobox", { name: "Record type" }));
    await user.click(await screen.findByRole("option", { name: "Product" }));
    await waitFor(() =>
      expect(lastQuery(api)).toEqual({ page: "1", pageSize: "25", from: daysAgo(29), entityType: "product" }),
    );
  });

  it("filters by dates, and can show all dates", async () => {
    const { api, user } = await openAs(VIEW, PATH, listOf(record("log-1")));
    await table();
    const from = screen.getByLabelText("From");
    await user.clear(from);
    await waitFor(() => expect(lastQuery(api)).toEqual({ page: "1", pageSize: "25" }));
    await user.type(screen.getByLabelText("To"), "2026-12-20");
    await waitFor(() => expect(lastQuery(api)).toEqual({ page: "1", pageSize: "25", to: "2026-12-20" }));
  });

  it("pages on the server, and starts again at the first page when a filter changes", async () => {
    const { api, user, location } = await openAs(VIEW, PATH, { [LIST]: () => page([record("log-1")], 60) });
    await table();
    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(lastQuery(api)?.page).toBe("2"));
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(location()).toBe(PATH));
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await user.click(screen.getByRole("combobox", { name: "Record type" }));
    await user.click(await screen.findByRole("option", { name: "Supplier" }));
    await waitFor(() => expect(lastQuery(api)).toMatchObject({ page: "1", entityType: "supplier" }));
  });

  it("sends nothing that the API would refuse, whatever the link says", async () => {
    const { api } = await openAs(
      VIEW,
      `${PATH}?userId=1&action=DROP&entityType=Sale!&entityId=${SALE}&dateFrom=soon&tenantId=other&search=x&page=-2`,
      listOf(),
    );
    await screen.findByText("No changes in the last 30 days");
    expect(lastQuery(api)).toEqual({ page: "1", pageSize: "25", from: daysAgo(29) });
  });

  it("shows the history of a record from its ID", async () => {
    const { api, user } = await openAs(VIEW, PATH, listOf(record("log-1", { entityId: OTHER })));
    await user.click(await screen.findByRole("link", { name: `History of record ${OTHER}` }));
    await waitFor(() =>
      expect(lastQuery(api)).toEqual({ page: "1", pageSize: "25", entityType: "sale", entityId: OTHER }),
    );
  });

  it("says when there is nothing recently, and offers all dates", async () => {
    const { api, user } = await openAs(VIEW, PATH, listOf());
    await user.click(await screen.findByRole("button", { name: "Show all dates" }));
    expect(await screen.findByText("No records yet")).toBeInTheDocument();
    expect(lastQuery(api)).toEqual({ page: "1", pageSize: "25" });
  });

  it("offers to clear filters that match nothing", async () => {
    await openAs(VIEW, `${PATH}?entityType=brand`, listOf());
    expect(await screen.findByText("Nothing matches")).toBeInTheDocument();
  });

  it("shows loading, then an error with a way to try again", async () => {
    let isDown = true;
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    const { user } = await openAs(VIEW, PATH, {
      [LIST]: async () => {
        await waiting;
        return isDown ? fail(500, "INTERNAL_ERROR", "Something failed") : page([record("log-1")]);
      },
    });
    expect(await screen.findByRole("table", { name: "Audit log" })).toHaveAttribute("aria-busy", "true");
    answer();
    expect(await screen.findByText("Something failed")).toBeInTheDocument();
    isDown = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /History of record/ })).toBeInTheDocument();
  });

  it("shows that access was refused if the API says so", async () => {
    await openAs(VIEW, PATH, { [LIST]: () => fail(403, "FORBIDDEN", "Forbidden") });
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });

  it.each([
    ["staff", PATH],
    ["staff, on one record", `${PATH}/log-1`],
  ])("refuses %s, and requests nothing", async (_who, path) => {
    const { api } = await openAs(permissionsOf("STAFF"), path, {});
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.calls.map((call) => call.path)).toEqual(["/auth/refresh"]);
    expect(screen.queryByRole("link", { name: "Audit Logs" })).not.toBeInTheDocument();
  });
});

describe("audit record", () => {
  const open = (values_: Record<string, unknown> = {}, permissions: readonly string[] = VIEW) =>
    openAs(permissions, `${PATH}/log-1`, { [ONE]: () => ok(details(values_)) });

  it("is opened from the list, and can only be read", async () => {
    const { user } = await openAs(VIEW, PATH, { ...listOf(record("log-1")), [ONE]: () => ok(details()) });
    await user.click(within(await table()).getAllByRole("link")[0]!);
    const comparison = await values();
    expect(screen.getByRole("heading", { level: 1, name: "Sales bill cancelled" })).toBeInTheDocument();
    const status = rowOf(comparison, "Status");
    expect(status).toHaveTextContent("Changed");
    expect(
      within(status)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["CONFIRMED", "CANCELLED"]);
    const main = within(screen.getByRole("main"));
    expect(main.getByText("request-7")).toBeInTheDocument();
    expect(main.getByText(SALE)).toBeInTheDocument();
    expect(main.queryByRole("button")).not.toBeInTheDocument();
    expect(main.queryByRole("textbox")).not.toBeInTheDocument();
    expect(main.getByRole("link", { name: "All changes of this record" })).toHaveAttribute(
      "href",
      `/audit-logs?entityType=sale&entityId=${SALE}`,
    );
  });

  it("shows nested values, lists, nothing and what was not recorded", async () => {
    await open({
      before: { notes: null, tags: [], lines: '[{"quantity":"2"}]', isActive: true },
      after: { notes: "", tags: ["a", "b"], lines: '[{"quantity":"3"}]', isActive: true, address: { city: "Surat" } },
    });
    const comparison = await values();
    const cells = (field: string) =>
      within(rowOf(comparison, field))
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
    expect(cells("Notes")).toEqual(["None", "Empty"]);
    expect(cells("Tags")).toEqual(["Empty list", "ab"]);
    expect(cells("Lines")).toEqual(["Quantity:2", "Quantity:3"]);
    expect(cells("Address")).toEqual(["Not recorded", "City:Surat"]);
    expect(cells("Is active")).toEqual(["Yes", "Yes"]);
    expect(rowOf(comparison, "Is active")).not.toHaveTextContent("Changed");
  });

  it("shows only the new values of a creation", async () => {
    await open({ action: "sale.create", before: null, after: { status: "DRAFT" } });
    const comparison = await values();
    expect(
      within(comparison)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Field", "After"]);
    expect(comparison).not.toHaveTextContent("Changed");
  });

  it("says when no values were recorded", async () => {
    await open({ before: null, after: null });
    expect(await screen.findByText("No values were recorded.")).toBeInTheDocument();
  });

  it("shows nothing of values that the API withholds, even if they arrive", async () => {
    await open({ valuesWithheld: true, before: { unitCost: "81.25" }, after: { unitCost: "90.75" } });
    expect(await screen.findByText(/are not shown to you/)).toBeInTheDocument();
    expect(screen.getByRole("main")).not.toHaveTextContent(/81\.25|90\.75|Unit cost/);
    expect(screen.queryByRole("table", { name: "Values" })).not.toBeInTheDocument();
  });

  it("never shows passwords, tokens or secrets, however deep", async () => {
    await open({
      before: { password: "pw-1", user: { passwordHash: "hash-1" }, sent: '{"refreshToken":"token-9"}' },
      after: { apiKey: "key-1", list: [{ client_secret: "secret-1" }], accountNumberLast4: "1234" },
    });
    await values();
    const main = screen.getByRole("main");
    expect(main).not.toHaveTextContent(/pw-1|hash-1|token-9|key-1|secret-1/);
    expect(main).toHaveTextContent("1234");
    expect(main).toHaveTextContent("Hidden");
  });

  it("says that a record was not found, also one of another business", async () => {
    await openAs(VIEW, `${PATH}/log-1`, {
      [ONE]: () => fail(404, "AUDIT_LOG_NOT_FOUND", "Audit log not found"),
    });
    expect(await screen.findByText("Audit log not found")).toBeInTheDocument();
  });
});

describe("audit log labels", () => {
  it("knows the 89 actions on 24 record types of the backend, and names each", () => {
    const actions = actionOptions();
    expect(actions).toHaveLength(89);
    expect(Object.keys(RECORD_TYPES)).toHaveLength(24);
    expect(actions.filter(({ value, label }) => label === value || moduleOf(value) === undefined)).toEqual([]);
  });

  it("shows a code that it does not know as it is", () => {
    expect(actionLabel("salary.create")).toBe("salary.create");
    expect(moduleOf("salary.create")).toBeUndefined();
  });
});
