import { useQuery } from "@tanstack/react-query";
import * as z from "zod";
import type { QueryValues } from "@/lib/api-client";
import { postingFields, useRecord, useReversal } from "@/lib/documents";
import { type Page, createResource, pageOf, recordStatus } from "@/lib/resource";
import { api } from "@/lib/session";

const EXPENSES = "/expenses";
const CATEGORIES = "/expense-categories";
/** What an expense changes: its account, and whether its category may still be renamed. */
const AFFECTED = [EXPENSES, CATEGORIES, "/financial-accounts"];

const categorySchema = z.object({
  id: z.string(),
  name: z.string(),
  status: recordStatus,
  createdAt: z.string(),
  createdById: z.string().nullable(),
  updatedAt: z.string(),
});
export type ExpenseCategory = z.infer<typeof categorySchema>;

const getCategories = async ({ signal }: { signal: AbortSignal }) =>
  (await api.get(CATEGORIES, z.array(categorySchema), { signal })).data;

/** All expense categories, inactive ones included. */
export const useExpenseCategories = () => useQuery({ queryKey: [CATEGORIES, "list"], queryFn: getCategories });

/** The API sends the whole list, because a business has only a few categories. */
export const categories = {
  ...createResource({ path: CATEGORIES, row: categorySchema, details: categorySchema, shownIn: [EXPENSES] }),
  useList: ({ status, ...shown }: QueryValues) =>
    useQuery({
      queryKey: [CATEGORIES, "list"],
      queryFn: getCategories,
      select: (all) =>
        pageOf(
          all.filter((category) => status === undefined || category.status === status),
          shown,
          ({ name }) => [name],
        ),
    }),
};

const named = z.object({ id: z.string(), name: z.string() });
const amount = z.string().nullable();

const expenseSchema = z.object({
  id: z.string(),
  expenseNumber: z.string(),
  /** The day of payment. */
  expenseDate: z.string(),
  billDate: z.string().nullable(),
  category: named,
  amount: z.string(),
  paymentMethod: named,
  financialAccount: named,
  payeeName: z.string().nullable(),
  payeeGstin: z.string().nullable(),
  billNumber: z.string().nullable(),
  /** This and the taxes are null without GST. */
  taxableAmount: amount,
  cgstAmount: amount,
  sgstAmount: amount,
  igstAmount: amount,
  roundOff: amount,
  referenceNumber: z.string().nullable(),
  chequeDate: z.string().nullable(),
  description: z.string().nullable(),
  notes: z.string().nullable(),
  ...postingFields,
});
export type Expense = z.infer<typeof expenseSchema>;

export const { useList: useExpenses, useDetails: useExpense } = createResource({
  path: EXPENSES,
  row: expenseSchema,
  details: expenseSchema,
});
export const useRecordExpense = () => useRecord({ path: EXPENSES, details: expenseSchema, affects: AFFECTED });
export const useReverseExpense = () => useReversal({ path: EXPENSES, details: expenseSchema, affects: AFFECTED });

/** What all expenses found come to, without the reversed ones. The API adds it up over all pages. */
export function totalAmount(page: Page<Expense> | undefined): string | undefined {
  return z.object({ amount: z.string() }).safeParse(page?.meta).data?.amount;
}
