# ADR-002: PostgreSQL and Prisma

## Status

**Accepted** (AD-04, AD-05). The conventions in [Database architecture](../architecture/database-architecture.md) are **Proposed**.

## Context

Financial and stock data need strong integrity, exact decimal types, row locking and versioned schema changes, with type safety in TypeScript.

## Decision

Use PostgreSQL as the only system of record and Prisma for data access and migrations. Use parameterized raw SQL where Prisma cannot express what is needed (row locks), and hand-edit migration SQL for constraints and policies outside the Prisma schema.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| MySQL | No Row-Level Security |
| MongoDB | Data is relational and needs constraints across records |
| TypeORM | Weaker query type safety |
| Drizzle or Kysely | Closer to SQL and better for locking; Prisma already chosen for its schema and migration workflow |

## Advantages

- ACID transactions, `NUMERIC`, constraints and RLS.
- Generated types and reviewable migrations.

## Disadvantages

- No built-in `FOR UPDATE`; some logic is raw SQL and loses type safety.
- Some database features live only in migration SQL, outside the Prisma schema.
- Interactive transactions have short default timeouts and hold a connection.

## Consequences

- Raw SQL is confined to the data access code of the owning module and covered by integration tests.
- Tests run against real PostgreSQL, not a substitute.

## Open questions

- PostgreSQL version (Pending confirmation; this design assumes 15 or later).
- Connection pooler and hosting (Pending confirmation).
