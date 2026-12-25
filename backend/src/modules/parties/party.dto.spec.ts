import { describe, expect, it } from "@jest/globals";
import { BadRequestException, type Type } from "@nestjs/common";
import { createValidationPipe } from "../../common/pipes/validation.pipe.ts";
import type { ApiError } from "../../common/types/api-response.ts";
import { CreateCustomerDto } from "../customers/dto/create-customer.dto.ts";
import { ListCustomersDto } from "../customers/dto/list-customers.dto.ts";
import { UpdateCustomerDto } from "../customers/dto/update-customer.dto.ts";
import { CreateSupplierDto } from "../suppliers/dto/create-supplier.dto.ts";
import { ListSuppliersDto } from "../suppliers/dto/list-suppliers.dto.ts";
import { UpdateSupplierDto } from "../suppliers/dto/update-supplier.dto.ts";

const pipe = createValidationPipe();
const parse = (metatype: Type, body: object) => pipe.transform(body, { type: "body", metatype }) as Promise<object>;
/** The fields a request was rejected for. */
const rejected = async (metatype: Type, body: object): Promise<string[]> => {
  const error: unknown = await parse(metatype, body).catch((reason: unknown) => reason);
  if (!(error instanceof BadRequestException)) throw new Error(`accepted: ${JSON.stringify(body)}`);
  return [...new Set((error.getResponse() as ApiError).errors.map(({ field }) => field))];
};

const KINDS = [
  {
    kind: "supplier",
    Create: CreateSupplierDto,
    Update: UpdateSupplierDto,
    List: ListSuppliersDto,
    code: "supplierCode",
    required: { name: "Demo", supplierType: "COMPANY", stateCode: "24" },
  },
  {
    kind: "customer",
    Create: CreateCustomerDto,
    Update: UpdateCustomerDto,
    List: ListCustomersDto,
    code: "customerCode",
    required: { name: "Demo", customerType: "INDIVIDUAL", stateCode: "24" },
  },
];

describe.each(KINDS)("$kind", ({ Create, Update, List, code, required }) => {
  it("needs only a name, a type and a state", async () => {
    expect(await parse(Create, required)).toEqual(required);
    expect(await rejected(Create, {})).toEqual(expect.arrayContaining(Object.keys(required)));
    for (const field of Object.keys(required)) {
      expect(await rejected(Create, { ...required, [field]: undefined })).toEqual([field]);
      expect(await rejected(Create, { ...required, [field]: null })).toEqual([field]);
      expect(await rejected(Update, { [field]: null })).toEqual([field]);
    }
    expect(await parse(Update, {})).toEqual({});
  });

  it("trims text and removes the separators of phone numbers", async () => {
    const body = {
      ...required,
      name: "  Demo ",
      city: " Rajkot ",
      phone: "+91 98765-43210",
      alternatePhone: "(0281) 234567",
    };
    expect(await parse(Create, body)).toMatchObject({
      name: "Demo",
      city: "Rajkot",
      phone: "+919876543210",
      alternatePhone: "0281234567",
    });
  });

  it("accepts contacts of other countries", async () => {
    const body = { phone: "+1 (212) 555-0100", country: "GB", postalCode: "SW1A 1AA" };
    expect(await parse(Update, body)).toEqual({ ...body, phone: "+12125550100" });
  });

  it.each([
    "contactPerson",
    "phone",
    "alternatePhone",
    "email",
    "gstin",
    "billingAddress",
    "city",
    "postalCode",
    "country",
    "notes",
  ])("does not need %s, and clears it with null", async (field) => {
    expect(await parse(Create, { ...required, [field]: null })).toEqual({ ...required, [field]: null });
    expect(await parse(Update, { [field]: null })).toEqual({ [field]: null });
    expect(await rejected(Update, { [field]: "" })).toEqual([field]);
    expect(await rejected(Update, { [field]: 5 })).toEqual([field]);
  });

  it.each([
    ["name", "   "],
    ["name", "x".repeat(201)],
    ["name", "a\uFE0F".repeat(200)],
    ["name", "a\u0000b"],
    ["name", "two\nlines"],
    ["contactPerson", "a\ud800b"],
    ["phone", "call me"],
    ["phone", "98765"],
    ["phone", "+"],
    ["phone", "9876543210987654"],
    ["phone", "98765+43210"],
    ["alternatePhone", "12345abc"],
    ["email", "demo@"],
    ["email", "demo"],
    ["gstin", "24AAAAA0000A1Z"],
    ["gstin", "24aaaaa0000a1z5"],
    ["gstin", "AAAAAAA0000A1Z5"],
    ["stateCode", "GJ"],
    ["stateCode", "240"],
    ["stateCode", 24],
    ["billingAddress", "a\u0000b"],
    ["postalCode", "36"],
    ["postalCode", "360001-12345"],
    ["country", "in"],
    ["country", "India"],
    ["country", "XX"],
    ["notes", "x".repeat(2001)],
  ])("rejects %s %j", async (field, value) => {
    expect(await rejected(Update, { [field]: value })).toEqual([field]);
    expect(await rejected(Create, { ...required, [field]: value })).toEqual([field]);
  });

  it("accepts a code of capital letters, digits and separators", async () => {
    expect(await parse(Create, { ...required, [code]: " SUP/A-1 " })).toEqual({ ...required, [code]: "SUP/A-1" });
    for (const value of ["", "sup-1", "-1", "A 1", "\u0000", "X".repeat(51), null]) {
      expect(await rejected(Create, { ...required, [code]: value })).toEqual([code]);
    }
  });

  it.each(["id", "tenantId", "businessId", "status", "createdById", "updatedById", "createdAt", "pan"])(
    "does not accept %s",
    async (field) => {
      expect(await rejected(Create, { ...required, [field]: "X" })).toEqual([field]);
      expect(await rejected(Update, { [field]: "X" })).toEqual([field]);
      expect(await rejected(List, { [field]: "X" })).toEqual([field]);
    },
  );

  it("lists the first 50 by name unless asked otherwise", async () => {
    expect(await parse(List, {})).toEqual({ page: 1, pageSize: 50, sortBy: "name", sortOrder: "asc" });
    const query = { page: "2", pageSize: "100", search: " a ", status: "INACTIVE", sortBy: code, sortOrder: "desc" };
    expect(await parse(List, query)).toEqual({ ...query, page: 2, pageSize: 100, search: "a" });
  });

  it.each([
    ["page", "0"],
    ["page", "x"],
    ["pageSize", "101"],
    ["status", "DELETED"],
    ["stateCode", "Gujarat"],
    ["search", "a\u0000"],
    ["search", ["a", "b"]],
    ["search", { contains: "a" }],
    ["search", "x".repeat(201)],
    ["sortBy", "tenantId"],
    ["sortBy", "notes"],
    ["sortBy", "__proto__"],
    ["sortOrder", "random"],
  ])("does not list by %s %j", async (field, value) => {
    expect(await rejected(List, { [field]: value })).toEqual([field]);
  });
});

describe("types", () => {
  it.each(["INDIVIDUAL", "BUSINESS", "HOSPITAL", "CLINIC", "DOCTOR"])(
    "a customer can be a %s",
    async (customerType) => {
      expect(await parse(UpdateCustomerDto, { customerType })).toEqual({ customerType });
    },
  );

  it.each(["COMPANY", "INDIVIDUAL"])("a supplier can be a %s", async (supplierType) => {
    expect(await parse(UpdateSupplierDto, { supplierType })).toEqual({ supplierType });
  });

  it("does not know others", async () => {
    expect(await rejected(UpdateCustomerDto, { customerType: "PATIENT" })).toEqual(["customerType"]);
    expect(await rejected(UpdateSupplierDto, { supplierType: "HOSPITAL" })).toEqual(["supplierType"]);
    expect(await rejected(ListCustomersDto, { customerType: "COMPANY" })).toEqual(["customerType"]);
  });
});

describe("shipping addresses", () => {
  const address = { label: "Main", address: "1 Road\nRajkot", stateCode: "24" };

  it("of a customer are a list, and are not the default unless it says so", async () => {
    expect(await parse(UpdateCustomerDto, { shippingAddresses: [address] })).toEqual({
      shippingAddresses: [{ ...address, isDefault: false }],
    });
    expect(await parse(UpdateCustomerDto, { shippingAddresses: [] })).toEqual({ shippingAddresses: [] });
  });

  it.each([
    [null, "shippingAddresses"],
    ["1 Road", "shippingAddresses"],
    [Array(51).fill(address), "shippingAddresses"],
    [[{ ...address, label: " " }], "shippingAddresses.0.label"],
    [[address, { ...address, address: undefined }], "shippingAddresses.1.address"],
    [[{ ...address, stateCode: "Gujarat" }], "shippingAddresses.0.stateCode"],
    [[{ ...address, isDefault: "yes" }], "shippingAddresses.0.isDefault"],
    [[{ ...address, id: "1" }], "shippingAddresses.0.id"],
    [[{ ...address, tenantId: "x" }], "shippingAddresses.0.tenantId"],
    [[{ ...address, status: "ACTIVE" }], "shippingAddresses.0.status"],
  ])("rejects %j", async (shippingAddresses, field) => {
    expect(await rejected(UpdateCustomerDto, { shippingAddresses })).toContain(field);
  });

  it("of a supplier is one text", async () => {
    expect(await parse(UpdateSupplierDto, { shippingAddress: "1 Road" })).toEqual({ shippingAddress: "1 Road" });
    expect(await rejected(UpdateSupplierDto, { shippingAddresses: [address] })).toEqual(["shippingAddresses"]);
    expect(await rejected(UpdateCustomerDto, { shippingAddress: "1 Road" })).toEqual(["shippingAddress"]);
  });
});
