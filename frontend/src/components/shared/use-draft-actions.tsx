import type { UseMutationResult } from "@tanstack/react-query";
import { CircleCheck, Loader2, Pencil, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useIsTooOld } from "@/lib/business";
import { describeError } from "@/lib/form-errors";
import { notifyError, notifySaved } from "@/lib/notify";
import { type PermissionCode, useCan } from "@/lib/permissions";
import type { Saved } from "@/lib/resource";
import { ConfirmDialog } from "./confirm-dialog";
import { FormError } from "./form-fields";

interface Document {
  id: string;
  status: string;
}

/**
 * What can be done with a draft: change, delete and confirm it, as far as the user may. Nothing of it exists for
 * a confirmed document, which the API never changes again.
 */
export function useDraftActions<Details extends Document>({
  noun,
  document,
  date,
  documents,
  refetch,
  may,
  listPath,
  explanation,
  advice,
  summary,
  consequence,
}: {
  /** For example "purchase bill". */
  noun: string;
  document: Details | undefined;
  /** Of the document. An old one needs a permission to be confirmed. */
  date: string | undefined;
  documents: {
    useConfirm: () => UseMutationResult<Saved<Details>, Error, string>;
    useDelete: () => UseMutationResult<unknown, Error, string>;
  };
  refetch: () => Promise<{ data?: Details; error: Error | null }>;
  may: { edit: PermissionCode; remove: PermissionCode; confirm: PermissionCode };
  listPath: string;
  /** What a draft means. */
  explanation: string;
  /** What to do with it, for users who may confirm it. */
  advice: string;
  /** The document in a few words, to compare it before confirming. */
  summary: (document: Details) => ReactNode;
  /** What confirming does. */
  consequence: string;
}) {
  const can = useCan();
  const navigate = useNavigate();
  const isTooOld = useIsTooOld(date ?? "9999-12-31");
  const confirm = documents.useConfirm();
  const remove = documents.useDelete();
  const [dialog, setDialog] = useState<"confirm" | "delete">();
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string>();

  if (document?.status !== "DRAFT") return { buttons: null, notice: null, dialogs: null };
  const { id } = document;

  /** Somebody else may have changed the draft since the page was opened, so the latest one is shown first. */
  const review = async () => {
    setIsChecking(true);
    const latest = await refetch();
    setIsChecking(false);
    setError(undefined);
    if (latest.error) notifyError(latest.error);
    else if (latest.data?.status === "DRAFT") setDialog("confirm");
    else toast.info(`This ${noun} is no longer a draft`);
  };

  return {
    buttons: (
      <>
        {can(may.remove) && (
          <Button variant="outline" onClick={() => setDialog("delete")}>
            <Trash2 /> Delete draft
          </Button>
        )}
        {can(may.edit) && (
          <Button variant="outline" asChild>
            <Link to={`${listPath}/${id}/edit`}>
              <Pencil /> Edit
            </Link>
          </Button>
        )}
        {can(may.confirm) && (
          <Button disabled={isTooOld || isChecking || confirm.isPending} onClick={() => void review()}>
            {isChecking ? <Loader2 className="animate-spin" aria-hidden /> : <CircleCheck />} Confirm
          </Button>
        )}
      </>
    ),
    notice: (
      <div className="mb-4 space-y-3">
        <Alert role="note">
          <AlertDescription>
            <p>
              {explanation} {can(may.confirm) && advice}
            </p>
            {isTooOld && can(may.confirm) && (
              <p className="text-warning">
                It is dated more than 7 days ago. Your role may not confirm it. Ask the owner, or correct the date.
              </p>
            )}
          </AlertDescription>
        </Alert>
        <FormError message={error} />
      </div>
    ),
    dialogs: (
      <>
        <ConfirmDialog
          open={dialog === "confirm"}
          title={`Confirm this ${noun}?`}
          confirmLabel={`Confirm ${noun}`}
          variant="default"
          isPending={confirm.isPending}
          onCancel={() => setDialog(undefined)}
          onConfirm={() =>
            confirm.mutate(id, {
              onSuccess: notifySaved,
              onError: (problem) => setError(describeError(problem)),
              onSettled: () => setDialog(undefined),
            })
          }
        >
          <span className="mb-2 block font-medium text-foreground">{summary(document)}</span>
          {consequence} A confirmed {noun} can no longer be changed or deleted.
        </ConfirmDialog>
        <ConfirmDialog
          open={dialog === "delete"}
          title="Delete this draft?"
          confirmLabel="Delete draft"
          isPending={remove.isPending}
          onCancel={() => setDialog(undefined)}
          onConfirm={() =>
            remove.mutate(id, {
              onSuccess: () => {
                toast.success("Draft deleted");
                void navigate(listPath, { replace: true });
              },
              onError: (problem) => {
                setError(describeError(problem));
                setDialog(undefined);
                void refetch();
              },
            })
          }
        >
          What was entered is lost. Stock and accounts do not change.
        </ConfirmDialog>
      </>
    ),
  };
}
