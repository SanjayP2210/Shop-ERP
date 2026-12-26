import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import * as z from "zod";
import type { ApiError, QueryValues } from "@/lib/api-client";
import { formatDate, formatMoney } from "@/lib/format";
import { type Requirement, VIEW_ACCOUNTS, useAllowed } from "@/lib/permissions";
import { getPage } from "@/lib/resource";

interface Match {
  id: string;
  number: string;
  date: string;
  /** Missing for users who may not see what suppliers are paid. */
  amount?: string;
  about: string;
}

const named = z.object({ name: z.string() });

const expense = z
  .object({
    id: z.string(),
    expenseNumber: z.string(),
    expenseDate: z.string(),
    amount: z.string(),
    category: named,
    payeeName: z.string().nullable(),
  })
  .transform(({ id, expenseNumber: number, expenseDate: date, amount, category, payeeName }): Match => {
    return { id, number, date, amount, about: [category.name, payeeName].filter(Boolean).join(", ") };
  });

const payment = z
  .object({
    id: z.string(),
    paymentNumber: z.string(),
    paymentDate: z.string(),
    amount: z.string().optional(),
    party: named,
  })
  .transform(({ id, paymentNumber: number, paymentDate: date, amount, party }): Match => {
    return { id, number, date, amount, about: party.name };
  });

const transfer = z
  .object({
    id: z.string(),
    transferNumber: z.string(),
    transferDate: z.string(),
    amount: z.string(),
    fromAccount: named,
    toAccount: named,
  })
  .transform(({ id, transferNumber: number, transferDate: date, amount, fromAccount, toAccount }): Match => {
    return { id, number, date, amount, about: `${fromAccount.name} to ${toAccount.name}` };
  });

function useMatch(path: string, row: z.ZodType<Match>, view: Requirement, number: string, query: QueryValues) {
  const { data, isLoading } = useQuery({
    queryKey: [path, "matching", number],
    queryFn: async ({ signal }) => {
      const { rows } = await getPage(path, row, { ...query, page: 1, pageSize: 100 }, signal);
      return rows.find((match) => match.number === number) ?? null;
    },
    enabled: useAllowed(view) && number !== "",
  });
  return { match: data && { ...data, to: `${path}/${data.id}` }, isLoading };
}

/**
 * What the API found that looks the same. Its answer has only the number, which can be that of an expense, a payment
 * or a transfer, so this looks the number up where the user may. Transfers have no search, so only the latest are
 * looked through. Whatever is not found is still named by its number.
 */
export function MatchingRecord({ refusal }: { refusal: ApiError }) {
  const number = /^(\S+) looks the same/.exec(refusal.message)?.[1] ?? "";
  const found = [
    useMatch("/expenses", expense, ["expenses:view"], number, { search: number }),
    useMatch("/payments", payment, ["payments:view"], number, { search: number }),
    useMatch("/account-transfers", transfer, VIEW_ACCOUNTS, number, {}),
  ];
  if (number === "") return null;
  const match = found.find((each) => each.match)?.match;
  return (
    <span className="mt-3 block rounded-md border bg-muted/40 px-3 py-2 text-foreground">
      <span className="block text-xs text-muted-foreground">Already recorded</span>
      {match ? (
        <>
          {/* In a new tab, so that what was entered is not lost. */}
          <Link to={match.to} target="_blank" rel="noopener" className="font-medium underline">
            {number}
          </Link>
          <span className="block">
            {[match.amount && formatMoney(match.amount), formatDate(match.date), match.about]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </>
      ) : (
        <span className="font-medium">
          {number}
          {found.some(({ isLoading }) => isLoading) && " (loading…)"}
        </span>
      )}
    </span>
  );
}
