import { describe, expect, it } from "@jest/globals";
import { exact } from "../../common/decimal.ts";
import type { Settleable } from "../../common/settlement.ts";
import { type Part, assertAvailable, assertDistinct, byRecord, keyOf, total } from "./allocation.ts";

const part = (id: string, amount: string): Part => ({ type: "SALE", id, amount });
const locked = (id: string, available: string, partyId = "party"): [string, Settleable] => [
  keyOf({ type: "SALE", id }),
  { id, partyId, number: "INV/26-27/00001", date: new Date(), available: exact(available) },
];
const codeOf = (work: () => void) => {
  try {
    work();
  } catch (error) {
    const { code, errors } = (error as { getResponse(): { code: string; errors: { field: string }[] } }).getResponse();
    return [code, errors[0]!.field];
  }
  return undefined;
};

describe("allocations", () => {
  it("adds amounts exactly", () => {
    expect(total([part("a", "0.10"), part("b", "0.20")]).toFixed()).toBe("0.3");
    const amounts = Array.from({ length: 3 }, () => part("a", "9999999999999999.99"));
    expect(total(amounts).toFixed(2)).toBe("29999999999999999.97");
  });

  it("names a record once, but the same ID with another type is another record", () => {
    expect(codeOf(() => assertDistinct("targets", [part("a", "1"), part("a", "1")]))).toEqual([
      "ALLOCATION_REPEATED",
      "targets.1.id",
    ]);
    const other = { ...part("a", "1"), type: "OPENING_BALANCE" as const };
    expect(codeOf(() => assertDistinct("targets", [part("a", "1"), other]))).toBeUndefined();
  });

  it("takes all that is left of a record, and not more", () => {
    const records = new Map([locked("a", "100.00")]);
    expect(codeOf(() => assertAvailable("targets", "party", [part("a", "100")], records))).toBeUndefined();
    expect(codeOf(() => assertAvailable("targets", "party", [part("a", "100.01")], records))).toEqual([
      "ALLOCATION_TOO_HIGH",
      "targets.0.amount",
    ]);
  });

  it("answers the same for a record that is missing and for one of another party", () => {
    const records = new Map([locked("a", "100", "someone else")]);
    for (const id of ["a", "b"]) {
      expect(codeOf(() => assertAvailable("targets", "party", [part(id, "1")], records))).toEqual([
        "ALLOCATION_NOT_AVAILABLE",
        "targets.0.id",
      ]);
    }
  });

  it("adds what one record gives or gets", () => {
    const record = { type: "SALE" as const, id: "a" };
    const changes = byRecord([
      { record, amount: exact("1.10") },
      { record: { ...record }, amount: exact("2.20") },
      { record: { ...record, id: "b" }, amount: exact("5") },
    ]);
    expect(changes.map(({ record: { id }, amount }) => [id, amount.toFixed(2)])).toEqual([
      ["a", "3.30"],
      ["b", "5.00"],
    ]);
  });
});
