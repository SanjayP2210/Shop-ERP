import { describe, expect, it } from "@jest/globals";
import { Prisma } from "../generated/prisma/client.ts";
import { exact, fits, sum, toMoney, toUnitCost } from "./decimal.ts";

describe("exact", () => {
  it("keeps every digit of the largest price times the largest quantity", () => {
    const [price, quantity] = ["99999999999999.9999", "999999999999999.999"];
    expect(exact(price).times(quantity).toFixed()).toBe("99999999999999999800000000000.0000001");
    // Why it exists: the decimals of Prisma lose digits.
    expect(new Prisma.Decimal(price).times(quantity).toFixed()).not.toBe(exact(price).times(quantity).toFixed());
  });

  it("does not have the errors of floating point", () => {
    expect(exact("0.1").plus("0.2").toFixed()).toBe("0.3");
    expect(sum([exact("1.10"), exact("2.20"), exact("-3.30")]).isZero()).toBe(true);
    expect(sum([]).toFixed()).toBe("0");
  });
});

describe("rounding", () => {
  it.each([
    ["1.005", "1.01"],
    ["1.0049999", "1"],
    ["28.125", "28.13"],
    ["-1.005", "-1.01"],
  ])("takes %s to %s in money", (value, expected) => {
    expect(toMoney(exact(value)).toFixed()).toBe(expected);
  });

  it("keeps four digits of a unit cost", () => {
    expect(toUnitCost(exact("2").dividedBy(3)).toFixed()).toBe("0.6667");
    expect(toUnitCost(exact("0.00005")).toFixed()).toBe("0.0001");
  });
});

describe("fits", () => {
  it("knows the limits of NUMERIC(18, scale)", () => {
    expect(fits(exact("9999999999999999.99"), 2)).toBe(true);
    expect(fits(exact("10000000000000000"), 2)).toBe(false);
    expect(fits(exact("-10000000000000000"), 2)).toBe(false);
    expect(fits(exact("99999999999999.9999"), 4)).toBe(true);
    expect(fits(exact("100000000000000"), 4)).toBe(false);
  });
});
