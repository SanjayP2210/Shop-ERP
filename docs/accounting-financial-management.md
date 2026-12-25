# Accounting and Financial Management

What Task 9 implemented: receipts from customers, payments to suppliers, refunds, their allocation and reversal, opening balances, ledgers and outstanding amounts. Backend only.

The rules were approved by the project maintainer on 2026-12-25 (AD-55 to AD-61 in [Architecture decisions](ARCHITECTURE_DECISIONS.md)). They are not confirmed by the business owner or an accountant yet.

## Modules

| Module | Part |
| --- | --- |
| `payments` | Receipts, supplier payments, refunds, allocations and outstanding lists. The only writer of `payments` and `payment_allocations` |
| `accounting` | The only writer of both ledgers and of `opening_balances`. Statements |
| `settings` | Payment methods, number series, dates and financial years, idempotency |
| `sales`, `purchases` | `SaleSettlementService` and `PurchaseSettlementService` change the settled amount of an invoice or bill, and the used credit of a return, in the transaction of `payments` |

`payments` calls the other modules, and none of them calls it. Stock is never touched.

## Balances

Only the ledger decides what a party owes. Allocations say which documents are settled, and never post to the ledger. That keeps a credit note from counting twice.

| Balance | Calculated from | Stored |
| --- | --- | --- |
| Customer owes | Customer ledger, debit − credit | No |
| Business owes a supplier | Supplier ledger, credit − debit | No |
| Outstanding of an invoice or bill | `grand_total - paid_amount - credited_amount` | Yes |
| Advance left of a payment | `amount - allocated_amount` | Yes |
| Credit left of a return | `grand_total - applied_amount - allocated_amount` | Yes |

The two views agree for each party. The E2E tests check this after every workflow:

```text
ledger balance = outstanding invoices + opening amount still due
               - advances left - return credits left - opening advance left
```

| Event | Customer ledger | Supplier ledger |
| --- | --- | --- |
| Receipt or supplier payment | Credit `RECEIPT` | Debit `PAYMENT` |
| Refund | Debit `REFUND` | Credit `REFUND` |
| Opening amount due | Debit `OPENING_BALANCE` | Credit `OPENING_BALANCE` |
| Opening advance | Credit `OPENING_BALANCE` | Debit `OPENING_BALANCE` |
| Reversal of any of them | Opposite `REVERSAL` | Opposite `REVERSAL` |

## Rules

### Payments

- A payment counts as soon as it is saved. There is no draft, it is never edited or deleted, and it is corrected by reversing it and entering it again.
- It has one customer or supplier, who may be inactive, and one active payment method.
- Its date is not in the future or in a closed financial year. Only the owner enters one dated more than 7 days back.
- It is numbered per type and financial year: `RCT` receipt, `PAY` supplier payment, `CRF` refund to a customer, `SRF` refund from a supplier.
- **Cheques** need their number and date, and are not recorded before that date. They count when they are received. If one bounces, reverse the receipt.
- **Short payments** leave the rest outstanding. There is no write-off, settlement discount or deducted tax.

### Allocation

- The user names the invoices, up to 100 in one request. What is left is an advance. Nothing is allocated automatically.
- An opening amount due is settled like an invoice.
- Advances, credits of returns and opening advances can be allocated later, to documents of the same customer or supplier.
- No allocation exceeds what is left of its source or what is outstanding.
- Releasing an allocation needs a reason. It stays as history.
- An allocation saved with its payment is dated when both the payment and the document exist. A later one is dated today.

### Refunds

A refund names the credits and advances that it pays out, and its amount is their sum. So it never exceeds them. It is not dated before any of them.

### Reversal

- Always the whole payment, with a reason, dated today. The year of the payment may be closed, as only the current year changes.
- Its allocations are released: the invoices are unpaid again, or the refunded credits available again.
- A receipt of which part was refunded is reversed only after the refund.
- An invoice settled by a payment or credit is cancelled only after that is released.

### Repeated and similar payments

- `Idempotency-Key` is mandatory for everything that creates a payment or allocation. A repeated request returns the first result.
- A payment that looks like an existing one is refused with `409 POSSIBLE_DUPLICATE`, until the user sends `confirmDuplicate: true`. That means the same party, type, amount, date, method and reference, or a UPI or bank reference that was used before. The audit record names the similar payment.

### Opening balances

One per customer or supplier, as an amount due or an advance. A wrong one is reversed and entered again, once nothing is allocated to or from it. Its date follows the rules of payments, so old debts age from that date.

## API

All paths start with `/api/v1`. Amounts are decimal strings.

| Endpoint | Permission |
| --- | --- |
| `POST /customer-receipts` | `customer-receipts:create` |
| `POST /supplier-payments` | `supplier-payments:create` and `inventory:view-cost` |
| `POST /customer-refunds` | `refunds:create` |
| `POST /supplier-refunds` | `refunds:create` and `inventory:view-cost` |
| `GET /payments`, `GET /payments/:id` | `payments:view` |
| `POST /payments/:id/reverse` | `payments:reverse` ¹ |
| `POST /payment-allocations`, `POST /payment-allocations/:id/release` | `payments:allocate` ¹ |
| `GET /opening-balances`, `GET /opening-balances/:id` | `opening-balances:create` or `opening-balances:reverse` |
| `POST /opening-balances` | `opening-balances:create` ¹ |
| `POST /opening-balances/:id/reverse` | `opening-balances:reverse` ¹ |
| `GET /customer-ledgers/:customerId` | `customer-ledgers:view` |
| `GET /supplier-ledgers/:supplierId` | `supplier-ledgers:view` |
| `GET /outstanding/customers` | `reports:view-operational` |
| `GET /outstanding/customers/:id` | `customer-ledgers:view` |
| `GET /outstanding/suppliers` | `reports:view-financial` and `inventory:view-cost` |
| `GET /outstanding/suppliers/:id` | `supplier-ledgers:view` and `inventory:view-cost` |
| `GET /payment-methods` | `settings:view`, or any permission to record a payment or refund |
| `POST /payment-methods`, `PATCH /payment-methods/:id`, `POST /payment-methods/:id/activate` and `/deactivate` | `settings:update` |

¹ For a supplier, `inventory:view-cost` as well.

A receipt that settles an invoice and part of an opening balance, and leaves an advance of 100.00:

```http
POST /api/v1/customer-receipts
Idempotency-Key: 5f0c0c1e-8d0b-4a53-9d0e-6f3c8a1f2b77

{
  "customerId": "…",
  "paymentDate": "2026-12-25",
  "amount": "1000.00",
  "paymentMethodId": "…",
  "referenceNumber": "412345678901",
  "allocations": [
    { "type": "SALE", "id": "…", "amount": "700.00" },
    { "type": "OPENING_BALANCE", "id": "…", "amount": "200.00" }
  ]
}
```

- `POST /supplier-payments` is the same with `supplierId` and the type `PURCHASE`.
- A refund has `credits` instead of `amount` and `allocations`. Their types are `PAYMENT`, `SALES_RETURN` or `PURCHASE_RETURN`, and `OPENING_BALANCE`.
- `POST /payment-allocations` takes `partyKind`, one `source` and `targets`.
- `GET /payments` filters by `search`, `paymentType`, `status`, `customerId`, `supplierId`, `paymentMethodId`, `dateFrom` and `dateTo`.
- A statement takes `dateFrom` and `dateTo`. It returns the opening balance, totals and closing balance of the period, and a page of entries, each with the balance after it.
- `GET /outstanding/customers/:id` returns the unpaid documents, oldest first with their age in days, and all unused credits. This is what a user chooses from when allocating.

| Code | Status | Meaning |
| --- | --- | --- |
| `IDEMPOTENCY_KEY_REQUIRED` | 400 | The header is missing |
| `ALLOCATION_NOT_AVAILABLE` | 400 | No such record in effect for this party |
| `ALLOCATION_REPEATED`, `ALLOCATION_EXCEEDS_PAYMENT` | 400 | The request contradicts itself |
| `ALLOCATION_TOO_HIGH`, `CREDIT_TOO_LOW` | 409 | More than is outstanding, or than is left |
| `CHEQUE_DETAILS_REQUIRED`, `CHEQUE_POST_DATED`, `CHEQUE_DATE_NOT_ALLOWED` | 400 | See [Payments](#payments) |
| `POSSIBLE_DUPLICATE` | 409 | See [Repeated and similar payments](#repeated-and-similar-payments) |
| `REFUND_BEFORE_CREDIT` | 400 | The refund is dated before a credit |
| `PAYMENT_NOT_POSTED`, `PAYMENT_REFUNDED` | 409 | Already reversed, or partly refunded |
| `REFUND_ALLOCATION`, `ALLOCATION_RELEASED` | 409 | It cannot be released |
| `OPENING_BALANCE_EXISTS`, `OPENING_BALANCE_ALLOCATED`, `OPENING_BALANCE_NOT_POSTED` | 409 | See [Opening balances](#opening-balances) |

## Security

- **No new permission or role**, and no change to the default roles. Staff record customer receipts and view ledgers. Owners and admins do the rest.
- **Supplier amounts** follow the rule of purchase bills: without `inventory:view-cost` they are missing from the response. Staff see the entries of a supplier ledger with date, type and document, but no amount or balance.
- **Tenants.** The business comes from the session. Every query filters by it, Row-Level Security applies as well, and composite foreign keys keep references within one business. A record of another business is answered like one that does not exist.
- **Audit.** Written in the same transaction as the change: `customer-receipt.create`, `supplier-payment.create`, `customer-refund.create`, `supplier-refund.create`, `payment.reverse`, `payment-allocation.create`, `payment-allocation.release`, `opening-balance.create`, `opening-balance.reverse`, and `payment-method.create`, `.update`, `.activate` and `.deactivate`.

## Integrity and concurrency

Each operation is one transaction, repeated after a deadlock. It locks in this order:

1. idempotency key, then the business (shared)
2. credits: payments, returns, opening balances
3. what is settled: opening balances, then invoices or bills
4. financial year, then the customer or supplier, then the UPI or bank reference
5. the number series, last

Limits are checked after locking. An allocation of a payment is added or released only while that payment is locked, so a reversal sees all of them.

The database checks on its own, when a transaction commits:

- The settled amounts of invoices, bills, returns, payments and opening balances equal their active allocations.
- A refund is fully allocated to the credits that it pays out.
- Every payment and opening balance has its ledger entry with the same amount, and a reversed one has the opposite entry.

## Migration

`20261226000000_payment_integrity` adds these checks and makes the names of payment methods unique whatever their case. It adds no table or column, and changes no value.

It runs in one transaction and fails without changing anything if existing rows break a rule. No released version writes payments, allocations or opening balances, so only rows entered by hand can.

**Before it**, back up the database, and look for rows that would stop it. Both queries should return 0 rows or only zeros. Run them as a role that sees all businesses, as Row-Level Security hides the rows otherwise:

```sql
SELECT (SELECT count(*) FROM payments) AS payments, (SELECT count(*) FROM payment_allocations) AS allocations,
  (SELECT count(*) FROM opening_balances) AS opening_balances;
SELECT tenant_id, lower(btrim(name)) FROM payment_methods GROUP BY 1, 2 HAVING count(*) > 1;
```

If payments exist already, the migration checks them. Its error names the first record that is wrong.

**Deploy** in this order. The old version works with the new database, so the application can keep running until the last step:

```bash
cd backend
npm ci
npm run db:generate
npm run db:migrate:deploy
npm run db:seed          # gives businesses without payment methods Cash, UPI, Bank transfer and Cheque
npm run build            # then start the new version
```

**Roll back** by starting the previous version. The checks can stay, but that version does not know payments: it could try to cancel an invoice that a credit settled, which the database then refuses. Do not remove payments that were entered. Prisma has no down migrations.

**After it**, all invoices and bills confirmed so far are unpaid, those of cash customers included. Enter their receipts and payments.

## Known limitations

- A cash sale is two requests, confirming and then the receipt. In between, the invoice is unpaid.
- No cash or bank accounts, so there is no balance of the drawer or a bank, and no expenses.
- Charges of the bank for a bounced cheque are not recorded.
- If a payment is saved while a statement or an outstanding list is read, its totals and rows can differ until the page is loaded again. What is saved is not affected.
- A ledger is a statement by date. An entry with an earlier date changes the balances shown after it.
- The credits in `GET /outstanding/customers/:id` are not paged.
- No printed receipts, no frontend.

## Not included

| Capability | Why |
| --- | --- |
| Cash and bank accounts, transfers, cash in and out, expenses | Next task. A drawer balance would be wrong while expenses and withdrawals are not recorded |
| Sale or purchase with payment in one request | With the sales screen ([AG-01](requirements/open-questions.md#ag-01-combined-document-and-payment)) |
| Discount or write-off at settlement, tax deducted by the customer | Needs the business owner and an accountant |
| Credit limits and due dates | [OQ-19](requirements/open-questions.md#oq-19-credit-terms-and-limits) is pending |
| Cancelling purchases and returns | Rules not decided ([OQ-16](requirements/open-questions.md#oq-16-cancellation-rules)) |
| Closing a financial year | Has rules of its own |
| Payment reports by method, collections, balances of a past date, exports | Reports and MIS |
| Double entry, journals, bank reconciliation, financial statements | Out of scope of the first release |

## Decisions

Approved by the project maintainer on 2026-12-25, after a comparison of the options:

| ID | Question | Decided |
| --- | --- | --- |
| FD-01 | Cash and bank accounts | Only the method of each payment. Accounts come later with expenses |
| FD-02 | Refunds | Included |
| FD-03 | Sale with payment in one step | Two requests for now |
| FD-04 | Allocation | The user names the invoices, the rest is an advance |
| FD-05 | Recording and reversing | Posted at once, reversed as a whole, dated today |
| FD-06 | Cheques | Count on receipt, not before the date of the cheque |
| FD-07 | Supplier amounts for staff | Entries without amounts |
| FD-08 | Short payments | Stay outstanding |
| FD-09 | Opening balances | One amount per party |
| FD-10 | References and duplicates | Optional reference, and similar payments must be confirmed |

## To confirm with an accountant

- Legal limits on cash received or paid. The system neither checks nor warns.
- GST on advances.
- Whether receipts and refund vouchers must show particular fields.
