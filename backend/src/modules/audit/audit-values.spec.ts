import { describe, expect, it } from "@jest/globals";
import { Prisma } from "../../generated/prisma/client.ts";
import { auditValues, changedValues } from "./audit-values.ts";

const decimal = (value: string) => new Prisma.Decimal(value);

interface Item {
  name: string;
  barcode: string | null;
  price: Prisma.Decimal;
  places: number;
  tracked: boolean;
}

const item: Item = { name: "Item", barcode: null, price: decimal("12.50"), places: 0, tracked: false };

describe("changedValues", () => {
  it("returns only what differs", () => {
    expect(changedValues(item, { name: "Other", places: 2, tracked: false })).toEqual({
      before: { name: "Item", places: 0 },
      after: { name: "Other", places: 2 },
    });
    expect(changedValues(item, { tracked: true })).toEqual({ before: { tracked: false }, after: { tracked: true } });
  });

  it("gives two empty objects if nothing changes", () => {
    const requested = { ...item, name: undefined, price: decimal("12.5") };
    expect(changedValues(item, requested)).toStrictEqual({ before: {}, after: {} });
  });

  it.each([
    [null, "123"],
    ["123", null],
  ])("sees a change from %j to %j", (from, to) => {
    expect(changedValues({ ...item, barcode: from }, { barcode: to })).toEqual({
      before: { barcode: from },
      after: { barcode: to },
    });
  });

  it.each(["0.0001", "99999999999999.9999", "100"])("writes the decimal %s without an exponent", (value) => {
    expect(changedValues(item, { price: decimal(value) })).toEqual({
      before: { price: "12.5" },
      after: { price: value },
    });
  });
});

describe("auditValues", () => {
  it("keeps null and false, drops undefined and turns decimals into text", () => {
    expect(auditValues({ ...item, name: undefined })).toStrictEqual({
      barcode: null,
      price: "12.5",
      places: 0,
      tracked: false,
    });
  });
});
