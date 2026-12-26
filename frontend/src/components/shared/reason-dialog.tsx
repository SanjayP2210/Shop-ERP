import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import * as z from "zod";
import { describeError, isUncertain } from "@/lib/form-errors";
import { requiredLine } from "@/lib/validation";
import { FormDialog } from "./form-dialog";
import { TextField } from "./form-fields";

const schema = z.object({ reason: requiredLine(500) });

/** Asks why something is cancelled, which the API records. */
export function ReasonDialog({
  title,
  description,
  submitLabel,
  onSubmit,
  onClose,
}: {
  title: string;
  description: string;
  submitLabel: string;
  /** Closes the dialog itself when it succeeds. */
  onSubmit: (reason: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { reason: "" },
  });
  return (
    <FormDialog
      title={title}
      description={description}
      submitLabel={submitLabel}
      error={errors.root?.message}
      isPending={isSubmitting}
      onClose={onClose}
      onSubmit={() =>
        void handleSubmit(async ({ reason }) => {
          try {
            await onSubmit(reason);
          } catch (error) {
            const check = isUncertain(error) ? ". It may have been done all the same: close this and check" : "";
            setError("root", { message: describeError(error) + check });
          }
        })()
      }
    >
      <TextField label="Reason" required error={errors.reason?.message} {...register("reason")} />
    </FormDialog>
  );
}
