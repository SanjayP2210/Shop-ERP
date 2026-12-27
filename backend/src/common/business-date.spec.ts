import { describe, expect, it } from "@jest/globals";
import { addDays, fromDate, startOfDay, toDate, today } from "./business-date.ts";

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

describe("startOfDay", () => {
  it.each([
    ["UTC", "2026-12-27", "2026-12-27T00:00:00.000Z"],
    ["Asia/Kolkata", "2026-12-27", "2026-12-26T18:30:00.000Z"],
    ["Asia/Kathmandu", "2026-12-27", "2026-12-26T18:15:00.000Z"],
    ["America/New_York", "2026-12-27", "2026-12-27T05:00:00.000Z"],
    ["Pacific/Kiritimati", "2026-12-27", "2026-12-26T10:00:00.000Z"],
    ["Pacific/Pago_Pago", "2026-12-27", "2026-12-27T11:00:00.000Z"],
  ])("in %s, %s starts at %s", (timezone, date, expected) => {
    expect(startOfDay(timezone, date).toISOString()).toBe(expected);
  });

  it.each([
    ["the day the clocks go forward", "America/New_York", "2026-03-08", "2026-03-08T05:00:00.000Z"],
    ["the day after", "America/New_York", "2026-03-09", "2026-03-09T04:00:00.000Z"],
    ["the day they go back", "America/New_York", "2026-11-01", "2026-11-01T04:00:00.000Z"],
    ["the day after that", "America/New_York", "2026-11-02", "2026-11-02T05:00:00.000Z"],
    ["a day without a midnight", "America/Sao_Paulo", "2018-11-04", "2018-11-04T03:00:00.000Z"],
    ["the day after a repeated evening", "America/Sao_Paulo", "2018-02-18", "2018-02-18T03:00:00.000Z"],
    ["a day with two midnights", "America/Havana", "2024-11-03", "2024-11-03T04:00:00.000Z"],
    ["the day after a skipped day", "Pacific/Apia", "2011-12-31", "2011-12-30T10:00:00.000Z"],
  ])("is right on %s", (_what, timezone, date, expected) => {
    expect(startOfDay(timezone, date).toISOString()).toBe(expected);
  });

  it("is the first millisecond of the day, on every day of a year", () => {
    for (const timezone of ["Asia/Kolkata", "Europe/London", "Africa/Cairo", "Australia/Lord_Howe"]) {
      for (let date = "2026-01-01"; date < "2027-01-01"; date = addDays(date, 1)) {
        const start = startOfDay(timezone, date);
        expect(today(timezone, start)).toBe(date);
        expect(today(timezone, new Date(start.getTime() - 1))).toBe(addDays(date, -1));
      }
    }
  });
});
