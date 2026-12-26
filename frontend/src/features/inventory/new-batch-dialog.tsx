import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import type * as z from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { DateField, DecimalField, TextField } from "@/components/shared/form-fields";
import { showServerErrors } from "@/lib/form-errors";
import { useCreateBatch } from "./api";
import { type BatchInput, batchSchema } from "./schemas";

/** For opening stock, or goods found in a count. Purchases create their batches themselves. */
export function NewBatchDialog({
  productId,
  onCreated,
  onClose,
}: {
  productId: string;
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const create = useCreateBatch();
  const form = useForm<z.input<typeof batchSchema>, unknown, BatchInput>({
    resolver: zodResolver(batchSchema),
    defaultValues: { batchNumber: "", expiryDate: "", mrp: "" },
  });
  const { errors } = form.formState;
  const save = async (values: BatchInput) => {
    try {
      const { data } = await create.mutateAsync({ ...values, productId });
      onCreated(data.id);
    } catch (error) {
      showServerErrors(form, error);
    }
  };
  return (
    <FormDialog
      title="New batch"
      description="Enter it as it is printed on the goods. The expiry date and MRP cannot be changed later."
      submitLabel="Add batch"
      error={errors.root?.server?.message}
      isPending={form.formState.isSubmitting}
      onSubmit={() => void form.handleSubmit(save)()}
      onClose={onClose}
    >
      <TextField label="Batch number" required error={errors.batchNumber?.message} {...form.register("batchNumber")} />
      <DateField label="Expiry date" error={errors.expiryDate?.message} {...form.register("expiryDate")} />
      <DecimalField label="MRP" prefix="₹" error={errors.mrp?.message} {...form.register("mrp")} />
    </FormDialog>
  );
}
