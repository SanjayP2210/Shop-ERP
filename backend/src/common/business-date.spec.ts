import { describe, expect, it } from "@jest/globals";
import { addDays, fromDate, toDate, today } from "./business-date.ts";

describe("business dates", () => {
  it("survive the way through a Date", () => {
    expect(fromDate(toDate("2028-02-29"))).toBe("2028-02-29");
  });

  it.each([
    ["2026-12-25", 7, "2027-01-01"],
    ["2028-02-28", 1, "2028-02-29"],
    ["2027-03-01", -1, "2027-02-28"],
    ["2026-04-01", 0, "2026-04-01"],
  ])("%s and %i days is %s", (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected);
  });

  it("are those of the business, not of the server or UTC", () => {
    const evening = new Date("2026-12-24T18:30:00Z");
    expect(today("Asia/Kolkata", evening)).toBe("2026-12-25");
    expect(today("UTC", evening)).toBe("2026-12-24");
    expect(today("Asia/Kolkata", new Date("2026-12-24T18:29:59Z"))).toBe("2026-12-24");
  });
});
