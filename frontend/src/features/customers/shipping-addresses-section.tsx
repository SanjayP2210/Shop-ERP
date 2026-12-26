import { Plus, Trash2 } from "lucide-react";
import { Controller, useFieldArray, useFormContext, useWatch } from "react-hook-form";
import { TextAreaField, TextField } from "@/components/shared/form-fields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { StateField } from "@/features/parties";
import { type CustomerForm, MAX_ADDRESSES } from "./api";

/** Edits the whole list of shipping addresses. At most one is the default. */
export function ShippingAddressesSection() {
  const { control, register, setValue, formState } = useFormContext<CustomerForm>();
  // The default key name, "id", would hide the IDs of the addresses.
  const { fields, append, remove } = useFieldArray({ control, name: "shippingAddresses", keyName: "key" });
  const addresses = useWatch({ control, name: "shippingAddresses" });
  const errors = formState.errors.shippingAddresses;

  const setDefault = (chosen: number, isDefault: boolean) =>
    addresses.forEach((_, index) =>
      setValue(`shippingAddresses.${index}.isDefault`, isDefault && index === chosen, { shouldDirty: true }),
    );

  return (
    <section aria-label="Shipping addresses" className="rounded-lg border bg-card p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Shipping addresses</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Branches or departments that receive goods. The default one is suggested for new sales.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={fields.length >= MAX_ADDRESSES}
          onClick={() => append({ label: "", address: "", stateCode: "", isDefault: fields.length === 0 })}
        >
          <Plus /> Add address
        </Button>
      </div>
      {errors?.message && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {errors.message}
        </p>
      )}
      <ul className="space-y-4">
        {fields.map(({ key }, index) => {
          const id = `default-${key}`;
          return (
            <li key={key} aria-label={`Address ${index + 1}`} className="mt-4 rounded-md border p-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label="Label"
                  required
                  placeholder="Main store"
                  error={errors?.[index]?.label?.message}
                  {...register(`shippingAddresses.${index}.label`)}
                />
                <Controller
                  control={control}
                  name={`shippingAddresses.${index}.stateCode`}
                  render={({ field, fieldState }) => (
                    <StateField value={field.value} onChange={field.onChange} error={fieldState.error?.message} />
                  )}
                />
                <TextAreaField
                  label="Address"
                  required
                  className="sm:col-span-2"
                  error={errors?.[index]?.address?.message}
                  {...register(`shippingAddresses.${index}.address`)}
                />
              </div>
              <div className="mt-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={addresses[index]?.isDefault ?? false}
                    onCheckedChange={(checked) => setDefault(index, checked === true)}
                  />
                  <Label htmlFor={id}>Default address</Label>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove address ${index + 1}`}
                  onClick={() => remove(index)}
                >
                  <Trash2 /> Remove
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
