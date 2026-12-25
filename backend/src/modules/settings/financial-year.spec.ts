import { describe, expect, it } from "@jest/globals";
import { financialYearOf, yearsOf } from "./financial-year.ts";

describe("financialYearOf", () => {
  it.each([
    ["2026-04-01", "2026-27", "2026-04-01", "2027-03-31"],
    ["2027-03-31", "2026-27", "2026-04-01", "2027-03-31"],
    ["2027-04-01", "2027-28", "2027-04-01", "2028-03-31"],
    ["2027-01-01", "2026-27", "2026-04-01", "2027-03-31"],
    ["2099-12-31", "2099-00", "2099-04-01", "2100-03-31"],
  ])("puts %s in %s", (date, name, startDate, endDate) => {
    expect(financialYearOf(date)).toEqual({ name, startDate, endDate });
  });
});

describe("yearsOf", () => {
  it("is short enough for a document number", () => {
    expect(yearsOf(financialYearOf("2026-12-25"))).toBe("26-27");
    expect(yearsOf({ startDate: "2026-01-01", endDate: "2026-12-31" })).toBe("26");
  });
});
