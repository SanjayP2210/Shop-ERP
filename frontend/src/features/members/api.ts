import { useQuery } from "@tanstack/react-query";
import * as z from "zod";
import { ApiError, type QueryValues } from "@/lib/api-client";
import { createResource, pageOf, recordStatus } from "@/lib/resource";
import { useSession } from "@/lib/session";
import { getWholeList } from "@/lib/whole-list";

const MEMBERS = "/business/members";

const memberSchema = z.object({
  /** Of the membership, not of the user. */
  id: z.string(),
  status: recordStatus,
  role: z.object({ code: z.string(), name: z.string() }),
  user: z.object({
    id: z.string(),
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    /** Of the account. While it is inactive, they cannot sign in, whatever the status of the membership. */
    status: recordStatus,
  }),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Member = z.infer<typeof memberSchema>;
export type Role = Member["role"];

async function getMembers({ signal }: { signal: AbortSignal }) {
  const { rows } = await getWholeList(MEMBERS, memberSchema, {}, signal);
  if (!rows) throw new ApiError(0, "LIST_TOO_LONG", "The business has too many members to show them.");
  return rows;
}

/** Every member of the business by name, active or not. */
export const useMembers = () => useQuery({ queryKey: [MEMBERS, "all"], queryFn: getMembers });

/** The API can neither search nor filter members, so both are done here. */
export const useMemberPage = ({ role, status, ...shown }: QueryValues) =>
  useQuery({
    queryKey: [MEMBERS, "all"],
    queryFn: getMembers,
    select: (members) =>
      pageOf(
        members.filter(
          (member) =>
            (role === undefined || member.role.code === role) && (status === undefined || member.status === status),
        ),
        shown,
        ({ user }) => [user.name, user.email, user.phone],
      ),
  });

export interface NewMember {
  emailOrPhone: string;
  /** The code of the role. */
  role: string;
}

export const {
  useDetails: useMember,
  useCreate: useAddMember,
  useUpdate: useChangeRole,
  useSetStatus: useSetMemberStatus,
} = createResource<Member, Member, NewMember>({ path: MEMBERS, row: memberSchema, details: memberSchema });

/** Whether a membership is that of the signed-in user. The API lets nobody change their own. */
export function useIsOwn(): (member: Member) => boolean {
  const state = useSession();
  return ({ user }) => state.status === "signed-in" && state.profile.user.id === user.id;
}
