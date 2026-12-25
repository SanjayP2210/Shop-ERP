import { describe, expect, it } from "@jest/globals";
import { BadRequestException, type Type } from "@nestjs/common";
import { createValidationPipe } from "../../../common/pipes/validation.pipe.ts";
import { CreateBrandDto, UpdateBrandDto } from "./brand.dto.ts";
import { CreateCategoryDto, UpdateCategoryDto } from "./category.dto.ts";
import { ListMasterDataDto, ListProductsDto } from "./list-query.dto.ts";
import { CreateProductDto, UpdateProductDto } from "./product.dto.ts";
import { CreateUnitDto, UpdateUnitDto } from "./unit.dto.ts";

const pipe = createValidationPipe();
const parse = (metatype: Type, value: object, type: "body" | "query" = "body") =>
  pipe.transform(value, { type, metatype }) as Promise<object>;

async function rejectedFields(metatype: Type, value: object, type?: "body" | "query"): Promise<string[]> {
  const error = await parse(metatype, value, type).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BadRequestException);
  const { errors } = (error as BadRequestException).getResponse() as { errors: { field: string }[] };
  return [...new Set(errors.map(({ field }) => field))].sort();
}

const id = "01890a5d-ac96-774b-bcce-b302099a8057";

const product = {
  productCode: "P-001",
  name: "Sample item",
  categoryId: id,
  unitId: id,
  gstRate: "12",
  purchasePrice: "10.50",
  sellingPrice: "12.0000",
};
const clearable = ["barcode", "description", "brandId", "hsnCode", "mrp", "minimumStockLevel"];
const nulls = (fields: string[]) => Object.fromEntries(fields.map((field) => [field, null]));

/** The longest texts, as the columns and the documents have them. */
const longest = {
  product: { productCode: 50, name: 200, barcode: 50, description: 2000 },
  unit: { name: 50, symbol: 20 },
  category: { name: 100, description: 2000 },
  brand: { name: 100 },
};

describe.each([
  ["product", CreateProductDto, UpdateProductDto, product, clearable, [...Object.keys(product), "trackBatches"]],
  ["unit", CreateUnitDto, UpdateUnitDto, { name: "Piece", symbol: "pc" }, [], ["name", "symbol", "decimalPlaces"]],
  ["category", CreateCategoryDto, UpdateCategoryDto, { name: "General" }, ["description"], ["name"]],
  ["brand", CreateBrandDto, UpdateBrandDto, { name: "Generic" }, [], ["name"]],
] as const)("%s DTOs", (what, Create, Update, required, nullable, notNull) => {
  it("requires only the required fields on create", async () => {
    expect(await parse(Create, required)).toEqual(required);
    expect(await rejectedFields(Create, {})).toEqual(Object.keys(required).sort());
  });

  it("requires nothing on update", async () => {
    expect(await parse(Update, {})).toEqual({});
  });

  it("accepts null for what a record need not have", async () => {
    expect(await parse(Create, { ...required, ...nulls([...nullable]) })).toEqual({
      ...required,
      ...nulls([...nullable]),
    });
    expect(await parse(Update, nulls([...nullable]))).toEqual(nulls([...nullable]));
  });

  it("refuses null for everything else", async () => {
    expect(await rejectedFields(Update, nulls([...notNull]))).toEqual([...notNull].sort());
  });

  it.each(Object.entries(longest[what]))("limits the %s to %i characters", async (field, length) => {
    const [fits, tooLong] = [length, length + 1].map((size) => ({ [field]: "x".repeat(size) }));
    expect(await parse(Create, { ...required, ...fits })).toEqual({ ...required, ...fits });
    expect(await parse(Update, fits!)).toEqual(fits);
    expect(await rejectedFields(Create, { ...required, ...tooLong })).toEqual([field]);
    expect(await rejectedFields(Update, tooLong!)).toEqual([field]);
  });

  it.each(["id", "tenantId", "businessId", "status", "sku", "stock", "quantity", "createdById"])(
    "does not accept %s",
    async (field) => {
      expect(await rejectedFields(Create, { ...required, [field]: "1" })).toEqual([field]);
      expect(await rejectedFields(Update, { [field]: "1" })).toEqual([field]);
    },
  );
});

describe("product fields", () => {
  it("keeps decimals as strings", async () => {
    const body = { ...product, mrp: "15.00", minimumStockLevel: "2.500" };
    expect(await parse(CreateProductDto, body)).toEqual(body);
  });

  it.each(["12", "1234", "123456", "12345678"])("accepts the HSN code %s", async (hsnCode) => {
    expect(await parse(UpdateProductDto, { hsnCode })).toEqual({ hsnCode });
  });

  it.each(["123", "12345", "123456789", "ABCD"])("refuses the HSN code %s", async (hsnCode) => {
    expect(await rejectedFields(UpdateProductDto, { hsnCode })).toEqual(["hsnCode"]);
  });

  it("takes only true or false for trackBatches", async () => {
    for (const trackBatches of [true, false]) {
      expect(await parse(UpdateProductDto, { trackBatches })).toEqual({ trackBatches });
    }
    expect(await rejectedFields(UpdateProductDto, { trackBatches: "true" })).toEqual(["trackBatches"]);
  });

  it.each([
    ["categoryId", "1"],
    ["unitId", "1"],
    ["brandId", "1"],
    ["minimumStockLevel", "1.2345"],
  ])("refuses %s %j", async (field, value) => {
    expect(await rejectedFields(UpdateProductDto, { [field]: value })).toEqual([field]);
  });
});

describe("unit decimal places", () => {
  it.each([0, 3])("accepts %j", async (decimalPlaces) => {
    expect(await parse(UpdateUnitDto, { decimalPlaces })).toEqual({ decimalPlaces });
  });

  it.each([-1, 4, 1.5, "2", null])("refuses %j", async (decimalPlaces) => {
    const body = { name: "Piece", symbol: "pc", decimalPlaces };
    expect(await rejectedFields(CreateUnitDto, body)).toEqual(["decimalPlaces"]);
  });
});

describe.each([
  ["ListMasterDataDto", ListMasterDataDto, ["name", "createdAt", "updatedAt"]],
  ["ListProductsDto", ListProductsDto, ["name", "productCode", "createdAt", "updatedAt"]],
] as const)("%s", (_what, List, sortable) => {
  const query = (value: object) => parse(List, value, "query");

  it("has defaults", async () => {
    expect(await query({})).toEqual({ page: 1, pageSize: 50, sortBy: "name", sortOrder: "asc" });
  });

  it("reads page numbers from text, trims the search and takes a status", async () => {
    const given = { page: "100000", pageSize: "100", sortOrder: "desc", search: " item ", status: "INACTIVE" };
    expect(await query(given)).toMatchObject({ ...given, page: 100_000, pageSize: 100, search: "item" });
    expect(await query({ search: "x".repeat(200) })).toMatchObject({ search: "x".repeat(200) });
  });

  it.each(sortable)("sorts by %s", async (sortBy) => {
    expect(await query({ sortBy })).toMatchObject({ sortBy });
  });

  it.each([
    ["page", "0"],
    ["page", "100001"],
    ["page", "1.5"],
    ["page", "two"],
    ["pageSize", "0"],
    ["pageSize", "101"],
    ["sortBy", "purchasePrice"],
    ["sortOrder", "DESC"],
    ["status", "DELETED"],
    ["search", ["a", "b"]],
    ["search", "x".repeat(201)],
    ["search", "a\u2028b"],
    ["purchasePrice", "10"],
    ["tenantId", id],
  ])("refuses %s %j", async (field, value) => {
    expect(await rejectedFields(List, { [field]: value }, "query")).toEqual([field]);
  });
});

describe("product filters", () => {
  it.each([
    ["sortBy", "productCode"],
    ["categoryId", id],
    ["brandId", id],
  ])("are not part of the other lists: %s", async (field, value) => {
    expect(await rejectedFields(ListMasterDataDto, { [field]: value }, "query")).toEqual([field]);
  });

  it.each(["categoryId", "brandId"])("takes a %s that is a UUID", async (field) => {
    expect(await parse(ListProductsDto, { [field]: id }, "query")).toMatchObject({ [field]: id });
    expect(await rejectedFields(ListProductsDto, { [field]: "1" }, "query")).toEqual([field]);
  });
});
