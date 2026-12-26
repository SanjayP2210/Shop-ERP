import type { UseMutationResult } from "@tanstack/react-query";
import { useState } from "react";
import { notifyError, notifySaved } from "@/lib/notify";
import type { RecordStatus, Saved } from "@/lib/resource";
import { ConfirmDialog } from "./confirm-dialog";

interface Subject {
  id: string;
  name: string;
  status: RecordStatus;
}

/**
 * Activates and deactivates records. Deactivating asks first.
 *
 * @param consequence What deactivating means for the user.
 */
export function useStatusChange(
  mutation: UseMutationResult<Saved<unknown>, Error, { id: string; status: RecordStatus }>,
  noun: string,
  consequence: string,
) {
  const [subject, setSubject] = useState<Subject>();
  const [open, setOpen] = useState(false);
  const save = (id: string, status: RecordStatus) =>
    mutation.mutate(
      { id, status },
      {
        onSuccess: notifySaved,
        onError: notifyError,
        onSettled: () => setOpen(false),
      },
    );

  return {
    isPending: mutation.isPending,
    toggle: (record: Subject) => {
      if (record.status === "INACTIVE") return save(record.id, "ACTIVE");
      setSubject(record);
      setOpen(true);
    },
    dialog: (
      <ConfirmDialog
        open={open}
        title={`Deactivate ${subject?.name}?`}
        confirmLabel={`Deactivate ${noun}`}
        isPending={mutation.isPending}
        onConfirm={() => subject && save(subject.id, "INACTIVE")}
        onCancel={() => setOpen(false)}
      >
        {consequence} You can activate it again later.
      </ConfirmDialog>
    ),
  };
}
