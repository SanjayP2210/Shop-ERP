import { Controller, useWatch } from "react-hook-form";
import { useParams } from "react-router";
import * as z from "zod";
import { FormField, FormSection, TextAreaField, TextField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { SimpleSelect } from "@/components/shared/simple-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { useRecordForm } from "@/lib/use-record-form";
import { lastFourDigits, optionalLine, optionalText, requiredLine } from "@/lib/validation";
import { type Account, useAccount, useCreateAccount, useUpdateAccount } from "./api";
import { ACCOUNT_KINDS, ACCOUNT_KIND_OPTIONS } from "./labels";

const CRUMB = { label: "Cash and bank accounts", to: "/financial-accounts" };

const accountSchema = z.object({
  kind: z.string().pipe(z.enum(["CASH", "BANK"], "Choose the type")),
  name: requiredLine(100),
  bankName: optionalLine(100),
  accountNumberLast4: lastFourDigits,
  notes: optionalText(2000),
});

function AccountForm({ account }: { account?: Account }) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: accountSchema,
    initial: {
      kind: account?.kind ?? "",
      name: account?.name ?? "",
      bankName: account?.bankName ?? "",
      accountNumberLast4: account?.accountNumberLast4 ?? "",
      notes: account?.notes ?? "",
    },
    id: account?.id,
    create: useCreateAccount().mutateAsync,
    update: useUpdateAccount().mutateAsync,
  });
  const { register, control, setValue, formState } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);
  const kind = useWatch({ control, name: "kind" });
  const digits = register("accountNumberLast4");

  return (
    <>
      <FormPage
        submitLabel={account ? "Save changes" : "Add account"}
        cancelTo={account ? `/financial-accounts/${account.id}` : CRUMB.to}
        {...{ error, isPending }}
        onSubmit={() => submit((id) => leave(`/financial-accounts/${id}`))}
      >
        <FormSection
          title="Account"
          description={
            account
              ? "The type stays, because payments chose the account for it. Balances only change by recording something."
              : "A new account is empty. Enter its opening balance on its page after adding it."
          }
        >
          {account ? (
            <TextField label="Type" value={ACCOUNT_KINDS[account.kind]} readOnly disabled />
          ) : (
            <Controller
              control={control}
              name="kind"
              render={({ field }) => (
                <FormField label="Type" required error={errors.kind?.message}>
                  {(props) => (
                    <SimpleSelect
                      {...props}
                      label="Type"
                      placeholder="Cash or bank?"
                      className="w-full bg-card"
                      value={field.value}
                      onChange={(value) => {
                        field.onChange(value);
                        // Only a bank account has these.
                        setValue("bankName", "");
                        setValue("accountNumberLast4", "");
                      }}
                      options={ACCOUNT_KIND_OPTIONS}
                    />
                  )}
                </FormField>
              )}
            />
          )}
          <TextField label="Account name" required error={errors.name?.message} {...register("name")} />
          {kind === "BANK" && (
            <>
              <TextField label="Bank name" error={errors.bankName?.message} {...register("bankName")} />
              <TextField
                label="Last 4 digits of the account number"
                inputMode="numeric"
                hint="Only these are kept. Never enter the whole number."
                error={errors.accountNumberLast4?.message}
                {...digits}
                onChange={(event) => {
                  // Whoever types or pastes the whole number keeps only its end.
                  event.target.value = event.target.value.replace(/\D/g, "").slice(-4);
                  return digits.onChange(event);
                }}
              />
            </>
          )}
          <TextAreaField
            label="Notes"
            className="sm:col-span-2 lg:col-span-3"
            error={errors.notes?.message}
            {...register("notes")}
          />
        </FormSection>
      </FormPage>
      {dialog}
    </>
  );
}

export function NewFinancialAccountPage() {
  return (
    <>
      <PageHeader title="Add account" description="A cash drawer or a bank account." parents={[CRUMB]} />
      <AccountForm />
    </>
  );
}

export function EditFinancialAccountPage() {
  const { id = "" } = useParams();
  const { data: account, error, isFetchedAfterMount, refetch } = useAccount(id, { fresh: "once" });
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!account || !isFetchedAfterMount) return <LoadingSkeleton lines={6} />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title={`Edit ${account.name}`}
        parents={[CRUMB, { label: account.name, to: `/financial-accounts/${id}` }]}
      />
      <AccountForm account={account} />
    </>
  );
}
