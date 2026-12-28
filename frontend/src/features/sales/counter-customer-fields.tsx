import { type UseFormReturn, useWatch } from "react-hook-form";
import { TextAreaField, TextField } from "@/components/shared/form-fields";
import { Button } from "@/components/ui/button";
import { customers } from "@/features/customers";
import { useDebounced } from "@/lib/use-debounced";
import type { SaleForm, SaleValues } from "./schemas";

const MIN_DIGITS = 6;

/** Debtors who have the phone number already, so that nobody is entered twice. */
function KnownDebtors({ phone, onChoose }: { phone: string; onChoose: (id: string) => void }) {
  const search = useDebounced(phone.replace(/[\s()-]/g, ""));
  const { data } = customers.useList(
    { search, status: "ACTIVE", page: 1, pageSize: 3, sortBy: "name", sortOrder: "asc" },
    { enabled: search.length >= MIN_DIGITS },
  );
  const known = search.length < MIN_DIGITS ? [] : (data?.rows ?? []).filter((row) => row.phone?.includes(search));
  if (known.length === 0) return null;
  return (
    <div role="status" className="space-y-2 text-sm sm:col-span-2 lg:col-span-3">
      <p className="text-warning">There is a debtor with this mobile number already:</p>
      <ul className="flex flex-wrap gap-2">
        {known.map(({ id, name, phone: number }) => (
          <li key={id}>
            <Button type="button" variant="outline" size="sm" onClick={() => onChoose(id)}>
              Use {name} · {number}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What a customer at the counter is asked for. */
export function CounterCustomerFields({
  form: { register, control, formState },
  onChoose,
}: {
  form: UseFormReturn<SaleForm, unknown, SaleValues>;
  /** An existing debtor instead. */
  onChoose: (id: string) => void;
}) {
  const errors = formState.errors.customer;
  const phone = useWatch({ control, name: "customer.phone" });
  return (
    <>
      <TextField label="Customer name" required error={errors?.name?.message} {...register("customer.name")} />
      <TextField label="Mobile number" type="tel" error={errors?.phone?.message} {...register("customer.phone")} />
      <TextAreaField
        label="Address"
        className="lg:row-span-2"
        error={errors?.billingAddress?.message}
        {...register("customer.billingAddress")}
      />
      <KnownDebtors phone={phone} onChoose={onChoose} />
    </>
  );
}
