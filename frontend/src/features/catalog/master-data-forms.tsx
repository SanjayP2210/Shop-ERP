import { Controller } from "react-hook-form";
import { FormDialog } from "@/components/shared/form-dialog";
import { FormField, TextAreaField, TextField } from "@/components/shared/form-fields";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRecordForm } from "@/lib/use-record-form";
import { type Brand, type Category, type Unit, brands, categories, units } from "./api";
import { categorySchema, nameSchema, unitSchema } from "./schemas";
import { PLACES } from "./unit-places";

export interface MasterDataFormProps<Row> {
  record?: Row;
  /** What the user has typed already, for a new record. */
  name?: string;
  onClose: () => void;
  /** With the ID of the new record. Without it, only {@link onClose} is called. */
  onCreated?: (id: string) => void;
}

const texts = (noun: string, record: object | undefined) => ({
  title: record ? `Edit ${noun}` : `Add ${noun}`,
  submitLabel: record ? "Save changes" : `Add ${noun}`,
});

/** What happens once a record is saved. */
const done = (record: object | undefined, onClose: () => void, onCreated?: (id: string) => void) => (id: string) => {
  if (!record) onCreated?.(id);
  onClose();
};

export function CategoryForm({ record, name = "", onClose, onCreated }: MasterDataFormProps<Category>) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: categorySchema,
    initial: { name: record?.name ?? name, description: record?.description ?? "" },
    id: record?.id,
    create: categories.useCreate().mutateAsync,
    update: categories.useUpdate().mutateAsync,
  });
  const { errors } = form.formState;
  return (
    <FormDialog
      {...texts("category", record)}
      {...{ error, isPending, onClose }}
      onSubmit={() => submit(done(record, onClose, onCreated))}
    >
      <TextField label="Name" required error={errors.name?.message} {...form.register("name")} />
      <TextAreaField label="Description" error={errors.description?.message} {...form.register("description")} />
    </FormDialog>
  );
}

export function BrandForm({ record, name = "", onClose, onCreated }: MasterDataFormProps<Brand>) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: nameSchema,
    initial: { name: record?.name ?? name },
    id: record?.id,
    create: brands.useCreate().mutateAsync,
    update: brands.useUpdate().mutateAsync,
  });
  return (
    <FormDialog
      {...texts("brand", record)}
      {...{ error, isPending, onClose }}
      onSubmit={() => submit(done(record, onClose, onCreated))}
    >
      <TextField label="Name" required error={form.formState.errors.name?.message} {...form.register("name")} />
    </FormDialog>
  );
}

export function UnitForm({ record, name = "", onClose, onCreated }: MasterDataFormProps<Unit>) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: unitSchema,
    initial: {
      name: record?.name ?? name,
      symbol: record?.symbol ?? "",
      decimalPlaces: PLACES[record?.decimalPlaces ?? 0]?.value ?? "0",
    },
    id: record?.id,
    create: units.useCreate().mutateAsync,
    update: units.useUpdate().mutateAsync,
  });
  const { errors } = form.formState;
  return (
    <FormDialog
      {...texts("unit", record)}
      {...{ error, isPending, onClose }}
      description={record && "A unit can no longer be changed once a product that uses it has stock movements."}
      onSubmit={() => submit(done(record, onClose, onCreated))}
    >
      <TextField label="Name" required placeholder="Box" error={errors.name?.message} {...form.register("name")} />
      <TextField
        label="Symbol"
        required
        placeholder="box"
        error={errors.symbol?.message}
        {...form.register("symbol")}
      />
      <FormField label="Quantities" error={errors.decimalPlaces?.message} hint="How exactly this unit is counted.">
        {(control) => (
          <Controller
            control={form.control}
            name="decimalPlaces"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger {...control} className="w-full" onBlur={field.onBlur}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLACES.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        )}
      </FormField>
    </FormDialog>
  );
}
