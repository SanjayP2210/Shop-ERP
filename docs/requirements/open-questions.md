# Open Questions

Decisions not yet made. **Every item is Pending business confirmation unless marked Decided.** A recommended default is advice, not a decision.

When an item is decided, record it here with the date and approver, update the affected requirement, and follow [Recording changes](../ARCHITECTURE_DECISIONS.md#recording-changes) for technical decisions.

"Needed by" is the [roadmap](../PROJECT_STATUS.md#roadmap) phase that cannot start without the answer.

## Summary

| ID | Question | Needed by |
| --- | --- | --- |
| OQ-01 | Expenses, cash and bank accounts | Decided |
| OQ-02 | Dispatch | Decided |
| OQ-03 | Staff permissions | Decided |
| OQ-04 | Transaction approval | Decided |
| OQ-05 | GST registration and tax treatment | Decided, to check with the accountant |
| OQ-06 | GST-inclusive or exclusive pricing | Decided |
| OQ-07 | Rounding | Decided |
| OQ-08 | Document numbering | Decided |
| OQ-09 | Financial year and backdating | Decided |
| OQ-10 | Units of measurement | Decided |
| OQ-11 | Batch and expiry tracking | Decided |
| OQ-12 | Negative stock | Decided |
| OQ-13 | Inventory valuation | Decided |
| OQ-14 | Damaged, expired and non-sellable goods | Decided for sales returns |
| OQ-15 | Editing after confirmation | Decided |
| OQ-16 | Cancellation rules | Decided for sales |
| OQ-17 | Return conditions | Decided |
| OQ-18 | Refunds and credit notes | Decided |
| OQ-19 | Credit terms and limits | Phase 4 |
| OQ-20 | Payment allocation and advances | Decided |
| OQ-21 | Cheque handling | Decided |
| OQ-22 | Walk-in customers | Decided |
| OQ-23 | One party as both supplier and customer | Phase 2 |
| OQ-24 | Orders, quotations and challans | Phase 3 |
| OQ-25 | Printing, hardware, language and offline use | Phase 1 |
| OQ-26 | Existing data and opening balances | Opening balances decided, import Phase 2 |
| OQ-27 | Regulatory requirements | Phase 2 |
| OQ-28 | Service targets | Phase 7 |
| OQ-29 | Exceptional discounts | Decided |
| OQ-30 | Dispatch of returned goods | Decided |

## Business questions

### OQ-01 Expenses, cash and bank accounts

- **Decided:** every payment and expense records its method and its [cash or bank account](../modules/cash-bank-expense-management.md) (AD-68 to AD-76). Approved by the business/project owner on 2026-12-26 (Task 10). Net profit is a report of Phase 6.
- **Why it matters:** net profit needs expenses, and knowing where money is held needs accounts. The architecture has modules for both; the Task 0.3 brief describes neither.
- **Recommended default:** record the method on every payment; defer expenses, account balances and net profit to Phase 5.

### OQ-02 Dispatch

- **Decided for sales:** stock leaves at confirmation, and dispatch is a [separate document](../modules/sales-dispatch-management.md#dispatches) (AD-45). Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** it decides when stock leaves and whether a delivery record exists. The roadmap names dispatch, but no process is defined.
- **Recommended default:** stock leaves at invoice confirmation; no separate dispatch record until the process is described.

### OQ-03 Staff permissions

- **Why it matters:** controls fraud and error risk, and who sees cost and profit.
- **Decided:** three roles, owner, admin and staff, with the [permission matrix](business-requirements.md#permission-matrix). Approved by the project maintainer on 2026-12-24 (Task 3), without waiting for the business owner.
- **Decided:** staff edit draft sales and confirm sales without approval by an admin. They cannot change or cancel a confirmed sale, or authorize an [exceptional discount](#oq-29-exceptional-discounts). Approved by the project maintainer on 2026-12-24 (Task 3). The rules for the sales module are in [Sales management](module-requirements.md#sales-management).
- **Decided:** no `FACILITY_MANAGER` role. If a workflow needs one, its responsibilities and permissions are defined first. Approved by the project maintainer on 2026-12-25 (Task 4).
- **Still open, needed with the settings module:** which settings are ownership-level.

### OQ-04 Transaction approval

- **Why it matters:** a second-person approval adds control but slows billing.
- **Recommended default:** no separate approval step. Confirmation by a permitted user is the approval. Already decided for sales ([OQ-03](#oq-03-staff-permissions)).
- **Decided:** no approval step for purchases, returns or adjustments. Approved by the project maintainer on 2026-12-25 (Task 7).

### OQ-05 GST registration and tax treatment

- **Why it matters:** registration type decides invoice content, whether tax is charged, and whether purchase tax is recoverable or part of cost.
- **Recommended default:** regular registration, CGST and SGST or IGST by state, purchase tax excluded from stock cost. Confirm with the accountant.
- **Decided:** as recommended. Approved by the project maintainer on 2026-12-25 (Task 7). Not yet confirmed with an accountant.
- **Still open:** whether the HSN code of a product is required. Until then, the HSN code of a product is optional, whatever the business's registration ([products](../architecture/product-management.md#prices-and-tax)).

### OQ-06 GST-inclusive or exclusive pricing

- **Decided for sales:** selling prices include GST by default, per business setting (AD-39). Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** the same price gives different totals, and MRP already includes tax.
- **Recommended default:** tax-exclusive entry for purchases; a business setting for sales, initially inclusive for retail-style selling, with the choice shown on each invoice.
- **Decided:** purchase prices are entered without tax. Approved by the project maintainer on 2026-12-25 (Task 7).
- **Still open, needed with sales:** [product prices](../architecture/product-management.md#prices-and-tax) are stored as entered, no tax is calculated, and MRP is compared with the selling price as entered.

### OQ-07 Rounding

- **Decided for sales:** invoice totals are rounded to the whole rupee with a visible round-off (AD-40). Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** differences of paise cause mismatches with supplier invoices and tax returns.
- **Recommended default:** half-up per line to 2 decimals; sales totals rounded to the whole rupee with a visible round-off line; purchases allow a small round-off to match the supplier's invoice.
- **Decided:** half-up per line to 2 decimals, and a small round-off on purchases, [at most 1.00](../architecture/purchase-management.md#to-confirm). Approved by the project maintainer on 2026-12-25 (Task 7).
- **Still open:** round-off of sales totals.

### OQ-08 Document numbering

- **Why it matters:** invoice numbers have legal requirements and cannot be changed after issue.
- **Recommended default:** separate series per document type, prefix, financial year and sequence (for example `INV/26-27/00001`), within 16 characters, assigned at confirmation, restarting each year.
- **Decided:** as recommended. Approved by the project maintainer on 2026-12-25 (Task 7).

### OQ-09 Financial year and backdating

- **Why it matters:** affects numbering, reports and whether past periods can change.
- **Recommended default:** April to March; backdating allowed within the open year, by the owner only beyond a few days; no future dates. Stock cost follows posting order, not business date.
- **Decided:** as recommended, where "a few days" is 7. Approved by the project maintainer on 2026-12-25 (Task 7).

### OQ-10 Units of measurement

- **Why it matters:** surgical goods are often bought by box and sold by piece.
- **Recommended default:** one stock unit per product in the first release. If box-to-piece selling is common, add a single conversion before Phase 2 design, as it is costly to retrofit.
- **Decided:** one unit per product. Approved by the project maintainer on 2026-12-24 (Task 1).

### OQ-11 Batch and expiry tracking

- **Decided for sales:** the user picks the batch; there is no selling order (AD-44). Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** sterile and consumable items expire, and recalls need traceability. Adding batches later means rebuilding stock history.
- **Recommended default:** include from the start, switched on per product; suggest earliest expiry first and let the user change it; block expired stock.
- **Decided:** batches and expiry dates, switched on per product. Approved by the project maintainer on 2026-12-25 (Task 7).
- **Still open, needed with sales:** the order in which batches are sold.

### OQ-12 Negative stock

- **Why it matters:** allowing it lets billing continue when entry lags, but makes stock and cost unreliable.
- **Recommended default:** never allowed.
- **Decided:** never allowed. Approved by the project maintainer on 2026-12-25 (Task 7).

### OQ-13 Inventory valuation

- **Why it matters:** changes stock value and gross profit, and is hard to change after trading starts.
- **Recommended default:** moving weighted average cost per product, after purchase discounts. Freight and other charges are not added to cost in the first release. Sales keep the cost used; a purchase return removes stock at current average while the supplier is debited at the original price.
- **Alternatives:** FIFO, or cost per batch.
- **Decided:** as recommended, [implemented](../architecture/inventory-management.md#cost). Approved by the project maintainer on 2026-12-25 (Task 7).

### OQ-14 Damaged, expired and non-sellable goods

- **Decided for sales:** damaged and expired returns are recorded and not restocked (AD-47). Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** determines whether unusable stock is tracked until disposal and how the loss is reported.
- **Recommended default:** write off by stock adjustment with a reason. Non-sellable sales returns do not enter stock. No quarantine stock area.

### OQ-15 Editing after confirmation

- **Changed on 2026-12-28 for purchase bills:** they can be edited for 30 days, as drafts and when confirmed (approved by the project maintainer on 2026-12-29). A confirmed one is corrected in place, with its number, dates and history (AD-104, confirmed by the business owner on 2026-12-29). Everything else below still holds.
- **Decided for sales:** confirmed invoices, returns and dispatches are not edited (AD-45, AD-46). Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** edits break the audit trail and tax records, especially after payment.
- **Recommended default:** no edits to amounts, quantities, party or date, paid or not; cancel and re-issue, or use a return. Non-financial notes may be edited with audit.
- **Decided:** confirmed returns and adjustments cannot be edited, not even their notes. Approved by the project maintainer on 2026-12-25 (Task 7). For purchase bills, the first point above replaces this.

### OQ-16 Cancellation rules

- **Purchases:** a confirmed bill is not cancelled. It can be [corrected](../modules/business-owner-requirements.md#correcting-a-confirmed-bill) (AD-104).
- **Decided for sales:** as in AD-46. The filing of GST returns is not tracked. Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** late cancellation can contradict filed GST returns.
- **Recommended default:** owner only, reason required, within the open financial year and before the period's GST return is filed; afterwards use a return and credit note.

### OQ-17 Return conditions

- **Decided for sales:** the original invoice is required, with no time limit (AD-47). Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** returns without an original invoice cannot be validated, and time limits are a business policy.
- **Recommended default:** original document required; no system time limit; owner confirms.
- **Decided:** a purchase return needs the original bill and has no time limit. Whoever has `purchase-returns:confirm` confirms it. Approved by the project maintainer on 2026-12-25 (Task 7).

### OQ-18 Refunds and credit notes

- **Decided for sales:** every sales return is a credit note; the credit lowers its own invoice first (AD-48). Approved by the project maintainer on 2026-12-25 (Task 8).
- **Decided for refunds:** unused credits and advances can be paid out, and received back from suppliers. See [Accounting](../accounting-financial-management.md#refunds) (AD-55). Approved by the project maintainer on 2026-12-25 (Task 9).
- **Why it matters:** decides whether money goes back or stays as credit, and what documents are issued.
- **Recommended default:** every sales return issues a credit note; credit is applied to the original invoice first; any excess is kept as credit unless the customer asks for a refund.

### OQ-19 Credit terms and limits

- **Why it matters:** controls bad debt and defines "overdue".
- **Recommended default:** optional credit days and limit per customer; exceeding the limit warns and needs the owner. Reports show age in days.

### OQ-20 Payment allocation and advances

- **Decided:** the user names the invoices, and the rest is an advance. Unpaid documents are listed oldest first. See [Accounting](../accounting-financial-management.md#allocation) (AD-57). Approved by the project maintainer on 2026-12-25 (Task 9).
- **Why it matters:** determines which invoices show as unpaid.
- **Recommended default:** suggest oldest first, editable; allow advances.

### OQ-21 Cheque handling

- **Decided:** the recommended default, and a post-dated cheque is not recorded before its date (AD-58). Approved by the project maintainer on 2026-12-25 (Task 9).
- **Decided:** a cheque changes the [bank account](../modules/cash-bank-expense-management.md) when it is recorded, without tracking of clearance. Approved by the business/project owner on 2026-12-26 (Task 10).
- **Decided:** if the advance was already refunded, the refund stays, and the customer owes it at once ([AD-67](../accounting-financial-management.md#ad-67-reversing-a-payment-that-was-refunded-in-part)). Approved by the project maintainer on 2026-12-26 (Task 9).
- **Why it matters:** a cheque may bounce after the invoice appears paid.
- **Recommended default:** record on receipt with cheque number and date; reverse if it bounces. No deposit or clearance tracking.

### OQ-22 Walk-in customers

- **Changed on 2026-12-28:** a [counter sale](../modules/business-owner-requirements.md#sales) saves its customer as a debtor, and needs the name, mobile number and address (AD-94, AD-106). A record named Walk-in still works.
- **Decided for sales:** every sale needs a customer record; an ordinary one named Walk-in may be used. Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** counter sales should not require registering each buyer.
- **Recommended default:** one walk-in customer record, full payment only, with optional name and phone on the invoice.

### OQ-23 One party as both supplier and customer

- **Why it matters:** affects the data model and whether balances can be set off.
- **Recommended default:** separate records and ledgers, no set-off.

### OQ-24 Orders, quotations and challans

- **Why it matters:** hospitals may require a quotation or delivery challan before invoicing.
- **Recommended default:** not in the first release.

### OQ-25 Printing, hardware, language and offline use

- **Decided for invoices:** A4, printed by the browser ([Stage 8](../modules/business-profile-and-invoice.md#invoice)), by the maintainer's brief of 2026-12-29. Forms, drafts and purchase bills have a [plain print](../modules/business-owner-requirements.md#printing) (AD-95). Thermal receipts, hardware, language and offline use are still open.
- **Why it matters:** affects invoice layout and the frontend design.
- **Recommended default:** English, A4 invoice, keyboard-style barcode scanner, online only. Confirm whether thermal receipts are needed.

### OQ-26 Existing data and opening balances

- **Decided for opening balances:** one amount per customer or supplier. See [Accounting](../accounting-financial-management.md#opening-balances) (AD-60). Approved by the project maintainer on 2026-12-25 (Task 9). Importing products and parties is still open.
- **Why it matters:** go-live needs correct starting stock and balances, and the current challenges are unconfirmed.
- **Recommended default:** enter or import products, parties, opening balances and counted opening stock at one cut-over date; do not migrate past transactions.

### OQ-27 Regulatory requirements

- **Partly answered on 2026-12-28:** drug and food licence numbers and PAN are recorded (AD-89, AD-99). Invoices show the drug licence numbers and PAN of the business. Whether those of customers must be printed is open.
- **Why it matters:** medical products and business size can bring mandatory invoice fields, e-invoicing, e-way bills or record retention.
- **Recommended default:** confirm with the accountant before Phase 2: any drug or medical device licence numbers to print or capture, e-invoicing applicability, and retention period (assume at least eight years).

### OQ-28 Service targets

- **Why it matters:** sets hosting cost and test criteria.
- **Recommended default:** the figures in [Non-functional requirements](business-requirements.md#non-functional-requirements).

### OQ-29 Exceptional discounts

- **Decided for sales:** above 5 percent of the whole invoice against list prices, and an owner or admin confirms the sale (AD-41). Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** staff confirm sales on their own, so the limit on discounts is the main control on what they give away.
- **Decided:** an exceptional discount needs an owner or admin, through the permission `sales:authorize-discount`. Approved by the project maintainer on 2026-12-24 (Task 3).
- The threshold is 5 percent, a unit price below the selling price counts, and the owner or admin confirms the sale themselves (AD-41), in the version that they have reviewed (AD-54).
- **Recommended default:** one percentage limit per business in its settings, measured on the whole invoice against the selling prices, so that a lowered unit price counts. Above it, only a user with the permission can confirm the sale.

### OQ-30 Dispatch of returned goods

- **Decided:** goods returned before they were dispatched are [no longer dispatchable](../modules/sales-dispatch-management.md#what-can-be-dispatched), and a dispatch is not cancelled once goods of it were returned (AD-52). How returned goods are told apart is AD-53. Approved by the project maintainer on 2026-12-25 (Task 8).
- **Why it matters:** a sellable return puts goods back into stock. Dispatching them after that would send out goods that stock counts as in the shop.
- **Recommended default:** when a return is confirmed, record how many of its goods had not been dispatched and take those off what is pending; refuse to cancel a dispatch whose goods have been returned.

## Architecture gaps

Found while specifying workflows. The [architecture documents](../architecture/system-architecture.md) are unchanged; resolve these in technical design.

### AG-01 Combined document and payment

**Deferred** until the sales screen (AD-55). Until then the document is confirmed first and the payment recorded with a second request. A paid invoice is cancelled only after its payments are released.

Cash sales and purchases must save the document and payment together. [Backend dependencies](../architecture/backend-architecture.md#dependencies) say `sales` and `purchases` never call `payments`. Cancellation of a paid invoice has the same problem, since allocations must be released.

**Recommendation:** `payments` coordinates the combined operation, calling the `sales` or `purchases` service with its own transaction, which keeps the dependency graph unchanged.

### AG-02 Return credits and invoice outstanding

Outstanding must reflect return credits, but the [reconciliation check](../architecture/transaction-architecture.md#reconciliation) defines an invoice's settled amount as its payment allocations only, and `sales` cannot call `payments`.

**Recommendation:** store a separate credited amount on the invoice, maintained by the return in `sales` or `purchases`, and include it in outstanding and reconciliation. Excess credit becomes allocatable through `payments`.

**Schema:** implemented as recommended. See [Database design](../architecture/database-design.md#financial-modelling).

### AG-03 Refunds and opening balances in allocation

The architecture does not cover refunds, or opening balances as allocation targets.

**Recommendation:** treat refunds as payment types in `payments`, and allow allocation to an opening balance entry.

**Schema:** implemented as recommended. See [Database design](../architecture/database-design.md#financial-modelling).
