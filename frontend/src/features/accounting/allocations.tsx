import { useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/shared/data-table";
import { DetailsCard } from "@/components/shared/details";
import { FormDialog } from "@/components/shared/form-dialog";
import { Pagination } from "@/components/shared/pagination";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { EmptyState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { describeError, isUncertain } from "@/lib/form-errors";
import { formatAmount, formatDate, formatMoney } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { AllocationFields } from "./allocation-fields";
import { type Parts, partsProblem, targetsOf } from "./allocation-parts";
import {
  type Allocation,
  type PartyKind,
  type RecordType,
  type SourceType,
  useAllocate,
  useAllocations,
  useReleaseAllocation,
} from "./api";
import { PARTIES, recordName } from "./parties";
import { isRefused } from "./refusals";
import { RecordLink } from "./record-link";

/** Uses an advance or a credit for unpaid documents of the same customer or supplier. */
export function AllocateDialog({
  kind,
  partyId,
  source,
  name,
  available,
  onClose,
}: {
  kind: PartyKind;
  partyId: string;
  source: { type: SourceType; id: string };
  name: string;
  available: string;
  onClose: () => void;
}) {
  const [parts, setParts] = useState<Parts>({});
  // What there was when the dialog was opened. A lost answer may belong to a request that used some of it.
  const [limit] = useState(available);
  const [error, setError] = useState<string>();
  /** A request without a usable answer. Only the same one can be sent then. */
  const [unclear, setUnclear] = useState<Parameters<typeof allocate.mutate>[0]>();
  const allocate = useAllocate();
  const isUnclear = unclear !== undefined;

  const send = (body: Parameters<typeof allocate.mutate>[0]) =>
    allocate.mutate(body, {
      onSuccess: () => {
        toast.success("Credit allocated");
        onClose();
      },
      onError: (failure) => {
        const isStillUnclear = isUncertain(failure) || (isUnclear && !isRefused(failure));
        setUnclear(isStillUnclear ? body : undefined);
        setError(
          describeError(failure) +
            (isStillUnclear
              ? ". It may have been allocated all the same. Send it again, which allocates nothing twice, or close this and check."
              : ""),
        );
      },
    });

  const submit = () => {
    // The same request is not checked again: the balances may already include it.
    if (unclear) return send(unclear);
    const targets = targetsOf(parts);
    const problem = targets.length === 0 ? "Enter an amount for a document" : partsProblem(parts, limit);
    setError(problem);
    if (!problem) send({ partyKind: kind, source, targets });
  };

  return (
    <FormDialog
      title={`Allocate ${name}`}
      description={`${formatMoney(limit)} is available. This moves no money and changes no balance.`}
      submitLabel={isUnclear ? "Send again" : "Allocate"}
      error={error}
      isPending={allocate.isPending}
      onSubmit={submit}
      onClose={onClose}
    >
      <AllocationFields
        kind={kind}
        partyId={partyId}
        parts={parts}
        onChange={setParts}
        limit={limit}
        disabled={allocate.isPending || isUnclear}
      />
    </FormDialog>
  );
}

/** Allocations with their history. Releasing one makes its document unpaid again. */
export function AllocationsTable({
  allocations,
  kind,
  show,
  isRefreshing,
  error,
  onRetry,
}: {
  allocations: readonly Allocation[] | undefined;
  kind: PartyKind;
  /** The side that is not already known from the page. */
  show: "source" | "target" | "both";
  isRefreshing?: boolean;
  error?: unknown;
  onRetry?: () => void;
}) {
  const can = useCan();
  const release = useReleaseAllocation();
  const [releasing, setReleasing] = useState<Allocation>();
  const mayRelease = can("payments:allocate", ...PARTIES[kind].amounts);

  const columns: Column<Allocation>[] = [
    ...(show !== "target"
      ? [
          {
            id: "source",
            header: "From",
            isFlexible: show === "source",
            cell: ({ source }: Allocation) => <RecordLink {...source} />,
          },
        ]
      : []),
    ...(show !== "source"
      ? [
          {
            id: "target",
            header: "Settles",
            isFlexible: true,
            cell: ({ target }: Allocation) => <RecordLink {...target} asTarget />,
          },
        ]
      : []),
    { id: "date", header: "Allocated on", hideBelow: "2xl", cell: ({ allocationDate }) => formatDate(allocationDate) },
    { id: "amount", header: "Amount", align: "right", cell: ({ amount }) => formatAmount(amount) },
    {
      id: "state",
      header: "State",
      align: "right",
      cell: (allocation) => {
        const { releasedAt, releaseReason, source, target } = allocation;
        if (releasedAt) {
          return (
            <span className="text-xs text-muted-foreground">
              Released
              <span className="block max-w-40 truncate" title={releaseReason ?? undefined}>
                {releaseReason}
              </span>
            </span>
          );
        }
        // What covers a refund is only undone by reversing the payment or the refund.
        return mayRelease && target.type !== "PAYMENT" ? (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Release ${recordName(source.type, source.number)} from ${recordName(target.type, target.number, true)}`}
            onClick={() => setReleasing(allocation)}
          >
            Release
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">In effect</span>
        );
      },
    },
  ];

  return (
    <>
      <DataTable
        label="Allocations"
        columns={columns}
        rows={allocations}
        rowKey={({ id }) => id}
        error={error}
        onRetry={onRetry}
        isRefreshing={isRefreshing}
        skeletonRows={3}
        empty={<EmptyState title="Nothing is allocated" />}
      />
      {releasing && (
        <ReasonDialog
          title="Release this allocation?"
          description={`${formatAmount(releasing.amount)} becomes available again, and ${recordName(releasing.target.type, releasing.target.number, true)} is unpaid by that much. No money moves.`}
          submitLabel="Release"
          onClose={() => setReleasing(undefined)}
          onSubmit={async (reason) => {
            await release.mutateAsync({ id: releasing.id, reason });
            setReleasing(undefined);
            toast.success("Allocation released");
          }}
        />
      )}
    </>
  );
}

/** What was allocated from or to one record, for the pages of bills, credit notes and opening balances. */
export function AllocationsCard({
  recordType,
  recordId,
  kind,
}: {
  recordType: RecordType;
  recordId: string;
  kind: PartyKind;
}) {
  const can = useCan();
  return can("payments:view") ? <Allocations {...{ recordType, recordId, kind }} /> : null;
}

function Allocations({ recordType, recordId, kind }: { recordType: RecordType; recordId: string; kind: PartyKind }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const { data, error, refetch, isPlaceholderData } = useAllocations(recordType, recordId, page, pageSize);
  const isSource = recordType === "SALES_RETURN" || recordType === "PURCHASE_RETURN";
  const isTarget = recordType === "SALE" || recordType === "PURCHASE";
  return (
    <DetailsCard title="Payments and allocations" isFlush>
      <AllocationsTable
        allocations={data?.rows}
        kind={kind}
        show={isSource ? "target" : isTarget ? "source" : "both"}
        isRefreshing={isPlaceholderData}
        error={error}
        onRetry={() => void refetch()}
      />
      {data && data.total > data.rows.length && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={data.total}
          onPage={setPage}
          onPageSize={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      )}
    </DetailsCard>
  );
}
