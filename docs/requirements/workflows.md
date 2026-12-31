# Business Workflows

End-to-end behaviour. Status labels are defined in [Business requirements](business-requirements.md#status-labels): these workflows are Proposed until approved. Technical guarantees (locking, idempotency) are in [Transaction architecture](../architecture/transaction-architecture.md).

These apply to every workflow and are not repeated:

- The user is signed in, permitted, and works only within their own business ([permission matrix](business-requirements.md#permission-matrix)).
- Every state change is audited.
- Each confirmation is [atomic](business-rules.md#atomicity): on any failure nothing is saved, and a previously saved draft stays unchanged.
- A repeated submission returns the first result and creates nothing new.

## Contents

1. [Supplier registration](#1-supplier-registration)
2. [Product creation](#2-product-creation)
3. [Purchase with full payment](#3-purchase-with-full-payment)
4. [Purchase with partial payment](#4-purchase-with-partial-payment)
5. [Purchase on credit](#5-purchase-on-credit)
6. [Sales with full payment](#6-sales-with-full-payment)
7. [Sales with partial payment](#7-sales-with-partial-payment)
8. [Sales on credit](#8-sales-on-credit)
9. [Customer payment collection](#9-customer-payment-collection)
10. [Supplier payment](#10-supplier-payment)
11. [Purchase return](#11-purchase-return)
12. [Sales return](#12-sales-return)
13. [Stock adjustment](#13-stock-adjustment)
14. [Invoice cancellation](#14-invoice-cancellation)

## 1. Supplier registration

| Aspect | Detail |
| --- | --- |
| Starting condition | Supplier is not yet recorded |
| User action | Enter type, name, contact, state, GSTIN, addresses; save. Optionally, the owner enters an opening balance |
| Validation | Mandatory fields; GSTIN format and uniqueness; warning on duplicate name or phone |
| State changes | Active supplier created; opening balance entry if given |
| Stock impact | None |
| Ledger impact | None, or one opening entry |
| Payment impact | None |
| Final result | Supplier can be selected on purchases and payments |
| Failure scenarios | Missing or invalid field; duplicate GSTIN; second opening balance |

## 2. Product creation

| Aspect | Detail |
| --- | --- |
| Starting condition | Category and unit exist, or are added first |
| User action | Enter name, product code, category, unit, prices, MRP, GST %, HSN, minimum level, batch tracking; save. Opening stock is a separate owner action |
| Validation | Unique product code and barcode; non-negative prices; valid GST rate; selling price within MRP ([BR-14](business-rules.md#pricing-discounts-and-gst)) |
| State changes | Active product with zero stock; opening stock entry records a movement with unit cost |
| Stock impact | None at creation; increase at opening stock |
| Ledger impact | None |
| Payment impact | None |
| Final result | Product is available to purchases and, once in stock, to sales |
| Failure scenarios | Duplicate product code or barcode; missing field; price above MRP; opening stock entered twice, or without batch or expiry for a tracked product |

## Purchase flow

Workflows 3 to 5 share this flow and differ only in the payment entered.

```mermaid
flowchart TD
    A["Select supplier"] --> B["Enter supplier invoice number and date"]
    B --> C["Add products, quantity, price, discount"]
    C --> D["System calculates GST and total"]
    D --> E["Enter payment: full, part or none"]
    E --> F{"Confirm: all validations pass?"}
    F -->|"No"| G["Show errors, keep draft"]
    F -->|"Yes"| H["One transaction: stock in, supplier credit, payment if any, audit"]
    H --> I["Purchase confirmed"]
```

## 3. Purchase with full payment

| Aspect | Detail |
| --- | --- |
| Starting condition | Active supplier and products; goods and supplier invoice received |
| User action | Create purchase, add lines, enter payment equal to the total with method and reference; confirm |
| Validation | Active supplier and products; quantity above zero; unique supplier invoice number; batch and expiry where tracked; payment equals total; server recalculates totals |
| State changes | Purchase confirmed, status Paid; payment and allocation created |
| Stock impact | Increase per line; cost updated |
| Ledger impact | Supplier credit (total) and debit (payment); net balance unchanged |
| Payment impact | Money out, fully allocated to this purchase |
| Final result | Goods in stock, nothing owed for this purchase |
| Failure scenarios | Duplicate supplier invoice; expired or missing batch details; inactive supplier or product; user lacks confirm or payment permission; total changed since review |

## 4. Purchase with partial payment

| Aspect | Detail |
| --- | --- |
| Starting condition | As workflow 3 |
| User action | As workflow 3, entering a payment below the total |
| Validation | As workflow 3; payment above zero and below the total |
| State changes | Purchase confirmed, status Partially paid; payment and allocation created |
| Stock impact | Increase per line |
| Ledger impact | Supplier credit (total), debit (amount paid); payable rises by the difference |
| Payment impact | Money out for the part paid; remainder outstanding |
| Final result | Goods in stock; balance payable, settled later by workflow 10 |
| Failure scenarios | As workflow 3; negative or zero payment entry |

## 5. Purchase on credit

| Aspect | Detail |
| --- | --- |
| Starting condition | As workflow 3; supplier allows credit |
| User action | Create and confirm purchase with no payment |
| Validation | As workflow 3, without payment checks |
| State changes | Purchase confirmed, status Unpaid |
| Stock impact | Increase per line |
| Ledger impact | Supplier credit (total) |
| Payment impact | None now. An existing supplier advance may be allocated, which reduces outstanding without a new ledger entry |
| Final result | Goods in stock; total payable |
| Failure scenarios | As workflow 3 |

## Sales flow

Workflows 6 to 8 share this flow and differ only in the receipt entered.

```mermaid
flowchart TD
    A["Select customer"] --> B["Add products, quantity, price, discount"]
    B --> C["System shows available stock and calculates GST and total"]
    C --> D["Enter receipt: full, part or none"]
    D --> E{"Confirm: all validations pass?"}
    E -->|"No"| F["Show errors, keep draft"]
    E -->|"Yes"| G{"Enough stock when locked?"}
    G -->|"No"| F
    G -->|"Yes"| H["One transaction: number, stock out, customer debit, receipt if any, audit"]
    H --> I["Invoice confirmed, ready to print"]
```

## 6. Sales with full payment

| Aspect | Detail |
| --- | --- |
| Starting condition | Active customer; products in stock |
| User action | Create invoice, add lines, apply price and discount, enter receipts equalling the total (one or more methods); confirm |
| Validation | Active customer and products; quantity above zero and available; batch not expired; price within MRP; discount not exceptional, or authorized by an owner or admin ([OQ-29](open-questions.md#oq-29-exceptional-discounts)); receipts equal total |
| State changes | Invoice numbered and confirmed, status Paid; cost recorded per line; receipts and allocations created |
| Stock impact | Decrease per line and batch |
| Ledger impact | Customer debit (total) and credit (receipts); net balance unchanged |
| Payment impact | Money in per method |
| Final result | Printable invoice; nothing receivable |
| Failure scenarios | Insufficient stock, including another sale confirming first; expired batch; inactive customer or product; receipts not matching total |

## 7. Sales with partial payment

| Aspect | Detail |
| --- | --- |
| Starting condition | As workflow 6 |
| User action | As workflow 6, with receipts below the total |
| Validation | As workflow 6; receipts above zero and below total; credit limit if adopted |
| State changes | Invoice confirmed, status Partially paid |
| Stock impact | Decrease per line |
| Ledger impact | Customer debit (total), credit (amount received); receivable rises by the difference |
| Payment impact | Money in for the part received |
| Final result | Invoice issued; balance receivable |
| Failure scenarios | As workflow 6; partial payment from a walk-in buyer, who has no credit ([OQ-22](open-questions.md#oq-22-walk-in-customers)) |

## 8. Sales on credit

| Aspect | Detail |
| --- | --- |
| Starting condition | As workflow 6; identified customer allowed credit |
| User action | Create and confirm invoice with no receipt |
| Validation | As workflow 6 without receipt checks; customer is not walk-in; credit limit if adopted |
| State changes | Invoice confirmed, status Unpaid |
| Stock impact | Decrease per line |
| Ledger impact | Customer debit (total) |
| Payment impact | None now. An existing customer advance may be allocated, which reduces outstanding without a new ledger entry |
| Final result | Invoice issued; total receivable |
| Failure scenarios | As workflow 6; credit not allowed for this customer |

## 9. Customer payment collection

```mermaid
flowchart TD
    A["Select customer"] --> B["See balance and unpaid invoices"]
    B --> C["Enter amount, date, method, reference"]
    C --> D["Name the invoices, listed oldest first"]
    D --> E{"Valid and not a suspected duplicate?"}
    E -->|"Duplicate suspected"| F["Warn: cancel or confirm deliberately"]
    F -->|"Confirm"| G
    F -->|"Cancel"| H["Nothing saved"]
    E -->|"Invalid"| H
    E -->|"Valid"| G["One transaction: receipt, allocations, customer credit, audit"]
```

| Aspect | Detail |
| --- | --- |
| Starting condition | Customer exists; usually has outstanding invoices |
| User action | Enter the receipt and allocations; save |
| Validation | Amount above zero; active method; allocations within payment and within each invoice's outstanding; same customer; date in an open financial year |
| State changes | Receipt and allocations created; invoice payment statuses updated |
| Stock impact | None |
| Ledger impact | Customer credit (amount) |
| Payment impact | Money in; unallocated part held as advance |
| Final result | Receivable reduced; receipt available to print |
| Failure scenarios | Zero or negative amount; over-allocation; invoice cancelled or settled meanwhile; duplicate submission |

## 10. Supplier payment

| Aspect | Detail |
| --- | --- |
| Starting condition | Supplier exists; usually has unpaid purchases |
| User action | Owner enters amount, date, method, reference and allocations; save |
| Validation | As workflow 9 for supplier and purchases; duplicate warning |
| State changes | Payment and allocations created; purchase payment statuses updated |
| Stock impact | None |
| Ledger impact | Supplier debit (amount) |
| Payment impact | Money out; unallocated part held as supplier advance |
| Final result | Payable reduced |
| Failure scenarios | As workflow 9; insufficient account balance if such a rule is adopted |

## 11. Purchase return

```mermaid
flowchart TD
    A["Select original purchase"] --> B["Choose lines, quantities, reason"]
    B --> C{"Within eligible quantity and in stock?"}
    C -->|"No"| D["Refuse and show the limit"]
    C -->|"Yes"| E["Confirm: stock out, supplier debit, audit"]
    E --> F{"Credit above purchase outstanding?"}
    F -->|"No"| G["Outstanding reduced"]
    F -->|"Yes"| H["Excess held as supplier credit or refunded later"]
```

| Aspect | Detail |
| --- | --- |
| Starting condition | Confirmed purchase with eligible quantity; goods going back |
| User action | Create return from the purchase; select lines, quantities and reason; owner confirms |
| Validation | Quantity above zero, not above purchased less returned; enough stock in that batch; purchase confirmed |
| State changes | Return confirmed and numbered; purchase outstanding updated |
| Stock impact | Decrease |
| Ledger impact | Supplier debit (return value including tax) |
| Payment impact | None at confirmation. A refund is a separate supplier refund entry |
| Final result | Stock and payable reduced, or supplier credit created |
| Failure scenarios | Exceeds eligible quantity; goods already sold; two users returning the same line |

## 12. Sales return

```mermaid
flowchart TD
    A["Select original invoice"] --> B["Choose lines, quantities, reason, condition"]
    B --> C{"Within eligible quantity?"}
    C -->|"No"| D["Refuse and show the limit"]
    C -->|"Yes"| E{"Sellable?"}
    E -->|"Yes"| F["Stock in at original cost"]
    E -->|"No"| G["No stock increase, condition recorded"]
    F --> H["Credit note and customer credit"]
    G --> H
    H --> I["Reduce outstanding; excess is refundable credit"]
```

| Aspect | Detail |
| --- | --- |
| Starting condition | Confirmed invoice with eligible quantity; customer brings goods back, or gives up goods not yet dispatched |
| User action | Create return from the invoice; select lines, quantities, reason and condition; owner confirms |
| Validation | Quantity above zero, not above sold less returned; date possible with the later dispatches; invoice not cancelled; return period if adopted |
| State changes | Return and credit note confirmed; invoice outstanding updated |
| Stock impact | Increase for sellable quantity only |
| Ledger impact | Customer credit (return value including tax) |
| Payment impact | None at confirmation. A refund is a separate customer refund entry |
| Final result | Receivable reduced, or customer credit created |
| Failure scenarios | Exceeds eligible quantity; cancelled invoice; concurrent returns of one line; outside return period |

## 13. Stock adjustment

| Aspect | Detail |
| --- | --- |
| Starting condition | Physical stock differs from system stock, or goods are damaged, expired or lost |
| User action | Owner selects product and batch, enters quantity change (or counted quantity), reason and note; confirms |
| Validation | Non-zero change; reason mandatory; result not negative; unit cost required for an increase with no existing cost |
| State changes | Adjustment document and movement created |
| Stock impact | Increase or decrease |
| Ledger impact | None; party ledgers are not affected |
| Payment impact | None |
| Final result | System stock matches physical stock, with an explanation |
| Failure scenarios | Missing reason; would go negative; stock changed since the count, so the difference must be reviewed; user not permitted |

When a counted quantity is entered, the system shows the current quantity and the difference, and refuses confirmation if stock changed after it was shown.

A wrong adjustment is corrected by a second adjustment.

## 14. Invoice cancellation

For sales invoices entered in error. Purchases are not cancelled, but [corrected](../modules/business-owner-requirements.md#correcting-a-confirmed-bill) (AD-104).

Until cancelling and releasing are one operation ([AG-01](open-questions.md#ag-01-combined-document-and-payment)), an invoice with allocated payments or credits is refused, and the user releases them first.

```mermaid
flowchart TD
    A["Open confirmed invoice"] --> B["Enter cancellation reason"]
    B --> C{"Confirmed returns, closed year or already cancelled?"}
    C -->|"Yes"| D["Refuse"]
    C -->|"No"| E["One transaction: release allocations, reverse stock and ledger, mark cancelled, audit"]
    E --> F{"Money had been received?"}
    F -->|"Yes"| G["Held as customer advance until reused or refunded"]
    F -->|"No"| H["Cancelled"]
```

| Aspect | Detail |
| --- | --- |
| Starting condition | Confirmed invoice |
| User action | Owner or admin cancels with a reason |
| Validation | Permission; reason given; not already cancelled; no return, and for a sale no active dispatch; financial year open |
| State changes | Invoice marked cancelled; reversal records linked; allocations released |
| Stock impact | Sold quantities restored to their batches. For a purchase, received quantities are removed, and refused if no longer in stock |
| Ledger impact | Opposite entry to the original |
| Payment impact | Receipts are not deleted. They become an advance; a refund or payment reversal is a separate action |
| Final result | No net stock or ledger effect; original and reversal both visible |
| Failure scenarios | Return exists; payment or credit still allocated; purchase goods already sold; closed year; second cancellation |

Cancelling a draft is simply deleting it; it has no number or effects. A confirmed sale is cancelled only while its financial year is open; whether it was already reported for GST is not tracked ([OQ-16](open-questions.md#oq-16-cancellation-rules)).
