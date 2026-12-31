# Inventory Management

What Task 7 implemented for stock: the ledger, batches and expiry, adjustments, and what is in stock. Purchases and returns are in [Purchase management](purchase-management.md). The requirements are in [Inventory management](../requirements/module-requirements.md#inventory-management). The screens are described in [Purchase and inventory screens](../modules/purchase-inventory-screens.md).

## Stock ledger

`stock_movements` is the source of truth. `inventory` holds the current balance per product and batch, for speed.

- **One writer.** Only `StockLedgerService` in the `inventory` module writes both tables. A document posts its stock through it, inside its own transaction.
- **Each movement** has the signed quantity, the balance before and after, the unit cost, the average cost after it, the date, the user and exactly one source: a purchase line, a return line or an adjustment. Sales, sales returns and reversals are sources too.
- **Append-only.** The database role of the application cannot update or delete movements. No endpoint can add one directly.
- **Never negative.** The service refuses it with `409 INSUFFICIENT_STOCK`, and a `CHECK` is the backstop.
- **Consistent.** At commit, PostgreSQL verifies that each movement continues from the previous one and that the balance equals the latest. Each source line posts once.

```mermaid
flowchart LR
    B["Purchase bill"] --> L["StockLedgerService.post"]
    R["Purchase return"] --> L
    A["Stock adjustment"] --> L
    S["Sales and sales returns"] --> L
    L --> M[("stock_movements")] & I[("inventory")] & U[("audit_logs")]
```

Movements follow the order of posting, not the date of the document. A backdated document changes the stock and cost of now, not of then.

## Cost

[Decided](../requirements/open-questions.md#oq-13-inventory-valuation): moving weighted average per product, over all its batches.

- **In:** new average = (stock × old average + quantity × unit cost) ÷ new stock, with 4 decimals. The unit cost of a purchase is its taxable amount after both discounts ÷ quantity, without GST and round-off.
- **Out:** at the average, which stays the same. This includes returns to a supplier, who credits the price paid instead. The difference is not posted anywhere yet.
- **Corrected purchase:** what is left of its goods gets the corrected cost, so the value of the stock changes by a known amount, and the average is that value ÷ stock (AD-105). Such a `PURCHASE_CORRECTION` movement has a quantity of 0 if only the price was wrong. [Details](../modules/business-owner-requirements.md#cost-of-a-correction).
- **No stock left:** the next receipt starts a new average.
- **Stored on every movement** as `average_cost`. The current average is the one of the latest movement, so nothing can drift, and replaying the ledger gives the same values. The tests do that.
- **Rounded.** Stock value is quantity × average, rounded per product. It can differ by paise from the sum of the bills.

Costs need `inventory:view-cost`. Without it, `unitCost` and `averageCost` are absent from every response, and the valuation answers `403`. Quantities need only `inventory:view`, which staff have.

## Endpoints

All under `/api/v1`. They work on the business selected in the session and accept no business ID.

| Endpoint | Permission | `data` |
| --- | --- | --- |
| `GET /inventory/stock-status` | `inventory:view` | [Stock of every product](#stock-status) |
| `GET /inventory/low-stock` | `inventory:view` | The same, only what is low |
| `GET /inventory/reorder` | `inventory:view` | [What is missing to the minimum](#low-stock-and-reorder) |
| `GET /inventory/valuation` | `inventory:view` and `inventory:view-cost` | Stock value per product, `meta.totalValue` for all |
| `GET /inventory/products/:productId/details` | `inventory:view` | [Details of a stock item](../modules/business-owner-requirements.md#stock) |
| `GET /inventory/products/:productId/movements` | `inventory:view` | History of a product, latest first, with documents and [parties](../modules/business-owner-requirements.md#stock) |
| `GET /inventory/batches`, `GET /inventory/batches/:id` | `inventory:view` | [Batches](#batches-and-expiry) with their stock |
| `GET /inventory/expiry` | `inventory:view` | Batches with stock that have expired or soon will |
| `POST /inventory/batches` | `inventory:adjust` | New batch (`201`) |
| `GET /stock-adjustments`, `GET /stock-adjustments/:id` | `inventory:view` | [Adjustments](#stock-adjustments) |
| `POST /stock-adjustments`, `PATCH` and `DELETE /stock-adjustments/:id`, `POST /stock-adjustments/:id/confirm` | `inventory:adjust` | Draft or confirmed adjustment |

Paging works as in [every list](supplier-customer-management.md#lists). Lists of products take `search` (part of the name, code or barcode), `categoryId`, `sortBy` (`name` or `productCode`) and `sortOrder`.

## Stock status

| Field | Meaning |
| --- | --- |
| `quantity` | Everything there |
| `expiredQuantity` | The part whose expiry date has passed. The date itself is the last day of use |
| `availableQuantity` | `quantity` - `expiredQuantity` |
| `nearExpiryQuantity` | What expires within `withinDays`. `null` without that parameter |
| `availability` | `OUT_OF_STOCK` if nothing is available, `LOW_STOCK` at or below the minimum, otherwise `IN_STOCK` |
| `batches` | Those with stock, the first to expire first |

Filters: `status` (of the product), `availability`, `withinDays`. Products without any stock are listed too. Drafts never count.

**`withinDays` has no default.** The business has no setting for it, and different goods need different periods. The screens send [90 days](../modules/purchase-inventory-screens.md#near-expiry), the approved first rule (AD-80).

### Low stock and reorder

Both list active products with a minimum whose available stock is at or below it. `shortageQuantity` is what is missing to the minimum. The system suggests no order quantity, supplier or lead time.

## Batches and expiry

- Products with `trackBatches` have a batch on every movement, and other products never do.
- A batch number is unique per product, ignoring case and surrounding spaces.
- A purchase creates the batch when it is confirmed. If the batch exists, the goods join it. A missing expiry date or MRP is filled in. One that differs is refused with `409 BATCH_MISMATCH`.
- `POST /inventory/batches` creates one without stock (`productId`, `batchNumber`, optional `expiryDate` and `mrp`). It is needed only for opening stock, or goods found in a count.
- The expiry date is optional, because not every product has one. A purchase without it gets a warning.
- `GET /inventory/batches` filters by `productId`, `search` (batch number), `inStock` and `status`: `DEPLETED`, `EXPIRED`, `NEAR_EXPIRY` (needs `withinDays`) or `AVAILABLE`.
- `GET /inventory/expiry` lists only what has expired, and with `withinDays` also what soon will. `daysToExpiry` is negative after the date.
- Expired stock stays in the quantity and the valuation until an adjustment writes it off.

## Stock adjustments

Opening stock and corrections, first as a draft and then confirmed, [like a purchase bill](purchase-management.md#lifecycle). [Dates](purchase-management.md#dates-and-financial-years), [numbers](purchase-management.md#numbers) and [repeated requests](purchase-management.md#repeated-requests) work the same way.

```json
{ "adjustmentDate": "2026-12-25", "productId": "0197f6a1-...", "countedQuantity": "7", "reason": "COUNT_DIFFERENCE" }
```

| Field | Rule |
| --- | --- |
| `adjustmentType` | `ADJUSTMENT` (default) or `OPENING_STOCK` |
| `quantity` or `countedQuantity` | Exactly one. The signed change, or what was counted, from which the server works out the change |
| `batchId` | Required for a product with batch tracking, refused for others |
| `unitCost` | Only for stock coming in. Without it, the average cost applies. Required for opening stock, and for a product without a cost |
| `reason` | `COUNT_DIFFERENCE`, `DAMAGED`, `EXPIRED`, `LOST` or `OTHER`, which needs `notes`. Not for opening stock |

- **A count** is refused at confirmation if the stock has changed since (`409 STOCK_CHANGED_SINCE_COUNT`). Saving the draft again compares it with the stock of now.
- **Opening stock** is confirmed once per product and batch, and only before any other movement of it (`409 STOCK_ALREADY_MOVED`).
- **Inactive products** can be adjusted, so that what is left can be written off.
- **A confirmed adjustment** is never changed or deleted. Correct it with another one.
- Filters of the list: `search` (number, product code or name), `status`, `productId`, `adjustmentType`, `reason`, `dateFrom`, `dateTo`. `sortBy` is `createdAt` (default) or `adjustmentDate`.

## Errors

Besides `VALIDATION_FAILED`, the [errors of every business route](authentication.md#endpoints), and those of [dates and batches](purchase-management.md#errors):

| Status and code | Meaning |
| --- | --- |
| `404 PRODUCT_NOT_FOUND`, `BATCH_NOT_FOUND`, `STOCK_ADJUSTMENT_NOT_FOUND` | Not in this business. The same for a record of another business |
| `400 PRODUCT_NOT_AVAILABLE`, `BATCH_NOT_AVAILABLE` | The business has no such product, or the product no such batch |
| `400 QUANTITY_REQUIRED`, `NO_STOCK_CHANGE`, `INVALID_QUANTITY` | Neither or both quantities, a change of 0, or negative opening stock |
| `400 UNIT_COST_REQUIRED`, `UNIT_COST_NOT_ALLOWED` | See `unitCost` |
| `400 REASON_REQUIRED`, `REASON_NOT_ALLOWED`, `NOTES_REQUIRED` | See `reason` |
| `400 WITHIN_DAYS_REQUIRED` | `NEAR_EXPIRY` without `withinDays` |
| `400 STOCK_TOO_HIGH` | The balance would not fit the column |
| `409 BATCH_EXISTS` | The product has a batch with this number |
| `409 STOCK_ADJUSTMENT_NOT_DRAFT` | It is confirmed |
| `409 INSUFFICIENT_STOCK`, `STOCK_ALREADY_MOVED`, `STOCK_CHANGED_SINCE_COUNT` | See above |

## Audit trail

| Action | Entity type |
| --- | --- |
| `stock.post` | The document whose stock moved: `purchase`, `purchase_return` or `stock_adjustment`. Holds every movement |
| `stock-adjustment.create`, `.update`, `.delete-draft`, `.confirm` | `stock_adjustment` |
| `batch.create`, `batch.update` | `product_batch` |

They [contain costs](purchase-management.md#audit-trail).

## Simultaneous changes

- **Movements of one product exclude each other.** Posting first locks the product, which its batches share an average cost through. The locks are ordered by ID, so documents with the same products wait instead of blocking each other.
- **The catalogue waits too.** While stock is posted, the product and its unit cannot be changed. Once there is a movement, the unit and batch tracking [are fixed](product-management.md#rules).
- **The database confirms it.** Even a mistake in the code could not save a movement and a balance that disagree.

Details are in [Transaction architecture](transaction-architecture.md#isolation-and-locking).

## Migration

`20261225120000_purchase_and_inventory`, in one transaction:

| Change | Why |
| --- | --- |
| `stock_movements.average_cost` | [Cost](#cost) |
| Batch numbers unique ignoring case and spaces, instead of exactly | The same batch is often typed in different ways |
| `stock_adjustments`: status, counted quantity, who confirmed and changed it. Number, year and cost are empty in a draft | Drafts |
| The application may update and delete `stock_adjustments`. A trigger limits that to drafts | Before, the table was insert-only, without drafts |
| At commit, a confirmed adjustment must have exactly its movement, and a draft none | Neither can exist without the other |

No earlier version writes the two stock tables, so they must be empty. **If either has rows, the migration fails and changes nothing.** Then decide on the missing values. Do not delete the rows. Batch numbers that differ only in case also make it fail.

After it, run `npm run db:seed`, which gives owners the new permission `ownership:backdate`.

## Checking the ledger

This query lists balances that differ from the sum of their movements. It must return nothing. Run it as a database administrator (a superuser), because Row-Level Security hides the rows from others.

```sql
SELECT coalesce(i.tenant_id, m.tenant_id) AS tenant_id, coalesce(i.product_id, m.product_id) AS product_id,
  coalesce(i.batch_id, m.batch_id) AS batch_id, i.quantity AS balance, m.quantity AS movements
FROM inventory i
FULL JOIN (
  SELECT tenant_id, product_id, batch_id, sum(quantity) AS quantity FROM stock_movements GROUP BY 1, 2, 3
) m ON m.tenant_id = i.tenant_id AND m.product_id = i.product_id AND m.batch_id IS NOT DISTINCT FROM i.batch_id
WHERE coalesce(i.quantity, 0) <> coalesce(m.quantity, 0);
```

Never correct a difference by changing a balance. Find the cause, then post an adjustment.

## For the next tasks

**Sales** posts through `StockLedgerService` in its own transaction: stock out at confirmation, sellable goods back with a sales return, and `REVERSAL` movements for a cancelled sale. It refuses expired batches itself, as the ledger does not: expired goods must be written off and returned. See [Sales and dispatch](../modules/sales-dispatch-management.md).

## Known limitations

- One stock location, and one unit per product.
- No setting for near expiry, and none that makes an expiry date mandatory for a product.
- The expiry date or MRP of a batch can only be corrected with the purchase bill that brought all of its goods.
- The low stock and reorder lists do not show the last supplier, which the [requirement](../requirements/module-requirements.md#inventory-management) asks for.
- No stock or value of a past date, and no export.
