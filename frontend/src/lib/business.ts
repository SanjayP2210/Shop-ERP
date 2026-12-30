import { useQuery } from "@tanstack/react-query";
import * as z from "zod";
import { today } from "./format";
import { useCan, useMembership } from "./permissions";
import { getPage } from "./resource";
import { api, useSession } from "./session";

const settingsSchema = z.object({ timezone: z.string(), salesPricesIncludeTax: z.boolean().optional() });

/** What documents take from the settings, for users who may see them. */
function useDocumentSettings() {
  const canView = useCan()("settings:view");
  const { data, isPending } = useQuery({
    queryKey: ["/business/settings", "documents"],
    queryFn: async ({ signal }) => (await api.get("/business/settings", settingsSchema, { signal })).data,
    enabled: canView,
  });
  return { settings: data, isLoading: canView && isPending };
}

/**
 * Today in the time zone of the business, or in that of the device for users who may not see the settings.
 * Undefined while that is loading.
 */
export function useToday(): string | undefined {
  const { settings, isLoading } = useDocumentSettings();
  return isLoading ? undefined : today(settings?.timezone);
}

/** Whether the prices of new sales include GST. Undefined for users who may not see the settings. */
export const usePricesIncludeTax = (): boolean | undefined => useDocumentSettings().settings?.salesPricesIncludeTax;

/** The state of the business, which decides between CGST with SGST and IGST. Undefined if it is not known. */
export function useBusinessState(): string | undefined {
  const canView = useCan()("business:view");
  const { data } = useQuery({
    queryKey: ["/business", "state"],
    queryFn: async ({ signal }) =>
      (await api.get("/business", z.object({ stateCode: z.string().nullable() }), { signal })).data.stateCode,
    enabled: canView,
  });
  return data ?? undefined;
}

const identitySchema = z.object({
  gstin: z.string().nullable(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
});

/** The business on a printed document. Users who may not see its profile only have its name. */
export function useBusinessIdentity() {
  const membership = useMembership();
  const { data } = useQuery({
    queryKey: ["/business", "identity"],
    queryFn: async ({ signal }) => (await api.get("/business", identitySchema, { signal })).data,
    enabled: useCan()("business:view"),
  });
  return {
    name: membership?.businessName ?? "",
    details: [data?.address, data?.gstin && `GSTIN ${data.gstin}`, data?.phone],
  };
}

/** As in backend/src/modules/settings/document-dates.service.ts. */
const BACKDATING_DAYS = 7;

/** Whether the API will refuse to let this user confirm a document with this date, because it is too old. */
export function useIsTooOld(date: string): boolean {
  const mayBackdate = useCan()("ownership:backdate");
  const now = useToday();
  if (mayBackdate || now === undefined) return false;
  const limit = new Date(`${now}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() - BACKDATING_DAYS);
  return date < limit.toISOString().slice(0, 10);
}

const memberSchema = z.object({ user: z.object({ id: z.string(), name: z.string() }) });

/** The first 100 members, which is more than a shop has. Only for users who may see them. */
function useMemberNames() {
  return useQuery({
    queryKey: ["/business/members", "names"],
    queryFn: ({ signal }) => getPage("/business/members", memberSchema, { page: 1, pageSize: 100 }, signal),
    enabled: useCan()("users:view"),
  });
}

/**
 * Names the user who created or confirmed something, for which the API sends only the ID. Undefined for others
 * than oneself without the permission to see users.
 */
export function useUserName(): (id: string | null) => string | undefined {
  const state = useSession();
  const { data } = useMemberNames();
  const own = state.status === "signed-in" ? state.profile.user : undefined;
  return (id) => (id === own?.id ? own?.name : data?.rows.find(({ user }) => user.id === id)?.user.name);
}

/** To choose a user in a filter. Undefined without the permission to see users, or while they are loading. */
export function useUserOptions() {
  const { data } = useMemberNames();
  return data?.rows.map(({ user }) => ({ value: user.id, label: user.name }));
}
