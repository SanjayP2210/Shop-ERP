import { Controller, useWatch } from "react-hook-form";
import * as z from "zod";
import { Combobox } from "@/components/shared/combobox";
import { FormField, FormSection, TextAreaField, TextField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { SimpleSelect } from "@/components/shared/simple-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { NO_VALUE } from "@/lib/format";
import { STATE_OPTIONS, stateLabel } from "@/lib/gst-states";
import { drugLicenceNumbers, email, gstin, optionalLine, optionalText, pan, requiredLine } from "@/lib/validation";
import { type BusinessProfile, type ProfileChanges, useBusinessProfile, useUpdateBusiness } from "./api";
import { gstScheme } from "./labels";
import { type Change, useReviewedForm } from "./use-reviewed-form";

const PROFILE = "/business-profile";
const NO_STATE = "Sales and purchase bills cannot be saved without the state.";

const schema = z.object({
  name: requiredLine(200),
  ownerName: optionalLine(200),
  gstin,
  isCompositionTaxpayer: z.enum(["true", "false"]).transform((value) => value === "true"),
  pan,
  drugLicenceNumbers,
  stateCode: z.string().transform((value) => value || null),
  email,
  // Unlike other phone numbers, the API stores that of a business as typed.
  phone: z
    .string()
    .trim()
    .transform((value) => value || null)
    .pipe(
      z
        .string()
        .regex(/^\+?[0-9][0-9 ()-]{5,18}$/, "Enter 6 to 19 digits, which may have spaces, brackets or hyphens")
        .nullable(),
    ),
  address: optionalText(1000),
});

const SCHEMES = [false, true].map((value) => ({ value: String(value), label: gstScheme(value) }));

const LABELS = {
  name: "Name",
  ownerName: "Owner name",
  gstin: "GSTIN",
  isCompositionTaxpayer: "GST scheme",
  pan: "PAN number",
  drugLicenceNumbers: "D.L. number",
  stateCode: "State",
  email: "Email address",
  phone: "Mobile number",
  address: "Address",
} as const;

function describe(business: BusinessProfile, changes: ProfileChanges): Change[] {
  const next = { ...business, ...changes };
  const isMismatch = next.gstin !== null && next.stateCode !== null && !next.gstin.startsWith(next.stateCode);
  const mismatchOn = "gstin" in changes ? "gstin" : "stateCode";
  const shown = (key: keyof ProfileChanges, value: string | boolean | null | undefined) =>
    typeof value === "boolean"
      ? gstScheme(value)
      : value
        ? key === "stateCode"
          ? stateLabel(value)
          : value
        : NO_VALUE;
  return (Object.keys(changes) as (keyof ProfileChanges)[]).map((key) => ({
    label: LABELS[key],
    before: shown(key, business[key]),
    after: shown(key, changes[key]),
    note:
      key === "stateCode" && changes.stateCode === null
        ? NO_STATE
        : key === mismatchOn && isMismatch
          ? "The first two digits of the GSTIN are not the code of this state. Check both."
          : key === "isCompositionTaxpayer" && changes.isCompositionTaxpayer
            ? "New invoices become bills of supply, and cannot be confirmed with GST on them."
            : undefined,
  }));
}

function ProfileForm({ business }: { business: BusinessProfile }) {
  const update = useUpdateBusiness();
  const { form, submit, isPending, error, dialogs } = useReviewedForm({
    schema,
    initial: {
      name: business.name,
      ownerName: business.ownerName ?? "",
      gstin: business.gstin ?? "",
      isCompositionTaxpayer: business.isCompositionTaxpayer ? "true" : "false",
      pan: business.pan ?? "",
      drugLicenceNumbers: business.drugLicenceNumbers ?? "",
      stateCode: business.stateCode ?? "",
      email: business.email ?? "",
      phone: business.phone ?? "",
      address: business.address ?? "",
    },
    stored: business,
    describe: (changes) => describe(business, changes),
    save: update.mutateAsync,
    to: PROFILE,
  });
  const { register, control, formState } = form;
  const { errors } = formState;
  const stateCode = useWatch({ control, name: "stateCode" });

  return (
    <>
      <FormPage submitLabel="Review changes" cancelTo={PROFILE} {...{ error, isPending }} onSubmit={submit}>
        <FormSection title="Business">
          <TextField label="Name" required error={errors.name?.message} {...register("name")} />
          <TextField label="Code" value={business.code} readOnly disabled hint="It cannot be changed." />
          <TextField label="Owner name" error={errors.ownerName?.message} {...register("ownerName")} />
          <TextField label="GSTIN" error={errors.gstin?.message} {...register("gstin")} />
          <Controller
            control={control}
            name="isCompositionTaxpayer"
            render={({ field }) => (
              <FormField label="GST scheme" hint="With the GSTIN, it decides what invoices are called.">
                {(props) => (
                  <SimpleSelect
                    {...props}
                    label="GST scheme"
                    value={field.value}
                    onChange={field.onChange}
                    options={SCHEMES}
                  />
                )}
              </FormField>
            )}
          />
          <TextField
            label="PAN number"
            className="[&_input]:uppercase"
            error={errors.pan?.message}
            {...register("pan")}
          />
          <TextField
            label="D.L. number"
            placeholder="XX-YYY-20B-000000,XX-YYY-20B-000001"
            hint="Separate several numbers with commas"
            error={errors.drugLicenceNumbers?.message}
            {...register("drugLicenceNumbers")}
          />
          <Controller
            control={control}
            name="stateCode"
            render={({ field }) => (
              <FormField label="State" error={errors.stateCode?.message} hint={!stateCode && NO_STATE}>
                {(props) => (
                  <Combobox
                    {...props}
                    triggerRef={field.ref}
                    label="State"
                    placeholder="Choose a state"
                    noneLabel="No state"
                    value={field.value}
                    selectedLabel={field.value ? stateLabel(field.value) : undefined}
                    onChange={field.onChange}
                    options={STATE_OPTIONS}
                  />
                )}
              </FormField>
            )}
          />
        </FormSection>
        <FormSection title="Contact">
          <TextField label="Mobile number" type="tel" error={errors.phone?.message} {...register("phone")} />
          <TextField label="Email address" type="email" error={errors.email?.message} {...register("email")} />
          <TextAreaField
            label="Address"
            className="sm:col-span-2 lg:col-span-3"
            error={errors.address?.message}
            {...register("address")}
          />
        </FormSection>
      </FormPage>
      {dialogs}
    </>
  );
}

export function EditBusinessProfilePage() {
  const { data: business, error, isFetchedAfterMount, refetch } = useBusinessProfile({ fresh: "once" });
  if (error && !business) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!business || !isFetchedAfterMount) return <LoadingSkeleton lines={6} />;
  return (
    <>
      <PageHeader crumb="Edit" title="Edit business profile" parents={[{ label: "Business profile", to: PROFILE }]} />
      <ProfileForm business={business} />
    </>
  );
}
