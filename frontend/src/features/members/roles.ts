import type { Option } from "@/components/shared/options";
import { useCan, useMembership } from "@/lib/permissions";
import { requiredLine } from "@/lib/validation";
import { type Member, type Role, useMembers } from "./api";

// The API has no list of roles. They are known only from the members and from the session.

/** Each role once, by name. */
const distinctRoles = (roles: readonly Role[]): Role[] =>
  [...new Map(roles.map((role) => [role.code, role])).values()].sort((a, b) => a.name.localeCompare(b.name));

export interface RoleInUse extends Role {
  /** Everybody with the role, active or not. */
  members: number;
  activeMembers: number;
}

/** The roles that members have, by name. One that nobody has is not among them. */
export const rolesOf = (members: readonly Member[]): RoleInUse[] =>
  distinctRoles(members.map(({ role }) => role)).map((role) => {
    const having = members.filter((member) => member.role.code === role.code);
    return {
      ...role,
      members: having.length,
      activeMembers: having.filter(({ status }) => status === "ACTIVE").length,
    };
  });

/** Two roles can have the same name. Then their codes tell them apart. */
const roleOptions = (roles: readonly Role[]): Option[] =>
  roles.map(({ code, name }) => ({
    value: code,
    label: roles.some((other) => other.name === name && other.code !== code) ? `${name} (${code})` : name,
  }));

/** The roles to choose from: those of the members, and one's own. */
export function useKnownRoles() {
  const { data: members, error, refetch } = useMembers();
  const own = useMembership()?.role;
  const options =
    members && roleOptions(distinctRoles([...(own ? [own] : []), ...members.map((member) => member.role)]));
  return {
    /** Undefined while loading. */
    options,
    error,
    refetch,
    /** The name of a role, or its code if nobody has it yet. */
    nameOf: (code: string) => options?.find(({ value }) => value === code)?.label ?? code,
  };
}

/** Sent as it is typed. Only the API knows whether the business has such a role. */
export const roleCode = requiredLine(50);

export const rolePath = (code: string) => `/roles/${encodeURIComponent(code)}`;

/** For users who may not do it themselves. Which members are owners is up to the API. */
export const useOwnersOnlyHint = (): string | undefined =>
  useCan()("ownership:manage-owners")
    ? undefined
    : "Only an owner can change an owner, or make somebody else an owner.";
