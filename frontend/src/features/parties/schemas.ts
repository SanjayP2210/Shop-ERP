import * as z from "zod";
import { recordStatus } from "@/lib/resource";
import {
  country,
  drugLicenceNumbers,
  email,
  foodLicenceNumber,
  gstin,
  optionalLine,
  optionalStateCode,
  optionalText,
  pan,
  phone,
  postalCode,
  requiredLine,
  stateCode,
} from "@/lib/validation";

const tradeType = z.enum(["WHOLESALER", "RETAILER"]);
export const TRADE_TYPES = [
  { value: "WHOLESALER", label: "Wholesaler" },
  { value: "RETAILER", label: "Retailer" },
] as const;

/** The fields that suppliers and customers share, as a form has them. */
export const partyFields = {
  name: requiredLine(200),
  contactPerson: optionalLine(200),
  phone,
  alternatePhone: phone,
  email,
  gstin,
  pan,
  drugLicenceNumbers,
  foodLicenceNumber,
  tradeType: z
    .string()
    .transform((value) => value || null)
    .pipe(tradeType.nullable()),
  stateCode,
  billingAddress: optionalText(1000),
  city: optionalLine(100),
  postalCode,
  country,
  notes: optionalText(2000),
};

/** Without a state, the API takes that of the GSTIN, or else that of the business. */
export const newPartyFields = { ...partyFields, stateCode: optionalStateCode };

export type PartyForm = z.input<z.ZodObject<typeof partyFields>>;

/** The same fields as the API returns them. */
export const partyRecord = {
  id: z.string(),
  name: z.string(),
  contactPerson: z.string().nullable(),
  phone: z.string().nullable(),
  alternatePhone: z.string().nullable(),
  email: z.string().nullable(),
  gstin: z.string().nullable(),
  pan: z.string().nullable(),
  drugLicenceNumbers: z.string().nullable(),
  foodLicenceNumber: z.string().nullable(),
  tradeType: tradeType.nullable(),
  stateCode: z.string(),
  billingAddress: z.string().nullable(),
  city: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string().nullable(),
  notes: z.string().nullable(),
  status: recordStatus,
  createdAt: z.string(),
  updatedAt: z.string(),
};

export type PartyRecord = z.infer<z.ZodObject<typeof partyRecord>>;

export const partyFormValues = (party?: PartyRecord): PartyForm => ({
  name: party?.name ?? "",
  contactPerson: party?.contactPerson ?? "",
  phone: party?.phone ?? "",
  alternatePhone: party?.alternatePhone ?? "",
  email: party?.email ?? "",
  gstin: party?.gstin ?? "",
  pan: party?.pan ?? "",
  drugLicenceNumbers: party?.drugLicenceNumbers ?? "",
  foodLicenceNumber: party?.foodLicenceNumber ?? "",
  tradeType: party?.tradeType ?? "",
  stateCode: party?.stateCode ?? "",
  billingAddress: party?.billingAddress ?? "",
  city: party?.city ?? "",
  postalCode: party?.postalCode ?? "",
  country: party?.country ?? "",
  notes: party?.notes ?? "",
});
