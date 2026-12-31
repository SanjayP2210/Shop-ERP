import type { UseMutationResult } from "@tanstack/react-query";
import { CircleCheck, Loader2, Pencil, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useIsTooOld } from "@/lib/business";
import type { ConfirmRequest } from "@/lib/documents";
import { describeError, isUncertain } from "@/lib/form-errors";
import { notifyError, notifySaved } from "@/lib/notify";
import { type PermissionCode, type Requirement, useAllowed, useCan } from "@/lib/permissions";
import type { Saved } from "@/lib/resource";
import { ConfirmDialog } from "./confirm-dialog";
import { FormError } from "./form-fields";

interface Document {
  id: string;
  status: string;
  updatedAt: string;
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
  editNeeds = [],
  listPath,
  explanation,
  advice,
  summary,
  consequence,
  checkVersion = false,
  isLoaded = true,
  blocked,
  editBlocked,
  finality = `A confirmed ${noun} can no longer be changed or deleted.`,
}: {
  /** For example "purchase bill". */
  noun: string;
  document: Details | undefined;
  /** Of the document. An old one needs a permission to be confirmed. */
  date: string | undefined;
  documents: {
    useConfirm: () => UseMutationResult<Saved<Details>, Error, ConfirmRequest>;
    useDelete: () => UseMutationResult<unknown, Error, string>;
  };
  refetch: () => Promise<{ data?: Details; error: Error | null }>;
  may: { edit: PermissionCode; remove: PermissionCode; confirm: PermissionCode };
  /** What the edit page needs besides `may.edit`. */
  editNeeds?: Requirement;
  listPath: string;
  /** What a draft means. */
  explanation: string;
  /** What to do with it, for users who may confirm it. */
  advice: string;
  /** The document in a few words, to compare it before confirming. */
  summary: (document: Details) => ReactNode;
  /** What confirming does. */
  consequence: ReactNode;
  /**
   * Confirms only the version that the user has seen. If the draft has changed since the page first showed it, the
   * user is told to check it and press Confirm again.
   */
  checkVersion?: boolean;
  /** False while the document may be an old copy from the cache, which the user must not be taken to have seen. */
  isLoaded?: boolean;
  /** Why this user cannot confirm this draft. */
  blocked?: string;
  /** Why this draft cannot be changed any more. */
  editBlocked?: string;
  /** What is no longer possible once it is confirmed. */
  finality?: string;
}) {
  const can = useCan();
  const canOpenEditor = useAllowed(editNeeds);
  const navigate = useNavigate();
  const isTooOld = useIsTooOld(date ?? "9999-12-31");
  const confirm = documents.useConfirm();
  const remove = documents.useDelete();
  const [dialog, setDialog] = useState<"confirm" | "delete">();
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string>();
  const [seen, setSeen] = useState<ConfirmRequest>();
  // During render, so that no click can come between the first showing of a version and its being noted.
  if (checkVersion && isLoaded && document && seen?.id !== document.id) {
    setSeen({ id: document.id, updatedAt: document.updatedAt });
  }

  if (document?.status !== "DRAFT") return { buttons: null, notice: null, dialogs: null };
  const { id } = document;
  const version = checkVersion && seen?.id === id ? seen.updatedAt : document.updatedAt;

  /** Somebody else may have changed the draft since the page was opened, so the latest one is shown first. */
  const review = async () => {
    setIsChecking(true);
    const latest = await refetch();
    setIsChecking(false);
    setError(undefined);
    if (latest.error) return notifyError(latest.error);
    if (latest.data?.status !== "DRAFT") return toast.info(`This ${noun} is no longer a draft`);
    if (checkVersion && latest.data.updatedAt !== version) {
      // The latest version is on the page now.
      setSeen({ id, updatedAt: latest.data.updatedAt });
      return setError(
        `This ${noun} was changed after you opened it. Check what is shown now, then press Confirm again.`,
      );
    }
    setDialog("confirm");
  };

  return {
    buttons: (
      <>
        {can(may.remove) && (
          <Button variant="outline" onClick={() => setDialog("delete")}>
            <Trash2 /> Delete draft
          </Button>
        )}
        {can(may.edit) && canOpenEditor && !editBlocked && (
          <Button variant="outline" asChild>
            <Link to={`${listPath}/${id}/edit`}>
              <Pencil /> Edit
            </Link>
          </Button>
        )}
        {can(may.confirm) && (
          <Button
            disabled={
              isTooOld || Boolean(blocked) || isChecking || confirm.isPending || (checkVersion && seen?.id !== id)
            }
            onClick={() => void review()}
          >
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
            {editBlocked && can(may.edit) && <p className="text-warning">{editBlocked}</p>}
            {blocked && can(may.confirm) && <p className="text-warning">{blocked}</p>}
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
            confirm.mutate(
              { id, updatedAt: version },
              {
                onSuccess: notifySaved,
                onError: (problem) =>
                  setError(
                    describeError(problem) +
                      (isUncertain(problem)
                        ? `. It may have been confirmed all the same: check the status shown here before trying again.`
                        : ""),
                  ),
                onSettled: () => setDialog(undefined),
              },
            )
          }
        >
          <span className="mb-2 block font-medium text-foreground">{summary(document)}</span>
          {consequence} {finality}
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
