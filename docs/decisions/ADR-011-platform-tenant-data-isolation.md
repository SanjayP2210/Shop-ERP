# ADR-011: Platform and tenant data isolation

## Status

**Proposed** (2026-12-28). Not implemented.

## Context

The API signs in to PostgreSQL with one restricted role (`shop_erp_app`). Tenant-owned tables have forced Row-Level Security ([ADR-003](ADR-003-multi-tenancy-strategy.md)). `users`, `businesses`, `business_memberships` and the session tables have no policy.

## Decision

- A second database role, `shop_erp_platform`, used only by the platform module, through its own connection.
- It has grants on platform tables, on the registry and identity tables it manages, and on the configuration tables a new business needs. It has **no grant** on any table of products, stock, parties, documents, payments, ledgers, accounts entries or expenses.
- The tenant role has no grant on platform identity tables and cannot read the platform audit log. With support access it may insert one kind of row there: an owner's decision for its own business.
- Platform-owned tables that refer to a business use `business_id`, not `tenant_id`, which keeps its meaning of "tenant-owned". Where the tenant role must read such a table (support grants), it gets its own RLS policy.
- Neither role is a superuser, the owner of the schema or has `BYPASSRLS`. The startup check applies to both.

The grants are listed in the [database design](../architecture/platform-super-admin-database-design.md#database-roles-and-grants).

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| One role for everything | A mistake or SQL injection in a business path could create a platform administrator. Rejected |
| `BYPASSRLS` for platform work | Every platform bug would expose every business. Rejected |
| A separate platform database | Creating a business could not be one transaction. Rejected |
| A separate platform process | Better containment, more to deploy. Can follow later without schema changes |

## Advantages

- The platform connection cannot read business records directly: PostgreSQL refuses it.
- It does not stop platform code from creating a way in, because it manages identities. Column grants and triggers ([database design](../architecture/platform-super-admin-database-design.md#guards-on-the-platform-role)) block the known ways; the rest depends on code and review.

## Disadvantages

- A second connection pool, secret and role to provision.
- One process holds both connections, so this does not protect against a compromised server.

## Consequences

- Existing installations need the role created by an operator before the migration: `01-roles.sh` runs only on an empty volume.
- `staging.sh` compares the list of roles exactly and must be updated in the same release.

## Open questions

- None beyond [OD-05](../architecture/platform-super-admin-architecture.md#open-decisions).
