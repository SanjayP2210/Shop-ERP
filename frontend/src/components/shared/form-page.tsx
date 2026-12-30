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
  actions,
  children,
}: {
  submitLabel: string;
  error?: string;
  isPending: boolean;
  canSubmit?: boolean;
  onSubmit: () => void;
  cancelTo: string;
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
      {children}
      <div className="sticky bottom-0 -mx-4 space-y-3 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <FormError message={error} />
        <div className="flex flex-wrap justify-end gap-2">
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
