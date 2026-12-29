import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { type DefaultValues, type FieldValues, useForm } from "react-hook-form";
import { toast } from "sonner";
import type * as z from "zod";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { showServerErrors } from "@/lib/form-errors";
import { notifySaved } from "@/lib/notify";
import type { Saved } from "@/lib/resource";
import { changedFields } from "@/lib/validation";

export interface Change {
  label: string;
  before: string;
  after: string;
  /** What to think about before saving it. */
  note?: string;
}

/**
 * A form whose changes are listed before they are saved, because they affect the documents of the whole business.
 * Only the changed fields are sent.
 *
 * @param stored The record as it was loaded.
 * @param to Where to go afterwards.
 * @param hasOtherChanges Something else on the page is not saved, so leaving asks first as well.
 */
export function useReviewedForm<Input extends FieldValues, Output extends object>({
  schema,
  initial,
  stored,
  describe,
  save,
  to,
  hasOtherChanges = false,
}: {
  schema: z.ZodType<Output, Input>;
  initial: Input;
  stored: object;
  describe: (changes: Partial<Output>) => Change[];
  save: (changes: Partial<Output>) => Promise<Saved<unknown>>;
  to: string;
  hasOtherChanges?: boolean;
}) {
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(schema),
    defaultValues: initial as DefaultValues<Input>,
  });
  const { leave, dialog } = useUnsavedChanges(form.formState.isDirty || hasOtherChanges);
  const [review, setReview] = useState<Partial<Output>>();
  const [isSaving, setIsSaving] = useState(false);

  const check = form.handleSubmit((values) => {
    const edited = changedFields(form.formState.defaultValues ?? initial, form.getValues(), values);
    // Typing the same value another way, for example with a space at its end, changes nothing.
    const changes = Object.fromEntries(
      Object.entries(edited).filter(([key, value]) => value !== (stored as Record<string, unknown>)[key]),
    ) as Partial<Output>;
    if (Object.keys(changes).length > 0) return setReview(changes);
    toast.info("Nothing was changed");
    leave(to);
  });

  const confirm = async (changes: Partial<Output>) => {
    setIsSaving(true);
    try {
      notifySaved(await save(changes));
      leave(to);
    } catch (error) {
      showServerErrors(form, error);
    } finally {
      setIsSaving(false);
      setReview(undefined);
    }
  };

  return {
    form,
    submit: () => void check(),
    isPending: isSaving,
    error: form.formState.errors.root?.server?.message,
    dialogs: (
      <>
        <ConfirmDialog
          open={review !== undefined}
          title="Save these changes?"
          confirmLabel="Save changes"
          cancelLabel="Keep editing"
          variant="default"
          isPending={isSaving}
          onConfirm={() => review && void confirm(review)}
          onCancel={() => setReview(undefined)}
        >
          {/* Only spans, because the description of a dialog is a paragraph. */}
          <span role="list" className="block space-y-3 text-left wrap-anywhere">
            {review &&
              describe(review).map(({ label, before, after, note }) => (
                <span role="listitem" key={label} className="block">
                  <span className="block font-medium text-foreground">{label}</span>
                  <span className="block whitespace-pre-line">Was: {before}</span>
                  <span className="block whitespace-pre-line text-foreground">New: {after}</span>
                  {note && <span className="mt-1 block text-warning">{note}</span>}
                </span>
              ))}
          </span>
        </ConfirmDialog>
        {dialog}
      </>
    ),
  };
}
