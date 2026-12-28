import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as z from "zod";
import type { QueryValues } from "@/lib/api-client";
import { createResource, pageOf, recordStatus, refresh, toSaved } from "@/lib/resource";
import { api, session } from "@/lib/session";

const BUSINESS = "/business";
const SETTINGS = "/business/settings";
const METHODS = "/payment-methods";

const profileSchema = z.object({
  code: z.string(),
  name: z.string(),
  ownerName: z.string().nullable(),
  gstin: z.string().nullable(),
  pan: z.string().nullable(),
  drugLicenceNumbers: z.string().nullable(),
  stateCode: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  status: recordStatus,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BusinessProfile = z.infer<typeof profileSchema>;
export type ProfileChanges = Partial<
  Pick<
    BusinessProfile,
    "name" | "ownerName" | "gstin" | "pan" | "drugLicenceNumbers" | "stateCode" | "email" | "phone" | "address"
  >
>;

const settingsSchema = z.object({ timezone: z.string(), currency: z.string(), salesPricesIncludeTax: z.boolean() });
export type BusinessSettings = z.infer<typeof settingsSchema>;
export type SettingsChanges = Partial<Pick<BusinessSettings, "timezone" | "salesPricesIncludeTax">>;

/** For a form: not from the cache, and nothing is loaded again while it is open. */
const ONCE = { staleTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

export const useBusinessProfile = ({ fresh }: { fresh?: "once" } = {}) =>
  useQuery({
    queryKey: [BUSINESS, "profile"],
    queryFn: async ({ signal }) => (await api.get(BUSINESS, profileSchema, { signal })).data,
    ...(fresh && ONCE),
  });

export const useBusinessSettings = ({ fresh }: { fresh?: "once" } = {}) =>
  useQuery({
    queryKey: [SETTINGS, "page"],
    queryFn: async ({ signal }) => (await api.get(SETTINGS, settingsSchema, { signal })).data,
    ...(fresh && ONCE),
  });

export function useUpdateBusiness() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (changes: ProfileChanges) => toSaved(await api.patch(BUSINESS, profileSchema, changes)),
    onSuccess: () => {
      refresh(client, [BUSINESS]);
      // The header shows the name of the business from the session.
      void session.reloadProfile();
    },
  });
}

export function useUpdateSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (changes: SettingsChanges) => toSaved(await api.patch(SETTINGS, settingsSchema, changes)),
    onSuccess: () => refresh(client, [SETTINGS]),
  });
}

const BANK_DETAILS = "/business/bank-details";
const QR_IMAGE = "/business/bank-details/qr-image";

const bankDetailsSchema = z.object({
  accountHolder: z.string().nullable(),
  bankName: z.string().nullable(),
  branch: z.string().nullable(),
  accountNumberLast4: z.string().nullable(),
  /** Absent for users who may not change it. */
  accountNumber: z.string().nullable().optional(),
  ifsc: z.string().nullable(),
  hasQrImage: z.boolean(),
  updatedAt: z.string().nullable(),
});
export type BankDetails = z.infer<typeof bankDetailsSchema>;
export type BankDetailsChanges = Partial<
  Pick<BankDetails, "accountHolder" | "bankName" | "branch" | "accountNumber" | "ifsc">
>;

export const useBankDetails = ({ fresh }: { fresh?: "once" } = {}) =>
  useQuery({
    queryKey: [BANK_DETAILS, "details"],
    queryFn: async ({ signal }) => (await api.get(BANK_DETAILS, bankDetailsSchema, { signal })).data,
    ...(fresh && ONCE),
  });

/** The address of the image for an `img`. Images from the API need the session, which an `img` does not send. */
export const useQrImage = (enabled: boolean) =>
  useQuery({
    queryKey: [QR_IMAGE],
    queryFn: async ({ signal }) => {
      const image = z.object({ type: z.enum(["image/png", "image/jpeg"]), content: z.base64() });
      const { type, content } = (await api.get(QR_IMAGE, image, { signal })).data;
      return `data:${type};base64,${content}`;
    },
    enabled,
  });

function useBankDetailsChange<Values>(save: (values: Values) => ReturnType<typeof api.get<BankDetails>>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (values: Values) => toSaved(await save(values)),
    onSuccess: () => refresh(client, [BANK_DETAILS]),
  });
}
export const useUpdateBankDetails = () =>
  useBankDetailsChange((changes: BankDetailsChanges) => api.patch(BANK_DETAILS, bankDetailsSchema, changes));
export const useReplaceQrImage = () =>
  useBankDetailsChange((image: File) => api.put(QR_IMAGE, bankDetailsSchema, image));
export const useRemoveQrImage = () =>
  useBankDetailsChange(() => session.request(QR_IMAGE, bankDetailsSchema, { method: "DELETE" }));

export const METHOD_KINDS = ["CASH", "UPI", "BANK_TRANSFER", "CHEQUE", "OTHER"] as const;

const methodSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(METHOD_KINDS),
  status: recordStatus,
  updatedAt: z.string(),
});
export type PaymentMethod = z.infer<typeof methodSchema>;

const METHOD_LIST = {
  queryKey: [METHODS, "list"],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    (await api.get(METHODS, z.array(methodSchema), { signal })).data,
};

/** Every payment method, active or not. The API sends the whole list, because a business has only a few. */
export const usePaymentMethods = () => useQuery(METHOD_LIST);

export const methods = {
  ...createResource({ path: METHODS, row: methodSchema, details: methodSchema, shownIn: ["/financial-accounts"] }),
  useList: ({ status, ...shown }: QueryValues) =>
    useQuery({
      ...METHOD_LIST,
      select: (all) =>
        pageOf(
          all.filter((method) => status === undefined || method.status === status),
          shown,
          ({ name }) => [name],
        ),
    }),
};
