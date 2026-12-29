import { type Column, DataTable } from "@/components/shared/data-table";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUserName } from "@/lib/business";
import {
  NO_VALUE,
  formatAmount,
  formatDate,
  formatPercent,
  formatQuantity,
  formatTimestamp,
  formatUnitPrice,
  subtractDecimals,
} from "@/lib/format";
import { type BillVersion, type Correction, useCorrections } from "./api";

const isZero = (value: string) => !/[1-9]/.test(value);
const withoutSign = (value: string) => value.replace(/^-/, "");

/** What became of the difference in cost, in a sentence. Undefined if the cost stayed the same. */
function costNote({ costDifference, stockAdjustment }: Correction): string | undefined {
  if (costDifference === undefined || stockAdjustment === undefined) return undefined;
  if (isZero(costDifference) && isZero(stockAdjustment)) return undefined;
  if (isZero(stockAdjustment)) {
    return (
      `Nothing of the difference of ${formatAmount(costDifference)} was posted to the stock, because none of these ` +
      "goods were left. Earlier sales and their profit did not change. The difference is only recorded here."
    );
  }
  const unposted = subtractDecimals(costDifference, stockAdjustment);
  const posted = `The goods that were still in stock are worth ${formatAmount(withoutSign(stockAdjustment))} ${
    stockAdjustment.startsWith("-") ? "less" : "more"
  }.`;
  return isZero(unposted)
    ? posted
    : `${posted} ${formatAmount(unposted)} belongs to goods that had left, whose cost did not change, and is only recorded here.`;
}

interface Change {
  name: string;
  before: string;
  after: string;
}

const text = (value: string | null | undefined) => value ?? NO_VALUE;
const FIELDS: readonly (readonly [name: string, value: (bill: BillVersion) => string])[] = [
  ["Creditor invoice number", (bill) => bill.supplierInvoiceNumber],
  ["Creditor", (bill) => bill.supplierName],
  ["GSTIN", (bill) => text(bill.supplierGstin)],
  ["Address", (bill) => text(bill.supplierAddress)],
  ["Notes", (bill) => text(bill.notes)],
  ["Discount", (bill) => formatAmount(bill.discountAmount)],
  ["Taxable amount", (bill) => formatAmount(bill.taxableAmount)],
  ["CGST", (bill) => formatAmount(bill.cgstAmount)],
  ["SGST", (bill) => formatAmount(bill.sgstAmount)],
  ["IGST", (bill) => formatAmount(bill.igstAmount)],
  ["Round-off", (bill) => formatAmount(bill.roundOff)],
  ["Grand total", (bill) => formatAmount(bill.grandTotal)],
];

const describeLine = (item: BillVersion["items"][number]): string =>
  [
    `${formatQuantity(item.quantity)} ${item.unitSymbol} at ${formatUnitPrice(item.unitPrice)}`,
    `GST ${formatPercent(item.gstRate)}`,
    !isZero(item.lineDiscountAmount) && `discount ${formatAmount(item.lineDiscountAmount)}`,
    item.batchNumber && `batch ${item.batchNumber}`,
    item.expiryDate && `expires ${formatDate(item.expiryDate)}`,
    item.mrp && `MRP ${formatUnitPrice(item.mrp)}`,
    item.hsnCode && `HSN ${item.hsnCode}`,
  ]
    .filter(Boolean)
    .join(", ");

/** What the bill said before and says now, without what stayed the same. */
function changesOf(before: BillVersion, after: BillVersion): Change[] {
  const fields = FIELDS.map(([name, value]) => ({ name, before: value(before), after: value(after) }));
  // Lines have no names of their own, so those of one product are compared in their order.
  const products = new Map([...before.items, ...after.items].map((item) => [item.productId, item.productName]));
  const lines = [...products].flatMap(([productId, name]) => {
    const [old, now] = [before, after].map(({ items }) => items.filter((item) => item.productId === productId));
    return Array.from({ length: Math.max(old!.length, now!.length) }, (_, index) => ({
      name,
      before: old![index] ? describeLine(old![index]) : "Not on the bill",
      after: now![index] ? describeLine(now![index]) : "Taken off the bill",
    }));
  });
  return [...lines, ...fields].filter((change) => change.before !== change.after);
}

const CHANGE_COLUMNS: Column<Change>[] = [
  {
    id: "name",
    header: "Changed",
    isFlexible: true,
    cell: ({ name, before, after }) => (
      <>
        <span className="block font-medium break-words whitespace-normal">{name}</span>
        <span className="block text-xs break-words whitespace-normal text-muted-foreground @2xl:hidden">
          {before} → {after}
        </span>
      </>
    ),
  },
  {
    id: "before",
    header: "Before",
    hideBelow: "2xl",
    cell: ({ before }) => <span className="block max-w-72 break-words whitespace-normal">{before}</span>,
  },
  {
    id: "after",
    header: "After",
    hideBelow: "2xl",
    cell: ({ after }) => <span className="block max-w-72 break-words whitespace-normal">{after}</span>,
  },
];

const quantityChange = (before: string, after: string) =>
  before === after ? formatQuantity(after) : `${formatQuantity(before)} → ${formatQuantity(after)}`;

type Goods = Correction["lines"][number];
const goodsColumns = (canViewCost: boolean): Column<Goods>[] => [
  {
    id: "product",
    header: "Goods",
    isFlexible: true,
    cell: ({ productName, batchNumber, previousQuantity, newQuantity }) => (
      <>
        <span className="block truncate font-medium">{productName}</span>
        <span className="block truncate text-xs text-muted-foreground @md:hidden">
          Quantity {quantityChange(previousQuantity, newQuantity)}
        </span>
        {batchNumber && <span className="block truncate text-xs text-muted-foreground">Batch {batchNumber}</span>}
      </>
    ),
  },
  {
    id: "quantity",
    header: "Quantity",
    align: "right",
    hideBelow: "md",
    cell: ({ previousQuantity, newQuantity }) => quantityChange(previousQuantity, newQuantity),
  },
  {
    id: "remaining",
    header: "Still in stock",
    align: "right",
    cell: ({ remainingQuantity }) => formatQuantity(remainingQuantity),
  },
  ...(canViewCost
    ? ([
        {
          id: "difference",
          header: "Difference in cost",
          align: "right",
          hideBelow: "2xl",
          cell: ({ costDifference }) => formatAmount(costDifference),
        },
        {
          id: "posted",
          header: "To stock",
          align: "right",
          cell: ({ stockAdjustment }) => formatAmount(stockAdjustment),
        },
      ] satisfies Column<Goods>[])
    : []),
];

function OneCorrection({ correction }: { correction: Correction }) {
  const nameOf = useUserName();
  const { revision, reason, createdAt, createdById, billDate, modifiedBillDate, before, after, lines } = correction;
  const note = costNote(correction);
  const title = `Correction ${revision}`;
  return (
    <section aria-label={title} className="py-4 first:pt-0 last:pb-0">
      <h3 className="mb-3 text-sm font-medium">{title}</h3>
      <DetailsList>
        <Detail label="Bill date">{formatDate(billDate)}</Detail>
        <Detail label="Modified bill date">{formatDate(modifiedBillDate)}</Detail>
        <Detail label="Corrected">
          {[formatTimestamp(createdAt), nameOf(createdById)].filter(Boolean).join(", by ")}
        </Detail>
        {correction.totalDifference !== undefined && (
          <Detail label="Owed to the creditor">
            {isZero(correction.totalDifference)
              ? "Unchanged"
              : `${formatAmount(withoutSign(correction.totalDifference))} ${
                  correction.totalDifference.startsWith("-") ? "less" : "more"
                }, in the creditor's ledger`}
          </Detail>
        )}
        <Detail label="Reason" wide>
          {reason}
        </Detail>
      </DetailsList>
      {before && after && (
        <div className="mt-4 overflow-hidden rounded-md border">
          <DataTable
            label={`What correction ${revision} changed`}
            columns={CHANGE_COLUMNS}
            rows={changesOf(before, after)}
            rowKey={({ name, before: old, after: now }) => `${name}/${old}/${now}`}
            empty={null}
          />
        </div>
      )}
      {lines.length > 0 && (
        <div className="mt-4 overflow-hidden rounded-md border">
          <DataTable
            label={`Goods of correction ${revision}`}
            columns={goodsColumns(correction.costDifference !== undefined)}
            rows={lines}
            rowKey={({ purchaseItemId }) => purchaseItemId}
            empty={null}
          />
        </div>
      )}
      {note && <p className="mt-3 text-sm text-muted-foreground">{note}</p>}
    </section>
  );
}

/** Every correction of a bill, the latest first. */
export function CorrectionHistory({ billId, revision }: { billId: string; revision: number }) {
  const { data, error, refetch } = useCorrections(billId, revision);
  return (
    <DetailsCard title="Correction history">
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data ? (
        <div className="divide-y">
          {data.map((correction) => (
            <OneCorrection key={correction.id} correction={correction} />
          ))}
        </div>
      ) : (
        <LoadingSkeleton lines={4} />
      )}
    </DetailsCard>
  );
}
