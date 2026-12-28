import { describe, expect, it } from "@jest/globals";
import { editableUntil, isEditWindowOpen } from "./edit-window.ts";

const INDIA = "Asia/Kolkata";
const entered = (createdAt: string, firstEnteredAt: string | null = null) => ({
  createdAt: new Date(createdAt),
  firstEnteredAt: firstEnteredAt === null ? null : new Date(firstEnteredAt),
});

describe("the time in which a purchase bill can be edited", () => {
  it("ends 30 days after the day of entry in the business, not in UTC", () => {
    // Half past midnight on 2 March in India, still 1 March in UTC.
    const bill = entered("2026-03-01T19:00:00Z");
    expect(editableUntil(bill, INDIA)).toBe("2026-04-01");
    expect(editableUntil(bill, "UTC")).toBe("2026-03-31");
  });

  it("includes the whole 30th day, and nothing after it", () => {
    const bill = entered("2026-03-02T06:00:00Z");
    expect(isEditWindowOpen(bill, INDIA, new Date("2026-04-01T18:29:59.999Z"))).toBe(true);
    expect(isEditWindowOpen(bill, INDIA, new Date("2026-04-01T18:30:00.000Z"))).toBe(false);
  });

  it("counts a correction from the first bill", () => {
    const bill = entered("2026-03-25T06:00:00Z", "2026-03-02T06:00:00Z");
    expect(editableUntil(bill, INDIA)).toBe("2026-04-01");
  });
});
