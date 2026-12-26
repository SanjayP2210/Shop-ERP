import { describe, expect, it } from "vitest";
import * as z from "zod";
import {
  addDecimals,
  formatDate,
  formatMoney,
  formatPercent,
  formatQuantity,
  formatUnitPrice,
  today,
} from "@/lib/format";
import * as rules from "@/lib/validation";

const parse = (schema: z.ZodType, value: string) => {
  const result = schema.safeParse(value);
  return result.success ? result.data : "INVALID";
};

describe("formatting", () => {
  it("stays exact where floating-point numbers would not", () => {
    expect(addDecimals(["0.1", "0.2"])).toBe("0.3");
    expect(addDecimals([])).toBe("0");
    expect(formatMoney(addDecimals(["9007199254740993.01", "0.01"]))).toBe("₹9,00,71,99,25,47,40,993.02");
  });

  it("writes amounts, quantities, rates and dates as in India", () => {
    expect(formatMoney("125000.5")).toBe("₹1,25,000.50");
    expect(formatMoney("-20")).toBe("-₹20.00");
    expect(formatUnitPrice("1.2345")).toBe("₹1.2345");
    expect(formatQuantity("1000.250")).toBe("1,000.25");
    expect(formatPercent("12.5000")).toBe("12.5%");
    expect(formatDate("2026-12-05")).toBe("5 Dec 2026");
  });

  it("knows the date in the time zone of the business", () => {
    const late = new Date("2026-12-25T20:00:00Z");
    expect(today("Asia/Kolkata", late)).toBe("2026-12-26");
    expect(today("UTC", late)).toBe("2026-12-25");
  });
});

describe("validation", () => {
  it.each([
    ["requiredLine", rules.requiredLine(5), "  abc ", "abc"],
    ["requiredLine", rules.requiredLine(5), "abcdef", "INVALID"],
    ["requiredLine", rules.requiredLine(5), "   ", "INVALID"],
    ["optionalLine", rules.optionalLine(5), "   ", null],
    ["optionalLine", rules.optionalLine(5), "a\nb", "INVALID"],
    ["requiredText", rules.requiredText(9), "a\nb", "a\nb"],
    ["decimal", rules.requiredDecimal(18, 4), "12.5000", "12.5000"],
    ["decimal", rules.requiredDecimal(18, 4), "1.23456", "INVALID"],
    ["decimal", rules.requiredDecimal(18, 4), "1,000", "INVALID"],
    ["decimal", rules.requiredDecimal(18, 4), "-1", "INVALID"],
    ["decimal", rules.requiredDecimal(18, 4), "1e3", "INVALID"],
    ["decimal", rules.optionalDecimal(18, 3), "", null],
    ["percentage", rules.percentage, "100", "100"],
    ["percentage", rules.percentage, "100.01", "INVALID"],
    ["hsnCode", rules.hsnCode, "9018", "9018"],
    ["hsnCode", rules.hsnCode, "901", "INVALID"],
    ["gstin", rules.gstin, "24aaaaa0000a1z5", "24AAAAA0000A1Z5"],
    ["gstin", rules.gstin, "24AAAAA0000A1Z", "INVALID"],
    ["gstin", rules.gstin, "", null],
    ["phone", rules.phone, "+91 98000-00001", "+919800000001"],
    ["phone", rules.phone, "12345", "INVALID"],
    ["phone", rules.phone, " ", null],
    ["email", rules.email, "a@example.test", "a@example.test"],
    ["email", rules.email, "a@", "INVALID"],
    ["country", rules.country, "in", "IN"],
    ["postalCode", rules.postalCode, "380001", "380001"],
    ["code", rules.optionalCode, "sup-9", "SUP-9"],
    ["code", rules.optionalCode, "-9", "INVALID"],
    ["code", rules.requiredCode, "", "INVALID"],
  ])("%s: %#", (_name, schema, value, expected) => {
    expect(parse(schema, value)).toBe(expected);
  });

  it("finds the changed fields, with the values to save", () => {
    const initial = { name: "A", phone: "1", list: [{ id: "x", isDefault: true }] };
    const current = { name: "A", phone: "", list: [] };
    expect(rules.changedFields(initial, current, { name: "A", phone: null, list: [] })).toEqual({
      phone: null,
      list: [],
    });
  });
});
