# Sales and Dispatch Management

What Task 8 implemented: sales invoices, dispatches and sales returns with their credit notes, in the `sales` module. Backend only. The rules are [AD-39 to AD-48](../ARCHITECTURE_DECISIONS.md#confirmed-technical-decisions). Stock and cost are those of [inventory management](../architecture/inventory-management.md).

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
| `POST /sales` | `sales:create` | Create a draft |
| `PATCH /sales/:id` | `sales:update` | Change a draft. `items` replaces all lines |
| `DELETE /sales/:id` | `sales:delete-draft` | Delete a draft |
| `POST /sales/:id/confirm` | `sales:confirm` | Issue the invoice. Above 5 percent discount also `sales:authorize-discount` |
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

`unitPrice` defaults to the selling price of the product. Tax rate, totals and the price basis are never accepted. A save returns `meta.warnings` for what would stop or deserves a second look at confirmation: missing stock, an exceptional discount, GST charged by a business without a GSTIN.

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

A draft moves no stock, reserves none and owes nothing. Confirmation checks and calculates everything again. If the tax or total differs from the saved draft, for example after a tax rate change, or an [exceptional discount](#exceptional-discounts) has grown, it is refused with `SALE_OUTDATED`. It saves the number, stock movements, unit costs, ledger entry and audit records together, or nothing.

A confirmed invoice is never edited. It keeps copies of the seller, customer, addresses, product names, codes, units, batch, MRP, prices, tax rates and amounts.

### Numbers and dates

`INV/26-27/00001`, `DSP/26-27/00001` and `CRN/26-27/00001`: one series per type and financial year, taken from a locked counter, unique in a business and never reused. Drafts have none. No document may be dated in the future or in a closed year, and only the owner confirms or records one dated more than 7 days back.

### Prices and tax

- **Price basis.** Prices include GST unless the business setting `salesPricesIncludeTax` is off. A sale keeps the basis it was created with, also through later changes of the draft. After the setting changes, the selling price of a product is converted to the basis of the draft, for the list price of a line and as its default unit price.
- **Which tax.** Customer's state equal to the business's: CGST and SGST. Otherwise IGST. Every customer has a state, because the database requires it. The business needs one too (`BUSINESS_STATE_REQUIRED`).
- **MRP.** The unit price including GST, before any discount, may not exceed the MRP of the batch, or else of the product.
- **Rate.** That of the product. A rate of 0 gives a sale without GST.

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

The list price is the selling price of the product on the price basis of the invoice, as it is when the draft is saved or confirmed. Both values take the GST out without rounding it, so that exactly 5 percent stays 5. A lowered unit price counts like a discount. The measure is over the whole invoice, so a line sold above its list price lowers the result.

Goods without a list price (selling price 0) cannot be measured. Their lines are left out of both values, and the whole invoice discount counts against the other lines.

**Above 5 percent**, only a user with `sales:authorize-discount` can confirm; `discountAuthorizedById` and the audit action `sale.authorize-discount` record who. The database refuses such a confirmed sale without it. Nobody authorizes a discount that the draft did not show: if list prices rose since it was saved, so that the discount is now exceptional and larger, confirmation is refused with `SALE_OUTDATED` until the draft is saved again.

### Batches

The user picks the batch of every line of a product with batch tracking. Nothing is picked automatically. Goods of two batches are two lines. A batch is refused once its expiry date, its last day of use, has passed today, however far back the invoice is dated.

### Cancellation

By an owner or admin, with a reason, while the invoice's financial year is open, it has no return (delete a draft return first) and no active dispatch. Today's date must be open for posting too. The goods come back as `REVERSAL` movements at the cost they left with, and the ledger entry is reversed. Nothing is deleted, and the number stays used.

## Dispatches

A dispatch records goods of one confirmed invoice leaving the shop. It moves no stock. An invoice may have several; together they never exceed the quantity of any line. What is pending of a line is its invoiced quantity less that of the active dispatches. A dispatch is never edited. Cancelling it, with a reason, makes its goods pending again.

The status of an invoice (`PENDING`, `PARTIALLY_DISPATCHED`, `FULLY_DISPATCHED`) is derived from the dispatched quantity of its lines. The database checks at every commit that this quantity equals that of the active dispatches, and never exceeds what was sold.

There is no delivery tracking.

## Sales returns and credit notes

A return names one confirmed invoice; there is no time limit. Every line has a quantity and a `disposition`:

| Disposition | Stock |
| --- | --- |
| `SELLABLE` | Back into the batch it came from, at the cost it left with. Refused if the batch has expired |
| `DAMAGED`, `EXPIRED` | None. Recorded on the return only |

A line can be returned up to what was sold less what confirmed returns took back. Each amount is the invoice line's in proportion, so that the returns of a line add up to exactly its amounts. The invoice total was rounded to whole rupees, so the return that brings back the last of the invoice credits exactly what is left of the total, and no earlier return credits more than that. The difference is the round-off of the credit note.

A confirmed return is the credit note, numbered `CRN/…`. Its total first lowers what is owed for the invoice (`appliedAmount`). The rest is `creditBalance`, credit of the customer. No money is paid out.

## Accounting boundary

Confirmation debits the customer ledger; a credit note credits it; cancellation reverses the debit. Nothing records receipts, so every invoice stays unpaid until the payments module exists, cash sales included.

For that module:

- Allocate receipts to `sales.outstanding_amount`, and keep `paid_amount` and `payment_status` in step. Cancellation already refuses a sale with a paid amount.
- Customer credit is `grand_total - applied_amount - allocated_amount` of a confirmed return. Use it through `payment_allocations` from the return, and raise `allocated_amount`. Do not post it to the ledger again: the credit note already did.

## Concurrency and integrity

- Confirmation locks the business, the draft, the financial year, the products (`FOR NO KEY UPDATE`), their stock and last the number series. Deadlocked transactions run again.
- Cancellation, dispatches and returns of one invoice wait for each other on the lock of the sale.
- The database is the last protection: non-negative stock, one movement per sale line and per reversal, one ledger entry per document, dispatched and returned quantities within what was sold, immutable confirmed documents and dispatches, and Row-Level Security on every table.

## Audit

`sale.create`, `update`, `delete-draft`, `confirm`, `authorize-discount`, `cancel`; `dispatch.create`, `cancel`; `sales-return.create`, `update`, `delete-draft`, `confirm`; `credit-note.create` (credit applied and left over); and `stock.post` for every stock change. Records are written in the transaction of the change.

## Migration

`20261225180000_sales_and_dispatch`:

- New: tables `dispatches`, `dispatch_items`; enums `ReturnDisposition`, `DispatchStatus`; `DocumentType` value `DISPATCH`.
- Columns: `businesses.sales_prices_include_tax`; `sales.effective_discount_percent`, `discount_authorized_by_id`; `sale_items.list_price`, `dispatched_quantity`; `sales_return_items.disposition`.
- Changed: the unique index of return lines is now per disposition; `sale_items_guard` also allows the dispatched quantity of a confirmed sale to change.

It expects `sales_return_items` to be empty, as no released version writes it, and otherwise fails without changing anything. To deploy:

```bash
cd backend
npm ci
npm run db:generate
npm run db:migrate:deploy
npm run db:seed          # adds the dispatch permissions to existing roles
```

## Known limitations

- A dispatch is not needed before a return, and a return does not lower what is still to be dispatched. Goods that came back before they were dispatched can therefore still be dispatched, although a sellable return put them back into stock ([OQ-30](../requirements/open-questions.md#oq-30-dispatch-of-returned-goods)).
- The delivery address is the customer's default one; another cannot be chosen per invoice.
- A line sold above list price can offset a discount on another, as the discount is measured over the invoice.
- On an invoice with goods that have no list price, any invoice discount counts against the other goods, so an owner or admin may be needed for a small one.
- The rupee round-off can put the total up to 0.50 above the sum of MRP prices. To confirm with the accountant.
- A sales return has no cancellation, though the permission `sales-returns:cancel` exists.
- No printable invoice or credit note, no frontend.

## To confirm

With an accountant before real invoices: GST treatment and place of supply ([OQ-05](../requirements/open-questions.md#oq-05-gst-registration-and-tax-treatment)), the round-off against MRP, and whether HSN codes must be on invoices.
