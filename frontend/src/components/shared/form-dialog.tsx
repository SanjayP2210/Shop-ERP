import { cn } from "cn";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormError, SubmitButton } from "./form-fields";

/** A short form in a dialog. It cannot be closed while it is saved. */
export function FormDialog({
  title,
  description,
  submitLabel,
  error,
  isPending,
  onSubmit,
  onClose,
  className,
  children,
}: {
  title: string;
  description?: string;
  submitLabel: string;
  error?: string;
  isPending: boolean;
  onSubmit: () => void;
  onClose: () => void;
  /** For example a greater width. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && !isPending && onClose()}>
      <DialogContent
        className={cn("max-h-[calc(100dvh-2rem)] overflow-y-auto", className)}
        // A click beside the dialog would lose what was typed.
        onInteractOutside={(event) => event.preventDefault()}
        {...(!description && { "aria-describedby": undefined })}
      >
        <form
          noValidate
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <FormError message={error} />
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={isPending} onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton isPending={isPending}>{submitLabel}</SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
