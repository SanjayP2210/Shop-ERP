import { Controller, useWatch } from "react-hook-form";
import * as z from "zod";
import { Combobox } from "@/components/shared/combobox";
import { FormField, FormSection } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { SimpleSelect } from "@/components/shared/simple-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { type BusinessSettings, type SettingsChanges, useBusinessSettings, useUpdateSettings } from "./api";
import { priceBasis, timeIn } from "./labels";
import { type Change, useReviewedForm } from "./use-reviewed-form";

const SETTINGS = "/business-settings";

const schema = z.object({
  timezone: z.string().min(1, "Choose a time zone"),
  salesPricesIncludeTax: z.enum(["true", "false"]).transform((value) => value === "true"),
});

const PRICE_OPTIONS = [true, false].map((value) => ({ value: String(value), label: priceBasis(value) }));

function describe(settings: BusinessSettings, { timezone, salesPricesIncludeTax }: SettingsChanges): Change[] {
  const changes: Change[] = [];
  if (timezone !== undefined) {
    changes.push({
      label: "Time zone",
      before: settings.timezone,
      after: timezone,
      note: "The time zone decides which day is today, so this changes the date of new documents and how old a document may be.",
    });
  }
  if (salesPricesIncludeTax !== undefined) {
    changes.push({
      label: "Prices of new sales",
      before: priceBasis(settings.salesPricesIncludeTax),
      after: priceBasis(salesPricesIncludeTax),
      note: "This applies to new sales only. Existing sales and drafts keep their prices as they are.",
    });
  }
  return changes;
}

function SettingsForm({ settings }: { settings: BusinessSettings }) {
  const update = useUpdateSettings();
  const { form, submit, isPending, error, dialogs } = useReviewedForm({
    schema,
    initial: {
      timezone: settings.timezone,
      salesPricesIncludeTax: settings.salesPricesIncludeTax ? "true" : "false",
    },
    stored: settings,
    describe: (changes) => describe(settings, changes),
    save: update.mutateAsync,
    to: SETTINGS,
  });
  const { control, formState } = form;
  const { errors } = formState;
  const timezone = useWatch({ control, name: "timezone" });
  // The API may have a name that the browser lists differently.
  const zones = new Set([settings.timezone, ...Intl.supportedValuesOf("timeZone")]);
  const zoneOptions = [...zones].map((zone) => ({ value: zone, label: zone }));

  return (
    <>
      <FormPage submitLabel="Review changes" cancelTo={SETTINGS} {...{ error, isPending }} onSubmit={submit}>
        <FormSection title="Settings">
          <Controller
            control={control}
            name="timezone"
            render={({ field }) => (
              <FormField
                label="Time zone"
                required
                error={errors.timezone?.message}
                hint={`It is ${timeIn(timezone)} there now.`}
              >
                {(props) => (
                  <Combobox
                    {...props}
                    triggerRef={field.ref}
                    label="Time zone"
                    value={field.value}
                    onChange={field.onChange}
                    options={zoneOptions}
                  />
                )}
              </FormField>
            )}
          />
          <Controller
            control={control}
            name="salesPricesIncludeTax"
            render={({ field }) => (
              <FormField label="Prices of new sales" required error={errors.salesPricesIncludeTax?.message}>
                {(props) => (
                  <SimpleSelect
                    {...props}
                    label="Prices of new sales"
                    className="w-full bg-card"
                    value={field.value}
                    onChange={field.onChange}
                    options={PRICE_OPTIONS}
                  />
                )}
              </FormField>
            )}
          />
        </FormSection>
      </FormPage>
      {dialogs}
    </>
  );
}

export function EditBusinessSettingsPage() {
  const { data: settings, error, isFetchedAfterMount, refetch } = useBusinessSettings({ fresh: "once" });
  if (error && !settings) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!settings || !isFetchedAfterMount) return <LoadingSkeleton lines={4} />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title="Edit business settings"
        parents={[{ label: "Business settings", to: SETTINGS }]}
      />
      <SettingsForm settings={settings} />
    </>
  );
}
