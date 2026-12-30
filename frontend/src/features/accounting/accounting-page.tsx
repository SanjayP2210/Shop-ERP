import { HandCoins, PiggyBank, Truck, Users, Wallet } from "lucide-react";
import { Link } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useOutstanding } from "@/features/dashboard";
import { formatAmount, formatDate, formatMoney } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { type Payment, type PartyKind, type PaymentType, usePayments } from "./api";
import { MONEY, OPENING_BALANCES, PARTIES, requirementOf } from "./parties";

/** The API has no totals. These add up its whole list, and say so if that is too long to be read completely. */
function Totals({ kind }: { kind: PartyKind }) {
  const total = useOutstanding(`${kind}s`);
  const { label } = PARTIES[kind];
  const show = (amount: string, isComplete: boolean) => ({
    value: `${isComplete ? "" : "At least "}${formatMoney(amount)}`,
    note: isComplete ? undefined : "There are too many to add up all of them",
  });
  return (
    <>
      <StatCard
        label={kind === "customer" ? "Debtor receivables" : "Creditor payables"}
        icon={kind === "customer" ? Users : Truck}
        to={`/${kind}-outstanding`}
        query={total}
        show={({ due, isComplete }) => ({
          ...show(due, isComplete),
          ...(isComplete && { note: kind === "customer" ? "Unpaid by debtors" : "Not paid to creditors yet" }),
        })}
      />
      <StatCard
        label={`${label} advances and credits`}
        icon={PiggyBank}
        to={`/${kind}-advances`}
        query={total}
        show={({ credit, isComplete }) => ({
          ...show(credit, isComplete),
          ...(isComplete && { note: "Not used for any document yet" }),
        })}
      />
    </>
  );
}

const COLUMNS: Column<Payment>[] = [
  {
    id: "party",
    header: "Name",
    isFlexible: true,
    cell: ({ id, party, paymentNumber }) => (
      <>
        <Link to={`/payments/${id}`} className="block truncate font-medium hover:underline">
          {party.name}
        </Link>
        <span className="block truncate text-xs text-muted-foreground">{paymentNumber}</span>
      </>
    ),
  },
  { id: "date", header: "Date", hideBelow: "md", cell: ({ paymentDate }) => formatDate(paymentDate) },
  { id: "amount", header: "Amount", align: "right", cell: ({ amount }) => formatAmount(amount) },
  { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
];

function Recent({ type }: { type: PaymentType }) {
  const { plural, list } = MONEY[type];
  const { data, error, refetch } = usePayments({ paymentType: type, page: 1, pageSize: 5, sortOrder: "desc" });
  return (
    <section aria-label={`Recent ${plural}`} className="overflow-hidden rounded-lg border bg-card shadow-xs">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="font-semibold">Recent {plural}</h2>
        <Button asChild variant="link" size="sm">
          <Link to={list} aria-label={`All ${plural}`}>
            View all
          </Link>
        </Button>
      </div>
      <DataTable
        label={`Recent ${plural}`}
        columns={COLUMNS}
        rows={data?.rows}
        rowKey={({ id }) => id}
        error={error}
        onRetry={() => void refetch()}
        skeletonRows={3}
        empty={<p className="px-4 py-8 text-center text-sm text-muted-foreground">No {plural} yet.</p>}
      />
    </section>
  );
}

const TYPES: PaymentType[] = ["CUSTOMER_RECEIPT", "SUPPLIER_PAYMENT", "CUSTOMER_REFUND", "SUPPLIER_REFUND"];

const LINKS = [
  { label: "Debtor ledger", to: "/customer-ledger", needs: PARTIES.customer.ledger },
  { label: "Creditor ledger", to: "/supplier-ledger", needs: ["supplier-ledgers:view"] as const },
];

export function AccountingPage() {
  const can = useCan();
  return (
    <>
      <PageHeader title="Accounting" description="What is owed, and the money that was recorded." />
      <div className="mb-5 flex flex-wrap gap-2">
        {TYPES.map((type) => (
          <PermissionGuard key={type} require={requirementOf(MONEY[type].createNeeds)}>
            <Button asChild variant="outline" size="sm">
              <Link to={MONEY[type].create}>
                {MONEY[type].isRefund ? <Wallet /> : <HandCoins />} New {PARTIES[MONEY[type].kind].noun}{" "}
                {MONEY[type].noun}
              </Link>
            </Button>
          </PermissionGuard>
        ))}
        <PermissionGuard require={OPENING_BALANCES}>
          <Button asChild variant="outline" size="sm">
            <Link to="/opening-balances">Opening balances</Link>
          </Button>
        </PermissionGuard>
        {LINKS.filter(({ needs }) => can(...needs)).map(({ label, to }) => (
          <Button key={to} asChild variant="outline" size="sm">
            <Link to={to}>{label}</Link>
          </Button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {(["customer", "supplier"] as const).map((kind) => (
          <PermissionGuard key={kind} require={requirementOf(PARTIES[kind].outstandingList)}>
            <Totals kind={kind} />
          </PermissionGuard>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        The number of unpaid documents is not available for the whole business. Open a debtor or creditor to see it.
      </p>
      <PermissionGuard require={["payments:view"]}>
        <div className="mt-5 grid items-start gap-5 xl:grid-cols-2">
          {TYPES.map((type) => (
            <Recent key={type} type={type} />
          ))}
        </div>
      </PermissionGuard>
    </>
  );
}
