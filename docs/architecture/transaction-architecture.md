# Transaction Architecture

How financial and stock data stays correct. [Purchases](purchase-management.md), [stock](inventory-management.md) and [sales](../modules/sales-dispatch-management.md#concurrency-and-integrity) implement these rules. So do [payments](../accounting-financial-management.md#integrity-and-concurrency).

The **safety rules** are Accepted where they come from [CLAUDE.md](../../CLAUDE.md): transactions for critical operations, no deletion of confirmed transactions, movement history, no overselling. The **mechanisms** are Proposed. The **business workflows** below are illustrations and are Pending confirmation.

## Core rules

1. One business operation is one database transaction: document, stock movements, balances, ledger entries, audit and idempotency record commit together or not at all.
2. No network calls, queue calls or user waits inside a transaction. Jobs are enqueued after commit.
3. Confirmed records are not edited or deleted; corrections are new reversing records. The one exception is the [correction of a confirmed purchase bill](../modules/business-owner-requirements.md#correction-history): the bill and its lines change in place, the version before is kept, and stock and ledger get new records for the difference.
4. Balances are derived from append-only history and updated in the same transaction.
5. The server recalculates all totals; client totals are never trusted.

## Isolation and locking

- Isolation level: `READ COMMITTED` with explicit row locks (`SELECT ... FOR UPDATE`). Chosen over `SERIALIZABLE` everywhere because conflicts are predictable and need fewer retries.
- Read values used in a decision **after** locking the row.
- Acquire locks in one fixed order to avoid deadlocks:
  1. Idempotency record
  2. Business (shared), because its state and time zone decide the result
  3. Documents, each kind sorted by ID: first what gives credit (payments, returns, opening balances), then what it settles or what is returned (refunds, opening balances, sales, purchases)
  4. Financial year (shared, so it cannot close mid-posting)
  5. Supplier or customer (shared, but a payment or opening balance excludes others of the same party), or the expense category (shared); then the payment method (shared) and the UPI or bank reference. Equal expenses or transfers exclude each other here
  6. Products, then their units, each sorted by ID, so that [what a movement relies on](product-management.md#for-the-inventory-module) cannot change. A posting takes `FOR NO KEY UPDATE` on products, so that movements of a product exclude each other without blocking foreign key checks. A draft of a purchase or return takes `FOR SHARE`, and one of a stock adjustment the same lock as a posting
  7. Stock balance rows, sorted by product then batch
  8. Cash and bank accounts, sorted by ID. Money in and bank payouts share them. A payout from a cash account, an opening balance and a change of the account take `FOR NO KEY UPDATE`
  9. Document number counter, last, to keep it locked briefly
- A missing balance row is created with `INSERT ... ON CONFLICT DO NOTHING` before locking.
- A posting transaction may take 20 seconds and wait 8 seconds for a lock. A deadlock is retried, at most 3 attempts in all. Then, or after a lock timeout, the answer is `409 CONCURRENT_CHANGE`.

## Duplicate submission and idempotency

Two independent protections:

- **Idempotency key.** The client sends `Idempotency-Key` per user intent. It is mandatory for payments, allocations, expenses, account transfers and account adjustments, which have no draft. The server stores it, unique per tenant, with the operation, a hash of the request and the user, and the ID of the affected record, in the same transaction as the work. A repeated request reads the record again, so it shows only what the user may see now.
- **State guard.** Status changes are conditional (`... WHERE id = ? AND status = 'DRAFT'`); zero rows updated means someone else already acted.

```mermaid
flowchart TD
    A["Request with key"] --> B["Begin, insert key with ON CONFLICT DO NOTHING"]
    B --> C{"Inserted?"}
    C -->|"Yes"| D["Do the work, store result, commit"]
    C -->|"No"| E{"Same request hash?"}
    E -->|"Yes"| F["Return stored result"]
    E -->|"No"| G["Reject with 422"]
    D -->|"Failure"| H["Rollback removes the key, retry is allowed"]
```

A concurrent duplicate waits on the unique index until the first transaction finishes.

## Stock consistency

- `stock movement` rows are the source of truth: signed quantity, product, batch, source document line.
- A stock balance per product (and batch) is updated in the same transaction, never set directly by a user. An adjustment is itself a movement with a reason.
- Overselling is prevented by locking the balance row and checking availability, with a `CHECK (quantity >= 0)` constraint as a backstop. Whether negative stock is ever allowed is Pending confirmation; the default is no.
- Batch allocation happens inside the confirming transaction. Selection rule (for example first-expiry-first-out or manual) and sale of expired stock are Pending confirmation.

## Ledger consistency

- Only `accounting` posts ledger entries, synchronously, inside the caller's transaction.
- Each entry references its source document; a unique constraint stops the same source posting twice.
- If double-entry accounting is adopted (Pending confirmation), each posting must balance before commit.
- Posting into a closed financial year is rejected.

## Operations

| Operation | Inside one transaction | Guards |
| --- | --- | --- |
| Purchase confirmation | Status, batches, stock-in movements, balances, supplier ledger | Draft only |
| Purchase correction | Bill and lines, history, batches, movements and ledger entry for the difference, balances, average cost | Confirmed only; 30 days; the revision that was seen; no return or payment on the bill |
| Sales confirmation | Status, number, batch allocation, stock-out movements, balances, customer ledger | Draft only; stock available; the [reviewed version](../modules/sales-dispatch-management.md#confirming-the-version-that-was-reviewed) for an exceptional discount or an old date |
| Customer receipt | Receipt, customer ledger, any allocations | Positive amount; not a [possible duplicate](../accounting-financial-management.md#repeated-and-similar-payments) |
| Supplier payment | Payment, supplier ledger, any allocations | The same |
| Payment allocation | Allocation rows, invoice settled amounts | Total allocated ≤ payment amount and ≤ each invoice's outstanding; same party |
| Sales return | Return document, stock-in movements, ledger credit, what can still be dispatched | Cumulative returned ≤ sold, per original line; no contradiction with a later dispatch |
| Dispatch | Dispatch, dispatched quantity | Cumulative dispatched ≤ dispatchable, per original line |
| Cancellation of a dispatch | Status, dispatched quantity, what can still be dispatched | Active; no return of its lines after it |
| Purchase return | Return document, stock-out movements, ledger debit | Cumulative returned ≤ purchased; stock available |
| Financial reversal | Reversing records linked to the original, original marked reversed | One reversal per original |

Stock leaves at confirmation, returns reference an invoice, and a return against a paid invoice leaves customer credit ([Sales and dispatch](../modules/sales-dispatch-management.md)). A cash sale and its receipt are two requests for now (AD-55).

```mermaid
sequenceDiagram
    participant S as SalesService
    participant D as PostgreSQL
    participant I as InventoryService
    participant L as AccountingService
    S->>D: Begin, record idempotency key
    S->>D: Lock sales document and check draft
    S->>D: Lock financial year and check open
    S->>I: Issue stock (tx)
    I->>D: Lock balances, check, insert movements
    S->>L: Post entries (tx)
    L->>D: Insert ledger entries
    S->>D: Take next number, mark confirmed, audit
    S->>D: Commit
```

Any error rolls back everything, including the number taken, so a failure leaves no partial data and no number gap.

## Reversals

- A reversal mirrors the original stock and ledger effects with new rows, a reason, the user and the date. Originals stay unchanged apart from status and reversal link.
- Allocations are released before the underlying payment or invoice is reversed.
- A reversal that would make stock negative (for example cancelling a purchase whose goods were sold) is rejected.
- Owners and admins reverse payments (AD-56) and cancel sales (AD-46). Rules for purchases and returns are open ([OQ-16](../requirements/open-questions.md#oq-16-cancellation-rules)).

## Reconciliation

Read-only checks, run on demand and later on a schedule:

| Check | Must hold |
| --- | --- |
| Stock | Balance = sum of movements, per product and batch |
| Settlement | Invoice settled amount = sum of its net allocations |
| Allocation | Net allocations of a payment ≤ its amount |
| Ledger | Every confirmed document has its entries; party balance = sum of entries |
| Cash and bank | Every payment, expense, transfer and adjustment has its account entries. No balance is stored |

A mismatch is reported and investigated. It is never corrected by overwriting; fixes are recorded adjustments.

## Testing

Concurrency tests run parallel requests against real PostgreSQL: two sales of the last unit, two allocations to one invoice, the same key twice, and a failure midway that must leave no rows.
