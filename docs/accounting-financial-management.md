# Accounting and Financial Management

Task 9. **Status: proposal. Nothing on this page is implemented yet**, except what [Already there](#already-there) lists.

The repository has no approved specification for this task: most payment rules are Proposed, and the open questions behind them are Pending. This page therefore holds the gap analysis, the proposed scope and the decision register. The technical design follows once the open decisions are made.

Inspected on 2026-12-25: `main` at `02e79aa`, the merge of Task 8 (PR #14).

## Gap analysis

### Already there

| Area | State |
| --- | --- |
| Receivables | Confirming a sale debits the customer ledger and sets the invoice's outstanding amount. A credit note credits the ledger, lowers the outstanding amount first and leaves the rest as customer credit. Cancelling a sale posts a reversal |
| Payables | Confirming a purchase bill credits the supplier ledger. A purchase return debits it in the same way |
| Tables | Task 1 created `payments`, `payment_allocations`, `payment_methods`, `opening_balances`, `customer_ledger_entries` and `supplier_ledger_entries`, with Row-Level Security, composite foreign keys and grants without `DELETE` |
| Rules in the database | A payment has one party, of the right kind, and a positive amount. A posted payment cannot be edited, only reversed once. Source and target of an allocation are in effect and belong to one party. Outstanding is never negative and always follows from the amounts. A document posts to a ledger once |
| Permissions | `payments:*`, `customer-receipts:create`, `supplier-payments:create`, `refunds:create`, `opening-balances:*`, `customer-ledgers:view` and `supplier-ledgers:view` exist, and the default roles have them. No endpoint uses them |
| Shared services | Financial years and dates, document numbers, idempotency, audit, exact decimals, tenant transactions with retry |

### Missing

| Area | What is missing |
| --- | --- |
| Money in and out | Receipts, supplier payments, refunds, allocation, reversal. `paid_amount` is always 0, so every invoice and bill is unpaid, those of cash customers included |
| Payment methods | No business has any, nothing creates them, and there is no endpoint |
| Balances | The ledgers are only written. No statement, balance, advance or list of outstanding amounts can be read |
| Opening balances | The table exists. Nothing writes it |
| Numbers | No series for receipts, payments and refunds |
| Cash and bank | No accounts, neither in the schema nor in the code |

### Balances

Only the ledger decides what a party owes. Allocations say which invoices are settled, and never post to the ledger again. That is what keeps a credit note from counting twice.

| Balance | Calculated from | Stored |
| --- | --- | --- |
| Customer owes | Customer ledger, debit − credit | No |
| Business owes a supplier | Supplier ledger, credit − debit | No |
| Outstanding of an invoice or bill | `grand_total - paid_amount - credited_amount` | Yes, already |
| Advance left of a payment | `amount - allocated_amount` | Yes, already |
| Credit left of a return | `grand_total - applied_amount - allocated_amount` | Yes, already |

The two views must always agree, for each party:

```text
ledger balance = outstanding invoices + opening amount still due
               - advances left - return credits left - opening advance left
```

The tests of this task check this equation after every workflow.

### Integration points

| Module | What Task 9 needs from it |
| --- | --- |
| `sales`, `purchases` | A new exported method that changes the settled amount of a confirmed document in the caller's transaction. `payments` never writes their tables |
| Sales returns, purchase returns | The same for the used part of a credit |
| `accounting` | Entries for payments, refunds and opening balances, their reversals, and reading statements and balances |
| `customers`, `suppliers` | Finding a party that may be inactive, as old debts are still paid |
| `settings` | Three-letter prefixes for new number series, and payment methods |
| `inventory` | Nothing. Payments never touch stock |

### Findings

1. **Staff and supplier amounts contradict each other.** The decided permission matrix lets staff view supplier ledgers. Tasks 5 and 7 hide every purchase amount from them, because it shows the cost of goods. A supplier ledger consists of those amounts. See [FD-07](#fd-07-supplier-amounts-for-staff).
2. **Cancelling an invoice that a credit note of another invoice settled would fail with an internal error.** `SalesService` checks `paid_amount` only, while such a credit raises `credited_amount`, and then the database refuses the cancellation. It cannot happen today, as nothing allocates credits. Task 9 makes it possible, so it must extend that check.
3. **The database trusts the running totals.** It checks that `allocated_amount` and `paid_amount` stay within limits, but not that they equal the allocations behind them. Task 8 added such a check for dispatches. Payments need the same.
4. **A payment sent twice would be saved twice.** A repeated draft of an invoice does no harm. A payment has no draft, so the `Idempotency-Key` header must be mandatory for it.
5. **Staff could not choose a payment method.** They record receipts, but payment methods need `settings:view`, which they do not have.
6. **Outdated documents.** Task 8 was still marked as in review, and ADR-004 calls the round-off of sales pending although AD-40 decided it.

## Proposed scope

### Must have

| Capability | Notes |
| --- | --- |
| Payment methods | Cash, UPI, bank transfer and cheque for every business, and endpoints to add, rename and deactivate |
| Customer receipts | Settling one or more invoices, in part or in full, or as an advance |
| Supplier payments | The same for purchase bills |
| Later allocation | Using advances and return credits, and releasing an allocation |
| Reversal | With reason, opposite ledger entry and released allocations |
| Opening balances of parties | One per customer or supplier |
| Ledgers and balances | Statement with opening, running and closing balance, and a summary per party |
| Outstanding lists | Customers and suppliers with balance, unpaid documents and age in days |

### Optional

| Capability | Recommendation |
| --- | --- |
| Refunds of credits and advances | Include ([FD-02](#fd-02-refunds)) |
| Cash sale or purchase in one step | Next task ([FD-03](#fd-03-sale-or-purchase-with-payment-in-one-step)) |
| Cash and bank accounts | Next task, with expenses ([FD-01](#fd-01-cash-and-bank-accounts)) |

### Deferred

| Capability | Why |
| --- | --- |
| Cash and bank accounts, transfers, cash in and out, cashbook, expenses | See FD-01 |
| Discount or write-off at settlement, tax deducted by the customer | See [FD-08](#fd-08-short-payments) |
| Credit limits and due dates | [OQ-19](requirements/open-questions.md#oq-19-credit-terms-and-limits) is pending |
| Cancelling purchases and returns | The rules are not decided ([OQ-16](requirements/open-questions.md#oq-16-cancellation-rules)) |
| Closing a financial year | No endpoint exists, and it has rules of its own |
| Double entry, chart of accounts, journals, bank reconciliation, financial statements | Out of scope of the first release |

**Left to Reports and MIS:** the payment report by method, daily and monthly collections, purchase and sales summaries, profit, balances as of a past date, exports and printing. Task 9 provides lists with filters, which serve as receipt and payment registers.

## Decided rules

These follow from approved requirements and need no new decision. The numbers in the last column are those of the questions in the task brief.

| Rule | Source | Brief |
| --- | --- | --- |
| Party ledgers only, no double entry | [Out of scope](requirements/business-requirements.md#out-of-scope), Task 9 brief | |
| A confirmed payment is never edited or deleted. It is corrected by a linked reversal with reason, user and time | BR-26, `CLAUDE.md` | 7, 8 |
| No date in the future or in a closed financial year. Only the owner records something dated more than 7 days back | [OQ-09](requirements/open-questions.md#oq-09-financial-year-and-backdating), BR-28 | 18 |
| Staff record customer receipts. Owners and admins also view the list of payments, record supplier payments and refunds, change allocations, reverse, and post opening balances. No new role | [OQ-03](requirements/open-questions.md#oq-03-staff-permissions), [matrix](requirements/business-requirements.md#permission-matrix) | 19 |
| Numbers count per type and financial year, like `RCT/26-27/00001`, and are never reused | [OQ-08](requirements/open-questions.md#oq-08-document-numbering) | |
| A credit note first lowers its own invoice, and the rest is customer credit. The ledger is credited once, by the credit note | AD-48 | |
| A sale with allocated payments is not cancelled until they are released | Task 8 | |
| Every action is audited with business, user, action, record, time, values before and after, and the reason of a reversal. Audit records are append-only | `CLAUDE.md`, Task 9 brief | 20 |
| Cash, UPI, bank transfer, cheque, and other methods that the business adds | [Payment management](requirements/module-requirements.md#payment-management) | |

## Decision register

Every decision below has the status **OPEN – BUSINESS DECISION REQUIRED**. No code depends on them yet. Approved ones become `AD` entries in [Architecture decisions](ARCHITECTURE_DECISIONS.md).

### FD-01 Cash and bank accounts

| | |
| --- | --- |
| Question | Does Task 9 keep accounts for the cash drawer and the banks, with opening balances (brief: 17, [OQ-01](requirements/open-questions.md#oq-01-expenses-cash-and-bank-accounts))? |
| Options | A: only record the method of each payment. B: accounts with opening balance, transfers, cash in and out, and balances |
| Recommended | A, and B in the next task together with expenses |
| Reason | The drawer also pays for expenses, and the owner takes money out. While these are not recorded, a cash balance would be wrong from the first day |
| Financial impact | A: totals per method, but no balance of the drawer or bank |
| Security impact | B needs new permissions |
| Database impact | A: none. B: new tables, and an account on every payment. Adding it later means assigning the existing payments to accounts by their method |

### FD-02 Refunds

| | |
| --- | --- |
| Question | Can a customer's credit or advance be paid out, and a supplier's be received back ([OQ-18](requirements/open-questions.md#oq-18-refunds-and-credit-notes))? |
| Options | A: include refunds. B: credit can only be used on other invoices |
| Recommended | A |
| Reason | Otherwise the credit of a customer who does not buy again stays on the books for good, even if the shop paid it back |
| Financial impact | A refund names the credits it pays out, and never exceeds them (BR-20). It debits the customer or credits the supplier |
| Security impact | Owner and admin only, with the existing `refunds:create` |
| Database impact | None. The tables support refunds |

### FD-03 Sale or purchase with payment in one step

| | |
| --- | --- |
| Question | Is a cash sale one request that confirms the invoice and saves the receipt together ([AG-01](requirements/open-questions.md#ag-01-combined-document-and-payment))? |
| Options | A: two requests, confirm and then receipt. B: one transaction for both |
| Recommended | A now. B with the sales screen |
| Reason | If the second request fails, the invoice is unpaid, which is true until the receipt is entered. B changes the confirmation of Tasks 7 and 8 |
| Financial impact | A: an invoice may show as unpaid for a moment, or until someone notices a forgotten receipt |
| Security impact | None |
| Database impact | None |

### FD-04 Allocation and advances

| | |
| --- | --- |
| Question | How is a payment matched to invoices (brief: 1 to 6, [OQ-20](requirements/open-questions.md#oq-20-payment-allocation-and-advances))? |
| Options | A: the user names the invoices, any number of them. What is left is an advance. B: the oldest are settled automatically. C: every payment must be allocated completely |
| Recommended | A. Unpaid documents are listed oldest first. Advances and return credits can be allocated later to any unpaid document of the same party. The same rules apply to suppliers |
| Reason | Customers often say which invoice they pay. Settling others silently causes disputes |
| Financial impact | Allocation never exceeds the payment or the outstanding amount, and changes no balance |
| Security impact | Whoever records a payment allocates it. Changing that later needs `payments:allocate` (owner, admin) |
| Database impact | Checks that the running totals equal the allocations |

### FD-05 Recording and reversing

| | |
| --- | --- |
| Question | Are payments drafted before they are confirmed, and how are they reversed (brief: 8 to 11, 18)? |
| Options | Recording: A, saved and posted at once. B, a draft that is confirmed. Reversing: A, always the whole payment. B, a part of it |
| Recommended | A for both. A reversal releases the allocations, so that the invoices are unpaid again, and is dated today. It is possible even if the year of the payment is closed. A receipt whose advance was refunded cannot be reversed before the refund |
| Reason | The money has already changed hands, so a draft would only delay the truth. The schema and the permissions of Tasks 1 and 3 have no draft for payments. A wrong amount is reversed and entered again. A cheque from March can bounce in April |
| Financial impact | The closed year keeps its figures, as the reversal counts in the current one |
| Security impact | `payments:reverse` (owner, admin). A reason is mandatory |
| Database impact | None for A. Drafts or partial reversals need schema changes |

### FD-06 Cheques

| | |
| --- | --- |
| Question | When does a cheque count as paid (brief: 12, 13, [OQ-21](requirements/open-questions.md#oq-21-cheque-handling))? |
| Options | A: when it is received; if it bounces, the receipt is reversed. B: like A, but a post-dated cheque is only recorded from its date on. C: only when it has cleared, with a status |
| Recommended | B |
| Reason | C needs someone to update every cheque. With A, an invoice would look paid by a cheque that cannot be deposited yet |
| Financial impact | Between receipt and clearing, the invoice shows as paid. Charges of the bank for a bounced cheque are not recorded |
| Security impact | None |
| Database impact | None for A and B. C needs a status and its history |

### FD-07 Supplier amounts for staff

| | |
| --- | --- |
| Question | May staff see the amounts in supplier ledgers ([finding 1](#findings))? |
| Options | A: hide the amounts, as on purchase bills. B: show them. C: take `supplier-ledgers:view` away from staff |
| Recommended | A: entries with date, type and document, but without amounts or balance, for users without `inventory:view-cost` |
| Reason | It is the rule that purchase bills already follow. With B, the total of a bill with one product shows its cost, which the bill itself hides |
| Financial impact | None |
| Security impact | A keeps the cost and margin confidential. B discloses purchase totals to staff |
| Database impact | None for A and B. C changes the default role and needs a migration for existing ones |

### FD-08 Short payments

| | |
| --- | --- |
| Question | A customer owes 1,000 and pays 990 for good, because of a discount or tax deducted. What happens to the 10? |
| Options | A: it stays outstanding. B: a write-off or deduction with a reason |
| Recommended | A in Task 9. Decide B with the business owner and an accountant |
| Reason | No requirement mentions it, and the treatment for tax and GST must come from an accountant |
| Financial impact | A: small remainders stay in the outstanding lists |
| Security impact | B would need its own permission, as it gives money away |
| Database impact | B needs a new kind of ledger entry |

### FD-09 Opening balances of parties

| | |
| --- | --- |
| Question | How do existing debts and advances enter the system (brief: 15, 16, [OQ-26](requirements/open-questions.md#oq-26-existing-data-and-opening-balances))? |
| Options | A: one amount per customer or supplier, with date and direction. B: every old invoice |
| Recommended | A. Payments can be allocated to it like to an invoice. A wrong one is reversed and entered again, once its allocations are released |
| Reason | Quick to enter at the start, and the tables are built for it |
| Financial impact | The age of old debts counts from the date of the opening balance. The date falls into an open financial year, so none is dated 31 March 2026 or before |
| Security impact | `opening-balances:create` and `opening-balances:reverse` (owner, admin). More than 7 days back: owner only |
| Database impact | None for A. B needs a new table |

### FD-10 References and duplicates

| | |
| --- | --- |
| Question | Which references are stored, and what if a payment seems to be entered twice (brief: 14, BR-18, BR-19)? |
| Options | A: optional reference, and a warning that the user must confirm. B: mandatory and unique references |
| Recommended | A. A cheque needs its number and date. A payment with the same party, amount, date, method and reference, or a repeated UPI or bank reference, is refused until the user confirms it. The confirmation is audited |
| Reason | References are often missing or mistyped, and one transfer can legitimately be entered as two payments |
| Financial impact | Fewer payments entered twice |
| Security impact | The reference is not a secret. No card or bank account numbers are stored |
| Database impact | None |

## To confirm with an accountant

None of these stops the implementation as recommended above:

- Legal limits on cash received or paid. The system neither checks nor warns.
- GST on advances.
- Whether receipts and refund vouchers must show particular fields.
