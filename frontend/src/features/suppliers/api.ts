import * as z from "zod";
import { partyFields, partyRecord } from "@/features/parties";
import { createResource } from "@/lib/resource";
import { optionalCode, optionalText, requiredCode } from "@/lib/validation";

const supplierType = z.enum(["COMPANY", "INDIVIDUAL"], "Choose a type");
export const SUPPLIER_TYPES = [
  { value: "COMPANY", label: "Company" },
  { value: "INDIVIDUAL", label: "Individual" },
] as const;

const recordSchema = z.object({
  ...partyRecord,
  supplierCode: z.string(),
  supplierType,
  shippingAddress: z.string().nullable(),
});
export type Supplier = z.infer<typeof recordSchema>;

const fields = {
  ...partyFields,
  supplierType: z.string().pipe(supplierType),
  shippingAddress: optionalText(1000),
};
/** Without a code, the API assigns the next free one. */
export const newSupplierSchema = z.object({ ...fields, supplierCode: optionalCode });
export const supplierSchema = z.object({ ...fields, supplierCode: requiredCode });
export type SupplierForm = z.input<typeof newSupplierSchema>;
export type SupplierInput = z.output<typeof newSupplierSchema>;

export const suppliers = createResource<Supplier, Supplier, SupplierInput>({
  path: "/suppliers",
  row: recordSchema,
  details: recordSchema,
  shownIn: ["/outstanding/suppliers", "/payments"],
});
