import { Link } from "react-router";
import * as z from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { TextField } from "@/components/shared/form-fields";
import { MasterDataPage } from "@/components/shared/master-data-page";
import { useUserName } from "@/lib/business";
import { formatTimestamp } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useRecordForm } from "@/lib/use-record-form";
import { requiredLine } from "@/lib/validation";
import { type ExpenseCategory, categories } from "./api";

const schema = z.object({ name: requiredLine(100) });

function CategoryForm({ record, onClose }: { record?: ExpenseCategory; onClose: () => void }) {
  const { form, submit, isPending, error } = useRecordForm({
    schema,
    initial: { name: record?.name ?? "" },
    id: record?.id,
    create: categories.useCreate().mutateAsync,
    update: categories.useUpdate().mutateAsync,
  });
  return (
    <FormDialog
      title={record ? "Rename category" : "Add category"}
      description={
        record &&
        "This is only possible until an expense uses it, because the name is part of what was recorded. After that, deactivate it and add another one."
      }
      submitLabel={record ? "Save changes" : "Add category"}
      {...{ error, isPending, onClose }}
      onSubmit={() => submit(onClose)}
    >
      <TextField label="Name" required error={form.formState.errors.name?.message} {...form.register("name")} />
    </FormDialog>
  );
}

const MANAGE = "expense-categories:manage";

export function ExpenseCategoriesPage() {
  const mayViewExpenses = useCan()("expenses:view");
  const nameOf = useUserName();
  return (
    <MasterDataPage
      resource={categories}
      title="Expense categories"
      noun="category"
      description="What the business spends money on, for example rent or electricity."
      searchLabel="Search by name"
      may={{ create: MANAGE, update: MANAGE, deactivate: MANAGE }}
      consequence="Expenses that use this category keep it, but it can no longer be chosen."
      isSortable={false}
      nameOf={({ id, name }) =>
        mayViewExpenses ? (
          <Link to={`/expenses?categoryId=${id}`} title={`Expenses in ${name}`} className="hover:underline">
            {name}
          </Link>
        ) : (
          name
        )
      }
      columns={[
        {
          id: "createdAt",
          header: "Added",
          hideBelow: "3xl",
          cell: ({ createdAt, createdById }) => (
            <span className="text-muted-foreground">
              {[formatTimestamp(createdAt), nameOf(createdById)].filter(Boolean).join(", by ")}
            </span>
          ),
        },
      ]}
      Form={CategoryForm}
    />
  );
}
