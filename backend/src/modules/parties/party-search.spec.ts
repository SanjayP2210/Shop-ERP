import { describe, expect, it } from "@jest/globals";
import { duplicateWarnings, samePhones } from "./duplicates.ts";
import { partyMatches } from "./party-search.ts";

const fields = (search: string) => partyMatches(search).flatMap((filter) => Object.keys(filter));

describe("partyMatches", () => {
  it("searches phone numbers without separators", () => {
    expect(partyMatches("+91 98765-43210")).toContainEqual({ phone: { contains: "+919876543210" } });
    expect(partyMatches("(0281) 234")).toContainEqual({ alternatePhone: { contains: "0281234" } });
  });

  // Without separators nothing remains of "-", and every phone number contains nothing.
  it.each(["City Hospital", "-", "( )", "24AAAAA0000A1Z5"])("does not search phone numbers for %j", (search) => {
    expect(fields(search)).toEqual(["name", "contactPerson", "gstin"]);
  });
});

describe("duplicateWarnings", () => {
  it("compares only values that were saved", async () => {
    const compared: object[] = [];
    const findOther = (filter: object) => {
      compared.push(filter);
      return Promise.resolve({ id: "other" });
    };

    expect(await duplicateWarnings("supplier", { phone: null }, findOther)).toEqual([]);
    expect(compared).toEqual([]);
    expect(await duplicateWarnings("customer", { name: "A_B", phone: "9876543210" }, findOther)).toEqual([
      { field: "name", message: "Another debtor has this name" },
      { field: "phone", message: "Another debtor has this phone number" },
    ]);
    expect(compared).toEqual([{ name: { equals: "A\\_B", mode: "insensitive" } }, { phone: "9876543210" }]);
  });
});

describe("samePhones", () => {
  it.each(["9876543210", "09876543210", "919876543210", "+919876543210"])("knows %s as one mobile number", (phone) => {
    expect(samePhones(phone).sort()).toEqual(["+919876543210", "09876543210", "919876543210", "9876543210"]);
  });

  it.each(["9198765432", "0281234567", "+447911123456", "123456"])(
    "leaves %s as it is, or finds only itself",
    (phone) => {
      // The first is a mobile number that happens to start like the country code.
      expect(samePhones(phone)).toContain(phone);
      expect(samePhones(phone)).toHaveLength(phone === "9198765432" ? 4 : 1);
    },
  );
});
