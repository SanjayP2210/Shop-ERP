# Module Requirements

What each module must do. Step-by-step behaviour is in [Workflows](workflows.md); shared validations are in [Business rules](business-rules.md). Status labels are defined in [Business requirements](business-requirements.md#status-labels). Permissions are in the [permission matrix](business-requirements.md#permission-matrix).

## How modules interact

```mermaid
flowchart LR
    SUP["Suppliers"] --> PUR["Purchases and returns"]
    CAT["Products"] --> PUR
    CAT --> SAL["Sales and returns"]
    CUS["Customers"] --> SAL
    PUR -->|"stock in or out"| INV["Inventory"]
    SAL -->|"stock out or in"| INV
    PUR -->|"payable"| LED["Ledgers"]
    SAL -->|"receivable"| LED
    PAY["Payments"] -->|"settles"| LED
    INV --> REP["Reports and dashboard"]
    LED --> REP
    SAL --> REP
    PUR --> REP
```

Common to all transaction documents:

| Status | Meaning |
| --- | --- |
| Draft | Editable; no effect on stock or ledgers |
| Confirmed | Effects posted; no longer editable |
| Cancelled | Effects reversed by new records; the document remains visible |

Confirmed documents keep the party, product, price and tax values as they were at confirmation, so later master data changes do not alter history.

## Supplier management

**Purpose:** identify who goods come from, what was bought and what is owed. Manufacturers that supply directly are recorded as suppliers.

| Field | Requirement |
| --- | --- |
| Type | Company or individual (Required) |
| Code | Unique within the business; assigned if left out |
| Name | Mandatory |
| Contact | Contact person, phone, email |
| GSTIN | Optional; format validated when entered |
| State | Mandatory; determines GST type |
| Billing and shipping addresses | Shipping may default to billing |
| City, PIN code, country | Optional; of the billing address |
| Notes | Optional |
| Status | Active or inactive |
| Opening balance | Entered once, through the ledger |

Also shown: purchase history, outstanding payable and [supplier ledger](#customer-and-supplier-ledgers).

Rules:

- A duplicate GSTIN within the business is rejected. A duplicate name or phone raises a warning.
- An inactive supplier cannot be selected on a new purchase. Payments and returns for existing documents remain allowed.
- A supplier with any transaction cannot be deleted, only deactivated.
- Editing supplier details does not change confirmed documents.

Workflow: [Supplier registration](workflows.md#1-supplier-registration).

## Product management

**Purpose:** give every item one identity for price, tax and stock.

| Field | Requirement |
| --- | --- |
| Name | Mandatory |
| Product code | Mandatory, unique in the business. There is no separate SKU ([AD-25](../ARCHITECTURE_DECISIONS.md)) |
| Barcode | Optional, unique when present |
| Category | Mandatory; categories are maintained by the business |
| Brand / manufacturer | Optional |
| Unit of measurement | Mandatory ([OQ-10](open-questions.md#oq-10-units-of-measurement)) |
| Purchase price | Default for new purchase lines |
| Selling price | Default for new sales lines |
| MRP | Optional where the product has none |
| GST percentage | Mandatory; zero is allowed |
| HSN code | Mandatory if the business is GST registered. Optional for now: requiring it is [still open](open-questions.md#oq-05-gst-registration-and-tax-treatment) |
| Minimum stock level | Optional; drives low stock alerts |
| Track batch and expiry | Yes or no ([OQ-11](open-questions.md#oq-11-batch-and-expiry-tracking)) |
| Status | Active or inactive |

Search by name, product code or barcode. Filter by category, brand, status and stock level (in stock, low, out).

Pricing and stock behaviour:

- Product prices are defaults. The price on a transaction line may be changed, and changing it does not update the product.
- After a purchase, the product's default purchase price may be updated to the latest price (Proposed, with a visible notice). The selling price never changes automatically.
- Stock quantity is not a product field that can be typed. It comes only from [inventory](#inventory-management) movements.
- The unit and batch tracking setting cannot change once the product has stock movements.
- An inactive product cannot be added to new purchases or sales. Returns against earlier documents remain allowed.

Workflow: [Product creation](workflows.md#2-product-creation). What is implemented: [Product management](../architecture/product-management.md).

## Purchase management

**Purpose:** record goods received, their cost and the amount owed.

A purchase holds: supplier, supplier invoice number and date, entry date, lines (product, quantity, price, discount, GST rate, batch and expiry where tracked), invoice discount, GST, round-off, total, notes and payment status.

Effect timing:

| Event | Stock | Supplier ledger | Money |
| --- | --- | --- | --- |
| Save draft | None | None | None |
| Confirm | Stock in | Credit: invoice total | None |
| Record payment | None | Debit: amount paid | Money out |
| Cancel | Reversed | Reversed | Payment retained as advance unless also reversed |

Payment with a purchase:

| Scenario | At confirmation | Payment status |
| --- | --- | --- |
| Cash (paid in full immediately, by any method) | Payment equal to total | Paid |
| Partial | Payment less than total | Partially paid |
| Credit | No payment | Unpaid |

"Cash purchase" means immediate settlement; the method may be cash, UPI or another method. When a payment is entered with the purchase, both are saved together or neither ([AG-01](open-questions.md#ag-01-combined-document-and-payment)). Later payments follow [Supplier payment](workflows.md#10-supplier-payment).

A confirmed purchase is not cancelled, but [corrected](../modules/business-owner-requirements.md#correcting-a-confirmed-bill) (AD-104). The rest of this paragraph was the proposal before that: cancellation is only for a purchase entered in error. It is refused when the goods have been sold or otherwise consumed, or when a return exists. Goods physically sent back are recorded as a [purchase return](#purchase-returns).

Workflows: [full](workflows.md#3-purchase-with-full-payment), [partial](workflows.md#4-purchase-with-partial-payment), [credit](workflows.md#5-purchase-on-credit).

## Inventory management

**Purpose:** know what is available and explain every change.

Current stock is the sum of stock movements per product (and batch). A stored balance is kept for speed, updated in the same transaction and never typed by a user (Required).

| Movement type | Direction | Source |
| --- | --- | --- |
| Opening stock | In | Opening stock entry |
| Purchase | In | Confirmed purchase |
| Sale | Out | Confirmed sale |
| Purchase return | Out | Confirmed purchase return |
| Sales return | In | Confirmed sales return, sellable quantity only |
| Adjustment | In or out | Stock adjustment with a reason |
| Cancellation reversal | Opposite of original | Cancelled document |

Every movement records product, batch, signed quantity, unit cost, type, source document and line, business date, user and time. Movements are never edited or deleted.

| Requirement | Behaviour |
| --- | --- |
| Opening stock | Quantity and unit cost per product (and batch), before normal trading; corrected afterwards only by adjustment |
| Stock adjustment | Signed quantity, mandatory reason (count difference, damaged, expired, lost, other) and note |
| Minimum stock alert | Product is "low" when available stock is at or below its minimum level |
| Low stock report | Low and out-of-stock active products, with the last supplier |
| Movement history | Filterable by product, batch, type and date, with links to source documents |
| Product-wise stock | Current quantity, batches and expiry dates |
| Stock valuation | Quantity × cost ([OQ-13](open-questions.md#oq-13-inventory-valuation)) |
| Expiry | List stock expired or expiring within a configurable period, which is fixed at 90 days for now (AD-80); block sale of expired batches |

Negative stock is not allowed (Decided, [OQ-12](open-questions.md#oq-12-negative-stock)).

Workflow: [Stock adjustment](workflows.md#13-stock-adjustment).

## Customer management

**Purpose:** identify buyers, their tax details and what they owe.

| Field | Requirement |
| --- | --- |
| Type | Individual, business, hospital, clinic or doctor (Required) |
| Code | Unique within the business; assigned if left out |
| Name | Mandatory |
| Contact | Contact person, phone, email |
| GSTIN | Optional; format validated when entered |
| State | Mandatory; determines GST type |
| Billing and shipping addresses | Multiple shipping addresses are useful for hospitals; one default |
| City, PIN code, country | Optional; of the billing address |
| Notes | Optional |
| Status | Active or inactive |
| Opening balance | Entered once, through the ledger |

Also shown: sales history, outstanding receivable and customer ledger.

Rules match suppliers: duplicate GSTIN is rejected (branches sharing one GSTIN use extra addresses), duplicate phone or name warns, inactive customers cannot receive new invoices, and customers with transactions are never deleted. Every sale names a customer; an ordinary record named Walk-in may be used (Decided, [OQ-22](open-questions.md#oq-22-walk-in-customers)). Credit limits are Pending ([OQ-19](open-questions.md#oq-19-credit-terms-and-limits)).

Store only the customer data the business needs. Patient or medical information is not collected.

## Sales management

**Purpose:** invoice customers, release stock and record what is receivable.

An invoice holds: customer, invoice number and date, addresses, lines (product, batch where tracked, quantity, price, discount, GST rate, cost snapshot), invoice discount, GST, round-off, total, notes and payment status.

Effect timing:

| Event | Stock | Customer ledger | Money |
| --- | --- | --- | --- |
| Save draft | None; stock is not reserved | None | None |
| Confirm | Stock out | Debit: invoice total | None |
| Record receipt | None | Credit: amount received | Money in |
| Cancel | Restored | Reversed | Receipt retained as advance unless refunded |

Stock leaves at invoice confirmation. What was handed over or sent is recorded by separate dispatches, which move no stock (Decided, [OQ-02](open-questions.md#oq-02-dispatch)). Goods returned before they were dispatched can no longer be (Decided, [OQ-30](open-questions.md#oq-30-dispatch-of-returned-goods)).

Who may do what (Decided, [OQ-03](open-questions.md#oq-03-staff-permissions)):

- Staff create and edit drafts, and confirm them without approval by an admin.
- Confirmation checks stock, and saves the stock movements, balances and customer ledger entry in the same transaction as the invoice, or saves nothing.
- Every confirmation records the signed-in user, taken from the session and never from the request.
- Nobody edits or deletes a confirmed sale. Only an owner or admin cancels it.
- An exceptional discount needs an owner or admin. Exceptional is more than 5 percent below the list prices of the whole invoice (Decided, [OQ-29](open-questions.md#oq-29-exceptional-discounts)).

| Scenario | At confirmation | Payment status |
| --- | --- | --- |
| Cash sale | Receipt equal to total | Paid |
| Partial | Receipt less than total | Partially paid |
| Credit | No receipt | Unpaid |

One invoice may be settled by several receipts, and by several methods at once (for example part cash and part UPI).

Insufficient stock:

- Available stock is shown while entering lines, for information.
- The binding check happens at confirmation. If any line is short, the whole invoice is refused, the draft is kept and each short line shows the available quantity.
- Nothing is partially invoiced automatically.

Cancelled invoices:

- Keep their number, which is never reused, and remain visible marked as cancelled.
- Are excluded from sales totals and profit.
- Cannot be edited, returned against, paid or cancelled again.
- Are replaced, if needed, by a new invoice.

Workflows: [full](workflows.md#6-sales-with-full-payment), [partial](workflows.md#7-sales-with-partial-payment), [credit](workflows.md#8-sales-on-credit), [cancellation](workflows.md#14-invoice-cancellation).

## Payment management

**Purpose:** record money in and out and show which invoices it settles.

**Payments happen outside Shop ERP** (Required; confirmed by the business owner on 2026-12-26). Shop ERP records financial transactions and does not process payments. A user records each payment by hand after it has happened. The method says how the money was received or paid, and the account, if accounts are in scope, says where. Payment gateways and automatic bank or UPI connections are [out of scope](business-requirements.md#out-of-scope).

| Kind | Money | Ledger |
| --- | --- | --- |
| Customer receipt | In | Credit customer |
| Supplier payment | Out | Debit supplier |
| Customer refund | Out | Debit customer |
| Supplier refund | In | Credit supplier |

Methods: cash, UPI, bank transfer, cheque and other methods configured by the business (Required). A method with history is deactivated, not renamed or deleted.

A payment holds: party, date, amount, method, reference (UPI or bank transaction ID, cheque number and date), receiving or paying account if accounts are in scope, notes and allocations.

Allocation:

- A payment may settle several invoices, and an invoice may be settled by several payments.
- Allocation targets of the same party are confirmed invoices and bills, opening balances, and refunds that are owed again because the payment they paid back was reversed ([AD-67](../accounting-financial-management.md#ad-67-reversing-a-payment-that-was-refunded-in-part)).
- Unpaid documents are listed oldest first, and the user names those that a payment settles ([OQ-20](open-questions.md#oq-20-payment-allocation-and-advances)).
- Any unallocated amount is an **advance**, available for later allocation or refund.

Outstanding and status:

- Invoice outstanding = total − allocated payments − applied return credits.
- Payment status is derived, never typed: Unpaid, Partially paid or Paid.
- Party balance comes from the ledger.

Corrections: a wrong payment is reversed with a reason, which releases its allocations and posts an opposite ledger entry, then re-entered. Changing only the allocation is a separate audited action with no ledger effect.

Duplicate prevention: see [BR-18 and BR-19](business-rules.md#payments-and-balances).

Payment history is available per party and per invoice, including reversed entries.

A cheque counts when it is received, and is not recorded before its own date ([OQ-21](open-questions.md#oq-21-cheque-handling)).

Implemented in [Accounting and financial management](../accounting-financial-management.md).

Workflows: [customer collection](workflows.md#9-customer-payment-collection), [supplier payment](workflows.md#10-supplier-payment).

## Cash, bank and expenses

Decided in Task 10. The rules are in [Cash, bank and expense management](../modules/cash-bank-expense-management.md).

## Customer and supplier ledgers

**Purpose:** an explainable, running balance for each party. Customer and supplier ledgers are separate (Required).

### Accounting perspective

Entries are recorded from the **business's own books**, not the party's statement.

| | Customer (receivable, an asset) | Supplier (payable, a liability) |
| --- | --- | --- |
| **Debit** | Increases what the customer owes: sale, refund paid, debit opening balance | Decreases what we owe: payment, purchase return, debit opening balance (advance) |
| **Credit** | Decreases what the customer owes: receipt, sales return, credit opening balance (advance) | Increases what we owe: purchase, refund received, credit opening balance |
| **Running balance** | Total debit − total credit | Total credit − total debit |
| **Positive balance** | Customer owes the business | Business owes the supplier |
| **Negative balance** | Advance or credit held for the customer | Advance or credit held with the supplier |

Cancellations and reversals post the opposite entry to the original.

### Requirements

- One opening balance per party, posted by the owner with date and direction.
- Each entry has a date, type, source document, debit or credit and narration.
- The statement shows the opening balance for the chosen period, each transaction, running balance and closing balance, ordered by business date then posting order.
- Entries are created only by confirmed documents, payments and opening balances, never typed freely or edited (Required).
- Outstanding amount is the positive balance. Advances are shown separately and are not netted across parties.

Example customer ledger:

| Entry | Debit | Credit | Balance |
| --- | --- | --- | --- |
| Opening balance | 500.00 | | 500.00 |
| Sales invoice | 1,000.00 | | 1,500.00 |
| Receipt | | 700.00 | 800.00 |
| Sales return | | 200.00 | 600.00 |

A party who is both customer and supplier has two independent ledgers ([OQ-23](open-questions.md#oq-23-one-party-as-both-supplier-and-customer)).

## Purchase returns

**Purpose:** record goods sent back to a supplier and reduce what is owed.

- Made against one confirmed purchase ([OQ-17](open-questions.md#oq-17-return-conditions)).
- The user selects lines and quantities and gives a reason.
- Return value uses the original line's price, discount and tax, proportionately.
- Eligible quantity = purchased − already returned on confirmed returns. It cannot be exceeded (Required).
- The goods must also be in stock, from the same batch where tracked.
- Confirmation removes stock and debits the supplier ledger.
- The credit first reduces the original purchase's outstanding. Any excess is supplier credit, to be used on another purchase or received as a refund ([OQ-18](open-questions.md#oq-18-refunds-and-credit-notes)).
- The supplier's credit note number is recorded when received.

Workflow: [Purchase return](workflows.md#11-purchase-return).

## Sales returns

**Purpose:** record goods taken back from a customer and reduce what is receivable.

- Made against one confirmed invoice ([OQ-17](open-questions.md#oq-17-return-conditions)).
- The user selects lines and quantities, gives a reason and marks each as **sellable**, **damaged** or **expired**.
- Return value uses the original line's price, discount and tax, proportionately.
- Eligible quantity = sold − already returned on confirmed returns. It cannot be exceeded (Required).
- Only sellable quantity returns to stock, into the original batch at the original cost. Non-sellable quantity is recorded on the return but does not increase stock ([OQ-14](open-questions.md#oq-14-damaged-expired-and-non-sellable-goods)).
- Confirmation credits the customer ledger and produces a numbered credit note.
- The credit first reduces that invoice's outstanding. Any excess is customer credit, to be used on another invoice or refunded ([OQ-18](open-questions.md#oq-18-refunds-and-credit-notes)).

Workflow: [Sales return](workflows.md#12-sales-return).

## Reports and dashboard

**Purpose:** act on recorded data. Reports are read-only and use confirmed records only; cancelled documents are excluded from totals. Cost and profit follow the [permissions](business-requirements.md#permission-matrix).

| Report | Shows | Filters |
| --- | --- | --- |
| Sales summary | Invoice count, taxable value, GST, total, returns, net | Date, customer, payment status |
| Daily sales | Per day: sales, returns, receipts by method | Date range, customer |
| Monthly sales | The same by month | Date range, customer |
| Product-wise sales | Quantity, value, returns per product | Date, product, category, customer |
| Purchase summary | Count, taxable value, GST, total, returns | Date, supplier, payment status |
| Purchase report | Purchase and line detail | Date, supplier, product, category, payment status |
| Stock report | Quantity, batch, expiry, value | Product, category, supplier |
| Low stock report | Products at or below minimum | Category, supplier |
| Customer outstanding | Balance, unpaid invoices, age in days | Customer, as-of date, payment status |
| Supplier outstanding | Balance, unpaid purchases, age in days | Supplier, as-of date, payment status |
| Payment report | Receipts, payments, refunds by method | Date, customer, supplier, method |
| Profit report | Revenue, cost of goods sold, gross profit | Date, product, category, customer |

For the stock report, the supplier filter means products previously purchased from that supplier. All reports can be printed; CSV export is Proposed.

### Profit definitions

| Term | Definition |
| --- | --- |
| Sales revenue | Taxable value of confirmed sales less taxable value of sales returns. Excludes GST. It is not money received and not profit |
| Cost of goods sold | Cost recorded on each sold line, less cost of sellable returns |
| Gross profit | Sales revenue − cost of goods sold |
| Net profit | Gross profit − stock write-offs − operating expenses, plus other income |

The first release reports **gross profit**. Expenses are recorded since Task 10 ([OQ-01](open-questions.md#oq-01-expenses-cash-and-bank-accounts)), so net profit is possible, but no report shows it yet. Transfers and account adjustments are never part of it. Stock write-offs from adjustments are shown separately.

### Dashboard

Today's sales and receipts, this month's sales, total receivable and payable, low stock and expiring counts, and recent invoices. Each figure links to its report. Staff do not see cost, payable or profit figures.
