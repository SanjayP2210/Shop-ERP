import { Link } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUserName } from "@/lib/business";
import { useCan } from "@/lib/permissions";
import { stateLabel } from "@/lib/gst-states";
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

/** What became of the difference in cost, in a sentence. Undefined if no cost changed. */
function costNote({ costDifference, stockAdjustment, lines }: Correction): string | undefined {
  if (costDifference === undefined || stockAdjustment === undefined) return undefined;
  // The totals of several lines can be 0 although each line changed.
  const changed = lines.filter((line) =>
    [line.costDifference, line.stockAdjustment].some((value) => value !== undefined && !isZero(value)),
  );
  if (changed.length === 0 && isZero(costDifference) && isZero(stockAdjustment)) return undefined;
  if (changed.every((line) => isZero(line.remainingQuantity) && isZero(line.stockAdjustment ?? "0"))) {
    return (
      `Nothing of the difference of ${formatAmount(costDifference)} was posted to the stock, because none of these ` +
      "goods were left. Earlier sales and their profit did not change. The difference is only recorded here."
    );
  }
  const unposted = subtractDecimals(costDifference, stockAdjustment);
  const posted = isZero(stockAdjustment)
    ? "In total, the value of the stock did not change."
    : `The stock is worth ${formatAmount(withoutSign(stockAdjustment))} ${
        stockAdjustment.startsWith("-") ? "less" : "more"
      }.`;
  return isZero(unposted)
    ? posted
    : `${posted} ${formatAmount(withoutSign(unposted))} of the difference did not go to the stock, because goods had left or had come back at an earlier cost. It is only recorded here.`;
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
  ["State", (bill) => stateLabel(bill.supplierStateCode)],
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

type Item = BillVersion["items"][number];

const describeLine = (item: Item, isRenamed: boolean): string =>
  [
    isRenamed && `${item.productName} (${item.productCode})`,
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

/**
 * Each line before with the same line after. Lines have no names of their own: they belong together by product and
 * batch, and a single line of a product that is left on both sides had its batch changed.
 */
function pairLines(before: readonly Item[], after: readonly Item[]): [Item | undefined, Item | undefined][] {
  const unpaired = [...after];
  const pairs: [Item | undefined, Item | undefined][] = before.map((old) => {
    const index = unpaired.findIndex(
      (item) => item.productId === old.productId && item.batchNumber === old.batchNumber,
    );
    return [old, index < 0 ? undefined : unpaired.splice(index, 1)[0]];
  });
  for (const pair of pairs) {
    const [old, now] = pair;
    if (!old || now) continue;
    const isSame = (item: Item) => item.productId === old.productId;
    const isAlone = pairs.filter(([other, found]) => other && !found && isSame(other)).length === 1;
    const candidates = unpaired.filter(isSame);
    if (isAlone && candidates.length === 1) pair[1] = unpaired.splice(unpaired.indexOf(candidates[0]!), 1)[0];
  }
  return [...pairs, ...unpaired.map((item): [undefined, Item] => [undefined, item])];
}

/** What the bill said before and says now, without what stayed the same. */
function changesOf(before: BillVersion, after: BillVersion): Change[] {
  const fields = FIELDS.map(([name, value]) => ({ name, before: value(before), after: value(after) }));
  const lines = pairLines(before.items, after.items).map(([old, now]) => {
    const isRenamed = !!old && !!now && (old.productName !== now.productName || old.productCode !== now.productCode);
    return {
      name: (now ?? old)!.productName,
      before: old ? describeLine(old, isRenamed) : "Not on the bill",
      after: now ? describeLine(now, isRenamed) : "Taken off the bill",
    };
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

/** Where to see what was posted. */
function Posted({ correction, supplierId }: { correction: Correction; supplierId: string }) {
  const can = useCan();
  const products = new Map(
    correction.lines.filter((line) => line.stockMovementId).map((line) => [line.productId, line.productName]),
  );
  const links = [
    correction.ledgerEntryId && can("supplier-ledgers:view")
      ? { to: `/supplier-ledger?supplierId=${supplierId}`, label: "Creditor's ledger" }
      : undefined,
    ...(can("inventory:view")
      ? [...products].map(([id, name]) => ({ to: `/stock-movements?productId=${id}`, label: `Stock of ${name}` }))
      : []),
  ].filter((link) => link !== undefined);
  const posted = [
    correction.ledgerEntryId && "an entry in the creditor's ledger",
    products.size > 0 && "stock movements",
  ].filter(Boolean);
  return (
    <Detail label="Posted" wide>
      {posted.length === 0 ? "Nothing in the ledger or the stock" : posted.join(" and ")}
      {links.map((link) => (
        <Link key={link.to} to={link.to} className="ml-3 underline">
          {link.label}
        </Link>
      ))}
    </Detail>
  );
}

function OneCorrection({ correction, supplierId }: { correction: Correction; supplierId: string }) {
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
        <Posted correction={correction} supplierId={supplierId} />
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
export function CorrectionHistory({
  billId,
  revision,
  supplierId,
}: {
  billId: string;
  revision: number;
  supplierId: string;
}) {
  const { data, error, refetch } = useCorrections(billId, revision);
  return (
    <DetailsCard title="Correction history">
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data ? (
        <div className="divide-y">
          {data.map((correction) => (
            <OneCorrection key={correction.id} correction={correction} supplierId={supplierId} />
          ))}
        </div>
      ) : (
        <LoadingSkeleton lines={4} />
      )}
    </DetailsCard>
  );
}
