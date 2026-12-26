import { BookOpen, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { DetailsCard } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { ResourceList } from "@/components/shared/resource-list";
import { EmptyState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Exact, isPositive } from "@/lib/amounts";
import { NO_VALUE, formatDate, formatMoney } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { AllocateDialog } from "./allocations";
import {
  type Credit,
  type OpenDocument,
  type OutstandingRow,
  type PartyKind,
  useOutstandingParties,
  usePartyOutstanding,
} from "./api";
import { MONEY, PARTIES, recordName } from "./parties";
import { PartySelect } from "./party-select";
import { RecordLink } from "./record-link";
import { PartyBalances } from "./party-balances";

type View = "outstanding" | "advances";

const FILTERS = { customerId: null, supplierId: null };
const useParams = () => useListParams({ filters: FILTERS });
type Params = ReturnType<typeof useParams>;

const days = (count: number) => (count === 1 ? "1 day" : `${count} days`);

/** Everybody with an unpaid document or an unused credit, those with the highest balance first. */
function Parties({ kind, view, params }: { kind: PartyKind; view: View; params: Params }) {
  const { page, pageSize, search } = params;
  const query = useOutstandingParties(kind, { page, pageSize, search });
  const canOpen = useCan()(...PARTIES[kind].ledger);
  const columns: Column<OutstandingRow>[] = [
    {
      id: "party",
      header: PARTIES[kind].label,
      isFlexible: true,
      cell: ({ id, code, name }) => (
        <>
          {canOpen ? (
            <Link to={`?${kind}Id=${id}`} className="block truncate font-medium hover:underline">
              {name}
            </Link>
          ) : (
            <span className="block truncate font-medium">{name}</span>
          )}
          <span className="block truncate text-xs text-muted-foreground">{code}</span>
        </>
      ),
    },
    {
      id: "oldest",
      header: "Oldest unpaid",
      hideBelow: "3xl",
      cell: ({ oldestDueDate }) => (oldestDueDate ? formatDate(oldestDueDate) : NO_VALUE),
    },
    {
      id: "due",
      header: "Unpaid documents",
      align: "right",
      hideBelow: view === "outstanding" ? undefined : "2xl",
      cell: ({ dueAmount }) => formatMoney(dueAmount),
    },
    {
      id: "credit",
      header: "Unused advances and credits",
      align: "right",
      hideBelow: view === "advances" ? undefined : "2xl",
      cell: ({ creditAmount }) => formatMoney(creditAmount),
    },
    { id: "balance", header: "Balance", align: "right", hideBelow: "md", cell: ({ balance }) => formatMoney(balance) },
  ];
  return (
    <ResourceList
      label={`${PARTIES[kind].label}s with something open`}
      searchLabel={`Search by ${kind} name or code`}
      params={params}
      query={query}
      columns={columns}
      empty={
        <EmptyState title="Nothing is open">
          No {kind} has an unpaid document or an unused advance or credit.
        </EmptyState>
      }
    />
  );
}

function Documents({ data, params }: { data: ReturnType<typeof usePartyOutstanding>; params: Params }) {
  const { page, pageSize } = params;
  const columns: Column<OpenDocument>[] = [
    {
      id: "document",
      header: "Document",
      isFlexible: true,
      cell: ({ type, id, number, date }) => <RecordLink {...{ type, id, number, date }} asTarget />,
    },
    { id: "age", header: "Age", align: "right", hideBelow: "sm", cell: ({ ageDays }) => days(ageDays) },
    {
      id: "total",
      header: "Amount",
      align: "right",
      hideBelow: "2xl",
      cell: ({ totalAmount }) => formatMoney(totalAmount),
    },
    {
      id: "outstanding",
      header: "Outstanding",
      align: "right",
      cell: ({ outstandingAmount }) => formatMoney(outstandingAmount),
    },
  ];
  return (
    <DetailsCard title="Unpaid documents" isFlush>
      <p className="px-4 py-2 text-xs text-muted-foreground">
        Oldest first. The age counts from the date of the document, because documents have no due date.
      </p>
      <DataTable
        label="Unpaid documents"
        columns={columns}
        rows={data.data?.documents}
        rowKey={({ type, id }) => `${type}/${id}`}
        error={data.error}
        onRetry={() => void data.refetch()}
        isRefreshing={data.isPlaceholderData}
        empty={<EmptyState title="Nothing is unpaid" />}
      />
      {data.data && !data.error && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={data.data.total}
          onPage={params.setPage}
          onPageSize={params.setPageSize}
        />
      )}
    </DetailsCard>
  );
}

function Credits({
  kind,
  partyId,
  data,
}: {
  kind: PartyKind;
  partyId: string;
  data: ReturnType<typeof usePartyOutstanding>;
}) {
  const can = useCan();
  const [allocating, setAllocating] = useState<Credit>();
  const canAllocate =
    can("payments:allocate", ...PARTIES[kind].ledger) && data.data !== undefined && isPositive(data.data.dueAmount);
  const columns: Column<Credit>[] = [
    {
      id: "credit",
      header: "Advance or credit",
      isFlexible: true,
      cell: ({ type, id, number, date }) => <RecordLink {...{ type, id, number, date }} />,
    },
    {
      id: "total",
      header: "Original",
      align: "right",
      hideBelow: "2xl",
      cell: ({ totalAmount }) => formatMoney(totalAmount),
    },
    {
      id: "used",
      header: "Used",
      align: "right",
      hideBelow: "3xl",
      cell: ({ totalAmount, availableAmount }) => formatMoney(new Exact(totalAmount).minus(availableAmount).toFixed()),
    },
    { id: "left", header: "Left", align: "right", cell: ({ availableAmount }) => formatMoney(availableAmount) },
    ...(canAllocate
      ? [
          {
            id: "allocate",
            header: "Actions",
            hideHeader: true,
            align: "right" as const,
            cell: (credit: Credit) => (
              <Button
                variant="outline"
                size="sm"
                aria-label={`Allocate ${recordName(credit.type, credit.number)}`}
                onClick={() => setAllocating(credit)}
              >
                Allocate
              </Button>
            ),
          },
        ]
      : []),
  ];
  return (
    <DetailsCard title="Unused advances and credits" isFlush>
      <DataTable
        label="Unused advances and credits"
        columns={columns}
        rows={data.data?.credits}
        rowKey={({ type, id }) => `${type}/${id}`}
        error={data.error}
        onRetry={() => void data.refetch()}
        empty={
          <EmptyState title="Nothing is unused">
            {kind === "customer"
              ? "What a receipt does not settle, and the credit of a return, appear here."
              : "What a payment does not settle, and the credit of a return, appear here."}
          </EmptyState>
        }
      />
      {allocating && (
        <AllocateDialog
          kind={kind}
          partyId={partyId}
          source={{ type: allocating.type, id: allocating.id }}
          name={recordName(allocating.type, allocating.number)}
          available={allocating.availableAmount}
          onClose={() => setAllocating(undefined)}
        />
      )}
    </DetailsCard>
  );
}

function PartyView({ kind, view, partyId, params }: { kind: PartyKind; view: View; partyId: string; params: Params }) {
  const { page, pageSize } = params;
  const isOutstanding = view === "outstanding";
  const data = usePartyOutstanding(kind, partyId, isOutstanding ? page : 1, isOutstanding ? pageSize : 25);
  const can = useCan();
  const settle = MONEY[kind === "customer" ? "CUSTOMER_RECEIPT" : "SUPPLIER_PAYMENT"];
  const refund = MONEY[kind === "customer" ? "CUSTOMER_REFUND" : "SUPPLIER_REFUND"];
  const hasCredit = data.data !== undefined && data.data.credits.length > 0;
  return (
    <>
      <PartyBalances kind={kind} partyId={partyId} />
      <div className="mb-4 flex flex-wrap gap-2">
        {can(...settle.createNeeds) && (
          <Button asChild>
            <Link to={`${settle.create}?${kind}Id=${partyId}`}>
              <Plus /> New {settle.noun}
            </Link>
          </Button>
        )}
        {hasCredit && can(...refund.createNeeds) && (
          <Button asChild variant="outline">
            <Link to={`${refund.create}?${kind}Id=${partyId}`}>Refund a credit</Link>
          </Button>
        )}
        <Button asChild variant="outline">
          <Link to={`/${kind}-ledger?${kind}Id=${partyId}`}>
            <BookOpen /> Ledger
          </Link>
        </Button>
      </div>
      <div className="grid gap-4">
        {isOutstanding && <Documents data={data} params={params} />}
        <Credits kind={kind} partyId={partyId} data={data} />
      </div>
      {!isOutstanding && can("payments:view") && (
        <p className="mt-3 text-sm text-muted-foreground">
          Open an advance to see what it was allocated to and what was released.
        </p>
      )}
    </>
  );
}

function OpenItemsPage({ kind, view }: { kind: PartyKind; view: View }) {
  const params = useParams();
  const can = useCan();
  const { noun, label, ledger, outstandingList, view: viewParty } = PARTIES[kind];
  const canOpen = can(...ledger);
  const filter = `${kind}Id` as const;
  const partyId = canOpen ? (params.filters[filter] ?? "") : "";
  const title = `${label} ${view}`;
  return (
    <>
      <PageHeader
        title={title}
        description={
          view === "outstanding"
            ? kind === "customer"
              ? "What customers have not paid yet."
              : "What is not paid to suppliers yet."
            : `Money and credits of ${noun}s that no document has used yet.`
        }
      />
      {canOpen && can(viewParty) && (
        <PartySelect
          kind={kind}
          noneLabel={can(...outstandingList) ? `All ${noun}s` : undefined}
          value={partyId}
          onChange={(id) => params.setFilter(filter, id)}
          className="mb-4 w-full sm:w-72"
        />
      )}
      {partyId ? (
        <PartyView key={partyId} {...{ kind, view, partyId, params }} />
      ) : can(...outstandingList) ? (
        <Parties {...{ kind, view, params }} />
      ) : (
        <div className="rounded-lg border bg-card shadow-xs">
          <EmptyState title={`No ${noun} chosen`}>Choose a {noun} to see what is open.</EmptyState>
        </div>
      )}
    </>
  );
}

export const CustomerOutstandingPage = () => <OpenItemsPage key="co" kind="customer" view="outstanding" />;
export const SupplierOutstandingPage = () => <OpenItemsPage key="so" kind="supplier" view="outstanding" />;
export const CustomerAdvancesPage = () => <OpenItemsPage key="ca" kind="customer" view="advances" />;
export const SupplierAdvancesPage = () => <OpenItemsPage key="sa" kind="supplier" view="advances" />;
