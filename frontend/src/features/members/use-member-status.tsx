import { useState } from "react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { describeError } from "@/lib/form-errors";
import { notifySaved } from "@/lib/notify";
import { type Member, useSetMemberStatus } from "./api";
import { useOwnersOnlyHint } from "./roles";

/** Activates and deactivates members. Both ask first. If the API refuses it, its reason stays in the dialog. */
export function useMemberStatus() {
  const change = useSetMemberStatus();
  const hint = useOwnersOnlyHint();
  const [member, setMember] = useState<Member>();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const isActive = member?.status === "ACTIVE";
  const verb = isActive ? "Deactivate" : "Activate";
  return {
    ask: (chosen: Member) => {
      setMember(chosen);
      setError(undefined);
      setOpen(true);
    },
    dialog: member && (
      <ConfirmDialog
        open={open}
        title={`${verb} ${member.user.name}?`}
        confirmLabel={`${verb} member`}
        variant={isActive ? "destructive" : "default"}
        isPending={change.isPending}
        onCancel={() => setOpen(false)}
        onConfirm={() =>
          change.mutate(
            { id: member.id, status: isActive ? "INACTIVE" : "ACTIVE" },
            {
              onSuccess: (saved) => {
                notifySaved(saved);
                setOpen(false);
              },
              onError: (failure) => setError(describeError(failure)),
            },
          )
        }
      >
        {isActive
          ? "They can no longer open this business. Their account and other businesses are not affected, and what they recorded stays. They can be activated again later."
          : `They can open this business again, with their role “${member.role.name}”.`}
        {!isActive && member.user.status === "INACTIVE" && (
          <span className="mt-2 block text-warning">
            Their account is inactive too, so they still cannot sign in. That cannot be changed here.
          </span>
        )}
        {hint && <span className="mt-2 block">{hint}</span>}
        {error && (
          <span role="alert" className="mt-2 block font-medium text-destructive">
            {error}
          </span>
        )}
      </ConfirmDialog>
    ),
  };
}
