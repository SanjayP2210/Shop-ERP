# Purchase Management

What Task 7 implemented for purchase bills and purchase returns. What they do to stock is in [Inventory management](inventory-management.md). The requirements are in [Purchase management](../requirements/module-requirements.md#purchase-management) and [Purchase returns](../requirements/module-requirements.md#purchase-returns). The screens are described in [Purchase and inventory screens](../modules/purchase-inventory-screens.md).

| Module | Does |
| --- | --- |
| `purchases` | Purchase bills and returns: endpoints, calculation, confirmation |
| `settings` | [Dates, financial years](#dates-and-financial-years), [document numbers](#numbers), [repeated requests](#repeated-requests). Its only endpoints are for [payment methods](../accounting-financial-management.md#api) |
| `accounting` | Writes the supplier ledger entry of a confirmed bill or return. [Balances and statements](../accounting-financial-management.md) came with Task 9 |

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> DRAFT: create
    DRAFT --> DRAFT: change
    DRAFT --> [*]: delete
    DRAFT --> CONFIRMED: confirm
    CONFIRMED --> CONFIRMED: correct, within 30 days
    CONFIRMED --> [*]
```

- **A draft** changes no stock, ledger or number. It can be changed and deleted.
- **A confirmed document** can no longer be changed or deleted, which PostgreSQL enforces. For 30 days, a bill can be [corrected](../modules/business-owner-requirements.md#correcting-a-confirmed-bill). It keeps its number and dates, and every version stays in its history. Goods that go back are a [return](#purchase-returns). Wrong stock is corrected with an [adjustment](inventory-management.md#stock-adjustments).
- There is no approval step: confirming is the approval ([OQ-04](../requirements/open-questions.md#oq-04-transaction-approval)).
- Neither bills nor returns can be cancelled. The rules for it are not decided ([OQ-16](../requirements/open-questions.md#oq-16-cancellation-rules)).

## Endpoints

All under `/api/v1`. They work on the business selected in the session and accept no business ID.

| Endpoint | Permission | `data` |
| --- | --- | --- |
| `GET /purchase-bills` | `purchases:view` | [Page of bills](#lists), without lines |
| `GET /purchase-bills/:id` | `purchases:view` | Bill with lines |
| `POST /purchase-bills` | `purchases:create` | Draft (`201`) |
| `PATCH /purchase-bills/:id` | `purchases:update` | Draft |
| `DELETE /purchase-bills/:id` | `purchases:delete-draft` | `null` |
| `POST /purchase-bills/:id/confirm` | `purchases:confirm` | Confirmed bill |
| `POST /purchase-bills/:id/amend` | `purchases:update`, `purchases:cancel` and `purchases:confirm` | The [corrected bill](../modules/business-owner-requirements.md#correcting-a-confirmed-bill) |
| `GET /purchase-bills/:id/corrections` | `purchases:view` | Its [history](../modules/business-owner-requirements.md#correction-history) |

`/purchase-returns` has the first six endpoints as well, with `purchase-returns:*` permissions. By default owners and admins have all of them, and staff only `purchases:view` ([matrix](../requirements/business-requirements.md#permission-matrix)).

**Amounts need `inventory:view-cost` as well.** Without it, every price, discount, tax amount and total is absent from every response, not `null`, including the response to a draft the user just entered. The columns are not even read.

## Purchase bills

```json
{
  "supplierId": "0197f6a0-...",
  "supplierInvoiceNumber": "AB/1207",
  "invoiceDate": "2026-12-24",
  "purchaseDate": "2026-12-25",
  "invoiceDiscountAmount": "15",
  "roundOff": "-0.28",
  "items": [
    { "productId": "0197f6a1-...", "quantity": "10", "unitPrice": "80", "discountAmount": "40",
      "gstRate": "12", "batchNumber": "LOT-7", "expiryDate": "2028-06-30", "mrp": "120" }
  ]
}
```

| Field | Rule |
| --- | --- |
| `supplierId` | Required. An active supplier |
| `supplierInvoiceNumber` | Required, at most 50 characters. [Confirmed once](#duplicate-invoices) |
| `invoiceDate` | Required. Printed on the invoice |
| `purchaseDate` | Required. When the goods arrived. [Decides the financial year](#dates-and-financial-years) |
| `invoiceDiscountAmount` | Optional amount before tax, divided over the lines |
| `roundOff` | Optional, from -1.00 to 1.00, to match the total of the supplier |
| `notes` | At most 2,000 characters |
| `items` | 1 to 200 lines. In `PATCH`, they replace all lines |
| `items[].productId`, `quantity`, `unitPrice` | Required. An active product, more than 0 with the decimals of its unit, and the price without GST |
| `items[].discountAmount` | Optional amount for the whole line. No longer entered on the screens |
| `items[].gstRate` | That of the product if left out. Required if the supplier has no GSTIN |
| `items[].batchNumber`, `expiryDate`, `mrp` | [Batch](inventory-management.md#batches-and-expiry). The number is required for a product with batch tracking, and refused for any other |

- Fields left out of a `PATCH` stay as they are. Unknown fields are refused, including totals and tax amounts.
- `meta.warnings` lists what may be wrong but does not prevent saving: another bill with this invoice number, GST from a supplier without a GSTIN, a batch without an expiry date.

### Calculation

As in the [calculation order](../requirements/business-rules.md#calculation-order), with exact decimals:

1. Line amount = quantity × price, rounded to paise, minus the line discount.
2. The invoice discount is divided in proportion to these amounts, so that the parts add up exactly.
3. GST on what is left, rounded half-up per tax and line. CGST and SGST if the supplier's state is that of the business, otherwise IGST. The state of the business must be set.
4. Total = lines + round-off.

### Confirmation

One transaction saves all of it, or nothing:

1. Lock the draft, check the date and the financial year.
2. Check the supplier, the products and every amount again. If the tax or total differs from the saved draft, for example because the supplier moved to another state, it answers `409 PURCHASE_BILL_OUTDATED`. Saving the draft again updates it.
3. Create or find the batches.
4. Post the [stock movements](inventory-management.md#stock-ledger), whose cost is the taxable amount ÷ quantity.
5. Credit the total to the supplier ledger.
6. Take the number, mark the bill as confirmed and unpaid, write the audit records.

### Duplicate invoices

PostgreSQL refuses to confirm the same invoice number twice for one supplier and financial year, ignoring case and surrounding spaces ([BR-04](../requirements/business-rules.md#identity-and-uniqueness)). Two drafts may have it, with a warning. The warning also covers other years, so read it when goods arrive around 1 April.

## Purchase returns

```json
{
  "purchaseId": "0197f6b0-...",
  "returnDate": "2026-12-25",
  "reason": "Damaged in transit",
  "supplierCreditNoteNumber": "CN-9",
  "items": [{ "purchaseItemId": "0197f6b1-...", "quantity": "3" }]
}
```

- A return belongs to one confirmed bill and names its lines. Product, batch, price, discount and tax come from there. `roundOff` and `notes` work as on a bill.
- **Limit.** What was purchased, minus what confirmed returns already took. It is checked for the draft and again at confirmation, where returns of the same bill wait for each other.
- **Stock.** The goods must still be there, in the same batch. Otherwise it answers `409 INSUFFICIENT_STOCK`.
- **Credit.** The part of each amount on the original line. Several partial returns together credit exactly the whole line, without a rest from rounding.
- **Settlement.** The credit first lowers what is owed for the bill (`appliedAmount`). The rest stays a credit with the supplier.
- **Cost.** Stock leaves at the [average cost](inventory-management.md#cost), while the supplier credits the price paid.
- The supplier and the products may be inactive by then.

## Dates and financial years

[Decided](../requirements/open-questions.md#oq-09-financial-year-and-backdating) for bills, returns and stock adjustments:

- No date is in the future. "Today" is that of the business's time zone.
- Only the owner confirms a document dated more than 7 days back (`ownership:backdate`). Anyone who may create drafts can save one.
- The document must fall into an open financial year. The current one, April to March, is created with its first document. Older years are not, because an old date is more often a typing error.

## Numbers

A document gets its number when it is confirmed: `PUR/26-27/00001` for bills, `PRT/` for returns, `ADJ/` for stock adjustments, counted per business and financial year. A failed confirmation leaves no gap.

## Repeated requests

`POST` requests that create or confirm a bill, return or stock adjustment accept an `Idempotency-Key` header of 1 to 200 visible ASCII characters. Send a new random key for every intended action, and the same one when repeating it, for example after a timeout.

- The same request with the same key returns the record of the first one, as the user may see it now. If both arrive at once, the second waits.
- The same key with another request, or from another user, answers `422 IDEMPOTENCY_KEY_REUSED`.
- A failed request leaves its key free.
- Without a key, confirming twice is still safe: the second answers `409 ..._NOT_DRAFT`. Creating twice makes two drafts.

## Lists

`GET /purchase-bills?search=AB&status=CONFIRMED&dateFrom=2026-12-01&page=1&pageSize=50`

| Parameter | Bills | Returns |
| --- | --- | --- |
| `search` | Our number, the supplier's invoice number, the supplier's name | Our number, that of the bill, the credit note number, the supplier's name |
| `status` | `DRAFT`, `CONFIRMED` or `CANCELLED`. All without it | The same |
| `dateFrom`, `dateTo` | Purchase date, both included | Return date |
| Others | `supplierId`, `productId`, `paymentStatus` | `supplierId`, `purchaseId` |
| `sortBy` | `createdAt` (default), `purchaseDate`, `invoiceDate` | `createdAt` (default), `returnDate` |
| `sortOrder` | `desc` (default), `asc` | The same |

Paging works as in [every list](supplier-customer-management.md#lists). Amounts cannot be sorted or filtered by.

## Errors

Besides `VALIDATION_FAILED` and the [errors of every business route](authentication.md#endpoints). `errors` names the field, for example `items.0.quantity`.

| Status and code | Meaning |
| --- | --- |
| `404 PURCHASE_BILL_NOT_FOUND`, `PURCHASE_RETURN_NOT_FOUND` | Not in this business. The same for a record of another business |
| `400 SUPPLIER_NOT_AVAILABLE`, `PRODUCT_NOT_AVAILABLE` | The business has no such active record |
| `400 PURCHASE_BILL_NOT_AVAILABLE`, `PURCHASE_ITEM_NOT_FOUND`, `DUPLICATE_ITEM` | The return names no confirmed bill, a line that is not on it, or one line twice |
| `400 QUANTITY_TOO_PRECISE` | More decimals than the unit allows |
| `400 BATCH_REQUIRED`, `BATCH_NOT_TRACKED`, `BATCH_EXPIRED` | Batch details do not fit the product, or the batch had expired when it was purchased |
| `400 GST_RATE_REQUIRED` | The supplier has no GSTIN and the line no rate |
| `400 DISCOUNT_TOO_HIGH`, `ROUND_OFF_TOO_HIGH`, `AMOUNT_TOO_HIGH` | An amount is out of range |
| `400 DATE_IN_FUTURE`, `RETURN_BEFORE_PURCHASE`, `403 BACKDATING_NOT_ALLOWED` | The date is not allowed |
| `409 FINANCIAL_YEAR_NOT_FOUND`, `FINANCIAL_YEAR_CLOSED`, `BUSINESS_STATE_REQUIRED` | Something in the settings of the business is missing or closed |
| `409 PURCHASE_BILL_NOT_DRAFT`, `PURCHASE_RETURN_NOT_DRAFT` | It is confirmed |
| `409 PURCHASE_BILL_OUTDATED` | Save the draft again and check its total |
| `409 SUPPLIER_INVOICE_EXISTS` | This invoice is already confirmed |
| `409 BATCH_MISMATCH` | The batch is recorded with another expiry date or MRP |
| `409 RETURN_QUANTITY_EXCEEDED`, `INSUFFICIENT_STOCK` | More than can go back, or more than is there |
| `409 CONCURRENT_CHANGE` | Others were changing the same records for too long. Nothing was saved. Try again |

## Audit trail

`purchase.create`, `purchase.update`, `purchase.delete-draft`, `purchase.confirm` and `purchase.amend` for entity type `purchase`, and the first four as `purchase-return.*` for `purchase_return`. Confirming also writes [`stock.post`](inventory-management.md#audit-trail).

An update holds only the fields that changed, where all lines count as one. Records are written [in the transaction of the change](business-management.md#audit-trail). They contain costs. The [audit log API](../audit-log-read-api-scope.md#cost-protection) withholds them from users without `inventory:view-cost`.

## Tenant isolation and locking

Every query runs through `TenantDatabase`, filters by the business of the session, and is covered by Row-Level Security and composite foreign keys. An ID of another business gets the same answer as an unknown one. Locks, retries and time limits are in [Transaction architecture](transaction-architecture.md#isolation-and-locking).

## For the next tasks

- **Payments, balances and statements** exist since Task 9: [Accounting and financial management](../accounting-financial-management.md).
- **Cancellation** of bills and returns needs the rules of OQ-16. The permissions, statuses and reversal columns exist.

## To confirm

| Choice made | Alternative |
| --- | --- |
| The GST rules follow the recommended defaults that the maintainer approved | What the accountant says. Not checked with one yet |
| The round-off is at most 1.00 up or down | Another limit |
| GST entered from a supplier without a GSTIN is saved with a warning | Refusing it |
| A bill's lines take discounts as amounts | Percentages as well ([BR-12](../requirements/business-rules.md#pricing-discounts-and-gst)) |

## Known limitations

- No cancellation, and no payment together with a bill.
- No freight or other charges, reverse charge, composition scheme or import.
- The credit note number of a supplier cannot be added after the return is confirmed.
- Confirming a bill does not change the purchase price of the product.
- Old idempotency keys are not deleted yet.
