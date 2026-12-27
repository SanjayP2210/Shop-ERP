import { Controller } from "react-hook-form";
import * as z from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { FormField, TextField } from "@/components/shared/form-fields";
import { MasterDataPage } from "@/components/shared/master-data-page";
import { SimpleSelect } from "@/components/shared/simple-select";
import { useRecordForm } from "@/lib/use-record-form";
import { requiredLine } from "@/lib/validation";
import { METHOD_KINDS, type PaymentMethod, methods } from "./api";
import { METHOD_KIND_LABELS } from "./labels";

const schema = z.object({
  name: requiredLine(100),
  kind: z.string().pipe(z.enum(METHOD_KINDS, "Choose the kind")),
});

const KIND_OPTIONS = METHOD_KINDS.map((value) => ({ value, label: METHOD_KIND_LABELS[value] }));

function MethodForm({ record, onClose }: { record?: PaymentMethod; onClose: () => void }) {
  const { form, submit, isPending, error } = useRecordForm({
    schema,
    initial: { name: record?.name ?? "", kind: record?.kind ?? "" },
    id: record?.id,
    create: methods.useCreate().mutateAsync,
    update: methods.useUpdate().mutateAsync,
  });
  const { errors } = form.formState;
  return (
    <FormDialog
      title={record ? "Rename payment method" : "Add payment method"}
      description={
        record
          ? "This is only possible while no payment or expense uses it, because the name is part of what was recorded. After that, deactivate it and add another one."
          : "Give it an account under “Default accounts” next. Otherwise the account has to be chosen each time."
      }
      submitLabel={record ? "Save changes" : "Add payment method"}
      {...{ error, isPending, onClose }}
      onSubmit={() => submit(onClose)}
    >
      <TextField label="Name" required error={errors.name?.message} {...form.register("name")} />
      {record ? (
        <TextField label="Kind" value={METHOD_KIND_LABELS[record.kind]} readOnly disabled />
      ) : (
        <Controller
          control={form.control}
          name="kind"
          render={({ field }) => (
            <FormField label="Kind" required error={errors.kind?.message} hint="It cannot be changed later.">
              {(props) => (
                <SimpleSelect
                  {...props}
                  label="Kind"
                  placeholder="Choose a kind"
                  className="w-full bg-card"
                  value={field.value}
                  onChange={field.onChange}
                  options={KIND_OPTIONS}
                />
              )}
            </FormField>
          )}
        />
      )}
    </FormDialog>
  );
}

const UPDATE = "settings:update";

export function PaymentMethodsPage() {
  return (
    <MasterDataPage
      resource={methods}
      title="Payment methods"
      noun="payment method"
      description="How the business receives and pays money."
      searchLabel="Search by name"
      may={{ create: UPDATE, update: UPDATE, deactivate: UPDATE }}
      consequence="Payments and expenses that use this method keep it, but it can no longer be chosen."
      isSortable={false}
      columns={[{ id: "kind", header: "Kind", hideBelow: "md", cell: ({ kind }) => METHOD_KIND_LABELS[kind] }]}
      nameOf={({ name, kind }) => (
        <>
          {name}
          <span className="block truncate text-xs font-normal text-muted-foreground @md:hidden">
            {METHOD_KIND_LABELS[kind]}
          </span>
        </>
      )}
      Form={MethodForm}
    />
  );
}
