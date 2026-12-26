import { Controller } from "react-hook-form";
import { FormDialog } from "@/components/shared/form-dialog";
import { FormField, TextAreaField, TextField } from "@/components/shared/form-fields";
import { MasterDataPage } from "@/components/shared/master-data-page";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NO_VALUE } from "@/lib/format";
import { useRecordForm } from "@/lib/use-record-form";
import { type Brand, type Category, type Unit, brands, categories, units } from "./api";
import { categorySchema, nameSchema, unitSchema } from "./schemas";

interface FormProps<Row> {
  record?: Row;
  onClose: () => void;
}

const texts = (noun: string, record: object | undefined) => ({
  title: record ? `Edit ${noun}` : `Add ${noun}`,
  submitLabel: record ? "Save changes" : `Add ${noun}`,
});

function CategoryForm({ record, onClose }: FormProps<Category>) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: categorySchema,
    initial: { name: record?.name ?? "", description: record?.description ?? "" },
    id: record?.id,
    create: categories.useCreate().mutateAsync,
    update: categories.useUpdate().mutateAsync,
  });
  const { errors } = form.formState;
  return (
    <FormDialog {...texts("category", record)} {...{ error, isPending, onClose }} onSubmit={() => submit(onClose)}>
      <TextField label="Name" required error={errors.name?.message} {...form.register("name")} />
      <TextAreaField label="Description" error={errors.description?.message} {...form.register("description")} />
    </FormDialog>
  );
}

function BrandForm({ record, onClose }: FormProps<Brand>) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: nameSchema,
    initial: { name: record?.name ?? "" },
    id: record?.id,
    create: brands.useCreate().mutateAsync,
    update: brands.useUpdate().mutateAsync,
  });
  return (
    <FormDialog {...texts("brand", record)} {...{ error, isPending, onClose }} onSubmit={() => submit(onClose)}>
      <TextField label="Name" required error={form.formState.errors.name?.message} {...form.register("name")} />
    </FormDialog>
  );
}

const PLACES = [
  { value: "0", label: "Whole numbers only" },
  { value: "1", label: "1 decimal place" },
  { value: "2", label: "2 decimal places" },
  { value: "3", label: "3 decimal places" },
] as const;

function UnitForm({ record, onClose }: FormProps<Unit>) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: unitSchema,
    initial: {
      name: record?.name ?? "",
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
      onSubmit={() => submit(onClose)}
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

/** Categories, brands and units all use the permissions of categories. */
const shared = (noun: string) =>
  ({
    noun,
    may: { create: "categories:create", update: "categories:update", deactivate: "categories:deactivate" },
    consequence: `Products that use this ${noun} keep it, but it can no longer be chosen.`,
  }) as const;

export function CategoriesPage() {
  return (
    <MasterDataPage
      {...shared("category")}
      resource={categories}
      title="Categories"
      description="Groups of products, to find and filter them."
      searchLabel="Search by name"
      columns={[
        {
          id: "description",
          header: "Description",
          hideBelow: "4xl",
          cell: ({ description }) => (
            <span className="block max-w-xs truncate text-muted-foreground">{description ?? NO_VALUE}</span>
          ),
        },
      ]}
      Form={CategoryForm}
    />
  );
}

export function BrandsPage() {
  return (
    <MasterDataPage
      {...shared("brand")}
      resource={brands}
      title="Brands"
      description="Manufacturers and brands of your products."
      searchLabel="Search by name"
      columns={[]}
      Form={BrandForm}
    />
  );
}

export function UnitsPage() {
  return (
    <MasterDataPage
      {...shared("unit")}
      resource={units}
      title="Units"
      description="How products are counted, for example pieces or boxes."
      searchLabel="Search by name or symbol"
      columns={[
        { id: "symbol", header: "Symbol", cell: ({ symbol }) => symbol },
        {
          id: "decimalPlaces",
          header: "Quantities",
          hideBelow: "3xl",
          cell: ({ decimalPlaces }) => PLACES[decimalPlaces]?.label ?? decimalPlaces,
        },
      ]}
      Form={UnitForm}
    />
  );
}
