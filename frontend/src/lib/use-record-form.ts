import { zodResolver } from "@hookform/resolvers/zod";
import { type DefaultValues, type FieldValues, useForm } from "react-hook-form";
import { toast } from "sonner";
import type * as z from "zod";
import { showServerErrors } from "./form-errors";
import { notifySaved } from "./notify";
import type { Saved } from "./resource";
import { changedFields } from "./validation";

/**
 * The form of a new or existing record. An existing one is saved with only the fields that were changed.
 *
 * @param saveUnchanged Also saves a record without changes, because the server then calculates it again.
 * @param toChanges Which fields of an existing record to send, if not those that were changed.
 */
export function useRecordForm<Input extends FieldValues, Output extends object, Details extends { id: string }>({
  schema,
  initial,
  id,
  create,
  update,
  saveUnchanged = false,
  toChanges = changedFields,
}: {
  schema: z.ZodType<Output, Input>;
  initial: Input;
  /** Of the existing record. */
  id?: string;
  create: (values: Output) => Promise<Saved<Details>>;
  update: (request: { id: string; changes: Partial<Output> }) => Promise<Saved<Details>>;
  saveUnchanged?: boolean;
  toChanges?: (initial: object, current: object, output: Output) => Partial<Output>;
}) {
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(schema),
    defaultValues: initial as DefaultValues<Input>,
  });
  const save = async (values: Output, onSaved: (id: string) => void) => {
    try {
      let saved: Saved<Details>;
      if (id === undefined) {
        saved = await create(values);
      } else {
        const changes = toChanges(form.formState.defaultValues ?? initial, form.getValues(), values);
        if (Object.keys(changes).length === 0 && !saveUnchanged) {
          toast.info("Nothing was changed");
          return onSaved(id);
        }
        saved = await update({ id, changes });
      }
      notifySaved(saved);
      onSaved(saved.data.id);
    } catch (error) {
      showServerErrors(form, error);
    }
  };
  return {
    form,
    /** Saves if everything is valid, and then calls back with the ID. */
    submit: (onSaved: (id: string) => void) => void form.handleSubmit((values) => save(values, onSaved))(),
    isPending: form.formState.isSubmitting,
    error: form.formState.errors.root?.server?.message,
  };
}
