# Accounting and Financial Management

What Task 9 implemented: receipts from customers, payments to suppliers, refunds, their allocation and reversal, opening balances, ledgers and outstanding amounts. Backend only.

The rules were approved by the project maintainer on 2026-12-25 (AD-55 to AD-61 in [Architecture decisions](ARCHITECTURE_DECISIONS.md)). [AD-62 to AD-66](#technical-decisions) were decided in the review of PR #15. None of them is confirmed by the business owner or an accountant yet.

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
- A payment method can be renamed only until a payment uses it, because payments show its name. After that it is deactivated and replaced. Its kind never changes.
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
- `GET /payment-allocations` shows what was allocated from or to one invoice, bill, return, payment or opening balance, released ones included. That is how a user finds what to release.
- An allocation saved with its payment is dated when both the payment and the document exist. A later one is dated today.

### Refunds

A refund names the credits and advances that it pays out, and its amount is their sum. So it never exceeds them. It is not dated before any of them.

The credit of a return first settles its own invoice or bill (AD-65). That can be unpaid again after the return, for example because the cheque bounced. While anything is owed for it, none of the credit is refunded (`409 CREDIT_OWED`). Allocate the credit to it first. What is left then can be refunded.

### Reversal

- Always the whole payment, with a reason, dated today. The year of the payment may be closed, as only the current year changes.
- Its allocations are released: the invoices are unpaid again, or the refunded credits available again.
- A receipt or supplier payment of which part was refunded is reversed only after the refund (`409 PAYMENT_REFUNDED`, which names it).
- **A refund is reversed only if its money came back or was never paid out.** The user confirms that with `confirmMoneyReturned: true`, and the audit record keeps it. Without it, the answer is `409 REFUND_NOT_RETURNED` (AD-66).
- An invoice settled by a payment or credit is cancelled only after that is released.

### Repeated and similar payments

- `Idempotency-Key` is mandatory for everything that creates a payment or allocation. A repeated request changes nothing and returns the same record, as it is now. The key belongs to one request of one user in one business; anything else sent with it is refused with `422`. A refused request leaves its key free.
- Reversals, releases and opening balances need no key. Their record allows each of them once, so a repeated request is refused with `409` and changes nothing.
- A payment that looks like an existing one is refused with `409 POSSIBLE_DUPLICATE`, until the user sends `confirmDuplicate: true`. That means the same party, type, amount, date, method and reference, or a UPI or bank reference that any payment used before, of whatever type or party. The audit record names the similar payment.

### Opening balances

One per customer or supplier, as an amount due or an advance. A wrong one is reversed and entered again, once nothing is allocated to or from it. Its date follows the rules of payments, so old debts age from that date.

### A cheque that bounces after its advance was refunded

A customer pays 1,000.00 by cheque as an advance and gets 400.00 of it back in cash. Then the cheque bounces. The customer has 400.00 of the business.

| Step | Ledger says |
| --- | --- |
| Before the bounce | Advance of 600.00 |
| Reversing the receipt or the refund is refused, as the money is still out | Advance of 600.00 |
| The customer brings the 400.00 back. Reverse the refund with `confirmMoneyReturned` | Advance of 1,000.00 |
| Reverse the receipt | 0.00 |

So the payout cannot disappear unnoticed, and every step stays in the ledger and the audit log. The same applies to a supplier who paid back part of a payment that then failed.

> **Until the money is back, the ledger is not right.** It shows an advance of 600.00, although the customer owes 400.00. **Do not refund or allocate the rest of this advance**, and follow up the 400.00. The system does not know that the cheque bounced, so it does not prevent that. Never confirm that money came back when it did not: the confirmation is a statement of the user, which the system cannot check.

Recording the debt at once needs a [decision](#open-debt-after-a-bounced-cheque).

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
| `GET /payment-allocations` | `payments:view` |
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
| `GET /payment-methods` | `settings:view`, `payments:view`, or any permission to record a payment or refund |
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
- `POST /payments/:id/reverse` takes a `reason`, and for a refund `confirmMoneyReturned: true`.
- `POST /payment-allocations` takes `partyKind`, one `source` and `targets`.
- `GET /payment-allocations` takes `recordType` (`SALE`, `PURCHASE`, `SALES_RETURN`, `PURCHASE_RETURN`, `PAYMENT` or `OPENING_BALANCE`) and `recordId`, both mandatory, and returns pages, oldest first.
- `GET /payments` filters by `search`, `paymentType`, `status`, `customerId`, `supplierId`, `paymentMethodId`, `dateFrom` and `dateTo`.
- A statement takes `dateFrom` and `dateTo`. It returns the opening balance, totals and closing balance of the period, and a page of entries, each with the balance after it.
- `GET /outstanding/customers/:id` returns the unpaid documents, oldest first with their age in days, and all unused credits. This is what a user chooses from when allocating.

| Code | Status | Meaning |
| --- | --- | --- |
| `IDEMPOTENCY_KEY_REQUIRED`, `INVALID_IDEMPOTENCY_KEY` | 400 | The header is missing or malformed |
| `IDEMPOTENCY_KEY_REUSED` | 422 | The key was used for another request, or by another user |
| `ALLOCATION_NOT_AVAILABLE` | 400 | No such record in effect for this party |
| `ALLOCATION_REPEATED`, `ALLOCATION_EXCEEDS_PAYMENT` | 400 | The request contradicts itself |
| `ALLOCATION_TOO_HIGH`, `CREDIT_TOO_LOW` | 409 | More than is outstanding, or than is left |
| `CHEQUE_DETAILS_REQUIRED`, `CHEQUE_POST_DATED`, `CHEQUE_DATE_NOT_ALLOWED` | 400 | See [Payments](#payments) |
| `POSSIBLE_DUPLICATE` | 409 | See [Repeated and similar payments](#repeated-and-similar-payments) |
| `CREDIT_OWED` | 409 | See [Refunds](#refunds) |
| `REFUND_NOT_RETURNED` | 409 | See [Reversal](#reversal) |
| `REFUND_BEFORE_CREDIT` | 400 | The refund is dated before a credit |
| `PAYMENT_NOT_POSTED`, `PAYMENT_REFUNDED` | 409 | Already reversed, or partly refunded |
| `REFUND_ALLOCATION`, `ALLOCATION_RELEASED` | 409 | It cannot be released |
| `OPENING_BALANCE_EXISTS`, `OPENING_BALANCE_ALLOCATED`, `OPENING_BALANCE_NOT_POSTED` | 409 | See [Opening balances](#opening-balances) |
| `PAYMENT_METHOD_USED` | 409 | Payments use the method, so it keeps its name |

## Security

- **No new permission or role**, and no change to the default roles. Staff record customer receipts and view ledgers. Owners and admins do the rest.
- **Supplier amounts** follow the rule of purchase bills: without `inventory:view-cost` they are missing from the response. Staff see the entries of a supplier ledger with date, type and document, but no amount or balance.
- **Tenants.** The business comes from the session. Every query filters by it, Row-Level Security applies as well, and composite foreign keys keep references within one business. A record of another business is answered like one that does not exist.
- **Audit.** Written in the same transaction as the change: `customer-receipt.create`, `supplier-payment.create`, `customer-refund.create`, `supplier-refund.create`, `payment.reverse`, `payment-allocation.create`, `payment-allocation.release`, `opening-balance.create`, `opening-balance.reverse`, and `payment-method.create`, `.update`, `.activate` and `.deactivate`.

## Integrity and concurrency

Each operation is one transaction, repeated after a deadlock. It locks in this order:

1. idempotency key, then the business (shared)
2. credits: payments, returns, opening balances
3. what is settled: opening balances, then invoices or bills. A refund locks the invoices and bills of its returns here (shared)
4. financial year, then the customer or supplier, the payment method, and the UPI or bank reference
5. the number series, last

Limits are checked after locking. An allocation of a payment is added or released only while that payment is locked, so a reversal sees all of them.

The database checks on its own, when a transaction commits:

- The settled amounts of invoices, bills, returns, payments and opening balances equal their active allocations.
- A refund is fully allocated to the credits that it pays out.
- Every payment and opening balance has its ledger entry with the same amount, and a reversed one has the opposite entry.

How, and what it does not check, is in [AD-62](#ad-62-checks-at-commit).

## Migration

`20261226000000_payment_integrity` adds these checks and makes the names of payment methods unique whatever their case. It adds no table or column, and changes no value.

It runs in one transaction and fails without changing anything if existing rows break a rule. No released version writes payments, allocations or opening balances, so only rows entered by hand can.

**Before it**, back up the database, and look for rows that would stop it. These queries only read. Run them as a role that sees all businesses, such as a superuser:

```sql
BEGIN READ ONLY;
-- 1. Expected: 0, 0, 0 and true. Without the last one, Row-Level Security hides rows and the answers mean nothing.
SELECT (SELECT count(*) FROM payments) AS payments, (SELECT count(*) FROM payment_allocations) AS allocations,
  (SELECT count(*) FROM opening_balances) AS opening_balances,
  (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) AS sees_all_businesses;
-- 2. Expected: no rows. Payment methods of one business with the same name.
SELECT tenant_id, lower(btrim(name)) AS name, array_agg(id) AS ids FROM payment_methods GROUP BY 1, 2 HAVING count(*) > 1;
-- 3. Expected: no rows. Amounts that are settled although no payment, allocation or credit note settled them.
SELECT tenant_id, 'sale' AS record, id FROM sales s
WHERE paid_amount <> 0 OR credited_amount <> (SELECT coalesce(sum(applied_amount), 0) FROM sales_returns r
  WHERE r.tenant_id = s.tenant_id AND r.sale_id = s.id AND r.status = 'CONFIRMED')
UNION ALL SELECT tenant_id, 'purchase', id FROM purchases p
WHERE paid_amount <> 0 OR credited_amount <> (SELECT coalesce(sum(applied_amount), 0) FROM purchase_returns r
  WHERE r.tenant_id = p.tenant_id AND r.purchase_id = p.id AND r.status = 'CONFIRMED')
UNION ALL SELECT tenant_id, 'sales return', id FROM sales_returns WHERE allocated_amount <> 0
UNION ALL SELECT tenant_id, 'purchase return', id FROM purchase_returns WHERE allocated_amount <> 0;
COMMIT;
```

If anything else comes back, do not deploy. Find out where the rows come from, and decide with the business how to correct them. Never delete or rename records only to get past the migration.

**If it fails** anyway, nothing has changed, and the old version keeps working. Prisma reports only `current transaction is aborted`, so use the queries above to find the reason. It then refuses further migrations until you have corrected the reason and run:

```bash
npx prisma migrate resolve --rolled-back 20261226000000_payment_integrity
```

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

**After it**, follow the next section before anyone uses the outstanding lists.

## Invoices and bills from before the deployment

> **Warning.** After the deployment, every invoice and bill confirmed so far shows as unpaid, cash sales included. **Do not collect or pay money from the outstanding lists or ledgers until the steps below are done.** A customer who has paid could be asked again, and a supplier paid twice. Staff see the customer lists too, so tell them.

Earlier versions could not record payments, so the database does not say which invoices were paid. The migration and the seed therefore mark none as paid. What they show as unpaid is the total less the credit notes.

1. Collect the evidence: cash book, UPI and bank statements, cheques, and receipts of suppliers.
2. List what is open with `GET /outstanding/customers` and `GET /outstanding/suppliers`, and the documents of each party with `/:id`.
3. For money that was really received or paid, enter a receipt or supplier payment with its real date, method and reference, and name the invoices that it settled. Only the owner can enter one dated more than 7 days back.
4. If money was paid back for returned goods, enter the whole receipt or supplier payment, allocate only what is still outstanding, and then enter the refund from the advance that is left, with its real date. Without the refund, the system shows a credit that was already paid out. If the money was not paid back, that advance is what the customer or supplier still has.
5. If it is refused as `POSSIBLE_DUPLICATE`, check that it is another payment before you confirm. That is likely for a customer named Walk-in, with equal amounts on one day.
6. Leave an invoice without evidence unpaid, and ask the customer or supplier. Never enter a guess.
7. Compare the balance of each party with your own records. Then the lists can be used.

Enter the receipt of an old paid invoice **before** a return of its goods. Otherwise the credit note lowers the invoice that only looks unpaid, instead of becoming credit of the customer.

A mistake is corrected by [reversing](#reversal) the receipt. The invoices, their dates and their ledger entries stay as they are; only what is settled of them changes.

- **No opening balance for an invoice or bill that is in the system.** It would count twice. Opening balances are for what was owed before the first document.
- **No cancelling** of paid invoices, and no changes in the database.

There is no import. These steps need none for the invoices of a short time. If there are too many to enter by hand, an import of a list that the business has verified is a task of its own.

## Known limitations

- A cash sale is two requests, confirming and then the receipt. In between, the invoice is unpaid.
- No cash or bank accounts, so there is no balance of the drawer or a bank, and no expenses.
- **[A cheque that bounces after its advance was refunded](#a-cheque-that-bounces-after-its-advance-was-refunded).** Until the refunded money is back, the ledger still counts the cheque as received.
- Charges of the bank for a bounced cheque are not recorded.
- If a payment is saved while a statement or an outstanding list is read, its totals and rows can differ until the page is loaded again. What is saved is not affected.
- A ledger is a statement by date. An entry with an earlier date changes the balances shown after it.
- The credits in `GET /outstanding/customers/:id` are not paged.
- An opening balance needs a date in a financial year that exists, and only the current one is created automatically. An older debt gets the first day of the oldest year, so it looks younger than it is.
- The age of a purchase bill counts from its purchase date, not from the date on the supplier's invoice.
- Used idempotency keys are not deleted yet. A later cleanup must keep them for as long as a client may repeat a request.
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

### Technical decisions

AD-62 to AD-64 were decided on 2026-12-25 in the review of PR #15, as the maintainer's brief for it recommends. They are final when the PR is approved. AD-65 and AD-66 follow the maintainer's decisions of 2026-12-26.

#### AD-62 Checks at commit

| | |
| --- | --- |
| Decision | Kept. PostgreSQL refuses to commit settled amounts that differ from their allocations, a refund that is not fully covered by credits, and a payment or opening balance without its ledger entry |
| Reason | A settled amount is stored next to the allocations behind it. A mistake in the application, now or later, can then not leave the two different |
| Implementation | Deferred constraint triggers `check_settlement` and `check_posted_to_ledger`. They wait for the commit because every operation is inconsistent in between: it writes allocations first and totals after. So partial payments, several allocations at once and reversals pass, and only the result counts. If it is wrong, the whole transaction is undone |
| Financial impact | No rule changes. Wrong totals and unposted payments cannot be saved |
| Security impact | No new rights. The triggers run as the application role, so Row-Level Security limits them to the business of the transaction. That role can neither drop nor disable them |
| Not checked | Whether sales, purchases and returns are in the ledger. Their services post them, and tests compare the result. Nor settled amounts in a transaction that switches to another business before its commit, because Row-Level Security hides them by then. No request can do that: `DatabaseService.withTenant` sets the business once, when the transaction begins. Only the seed of permissions switches, and it settles nothing |
| Cost | 4 ms for a receipt, 12 ms with 7 allocations, in a business with 40,000 invoices |
| Tests | `test/payments.test.ts`: every total, also of returns, refunds, ledger entries, reversal, release, undoing, simultaneous allocations. `payments.e2e-spec.ts`: the same through the API, also with a reversal, cancellation or return at the same moment |

#### AD-63 Outstanding lists

| | |
| --- | --- |
| Decision | Kept. `payments` reads documents, returns, opening balances and ledgers of other modules for these lists, and never writes them |
| Reason | One page, sorted by balance, needs all of them in one query. Separate calls would load everything, and a table of balances would be a second truth |
| Implementation | `OutstandingService`. The balance comes from the ledger only. What is due and unused comes from confirmed documents and posted payments, with the amounts that their own modules store. Age is counted in days from the date of the document to today in the time zone of the business. No module depends on `payments`, so there is no cycle |
| Financial impact | Nothing counts twice: a receipt or credit note is a credit only as far as it is not allocated, and allocations are not in the ledger. So `balance = due - credit`, and equals the closing balance of the ledger |
| Security impact | Every table is filtered by the business of the session, with Row-Level Security as the second layer. Amounts of suppliers need `inventory:view-cost` |
| Cost | 0.1 s for the first page of 2,000 customers with 40,000 invoices, 9 ms for one customer |
| Tests | `accounting.e2e-spec.ts`: ledger, details and list agree after every step, for customers and suppliers. `payments.e2e-spec.ts`: ledger and documents agree after every test, and another business sees nothing |

#### AD-64 Idempotency keys and payment methods

| | |
| --- | --- |
| Decision | The key is mandatory for receipts, supplier payments, refunds and allocations. Whoever records or sees payments may list the payment methods, and only `settings:update` changes them. A method that payments use keeps its name (approved on 2026-12-26). To change it, deactivate the method and add another one |
| Reason | These requests have no draft, so a repeated one would post money twice. Staff need the methods to record a receipt. A payment refers to its method, so a new name would have changed the history of all its payments |
| Implementation | The key is saved in the transaction of the payment, unique per business, with a hash of user and request. A simultaneous repetition waits for the first. The method is locked while a payment uses it, and while it is renamed |
| Financial impact | One request creates at most one payment. Past payments keep the method that was recorded |
| Security impact | Permissions are checked before a repetition is answered, and the record is read again, so it shows only what the user may see now. Keys of two businesses are independent. No new permission |
| Tests | `payments.e2e-spec.ts`: every endpoint with a missing, repeated and reused key, simultaneous requests, another user and business, a withdrawn permission, a refused request. `accounting.e2e-spec.ts`: who lists and changes methods, renaming, also while a payment is being saved |

#### AD-65 Credit of a return with an unpaid invoice

| | |
| --- | --- |
| Decision | Approved on 2026-12-26. The credit of a return is not refunded while anything is owed for its own invoice or bill. The credit is allocated to it first |
| Reason | Otherwise a customer whose cheque bounced could get cash for goods that were never paid |
| Implementation | A refund locks the returns, then reads their invoices or bills under a shared lock, so that no receipt is reversed in between. More than is left, a repeated request and a second refund at the same moment are refused as before |
| Financial impact | A refund pays out only credit that is really left. An advance is not restricted by other unpaid invoices |
| Security impact | None. The same permissions |
| Tests | `payments.e2e-spec.ts`: customers and suppliers, with a partly paid invoice, together with an advance, two refunds at the same moment, and a refund and a reversal at the same moment |

#### AD-66 Reversing a refund

| | |
| --- | --- |
| Decision | A refund is reversed only with the confirmation that its money came back or was never paid out. The first of the approaches in the maintainer's brief of 2026-12-26, final when PR #15 is approved |
| Reason | After a bounced cheque, reversing the refund and then the receipt made the balance zero while the customer still had the cash |
| Implementation | `confirmMoneyReturned` in `POST /payments/:id/reverse`. Nothing is reversed automatically |
| Effect on AD-56 | None on what a reversal does: still the whole payment, dated today. A refund only needs the confirmation in addition |
| Financial impact | What was paid out stays in the books until somebody states that it is back. The debt itself is not shown before that |
| Security impact | Needs `payments:reverse` as before. The audit record names the user and the confirmation |
| Tests | `payments.e2e-spec.ts`: the whole course for a customer and a supplier, with ledger, outstanding amount, audit, repeated refund, staff and another business |

### Open: debt after a bounced cheque

To show at once that the customer owes the 400.00, one of these is needed. Both change approved rules, so neither is implemented.

| | A. The refund becomes a debt | B. A bounced cheque as an entry of its own |
| --- | --- | --- |
| What happens | The receipt is reversed although part was refunded. The refund stays, and what it paid out without cover is shown as an amount due, which a later receipt settles | The receipt stays, and a new kind of entry charges the customer the whole cheque, as an amount due |
| Balance in the example | Owes 400.00 at once | Owes 400.00 at once, if the unused 600.00 are allocated to the charge |
| Changes | AD-56 and AD-62: a refund may then be without credit, if its receipt was reversed. Outstanding lists and allocations get refunds as something to settle. No new table | AD-58: a bounced receipt is no longer reversed. New table, number series, ledger entry, permission and endpoints |
| Risk | The check at commit must allow exactly this case and nothing else | Two ways to correct a receipt. The cheque still looks received, and its invoices paid |

A is recommended. It uses the records that exist, and the ledger is right without further steps.

## To confirm with an accountant

Open. Nothing is implemented or assumed for them, and the business must follow the law on its own until they are answered:

- **Cash limits.** Legal limits on cash received or paid. The system neither checks nor warns.
- **GST on advances.** Whether tax is due when an advance is received, and which document it needs. The system records the money only.
- **Fields of receipts and refund vouchers.** Which ones are mandatory. The system prints none, and does not check for any.
