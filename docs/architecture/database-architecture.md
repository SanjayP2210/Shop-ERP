# Database Architecture

PostgreSQL with Prisma (Accepted, [ADR-002](../decisions/ADR-002-postgresql-and-prisma.md)). This document sets rules. The implemented schema is described in [Database design](database-design.md). Status labels are defined in [System Architecture](system-architecture.md#status-labels).

## Principles

- The database enforces integrity (keys, uniqueness, checks), not only the application.
- Normalize by default. Store derived values (totals, stock balance, settled amount) only when updated in the same transaction and reconcilable from source rows.
- Confirmed documents keep a snapshot of values that may later change in master data (names, rates, tax details), so history does not move.
- Money and quantities use `NUMERIC`, never floating-point types ([ADR-004](../decisions/ADR-004-financial-data-precision.md)).
- Instants are `timestamptz` in UTC. Business dates are `date`, determined in the business's time zone.
- Table and column names are `snake_case`, mapped from Prisma names.

## Prisma responsibilities

| Prisma handles | Needs hand-written SQL |
| --- | --- |
| Typed queries, relations, transactions | Row locks (`SELECT ... FOR UPDATE`) via `$queryRaw` |
| Schema and generated migrations | `CHECK` constraints, partial indexes, `NULLS NOT DISTINCT`, RLS policies, grants, added to migration SQL |

Raw queries use parameterized tagged templates only. `$queryRawUnsafe` with user input is prohibited.

## Keys and relationships

- Surrogate primary keys, UUID (version 7, for index locality). Business numbers such as invoice numbers are separate, unique columns.
- Tenant-owned tables have a non-null `tenant_id`.
- Foreign keys for every relationship. Between tenant-owned tables they are composite, `(tenant_id, x_id)` referencing `(tenant_id, id)`, so a row cannot point into another business.
- Delete behaviour is `RESTRICT` by default. Cascade only from a draft to its own lines.

## Unique constraints

- Scoped by tenant: `(tenant_id, <business key>)`.
- Document numbers are unique per tenant and series; the numbering rules are Pending confirmation.
- Where a key column is nullable (for example a stock balance with no batch), use `NULLS NOT DISTINCT` or partial unique indexes. A plain unique index allows duplicate `NULL` rows.

## Indexing

- PostgreSQL does not index foreign keys automatically; index them.
- Tenant-owned tables lead composite indexes with `tenant_id`, matching real filters, for example `(tenant_id, document_date)`.
- Add other indexes, such as partial ones, in response to actual queries, checked with `EXPLAIN`. A trigram index for name search [does not work under Row-Level Security](product-management.md#search-performance).

## Deletion policy

| Data | Policy |
| --- | --- |
| Master data (party, product) | Deactivate or archive; hard delete only if never referenced. Archived business keys are not reused |
| Unconfirmed drafts | May be hard deleted (Pending confirmation) |
| Confirmed financial documents | Never deleted; cancel or reverse |
| Stock movements, ledger entries, audit logs | Append-only; no update or delete |

The application database role has no `UPDATE` or `DELETE` privilege on append-only tables.

## Transaction boundaries

One business operation is one database transaction, owned by the service that handles the use case. Locking and isolation are defined in [Transactions](transaction-architecture.md).

## Migrations

Follow the [migration standards](../DEVELOPMENT_RULES.md#database-migration-standards). In addition:

- Migrations run under a separate role that owns the schema; the application role cannot alter it.
- For changes to live data, expand first, backfill, then remove in a later release.
- CI applies all migrations to an empty database.

## Audit data

- Mutable tables record created and updated time and user.
- The `audit` module records who did what, when, in which tenant, on which record, with the request ID and before/after values for sensitive changes. It is written in the same transaction as the change.
- Never store passwords, tokens or other secrets in audit data.
- Retention period is Pending confirmation by an accountant ([AL-08](../audit-log-read-api-scope.md#al-08-retention)). Nothing is deleted until then.

## Entities needing business confirmation

These are candidates, not approved entities. No fields are defined until confirmed.

| Area | Open question |
| --- | --- |
| Parties | Can one party be both supplier and customer? Required identifiers? |
| Products | Units and conversions, variants (size), price levels, tax attributes |
| Batches | Which products need batch or expiry? Is batch cost tracked? |
| Stock | More than one location? Negative stock ever allowed? Valuation method |
| Purchases and sales | Document types (order, challan, invoice), statuses, returns, cancellation |
| Dispatch | Whether it exists as a record, and whether stock moves at invoice or dispatch |
| Tax | GST handling and where tax details are captured |
| Payments | Methods, advances, unallocated amounts, cheque handling |
| Accounting | Party ledgers only, or full double-entry with a chart of accounts |
| Financial year | Start, closing and reopening rules |
| Users | Roles; can one user belong to several businesses? |
| Opening data | Opening stock and balances, data migration |
