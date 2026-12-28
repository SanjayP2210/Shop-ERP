import * as z from "zod";
import { newPartyFields, partyFields, partyFormValues, partyRecord } from "@/features/parties";
import { createResource } from "@/lib/resource";
import { optionalText } from "@/lib/validation";

/** What earlier versions asked for. Records keep it, but it is not entered any more. */
const supplierType = z.enum(["COMPANY", "INDIVIDUAL"]).nullable();
export const SUPPLIER_TYPES = [
  { value: "COMPANY", label: "Company" },
  { value: "INDIVIDUAL", label: "Individual" },
] as const;

const recordSchema = z.object({
  ...partyRecord,
  supplierType,
  shippingAddress: z.string().nullable(),
});
export type Supplier = z.infer<typeof recordSchema>;

const fields = { shippingAddress: optionalText(1000) };
export const newSupplierSchema = z.object({ ...newPartyFields, ...fields });
export const supplierSchema = z.object({ ...partyFields, ...fields });
export type SupplierForm = z.input<typeof newSupplierSchema>;
export type SupplierInput = z.output<typeof newSupplierSchema>;

export const supplierFormValues = (supplier?: Supplier): SupplierForm => ({
  ...partyFormValues(supplier),
  shippingAddress: supplier?.shippingAddress ?? "",
});

export const suppliers = createResource<Supplier, Supplier, SupplierInput>({
  path: "/suppliers",
  row: recordSchema,
  details: recordSchema,
  shownIn: ["/outstanding/suppliers", "/payments"],
});
