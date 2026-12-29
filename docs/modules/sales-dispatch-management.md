# Sales and Dispatch Management

What Task 8 implemented: sales invoices, dispatches and sales returns with their credit notes, in the `sales` module. Backend only. The rules are [AD-39 to AD-54](../ARCHITECTURE_DECISIONS.md#confirmed-technical-decisions). Stock and cost are those of [inventory management](../architecture/inventory-management.md).

## Module boundaries

`sales` owns `sales`, `sale_items`, `sales_returns`, `sales_return_items`, `dispatches` and `dispatch_items`. It writes nothing else; other modules do it inside its transaction:

| Need | Exported by |
| --- | --- |
| Stock out, back and reversed | `inventory`: `StockLedgerService.post`, `.reverseSale`, `.quantity` |
| Batch number, expiry date and MRP | `inventory`: `BatchesService.lookup` |
| Receivable and its reversal | `accounting`: `CustomerLedgerService.post`, `.reverseSale` |
| Customer to name on the invoice | `customers`: `CustomersService.findActive` |
| Products and units | `catalog`: `ProductLookupService.lock` |
| Numbers, financial years, dates, idempotency | `settings` |
| Seller and price setting | `tenants`: `TenantsService.documentSettings` |

## Endpoints

All are under `/api/v1`, act on the business of the session and use the [usual envelope](../architecture/backend-foundation.md#requests-and-responses). `POST` requests that create or change documents accept an [`Idempotency-Key`](../architecture/transaction-architecture.md#duplicate-submission-and-idempotency).

| Endpoint | Permission | Purpose |
| --- | --- | --- |
| `GET /sales`, `GET /sales/:id` | `sales:view` | List and read invoices |
| `GET /sales/:id/bank-details` | `sales:view` | Where the customer pays, for the [printed invoice](business-profile-and-invoice.md#bank-details-and-qr-code) |
| `POST /sales` | `sales:create` | Create a draft |
| `POST /sales/counter` | `sales:create` and `customers:create` | Create a draft for a [customer at the counter](business-owner-requirements.md#sales) |
| `PATCH /sales/:id` | `sales:update` | Change a draft. `items` replaces all lines |
| `DELETE /sales/:id` | `sales:delete-draft` | Delete a draft |
| `POST /sales/:id/confirm` | `sales:confirm` | Issue the invoice, with the [version that was reviewed](#confirming-the-version-that-was-reviewed). Above 5 percent discount also `sales:authorize-discount` |
| `POST /sales/:id/cancel` | `sales:cancel` | Cancel a confirmed invoice, with `reason` |
| `GET /dispatches`, `GET /dispatches/:id` | `dispatches:view` | List and read dispatches |
| `POST /dispatches` | `dispatches:create` | Record a dispatch |
| `POST /dispatches/:id/cancel` | `dispatches:cancel` | Cancel a dispatch, with `reason` |
| `GET /sales-returns`, `GET /sales-returns/:id` | `sales-returns:view` | List and read returns and credit notes |
| `POST /sales-returns` | `sales-returns:create` | Create a draft against one invoice |
| `PATCH /sales-returns/:id` | `sales-returns:update` | Change a draft |
| `DELETE /sales-returns/:id` | `sales-returns:delete-draft` | Delete a draft |
| `POST /sales-returns/:id/confirm` | `sales-returns:confirm` | Take the goods back and issue the credit note |

`PATCH /business/settings` (`settings:update`) now also takes `salesPricesIncludeTax`.

Lists are paged (`page`, `pageSize` up to 100, default 50) and sorted by an allowed `sortBy` with `sortOrder`. Filters:

- Sales: `search` (invoice number, customer name), `status`, `dateFrom`, `dateTo`, `customerId`, `productId`, `batchNumber`, `paymentStatus`, `dispatchStatus`.
- Dispatches: `search` (dispatch or invoice number, customer name), `status`, `saleId`, `customerId`, `dateFrom`, `dateTo`.
- Returns: `search` (credit note or invoice number, customer name), `status`, `saleId`, `customerId`, `dateFrom`, `dateTo`.

### Request of a sale

```json
{
  "customerId": "…",
  "invoiceDate": "2026-12-25",
  "invoiceDiscountAmount": "10.00",
  "notes": null,
  "items": [{ "productId": "…", "batchId": "…", "quantity": "2", "unitPrice": "118", "discountAmount": "0" }]
}
```

`unitPrice` defaults to the selling price of the product, and `gstRate` to its rate. [Another rate](business-owner-requirements.md#sales) needs `products:update-prices`. Totals, tax amounts and the price basis are never accepted. A save returns `meta.warnings` for what would stop or deserves a second look at confirmation: missing stock, an exceptional discount, GST that the business may not charge, and [details that the GST rules ask for](business-profile-and-invoice.md#details-that-the-rules-ask-for).

## Permissions

| Permission | Owner | Admin | Staff |
| --- | --- | --- | --- |
| `sales:view`, `create`, `update`, `confirm` | Yes | Yes | Yes |
| `sales:delete-draft`, `cancel`, `authorize-discount` | Yes | Yes | No |
| `dispatches:view`, `create` (new) | Yes | Yes | Yes |
| `dispatches:cancel` (new) | Yes | Yes | No |
| `sales-returns:*` | Yes | Yes | No |
| `ownership:backdate` | Yes | No | No |

These are the defaults. A business may change what its admins and staff can do.

## Invoices

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> [*]: delete
    Draft --> Confirmed: confirm (number, stock out, receivable)
    Confirmed --> Cancelled: cancel (stock and receivable reversed)
```

A draft moves no stock, reserves none and owes nothing. Confirmation checks and calculates everything again. If the tax or total differs from the saved draft, for example after a tax rate change, or an [exceptional discount](#exceptional-discounts) has grown, it is refused with `SALE_OUTDATED`. A business without a GSTIN (`409 GST_WITHOUT_GSTIN`) or under the composition scheme (`409 COMPOSITION_WITH_GST`) cannot confirm GST. It saves the number, stock movements, unit costs, ledger entry and audit records together, or nothing.

A confirmed invoice is never edited. It keeps copies of the seller, customer, addresses, product names, codes, units, batch, MRP, prices, tax rates and amounts.

### Confirming the version that was reviewed

Staff can change any draft until it is confirmed. So between the moment an owner opens a draft with a discount of 6 percent and the moment they confirm it, the discount could become 60 percent, and the owner would be recorded as having authorized it. The same goes for the date. An authorization therefore holds only for the exact version that was reviewed (AD-54).

`GET /sales/:id` returns `updatedAt`, which changes with every change of the draft. The confirmation sends it back unchanged:

```json
{ "updatedAt": "2026-12-25T10:00:00.000Z" }
```

| The draft has | `updatedAt` |
| --- | --- |
| A discount above 5 percent, or a date more than 7 days back | Required. Without it: `400 REVIEWED_VERSION_REQUIRED` |
| Neither | Optional, but checked if it is sent |

If the draft was changed after that version, the answer is `409 SALE_OUTDATED` and nothing is saved: no number, stock movement, receivable or authorization. Load the draft again, let the user review it, and confirm with the new `updatedAt`. Never send a fresh `updatedAt` without showing the draft: that would approve what nobody has seen. This includes the `updatedAt` in the answer to a `PATCH`: a draft that is saved again keeps what others changed in the meantime, so show the returned draft first.

The version is compared with the row in the database, after confirmation has locked it. A change that comes at the same moment either is saved first, and the confirmation is refused, or waits, and is refused because the invoice is confirmed.

The version covers the draft itself, with its customer, date, lines, prices and discounts. The customer's name, phone, GSTIN and addresses, and the names and codes of the products, are copied again at confirmation, so that the invoice shows the current ones. Changing them does not make the version outdated, unless it changes the tax or the total or raises an exceptional discount (also `409 SALE_OUTDATED`).

### Numbers and dates

`INV/26-27/00001`, `DSP/26-27/00001` and `CRN/26-27/00001`: one series per type and financial year, taken from a locked counter, unique in a business and never reused. Drafts have none. No document may be dated in the future or in a closed year, and only the owner confirms or records one dated more than 7 days back.

### Prices and tax

- **Price basis.** Prices include GST unless the business setting `salesPricesIncludeTax` is off. A sale keeps the basis it was created with, also through later changes of the draft. After the setting changes, the selling price of a product is converted to the basis of the draft, for the list price of a line and as its default unit price.
- **Which tax.** Customer's state equal to the business's: CGST and SGST. Otherwise IGST. Every customer has a state, because the database requires it. The business needs one too (`BUSINESS_STATE_REQUIRED`).
- **MRP.** The unit price including GST, before any discount, may not exceed the MRP of the batch, or else of the product.
- **Rate.** That of the product, unless [another was entered](business-owner-requirements.md#sales). A rate of 0 gives a sale without GST.

For each line, with `rate` in percent:

```text
gross   = round(quantity x unit price, 2)
amount  = gross - line discount - share of the invoice discount

with GST:     CGST = SGST = round(amount x rate/2 / (100 + rate), 2)     IGST = round(amount x rate / (100 + rate), 2)
              taxable = amount - tax
without GST:  CGST = SGST = round(amount x rate/2 / 100, 2)              IGST = round(amount x rate / 100, 2)
              taxable = amount

grand total = the sum of all lines, rounded half up to whole rupees; the difference is the round-off
```

Rounding to paise happens per line, as money has two decimals. Rounding to rupees happens once, on the total. The invoice discount is divided over the lines by their amounts, in whole paise that add up exactly.

### Exceptional discounts

```text
discount % = (list value - sold value) / list value x 100, rounded up to 4 decimals, at most 100
list value = sum of quantity x list price, without GST
sold value = sum of the lines after line and invoice discounts, without GST
```

The list price is the selling price of the product on the price basis of the invoice, as it is when the draft is saved or confirmed. Both values take the GST out without rounding it, so that exactly 5 percent stays 5: the list price at the rate of the product, the sold value at that of the line, which [can be another](business-owner-requirements.md#sales). A lowered unit price counts like a discount. The measure is over the whole invoice, so a line sold above its list price lowers the result.

Goods without a list price (selling price 0) cannot be measured. Their lines are left out of both values, and the whole invoice discount counts against the other lines.

**Above 5 percent**, only a user with `sales:authorize-discount` can confirm; `discountAuthorizedById` and the audit action `sale.authorize-discount` record who. The database refuses such a confirmed sale without it. Nobody authorizes a discount that the draft did not show: if list prices rose since it was saved, so that the discount is now exceptional and larger, confirmation is refused with `SALE_OUTDATED` until the draft is saved again. Nor one that was raised after they [reviewed the draft](#confirming-the-version-that-was-reviewed).

### Batches

The user picks the batch of every line of a product with batch tracking. Nothing is picked automatically. Goods of two batches are two lines. A batch is refused once its expiry date, its last day of use, has passed today, however far back the invoice is dated.

### Cancellation

By an owner or admin, with a reason, while the invoice's financial year is open, it has no return (delete a draft return first), no active dispatch, and no allocated payment or credit (`409 SALE_HAS_PAYMENTS`). [Release](../accounting-financial-management.md#allocation) those first; a released receipt is an advance. Today's date must be open for posting too. The goods come back as `REVERSAL` movements at the cost they left with, and the ledger entry is reversed. Nothing is deleted, and the number stays used.

## Dispatches

A dispatch records goods of one confirmed invoice leaving the shop. It moves no stock. An invoice may have several. A dispatch is never edited. Cancelling it, with a reason, makes its goods pending again. There is no delivery tracking.

### What can be dispatched

Goods that were returned before they were dispatched are no longer dispatchable. Goods that had been dispatched when they came back do not change what is pending. For every line of an invoice:

```text
pending      = dispatchable - dispatched
dispatched   = sum of its active dispatches
dispatchable = invoiced - returned without having been dispatched
```

A return does not say whether its goods had been dispatched. The documents of the line decide (AD-53): its active dispatches and confirmed returns in the order of their dates. A return takes the goods that the customer has at that point. Only what it takes beyond these had never been dispatched.

Documents of one day count in the order in which they were entered. The goods of a return came back at some time between its draft and its confirmation. So the draft counts for what can be dispatched, and the confirmation for [cancelling a dispatch](#cancelling-a-dispatch-after-a-return).

| An invoice for 10, step by step | Dispatchable | Dispatched | Pending |
| --- | --- | --- | --- |
| 2 are returned before any dispatch | 8 | 0 | 8 |
| 5 are dispatched | 8 | 5 | 3 |
| 2 of these are returned | 8 | 5 | 3 |
| 4 more are returned. The customer had 3, so 1 had not been dispatched | 7 | 5 | 2 |

Documents that are recorded late count at their date:

- 5 of 10 were dispatched today, and then 2 are recorded as returned yesterday. The customer had none yesterday, so these 2 had not been dispatched, and 3 are pending.
- 9 of 10 were dispatched today, and then 2 are recorded as returned yesterday. That contradicts the dispatch, as only 8 were left. The return is not confirmed (`409 RETURN_CONTRADICTS_DISPATCH`) until its date is corrected or the later dispatch is cancelled.

`dispatchableQuantity` never rises. So returned goods cannot be dispatched again, whatever is cancelled or recorded later. It is on the lines of invoices and dispatches, next to `dispatchedQuantity` and `returnedQuantity`.

### Cancelling a dispatch after a return

A dispatch is not cancelled once goods of one of its lines were returned after it: `409 DISPATCH_HAS_RETURNS`. After it means at a later date, or at the same date and confirmed after the dispatch was recorded. Returns before the dispatch, or of other lines, do not matter.

A return names the line of the invoice, not the dispatch. If several dispatches of a line came before its return, the records do not tell which of them its goods had left with, so none of them can be cancelled (AD-53).

### Status

The status of an invoice is derived from its lines:

| Status | When |
| --- | --- |
| `PENDING` | Nothing is dispatched |
| `PARTIALLY_DISPATCHED` | Something is dispatched, and something is pending |
| `FULLY_DISPATCHED` | Something is dispatched, and nothing is pending |

## Sales returns and credit notes

A return names one confirmed invoice; there is no time limit. Every line has a quantity and a `disposition`:

| Disposition | Stock |
| --- | --- |
| `SELLABLE` | Back into the batch it came from, at the cost it left with. Refused if the batch has expired |
| `DAMAGED`, `EXPIRED` | None. Recorded on the return only |

A line can be returned up to what was sold less what confirmed returns took back, at a date that does not [contradict a later dispatch](#what-can-be-dispatched). Each amount is the invoice line's in proportion, so that the returns of a line add up to exactly its amounts. The invoice total was rounded to whole rupees, so the return that brings back the last of the invoice credits exactly what is left of the total, and no earlier return credits more than that. The difference is the round-off of the credit note.

A confirmed return is the credit note, numbered `CRN/…`. Its total first lowers what is owed for the invoice (`appliedAmount`). The rest is `creditBalance`, credit of the customer. The return pays no money out; a [refund](../accounting-financial-management.md#refunds) does.

## Accounting boundary

Confirmation debits the customer ledger; a credit note credits it; cancellation reverses the debit.

Receipts, refunds and the use of credit notes are in [Accounting and financial management](../accounting-financial-management.md). An invoice stays unpaid until its receipt is entered, cash sales included.

## Concurrency and integrity

- Confirmation locks the business, the draft, the financial year, the products (`FOR NO KEY UPDATE`), their stock and last the number series. Deadlocked transactions run again.
- A draft that is being changed or confirmed is locked. Confirmation compares the reviewed version only then.
- Cancellation, dispatches and returns of one invoice wait for each other on the lock of the sale, and read its quantities only then. So a dispatch cannot be cancelled while a return of its goods is being confirmed, and two dispatches cannot take the same goods.
- The database is the last protection: non-negative stock, one movement per sale line and per reversal, one ledger entry per document, returned quantities within what was sold, immutable confirmed documents and dispatches, and Row-Level Security on every table.
- For dispatches it checks that the dispatched quantity of a line is that of its active dispatches and within what is dispatchable, that this never rises and accounts for every return, and that no dispatch is cancelled if goods of its lines were returned after it. It compares totals. Which returned goods had been dispatched is worked out by the service.

## Audit

`sale.create`, `update`, `delete-draft`, `confirm`, `authorize-discount`, `cancel`; `dispatch.create`, `cancel`; `sales-return.create`, `update`, `delete-draft`, `confirm`; `credit-note.create` (credit applied and left over); and `stock.post` for every stock change. `sale.confirm` keeps the `updatedAt` of the draft that was confirmed. `sales-return.confirm` and `dispatch.cancel` list what can no longer be dispatched because of them (`noLongerDispatchable`). Records are written in the transaction of the change.

## Migration

`20261225180000_sales_and_dispatch`:

- New: tables `dispatches`, `dispatch_items`; enums `ReturnDisposition`, `DispatchStatus`; `DocumentType` value `DISPATCH`.
- Columns: `businesses.sales_prices_include_tax`; `sales.effective_discount_percent`, `discount_authorized_by_id`; `sale_items.list_price`, `dispatched_quantity`; `sales_return_items.disposition`.
- Changed: the unique index of return lines is now per disposition; `sale_items_guard` also allows the dispatched quantity of a confirmed sale to change.

It expects `sales_return_items` to be empty, as no released version writes it, and otherwise fails without changing anything.

`20261225210000_returned_goods_and_dispatch` adds `sale_items.dispatchable_quantity`. The other totals of a line cannot tell whether returned goods had been dispatched. The documents can, but the number is stored too: sales are searched by it, the database checks it, and goods that were taken off stay off when a dispatch is recorded late.

- Changed: `sale_items_dispatched_quantity_check` limits the dispatched quantity to the dispatchable one; `sale_items_guard` lets the dispatchable quantity of a confirmed sale change.
- New: `sale_items_undispatched_return_check`, and the triggers `sale_items_dispatchable` and `dispatches_cancellation`.

It changes no existing value. For lines that already have dispatches or returns, the new column is calculated from them by the rule above. To deploy:

```bash
cd backend
npm ci
npm run db:generate
npm run db:migrate:deploy
npm run db:seed          # adds the dispatch permissions to existing roles
```

## Known limitations

- A return cannot say that its goods were never sent. While the customer still has goods of the line, they count as dispatched. If 4 of 10 were sent and 2 of the other 6 are given back, those 2 stay pending, and must not be dispatched although it is possible.
- If several dispatches of a line came before its return, none of them can be cancelled, also one that was recorded by mistake.
- A return whose draft was entered before a dispatch of the same day counts as not dispatched, as far as that is possible. If its goods came out of that dispatch, delete the draft and enter the return again.
- Documents of one day that are only entered on a later day count in the order of their entry, as nothing tells the time at which the goods moved. Enter them in the order in which it happened.
- A dispatch recorded late, with a date before a confirmed return, does not bring back what that return took off. If 2 of 10 were returned, and only then a dispatch of 5 from the day before is recorded, 3 are pending, although 5 are still in the shop. Such a dispatch can never be cancelled, not even if its date was a mistake.
- An invoice that came back completely before any dispatch stays `PENDING`, with nothing pending.
- The delivery address is the customer's default one; another cannot be chosen per invoice.
- A line sold above list price can offset a discount on another, as the discount is measured over the invoice.
- On an invoice with goods that have no list price, any invoice discount counts against the other goods, so an owner or admin may be needed for a small one.
- The rupee round-off can put the total up to 0.50 above the sum of MRP prices. To confirm with the accountant.
- Only sales are confirmed by version. If an owner confirms a sales return dated more than 7 days back, its draft may have been changed after they opened it. By default, only owners and admins can change it.
- A sales return has no cancellation, though the permission `sales-returns:cancel` exists.
- No approved layout of an invoice, and no printable credit note. Bills have a [plain print](business-owner-requirements.md#printing). The screens are described in [Sales and dispatch screens](sales-dispatch-screens.md).

## To confirm

With an accountant before real invoices: GST treatment and place of supply ([OQ-05](../requirements/open-questions.md#oq-05-gst-registration-and-tax-treatment)), the round-off against MRP, and whether HSN codes must be on invoices.
