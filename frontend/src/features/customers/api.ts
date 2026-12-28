import * as z from "zod";
import { newPartyFields, partyFields, partyFormValues, partyRecord } from "@/features/parties";
import { createResource } from "@/lib/resource";
import { requiredLine, requiredText, stateCode } from "@/lib/validation";

/** What earlier versions asked for. Records keep it, but it is not entered any more. */
const customerType = z.enum(["INDIVIDUAL", "BUSINESS", "HOSPITAL", "CLINIC", "DOCTOR"]).nullable();
export const CUSTOMER_TYPES = [
  { value: "INDIVIDUAL", label: "Individual" },
  { value: "BUSINESS", label: "Business" },
  { value: "HOSPITAL", label: "Hospital" },
  { value: "CLINIC", label: "Clinic" },
  { value: "DOCTOR", label: "Doctor" },
] as const;

const addressRecord = z.object({
  id: z.string(),
  label: z.string(),
  address: z.string(),
  stateCode: z.string(),
  isDefault: z.boolean(),
});
export type ShippingAddress = z.infer<typeof addressRecord>;

const rowSchema = z.object({ ...partyRecord, customerType });
const customerRecord = rowSchema.extend({ shippingAddresses: z.array(addressRecord) });
export type CustomerRow = z.infer<typeof rowSchema>;
export type Customer = z.infer<typeof customerRecord>;

/** The API allows no more. */
export const MAX_ADDRESSES = 50;

const fields = {
  /** The whole list: the API deactivates an address that is left out. */
  shippingAddresses: z
    .array(
      z.object({
        /** Of an existing address. */
        id: z.string().optional(),
        label: requiredLine(100),
        address: requiredText(1000),
        stateCode,
        isDefault: z.boolean(),
      }),
    )
    .max(MAX_ADDRESSES),
};
export const newCustomerSchema = z.object({ ...newPartyFields, ...fields });
export const customerSchema = z.object({ ...partyFields, ...fields });
export type CustomerForm = z.input<typeof newCustomerSchema>;
export type CustomerInput = z.output<typeof newCustomerSchema>;

export const customerFormValues = (customer?: Customer): CustomerForm => ({
  ...partyFormValues(customer),
  shippingAddresses: customer?.shippingAddresses ?? [],
});

export const customers = createResource<CustomerRow, Customer, CustomerInput>({
  path: "/customers",
  row: rowSchema,
  details: customerRecord,
  shownIn: ["/outstanding/customers", "/payments"],
});
