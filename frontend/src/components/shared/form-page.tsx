import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { FormError, SubmitButton } from "./form-fields";

/** The frame of a form that has a page of its own. */
export function FormPage({
  submitLabel,
  error,
  isPending,
  canSubmit = true,
  onSubmit,
  cancelTo,
  aside,
  summary,
  actions,
  children,
}: {
  submitLabel: string;
  error?: string;
  isPending: boolean;
  canSubmit?: boolean;
  onSubmit: () => void;
  cancelTo: string;
  /** Stays in sight beside the fields on a wide screen, and follows them on others. */
  aside?: ReactNode;
  /** One line beside the buttons, which are always in sight, for example the total. */
  summary?: ReactNode;
  /** Buttons before those that leave or save the form. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {aside ? (
        <div className="@container">
          <div className="grid items-start gap-5 @5xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-5">{children}</div>
            <div className="min-w-0 space-y-5 @5xl:sticky @5xl:top-20">{aside}</div>
          </div>
        </div>
      ) : (
        children
      )}
      <div className="sticky bottom-0 z-10 -mx-4 space-y-3 border-t bg-card/95 px-4 py-3 shadow-[0_-4px_12px_-8px_rgb(23_43_58/0.18)] backdrop-blur sm:-mx-6 sm:px-6">
        <FormError message={error} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {summary && <div className="mr-auto min-w-0">{summary}</div>}
          {actions}
          <Button type="button" variant="outline" disabled={isPending} onClick={() => void navigate(cancelTo)}>
            Cancel
          </Button>
          <SubmitButton isPending={isPending} disabled={!canSubmit}>
            {submitLabel}
          </SubmitButton>
        </div>
      </div>
    </form>
  );
}
