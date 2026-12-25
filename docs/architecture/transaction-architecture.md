# Transaction Architecture

How financial and stock data stays correct. Nothing here is implemented.

The **safety rules** are Accepted where they come from [CLAUDE.md](../../CLAUDE.md): transactions for critical operations, no deletion of confirmed transactions, movement history, no overselling. The **mechanisms** are Proposed. The **business workflows** below are illustrations and are Pending confirmation.

## Core rules

1. One business operation is one database transaction: document, stock movements, balances, ledger entries, audit and idempotency record commit together or not at all.
2. No network calls, queue calls or user waits inside a transaction. Jobs are enqueued after commit.
3. Confirmed records are not edited or deleted; corrections are new reversing records.
4. Balances are derived from append-only history and updated in the same transaction.
5. The server recalculates all totals; client totals are never trusted.

## Isolation and locking

- Isolation level: `READ COMMITTED` with explicit row locks (`SELECT ... FOR UPDATE`). Chosen over `SERIALIZABLE` everywhere because conflicts are predictable and need fewer retries.
- Read values used in a decision **after** locking the row.
- Acquire locks in one fixed order to avoid deadlocks:
  1. Idempotency record
  2. Source documents (by ID)
  3. Financial year (shared lock, so it cannot close mid-posting)
  4. Products, then their units (shared locks, each sorted by ID), so that [what a movement relies on](product-management.md#for-the-inventory-module) cannot change
  5. Stock balance rows, sorted by product then batch
  6. Money rows: invoices being settled, accounts with a stored balance (sorted by ID)
  7. Document number counter, last, to keep it locked briefly
- A missing balance row is created with `INSERT ... ON CONFLICT DO NOTHING` before locking.
- On deadlock or serialization failure (Prisma `P2034`, or the equivalent raw query error), retry the whole transaction a few times, then return `409`.
- Set lock and transaction timeouts.

## Duplicate submission and idempotency

Two independent protections:

- **Idempotency key.** The client sends `Idempotency-Key` per user intent. The server stores it, unique per tenant, with the operation, a request hash and the result, in the same transaction as the work.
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
| Sales confirmation | Status, number, batch allocation, stock-out movements, balances, customer ledger | Draft only; stock available |
| Customer receipt | Receipt, cash or bank transaction, customer ledger, any allocations | Positive amount |
| Supplier payment | Payment, cash or bank transaction, supplier ledger, any allocations | Positive amount; account balance rule Pending |
| Payment allocation | Allocation rows, invoice settled amounts | Total allocated ≤ payment amount and ≤ each invoice's outstanding; same party |
| Sales return | Return document, stock-in movements, ledger credit | Cumulative returned ≤ sold, per original line |
| Purchase return | Return document, stock-out movements, ledger debit | Cumulative returned ≤ purchased; stock available |
| Financial reversal | Reversing records linked to the original, original marked reversed | One reversal per original |

Whether confirmation also records payment (cash sale), whether returns must reference an invoice, how returns against paid invoices become credit, and when stock leaves (invoice or dispatch) are Pending confirmation.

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
- Who may reverse, and time limits, are Pending confirmation.

## Reconciliation

Read-only checks, run on demand and later on a schedule:

| Check | Must hold |
| --- | --- |
| Stock | Balance = sum of movements, per product and batch |
| Settlement | Invoice settled amount = sum of its net allocations |
| Allocation | Net allocations of a payment ≤ its amount |
| Ledger | Every confirmed document has its entries; party balance = sum of entries |
| Cash and bank | Stored balance, if any, = sum of transactions |

A mismatch is reported and investigated. It is never corrected by overwriting; fixes are recorded adjustments.

## Testing

Concurrency tests run parallel requests against real PostgreSQL: two sales of the last unit, two allocations to one invoice, the same key twice, and a failure midway that must leave no rows.
