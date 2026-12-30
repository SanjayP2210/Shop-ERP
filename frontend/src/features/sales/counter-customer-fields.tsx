import { type UseFormReturn, useWatch } from "react-hook-form";
import { TextAreaField, TextField } from "@/components/shared/form-fields";
import { Button } from "@/components/ui/button";
import { customers } from "@/features/customers";
import { useDebounced } from "@/lib/use-debounced";
import type { SaleForm, SaleValues } from "./schemas";

const MIN_DIGITS = 6;
const MIN_LETTERS = 3;

/** Without the country code or a zero in front, because the number can have been saved with or without them. */
const lastDigits = (phone: string) => phone.replace(/\D/g, "").slice(-10);

/** The same number by the rule of the API, which then enters the bill for that debtor. */
const exactNumber = (phone: string) => /^(?:\+?91|0)?([6-9]\d{9})$/.exec(phone)?.[1] ?? phone;

/** Active debtors whose details contain the text. Nothing is asked for a text that is too short. */
function useMatches(search: string, isEnough: boolean) {
  const { data } = customers.useList(
    { search, status: "ACTIVE", page: 1, pageSize: 25, sortBy: "name", sortOrder: "asc" },
    { enabled: isEnough },
  );
  return isEnough ? (data?.rows ?? []) : [];
}

/** Debtors who have the mobile number or the name already, so that nobody is entered twice. */
function KnownDebtors({ name, phone, onChoose }: { name: string; phone: string; onChoose: (id: string) => void }) {
  const number = useDebounced(lastDigits(phone));
  const wanted = useDebounced(name.trim());
  const sameNumber = useMatches(number, number.length >= MIN_DIGITS).filter((row) => row.phone?.includes(number));
  const sameName = useMatches(wanted, wanted.length >= MIN_LETTERS).filter(
    (row) => row.name.toLowerCase() === wanted.toLowerCase() && !sameNumber.some(({ id }) => id === row.id),
  );
  const entered = exactNumber(phone.trim());
  const isOwner = (row: (typeof sameNumber)[number]) => row.phone !== null && exactNumber(row.phone) === entered;
  const owners = sameNumber.filter(isOwner);
  const similar = [...sameNumber.filter((row) => !isOwner(row)), ...sameName];
  const groups = [
    {
      text: "This mobile number belongs to a debtor already, and the bill will be entered for that debtor:",
      rows: owners.slice(0, 3),
    },
    { text: "Debtors with a similar number or the same name:", rows: similar.slice(0, 3) },
  ].filter(({ rows }) => rows.length > 0);
  if (groups.length === 0) return null;
  return (
    <div role="status" className="space-y-2 text-sm sm:col-span-2 lg:col-span-3">
      {groups.map(({ text, rows }) => (
        <Choices key={text} text={text} rows={rows} onChoose={onChoose} />
      ))}
    </div>
  );
}

function Choices({
  text,
  rows,
  onChoose,
}: {
  text: string;
  rows: ReturnType<typeof useMatches>;
  onChoose: (id: string) => void;
}) {
  return (
    <>
      <p className="text-warning">{text}</p>
      <ul className="flex flex-wrap gap-2">
        {rows.map((row) => (
          <li key={row.id}>
            <Button type="button" variant="outline" size="sm" onClick={() => onChoose(row.id)}>
              Use {[row.name, row.phone, row.city].filter(Boolean).join(" · ")}
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** What a customer at the counter is asked for. All of it is required. */
export function CounterCustomerFields({
  form: { register, control, formState },
  onChoose,
}: {
  form: UseFormReturn<SaleForm, unknown, SaleValues>;
  /** An existing debtor instead. */
  onChoose: (id: string) => void;
}) {
  const errors = formState.errors.customer;
  const [name, phone] = useWatch({ control, name: ["customer.name", "customer.phone"] });
  return (
    <>
      <TextField label="Customer name" required error={errors?.name?.message} {...register("customer.name")} />
      <TextField
        label="Mobile number"
        type="tel"
        required
        error={errors?.phone?.message}
        {...register("customer.phone")}
      />
      <TextAreaField
        label="Address"
        required
        className="lg:row-span-2"
        error={errors?.billingAddress?.message}
        {...register("customer.billingAddress")}
      />
      <KnownDebtors name={name} phone={phone} onChoose={onChoose} />
    </>
  );
}
