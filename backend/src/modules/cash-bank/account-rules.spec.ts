import { describe, expect, it } from "@jest/globals";
import { exact } from "../../common/decimal.ts";
import { assertAdjustment, assertOpening, directionOf, fitsMethod, isUniqueReference } from "./account-rules.ts";

const outcome = (work: () => unknown) => {
  try {
    return work() ?? "allowed";
  } catch (error) {
    return (error as { getResponse(): { code: string } }).getResponse().code;
  }
};

describe("fitsMethod", () => {
  it.each([
    ["CASH", true, false],
    ["UPI", false, true],
    ["BANK_TRANSFER", false, true],
    ["CHEQUE", false, true],
    ["OTHER", true, true],
  ] as const)("%s: cash %s, bank %s", (method, cash, bank) => {
    expect([fitsMethod(method, "CASH"), fitsMethod(method, "BANK")]).toEqual([cash, bank]);
  });
});

it("knows whose reference names one transaction", () => {
  const kinds = ["CASH", "UPI", "BANK_TRANSFER", "CHEQUE", "OTHER"] as const;
  expect(kinds.filter(isUniqueReference)).toEqual(["UPI", "BANK_TRANSFER"]);
});

describe("directionOf", () => {
  it.each([
    ["OWNER_CONTRIBUTION", undefined, "IN"],
    ["OWNER_CONTRIBUTION", "IN", "IN"],
    ["OWNER_CONTRIBUTION", "OUT", "DIRECTION_NOT_ALLOWED"],
    ["OWNER_WITHDRAWAL", undefined, "OUT"],
    ["OWNER_WITHDRAWAL", "IN", "DIRECTION_NOT_ALLOWED"],
    ["COUNT_DIFFERENCE", undefined, "DIRECTION_REQUIRED"],
    ["COUNT_DIFFERENCE", "IN", "IN"],
    ["COUNT_DIFFERENCE", "OUT", "OUT"],
    ["OTHER", undefined, "DIRECTION_REQUIRED"],
    ["OTHER", "OUT", "OUT"],
    ["OPENING_BALANCE", undefined, "IN"],
    ["OPENING_BALANCE", "OUT", "OUT"],
  ] as const)("%s with %s: %s", (type, requested, expected) => {
    expect(outcome(() => directionOf(type, requested))).toBe(expected);
  });
});

describe("assertAdjustment", () => {
  it.each([
    ["OPENING_BALANCE", "0", null, "allowed"],
    ["COUNT_DIFFERENCE", "0", "Counted twice", "AMOUNT_REQUIRED"],
    ["COUNT_DIFFERENCE", "0.01", null, "NOTES_REQUIRED"],
    ["OWNER_WITHDRAWAL", "1", null, "NOTES_REQUIRED"],
    ["OTHER", "1", "Loan", "allowed"],
  ] as const)("%s of %s with the notes %s: %s", (type, amount, notes, expected) => {
    expect(outcome(() => assertAdjustment(type, exact(amount), notes))).toBe(expected);
  });
});

describe("assertOpening", () => {
  it.each([
    ["CASH", "IN", "0", "allowed"],
    ["CASH", "OUT", "1", "DIRECTION_NOT_ALLOWED"],
    ["BANK", "IN", "0", "allowed"],
    ["BANK", "OUT", "1", "allowed"],
    ["BANK", "OUT", "0", "AMOUNT_REQUIRED"],
  ] as const)("%s %s %s: %s", (kind, direction, amount, expected) => {
    expect(outcome(() => assertOpening(kind, direction, exact(amount)))).toBe(expected);
  });
});
