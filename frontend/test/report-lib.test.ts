import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { toCsv } from "@/features/reports/csv";
import { chosenPeriod, daysOf, intervalFor, slotsOf } from "@/features/reports/period";
import { ticksOf } from "@/features/reports/ticks";
import { groupTotals, totalsOf } from "@/features/reports/totals";
import { PRESETS } from "@/lib/periods";
import { MOST_RECORDS, getWholeList } from "@/lib/whole-list";
import { type Call, mockApi, ok } from "./support/api";

const preset = (value: string, today: string) => PRESETS.find((each) => each.value === value)?.periodOf(today);

describe("periods", () => {
  it.each([
    ["today", "2026-12-27", "2026-12-27", "2026-12-27"],
    ["yesterday", "2026-12-27", "2026-12-26", "2026-12-26"],
    ["yesterday", "2027-01-01", "2026-12-31", "2026-12-31"],
    ["yesterday", "2028-03-01", "2028-02-29", "2028-02-29"],
    ["last-7-days", "2026-12-27", "2026-12-21", "2026-12-27"],
    ["last-7-days", "2027-01-03", "2026-12-28", "2027-01-03"],
    ["last-15-days", "2026-12-27", "2026-12-13", "2026-12-27"],
    ["last-15-days", "2027-03-10", "2027-02-24", "2027-03-10"],
    ["this-month", "2026-12-27", "2026-12-01", "2026-12-27"],
    ["last-month", "2026-12-27", "2026-11-01", "2026-11-30"],
    ["last-month", "2027-01-31", "2026-12-01", "2026-12-31"],
    ["last-month", "2028-03-31", "2028-02-01", "2028-02-29"],
    ["this-year", "2026-12-27", "2026-04-01", "2026-12-27"],
    ["this-year", "2027-03-31", "2026-04-01", "2027-03-31"],
    ["this-year", "2027-04-01", "2027-04-01", "2027-04-01"],
    ["last-year", "2026-12-27", "2025-04-01", "2026-03-31"],
    ["last-year", "2027-02-10", "2025-04-01", "2026-03-31"],
  ])("%s on %s is %s to %s", (value, today, from, to) => {
    expect(preset(value, today)).toEqual({ from, to });
  });

  it.each([
    ["last-7-days", 7],
    ["last-15-days", 15],
  ])("%s has %i days with today", (value, days) => {
    const period = preset(value, "2026-12-27");
    expect(period && daysOf(period)).toHaveLength(days);
    expect(period?.to).toBe("2026-12-27");
  });

  it("is this month unless something is chosen", () => {
    expect(chosenPeriod({}, "2026-12-27")).toEqual({ from: "2026-12-01", to: "2026-12-27" });
    expect(chosenPeriod({ dateFrom: "2026-10-15" }, "2026-12-27")).toEqual({ from: "2026-10-15", to: "2026-12-27" });
    expect(chosenPeriod({ dateTo: "2026-10-15" }, "2026-12-27")).toEqual({ from: "2026-10-01", to: "2026-10-15" });
  });

  it("has every day once, across months and a leap day", () => {
    expect(daysOf({ from: "2028-02-27", to: "2028-03-02" })).toEqual([
      "2028-02-27",
      "2028-02-28",
      "2028-02-29",
      "2028-03-01",
      "2028-03-02",
    ]);
    expect(daysOf({ from: "2026-04-01", to: "2027-03-31" })).toHaveLength(365);
    expect(daysOf({ from: "2026-12-02", to: "2026-12-01" })).toEqual([]);
  });

  it("says which days of a month count, if not all of them do", () => {
    const months = slotsOf("month", { from: "2026-10-15", to: "2026-12-27" });
    expect(months.map(({ name, days, note }) => ({ name, ...days, note }))).toEqual([
      { name: "October 2026", from: "2026-10-15", to: "2026-10-31", note: "15 Oct 2026 to 31 Oct 2026" },
      { name: "November 2026", from: "2026-11-01", to: "2026-11-30", note: undefined },
      { name: "December 2026", from: "2026-12-01", to: "2026-12-27", note: "1 Dec 2026 to 27 Dec 2026" },
    ]);
  });

  it("is divided by month if it has too many days for a chart", () => {
    expect(intervalFor({ from: "2026-11-01", to: "2026-12-31" })).toBe("day");
    expect(intervalFor({ from: "2026-10-01", to: "2026-12-31" })).toBe("month");
  });
});

const entry = (values: object) => ({
  id: "1",
  number: "INV-1",
  date: "2026-12-01",
  partyId: "a",
  partyName: "A",
  taxableAmount: "0",
  cgstAmount: "0",
  sgstAmount: "0",
  igstAmount: "0",
  totalTax: "0",
  roundOff: "0",
  grandTotal: "0",
  ...values,
});
const plain = (totals: object) =>
  Object.fromEntries(Object.entries(totals).map(([name, value]: [string, unknown]) => [name, String(value)]));

describe("totals", () => {
  it("stay exact where numbers would not", () => {
    const bills = [
      entry({ grandTotal: "0.1" }),
      entry({ grandTotal: "0.2" }),
      entry({ grandTotal: "9999999999999999" }),
    ];
    expect(totalsOf(bills, []).net.toFixed()).toBe("9999999999999999.3");
  });

  it("take returns off, also on a day without a bill", () => {
    const bills = [
      entry({ grandTotal: "118", taxableAmount: "100", totalTax: "18" }),
      entry({ grandTotal: "236", taxableAmount: "200", totalTax: "36", date: "2026-12-02" }),
    ];
    const returns = [entry({ grandTotal: "59", taxableAmount: "50", totalTax: "9", date: "2026-12-03" })];
    const byDay = groupTotals(bills, returns, ({ date }) => date);
    expect([...byDay.keys()]).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(plain(byDay.get("2026-12-03") ?? {})).toEqual({
      bills: "0",
      billed: "0",
      returns: "1",
      returned: "59",
      taxable: "-50",
      tax: "-9",
      net: "-59",
    });
    expect(plain(totalsOf(bills, returns))).toMatchObject({ billed: "354", net: "295", taxable: "250", tax: "45" });
  });
});

describe("ticks of a chart", () => {
  it.each([
    [
      [0, 830],
      [0, 250, 500, 750, 1000],
    ],
    [
      [1200, -300],
      [-500, 0, 500, 1000, 1500],
    ],
    [[-40], [-40, -30, -20, -10, 0]],
    [[0, 0], [0]],
  ])("of %j are %j", (values, expected) => {
    expect(ticksOf(values)).toEqual(expected);
  });
});

describe("CSV", () => {
  const file = (value: string | number | undefined) => toCsv([{ header: "Name", value: () => value }], [{}]);

  it("keeps amounts, dates and commas as they are", () => {
    expect(file("-1250.50")).toBe("Name\r\n-1250.50\r\n");
    expect(file("2026-12-01")).toBe("Name\r\n2026-12-01\r\n");
    expect(file('Shah, "Medical"')).toBe('Name\r\n"Shah, ""Medical"""\r\n');
    expect(file(undefined)).toBe("Name\r\n\r\n");
    expect(file(12)).toBe("Name\r\n12\r\n");
  });

  it.each(["=1+1", "+91 98000", "-2+3", "@SUM(A1)", "\t=1"])("does not let %j run as a formula", (text) => {
    expect(file(text)).toBe(`Name\r\n'${text}\r\n`);
  });
});

describe("whole lists", () => {
  afterEach(() => vi.unstubAllGlobals());
  const row = z.object({ id: z.string() });
  const rowsOf = ({ query }: Call, total: number) => {
    const first = (Number(query.page) - 1) * Number(query.pageSize);
    return Array.from({ length: Math.max(0, Math.min(100, total - first)) }, (_, index) => ({
      id: `${first + index}`,
    }));
  };
  const list = (total: number, more: object = {}) =>
    ((call: Call) =>
      ok(rowsOf(call, total), { meta: { page: Number(call.query.page), pageSize: 100, total, ...more } })) as (
      call: Call,
    ) => Response;

  it("reads every page once and in order", async () => {
    const api = mockApi({ "GET /sales": list(950) });
    const { rows, total } = await getWholeList("/sales", row, { status: "CONFIRMED" });
    expect(total).toBe(950);
    expect(rows?.map(({ id }) => id)).toEqual(Array.from({ length: 950 }, (_, index) => String(index)));
    expect(api.calls.map(({ query }) => Number(query.page)).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(api.calls.every(({ query }) => query.status === "CONFIRMED" && query.pageSize === "100")).toBe(true);
  });

  it("asks once for an empty list", async () => {
    const api = mockApi({ "GET /sales": list(0) });
    expect(await getWholeList("/sales", row, {})).toMatchObject({ rows: [], total: 0 });
    expect(api.calls).toHaveLength(1);
  });

  it("adds nothing up if there are too many, but says how many", async () => {
    const api = mockApi({ "GET /sales": list(MOST_RECORDS + 1, { amount: "7" }) });
    expect(await getWholeList("/sales", row, {})).toMatchObject({
      rows: undefined,
      total: MOST_RECORDS + 1,
      meta: { amount: "7" },
    });
    expect(api.calls).toHaveLength(1);
  });

  it("reads again if a record was added meanwhile", async () => {
    let requests = 0;
    const api = mockApi({ "GET /sales": (call) => list(++requests === 1 ? 150 : 151)(call) });
    expect((await getWholeList("/sales", row, {})).rows).toHaveLength(151);
    expect(api.calls).toHaveLength(4);
  });

  it("reads again if a record moved to another page and the length stayed the same", async () => {
    let requests = 0;
    mockApi({
      "GET /sales": (call) =>
        ++requests === 2 ? ok([{ id: "99" }], { meta: { page: 2, pageSize: 100, total: 101 } }) : list(101)(call),
    });
    const { rows } = await getWholeList("/sales", row, {});
    expect(new Set(rows?.map(({ id }) => id)).size).toBe(101);
    expect(requests).toBe(4);
  });

  it("gives up with a message if the list never stays the same", async () => {
    let total = 150;
    mockApi({ "GET /sales": (call) => list(total++)(call) });
    await expect(getWholeList("/sales", row, {})).rejects.toMatchObject({ code: "LIST_CHANGED" });
  });

  it("does not repeat a request that the API refuses", async () => {
    const api = mockApi({});
    await expect(getWholeList("/sales", row, {})).rejects.toMatchObject({ status: 500 });
    expect(api.calls).toHaveLength(1);
  });
});
