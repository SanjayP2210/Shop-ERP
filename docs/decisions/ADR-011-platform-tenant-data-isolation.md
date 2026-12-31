# ADR-011: Platform and tenant data isolation

## Status

**Approved** by the maintainer on 2026-12-28. Role, grants and guards are implemented (R-A), the connection is not. [Approval](#approval), [revisions](#revisions).

## Context

The API signs in to PostgreSQL with one restricted role (`shop_erp_app`). Tenant-owned tables have forced Row-Level Security ([ADR-003](ADR-003-multi-tenancy-strategy.md)). `users`, `businesses`, `business_memberships` and the session tables have no policy.

## Decision

- A second group role, `shop_erp_platform`, with its login `shop_erp_platform_api`, used only by the platform module and its commands, through their own connection. Neither inherits from the business roles.
- It has column-level grants on platform tables, on the registry and identity data it manages, and on the configuration of a new business. It has **no grant** on any table of products, stock, parties, documents, payments, ledgers, account entries or expenses, nor on business sessions or password reset tokens.
- Because it manages identities and can set any tenant, [triggers and restrictive RLS policies](../architecture/platform-super-admin-database-design.md#guards) are designed to refuse it in a business that an owner has activated. This is [tested](../architecture/platform-super-admin-database-design.md#proof-by-tests), and does not cover code that uses the business connection (NF-04).
- The business role has no grant on platform identity, and cannot read the platform log. With support access it may insert one kind of row there.
- Platform-owned tables that refer to a business use `business_id`, not `tenant_id`, which keeps its meaning of "tenant-owned".
- One schema, `public`. No `SECURITY DEFINER` function and no view without `security_invoker`; tests enforce it.
- No role is a superuser or has `BYPASSRLS`, and neither application role owns anything. The startup check covers both connections.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| One role for everything | A mistake or SQL injection in a business path could create a platform administrator. Rejected |
| `BYPASSRLS` for platform work | Every platform bug would expose every business. Rejected |
| A separate platform database | Creating a business could not be one transaction. Rejected |
| A separate platform process | Better containment, more to deploy. Can follow later without schema changes |

## Advantages

- The platform connection cannot read business records directly: PostgreSQL refuses it.
- Grants alone would not stop it from creating a way in, because it manages identities. The guards block the known ways; a way not thought of depends on code and review.

## Disadvantages

- A second connection pool, secret and role to provision.
- One process holds both connections, so this does not protect against a compromised server.

## Consequences

- Existing installations need both roles created by an operator before the migration: `01-roles.sh` runs only on an empty volume.
- `staging.sh` compares the list of roles exactly and must be updated in the same release.

## Open questions

- None. [OD-05](../architecture/platform-super-admin-architecture.md#decided) is decided: separate roles.

## Approval

Approval records the direction. It does not approve implementation: each task needs its own approval. The maintainer's requirements:

- A separate PostgreSQL role and connection, with separate credentials, for the platform: `shop_erp_platform`. `shop_erp_app` stays for business operations.
- The platform role has no direct access to business operational data, such as sales, purchases, payments, ledgers and inventory.
- Grants are least privilege.
- Tests run with the real PostgreSQL roles, not only a superuser, and cover RLS, triggers, grants and cross-tenant isolation.
- No security guarantee is claimed until tests demonstrate it.

**Runtime connection: one process with two connections, decided on 2026-12-31 and built in R-B ([OD-16](../architecture/platform-super-admin-architecture.md#decided)).** Before that: R-A creates the role and grants and validates them with restricted credentials in controlled tests. It opens no runtime connection. Statements above about the platform module, the startup check, a second connection pool and one process holding both connections describe one option, not a decision.

## Revisions

| Date | Change |
| --- | --- |
| 2026-12-28 | First version, then changes from the first security review |
| 2026-12-28 | Task 1.1: group and login roles; column grants; guards independent of the tenant setting |
| 2026-12-28 | Task 1.2: claim about activated businesses limited to what the guards cover |
| 2026-12-28 | Approved, with OD-05 |
| 2026-12-28 | OD-16 deferred: no runtime connection in R-A. Role, grants and guards unchanged |
| 2026-12-28 | The maintainer decided NF-04: `shop_erp_app` loses `INSERT` on `businesses` and `users`. Its other rights stay |
| 2026-12-31 | OD-16 decided: one process holds both connections |
