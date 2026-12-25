import { describe, expect, it } from "@jest/globals";
import { BadRequestException } from "@nestjs/common";
import { createValidationPipe } from "../../../common/pipes/validation.pipe.ts";
import { UpdateBusinessDto } from "./update-business.dto.ts";
import { UpdateSettingsDto } from "./update-settings.dto.ts";

const pipe = createValidationPipe();
const parse = (metatype: typeof UpdateBusinessDto | typeof UpdateSettingsDto, body: object) =>
  pipe.transform(body, { type: "body", metatype }) as Promise<object>;

describe("UpdateBusinessDto", () => {
  it("trims text, and accepts null to clear a field", async () => {
    const body = { name: "  Demo Shop ", gstin: "24AAAAA0000A1Z5", stateCode: "24", email: null, phone: null };
    expect(await parse(UpdateBusinessDto, body)).toEqual({ ...body, name: "Demo Shop" });
  });

  it("accepts Indian scripts with their joiners, and an address of several lines", async () => {
    const body = {
      name: "\u0936\u094d\u200d\u0930\u0940 \u0ab8\u0ab0\u0acd\u0a9c\u0abf\u0a95\u0ab2",
      address: "12 Station Road\r\nRajkot",
    };
    expect(await parse(UpdateBusinessDto, body)).toEqual(body);
  });

  it.each([
    ["a name with NUL", { name: "a\u0000b" }],
    ["a name of two lines", { name: "a\nb" }],
    ["a name with half a character", { name: "a\ud800b" }],
    ["an address with NUL", { address: "a\u0000b" }],
    ["an empty name", { name: "  " }],
    ["no name", { name: null }],
    ["a long name", { name: "x".repeat(201) }],
    ["a name too long for its column", { name: "a\uFE0F".repeat(200) }],
    ["a short GSTIN", { gstin: "24AAAAA0000A1Z" }],
    ["a GSTIN in lower case", { gstin: "24aaaaa0000a1z5" }],
    ["a state name", { stateCode: "GJ" }],
    ["an invalid email address", { email: "shop" }],
    ["an invalid phone number", { phone: "call me" }],
    ["an empty address", { address: "" }],
  ])("rejects %s", async (_what, body) => {
    await expect(parse(UpdateBusinessDto, body)).rejects.toThrow(BadRequestException);
  });

  it.each(["id", "tenantId", "code", "status", "currency"])("does not accept %s", async (field) => {
    await expect(parse(UpdateBusinessDto, { [field]: "X" })).rejects.toThrow(BadRequestException);
  });
});

describe("UpdateSettingsDto", () => {
  it("accepts an IANA time zone", async () => {
    expect(await parse(UpdateSettingsDto, { timezone: "Asia/Kolkata" })).toEqual({ timezone: "Asia/Kolkata" });
  });

  it("accepts the price setting alone or with the time zone", async () => {
    for (const body of [{ salesPricesIncludeTax: false }, { timezone: "UTC", salesPricesIncludeTax: true }]) {
      expect(await parse(UpdateSettingsDto, body)).toEqual(body);
    }
  });

  it.each([
    {},
    { timezone: "+05:30" },
    { timezone: "India" },
    { timezone: null },
    { timezone: null, salesPricesIncludeTax: true },
    { salesPricesIncludeTax: null },
    { salesPricesIncludeTax: "false" },
    { currency: "USD" },
  ])("rejects %j", async (body) => {
    await expect(parse(UpdateSettingsDto, body)).rejects.toThrow(BadRequestException);
  });
});
