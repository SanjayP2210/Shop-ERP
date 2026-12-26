import * as z from "zod";
import { createResource, recordStatus } from "@/lib/resource";
import type { CategoryInput, NameInput, ProductInput, UnitInput } from "./schemas";

const record = { id: z.string(), status: recordStatus, createdAt: z.string(), updatedAt: z.string() };
const reference = z.object({ id: z.string(), name: z.string(), status: recordStatus });

const categorySchema = z.object({ ...record, name: z.string(), description: z.string().nullable() });
const brandSchema = z.object({ ...record, name: z.string() });
const unitSchema = z.object({ ...record, name: z.string(), symbol: z.string(), decimalPlaces: z.number() });
const productSchema = z.object({
  ...record,
  productCode: z.string(),
  barcode: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  category: reference,
  brand: reference.nullable(),
  unit: reference.extend({ symbol: z.string(), decimalPlaces: z.number() }),
  hsnCode: z.string().nullable(),
  gstRate: z.string(),
  sellingPrice: z.string(),
  mrp: z.string().nullable(),
  minimumStockLevel: z.string().nullable(),
  trackBatches: z.boolean(),
  /** Absent for users who may not see costs. */
  purchasePrice: z.string().optional(),
});

export type Category = z.infer<typeof categorySchema>;
export type Brand = z.infer<typeof brandSchema>;
export type Unit = z.infer<typeof unitSchema>;
export type Product = z.infer<typeof productSchema>;

const resource = <Row, Input extends object>(path: string, schema: z.ZodType<Row>, shownIn: readonly string[]) =>
  createResource<Row, Row, Input>({ path, row: schema, details: schema, shownIn });

const inProducts = ["/products", "/inventory"];
export const categories = resource<Category, CategoryInput>("/product-categories", categorySchema, inProducts);
export const brands = resource<Brand, NameInput>("/brands", brandSchema, inProducts);
export const units = resource<Unit, UnitInput>("/units", unitSchema, inProducts);
export const products = resource<Product, ProductInput>("/products", productSchema, ["/inventory"]);
