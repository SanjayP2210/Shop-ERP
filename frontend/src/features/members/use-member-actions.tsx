import { type LucideIcon, Power, UserCog } from "lucide-react";
import { useState } from "react";
import { useCan } from "@/lib/permissions";
import { type Member, useIsOwn } from "./api";
import { RoleDialog } from "./role-dialog";
import { useMemberStatus } from "./use-member-status";

interface MemberAction {
  label: string;
  icon: LucideIcon;
  start: () => void;
}

/** What the user may do with a member, for the list and the page of the member, and the dialogs for it. */
export function useMemberActions() {
  const can = useCan();
  const isOwn = useIsOwn();
  const status = useMemberStatus();
  const [changing, setChanging] = useState<Member>();

  return {
    actionsOf: (member: Member): MemberAction[] => {
      if (isOwn(member)) return [];
      const actions: MemberAction[] = [];
      const isActive = member.status === "ACTIVE";
      if (can("users:update")) {
        actions.push({ label: "Change role", icon: UserCog, start: () => setChanging(member) });
      }
      if (can(isActive ? "users:deactivate" : "users:update")) {
        actions.push({ label: isActive ? "Deactivate" : "Activate", icon: Power, start: () => status.ask(member) });
      }
      return actions;
    },
    dialogs: (
      <>
        {changing && <RoleDialog member={changing} onClose={() => setChanging(undefined)} />}
        {status.dialog}
      </>
    ),
  };
}
