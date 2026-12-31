# Business Rules and Validations

The central list of rules. All are enforced by the backend. Rules marked **R** are Required; **P** are Proposed, with the related open question where one applies; **D** are Decided in the linked question or decision. Status labels are defined in [Business requirements](business-requirements.md#status-labels).

## Identity and uniqueness

Uniqueness is always within one business.

| ID | Rule | Status |
| --- | --- | --- |
| BR-01 | Product codes, unit symbols, and the names of categories, brands and units are unique, ignoring case and surrounding spaces. Barcode is unique when present. Values of inactive records are not reused | R (product code), D ([AD-26](../ARCHITECTURE_DECISIONS.md)), P |
| BR-02 | A supplier GSTIN is unique among suppliers, and a customer GSTIN among customers | P |
| BR-03 | Our sales invoice, return and receipt numbers are unique within their series and never reused ([OQ-08](open-questions.md#oq-08-document-numbering)) | D |
| BR-04 | The same supplier invoice number cannot be confirmed twice for one supplier in one financial year, ignoring case and surrounding spaces. A confirmed purchase is never cancelled, so its number stays taken unless it is corrected (AD-104) | D |

## Quantities and stock

| ID | Rule | Status |
| --- | --- | --- |
| BR-05 | Transaction quantities are above zero, with no more decimals than the unit allows. A confirmed document has at least one line | P |
| BR-06 | Stock cannot go negative, including under concurrent sales ([OQ-12](open-questions.md#oq-12-negative-stock)) | R (no overselling), D |
| BR-07 | Every stock change has a movement record naming its source and user. No direct edit of stock balances | R |
| BR-08 | Availability is checked at confirmation, not only at entry. Drafts do not reserve stock | D (check at confirmation of sales, [OQ-03](open-questions.md#oq-03-staff-permissions)), P |
| BR-09 | Batch-tracked products need a batch number, and an expiry date where applicable, on stock in. Expired batches cannot be sold ([OQ-11](open-questions.md#oq-11-batch-and-expiry-tracking)) | P |

## Pricing, discounts and GST

| ID | Rule | Status |
| --- | --- | --- |
| BR-10 | Money uses exact decimal arithmetic. Scales are in [ADR-004](../decisions/ADR-004-financial-data-precision.md) | R |
| BR-11 | The server calculates every total; a total sent by the browser is never trusted | P |
| BR-12 | A discount is a percentage (0 to 100) or an amount, not above the value it reduces | P |
| BR-13 | An invoice-level discount is apportioned across lines by value before tax, with any remainder distributed so the parts add up exactly | P |
| BR-14 | The tax-inclusive selling price per unit may not exceed MRP when one is recorded. With batch-specific MRP, the batch value applies | D ([AD-43](../ARCHITECTURE_DECISIONS.md)) |
| BR-15 | GST is calculated per line at the rate held on the line. Same state as the business: CGST and SGST, half the rate each. Different state: IGST. The accountant confirms place-of-supply exceptions ([OQ-05](open-questions.md#oq-05-gst-registration-and-tax-treatment)) | D |
| BR-16 | Each tax component is rounded half-up to 2 decimals per line. Any invoice round-off to whole rupees is shown separately ([OQ-07](open-questions.md#oq-07-rounding)) | D |

### Calculation order

Tax-exclusive prices ([OQ-06](open-questions.md#oq-06-gst-inclusive-or-exclusive-pricing)):

```text
line gross     = quantity x unit price
taxable value  = line gross - line discount - share of invoice discount
CGST, SGST     = round(taxable value x rate / 2 / 100)   each, or
IGST           = round(taxable value x rate / 100)
line total     = taxable value + tax
invoice total  = sum of line totals + round-off
```

Tax-inclusive prices start from the amount after discounts:

```text
CGST, SGST     = round(amount x (rate / 2) / (100 + rate))   each, or
IGST           = round(amount x rate / (100 + rate))
taxable value  = amount - tax
```

Illustration (the rate is an example only): 10 units at 125.00, 10% discount, 5% GST within the state.

| Step | Amount |
| --- | --- |
| Gross | 1,250.00 |
| Discount | 125.00 |
| Taxable value | 1,125.00 |
| CGST 2.5% (28.125 rounded) | 28.13 |
| SGST 2.5% | 28.13 |
| Total | 1,181.26 |
| With rupee round-off (−0.26) | 1,181.00 |

## Payments and balances

Decided in AD-55 to AD-67 and implemented in [Accounting and financial management](../accounting-financial-management.md).

| ID | Rule | Status |
| --- | --- | --- |
| BR-17 | A payment amount is above zero. Total allocations do not exceed the payment, and no allocation exceeds the invoice's outstanding. Payment and invoice belong to the same party | D |
| BR-18 | One user submission creates at most one payment, however often it is sent | D |
| BR-19 | A payment matching another on party, amount, date, method and reference raises a warning that must be deliberately overridden; the override is audited. A repeated non-empty UPI or bank reference also warns, whatever the party or type of the payment | D |
| BR-20 | A refund does not exceed the party's available credit or advance. The credit of a return is not refunded while anything is owed for its own invoice or bill (AD-65). A refund is reversed only if its money came back or was never paid out (AD-66). It stays when a payment behind it is reversed, and that part is owed again (AD-67) | D |
| BR-21 | Invoice outstanding = total − allocated payments − applied return credits, never below zero | D |
| BR-22 | Party balance is derived from ledger entries. Customer: debit − credit. Supplier: credit − debit. See [perspective](module-requirements.md#accounting-perspective) | D |

## Returns, cancellation and history

| ID | Rule | Status |
| --- | --- | --- |
| BR-23 | Total returned quantity of an original line never exceeds its purchased or sold quantity | R |
| BR-24 | A return refers to an original confirmed document and uses its price, discount and tax ([OQ-17](open-questions.md#oq-17-return-conditions)) | D |
| BR-25 | Confirmed documents are not edited ([OQ-15](open-questions.md#oq-15-editing-after-confirmation)). For 30 days, a purchase bill can be corrected. It keeps its number and dates, and every version stays in its history (AD-91, AD-104) | D |
| BR-26 | Confirmed financial transactions, expenses and account transfers included, are never physically deleted; corrections are linked reversals with reason, user and time | R |
| BR-27 | A document is cancelled at most once, and not while it has a confirmed return or when reversal would make stock negative. A sale is not cancelled while it has any return, an active dispatch, or an allocated payment or credit ([OQ-16](open-questions.md#oq-16-cancellation-rules)) | D (sales), P |
| BR-28 | No posting is dated in a closed financial year, or in the future ([OQ-09](open-questions.md#oq-09-financial-year-and-backdating)) | D |
| BR-29 | Audit records, stock movements and ledger entries are append-only | P |
| BR-30 | Master data referenced by any transaction is deactivated, not deleted | P |
| BR-31 | Every confirmation of a sale records the signed-in user | D ([OQ-03](open-questions.md#oq-03-staff-permissions)) |
| BR-32 | A discount above 5 percent of a whole invoice against list prices needs an owner or admin ([OQ-29](open-questions.md#oq-29-exceptional-discounts)) | D ([OQ-03](open-questions.md#oq-03-staff-permissions)) |
| BR-33 | Goods returned before they were dispatched are not dispatched any more, and a dispatch is not cancelled once any of its goods were returned ([OQ-30](open-questions.md#oq-30-dispatch-of-returned-goods)) | D |

## Atomicity

Each operation below is one database transaction: all of it is saved, or none (Required for critical operations).

| Operation | Saved together |
| --- | --- |
| Confirm purchase | Document, batches, movements, stock balances, supplier ledger, audit |
| Confirm sale | Document, number, movements, stock balances, cost snapshot, customer ledger, audit |
| Confirm with payment | All of the above plus payment and allocation |
| Record payment or refund | Payment, allocations, invoice status, ledger, account movement if in scope, audit |
| Confirm return | Return, movements, balances, ledger, outstanding, audit |
| Cancel or reverse | Reversal records, released allocations, stock, ledger, status, audit |
| Adjust stock or enter opening values | Document, movement or ledger entry, balance, audit |

The idempotency record commits in the same transaction. Locking, retries and reconciliation checks are defined in [Transaction architecture](../architecture/transaction-architecture.md). A purchase or sale must never leave inventory and financial records inconsistent (Required).

## Data consistency checks

The following must always hold; see [Reconciliation](../architecture/transaction-architecture.md#reconciliation).

- Stock balance equals the sum of movements.
- Every confirmed document has its stock movements and ledger entries.
- Party balance equals the sum of its ledger entries.
- Allocations never exceed their payment or invoice.
