import { type Dispatch, type SetStateAction, useState } from "react";
import { Pagination } from "@/components/shared/pagination";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parse } from "@/lib/amounts";
import { formatDate, formatMoney } from "@/lib/format";
import { type Parts, allocatedOf, keyOf, problemOf } from "./allocation-parts";
import { type OpenDocument, type PartyKind, usePartyOutstanding } from "./api";
import { recordName } from "./parties";

/**
 * The unpaid documents of one customer or supplier, oldest first, each with a field for what is allocated to it.
 * Nothing is allocated by itself.
 */
export function AllocationFields({
  kind,
  partyId,
  parts,
  onChange,
  limit,
  disabled,
}: {
  kind: PartyKind;
  partyId: string;
  parts: Parts;
  onChange: Dispatch<SetStateAction<Parts>>;
  limit: string | undefined;
  disabled?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const { data, error, refetch } = usePartyOutstanding(kind, partyId, page, pageSize);
  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!data) return <LoadingSkeleton lines={4} />;

  const set = (document: OpenDocument, amount: string) =>
    onChange((before) => ({ ...before, [keyOf(document)]: { document, amount } }));
  const allocated = allocatedOf(parts);
  // Entered on another page, or settled meanwhile. They would be sent, so they stay visible and removable.
  const shown = new Set(data.documents.map(keyOf));
  const unlisted = Object.entries(parts).filter(([key, part]) => part.amount.trim() !== "" && !shown.has(key));
  if (data.total === 0 && unlisted.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing is outstanding.</p>;
  }
  const room = parse(limit ?? "")?.minus(allocated);
  return (
    <div className="space-y-3">
      <ul className="divide-y" aria-label="Unpaid documents">
        {data.documents.map((document) => {
          const key = keyOf(document);
          const amount = parts[key]?.amount ?? "";
          const problem = amount.trim() === "" ? undefined : problemOf({ document, amount });
          const name = recordName(document.type, document.number, true);
          // What is left of both, so that the button never fills in more than is there.
          const fill = room?.plus(parse(amount) ?? 0);
          const most = fill?.lessThan(document.outstandingAmount) ? fill.toFixed() : document.outstandingAmount;
          return (
            <li key={key} className="grid gap-2 py-3 sm:grid-cols-[1fr_14rem]">
              <div className="min-w-0 text-xs text-muted-foreground">
                <p className="truncate text-sm font-medium text-foreground">{name}</p>
                <p>
                  {formatDate(document.date)} · {document.ageDays} days old
                </p>
                <p>
                  {formatMoney(document.outstandingAmount)} outstanding of {formatMoney(document.totalAmount)}
                </p>
              </div>
              <div>
                <div className="flex gap-2">
                  <Input
                    aria-label={`Allocate to ${name}`}
                    aria-invalid={Boolean(problem)}
                    inputMode="decimal"
                    autoComplete="off"
                    className="bg-card text-right"
                    disabled={disabled}
                    value={amount}
                    onChange={({ target }) => set(document, target.value)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-(--control-height)"
                    aria-label={`Fill in ${name}`}
                    disabled={disabled || fill?.lessThanOrEqualTo(0)}
                    onClick={() => set(document, most)}
                  >
                    Fill
                  </Button>
                </div>
                {problem && <p className="mt-1 text-xs text-destructive">{problem}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {unlisted.length > 0 && (
        <ul className="divide-y rounded-md border px-3 text-sm" aria-label="Allocations not listed here">
          {unlisted.map(([key, { document, amount }]) => {
            const name = recordName(document.type, document.number, true);
            return (
              <li key={key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  {name}: {amount.trim()}
                  <span className="block text-xs text-muted-foreground">Not on this page, or no longer unpaid</span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${name}`}
                  disabled={disabled}
                  onClick={() => set(document, "")}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {data.total > data.documents.length && (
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
      <p className="text-sm">
        Allocated: <span className="font-medium tabular-nums">{formatMoney(allocated.toFixed())}</span>
      </p>
    </div>
  );
}
