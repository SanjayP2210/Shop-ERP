# Multi-Tenancy Architecture

A tenant is one independent business. The multi-tenant direction is Accepted (AD-09). The isolation model below is Accepted ([ADR-003](../decisions/ADR-003-multi-tenancy-strategy.md)).

**Model:** one PostgreSQL database and one schema, a `tenant_id` column on every tenant-owned table, application-level scoping, composite tenant-aware constraints, and Row-Level Security (RLS) as a second line of defence.

## Data ownership

| Class | Examples | Tenant column | RLS |
| --- | --- | --- | --- |
| Tenant-owned | Master data, documents, stock, ledgers, settings, audit logs | Required | Yes |
| Identity | Users, credentials, sessions, memberships | Membership and session carry it | No: read before the tenant is known; accessed only by `auth` and `access` |
| Platform/global | Tenant registry, permission definitions, shared reference lists | None | No: the registry is accessed only by [`tenants`](business-management.md#tenant-isolation) and `access` |
| Platform-owned | Platform administrators and audit log, owner invitations | None; `business_id` where one is concerned | No: protected by [grants and triggers](platform-super-admin-database-design.md#guards) |

Security events that occur before a tenant is known, such as a failed sign-in, go to a platform-level security log, not the tenant audit log.

Units belong to a business ([AD-26](../ARCHITECTURE_DECISIONS.md)). Whether other reference lists, such as tax rates, are global or per business is Pending confirmation. New tables are tenant-owned unless there is a stated reason.

## Tenant identification and context

The tenant comes only from the authenticated session. A tenant ID in a body, query, path or header is never used to scope data.

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Auth guard
    participant A as access module
    participant S as Service
    participant D as PostgreSQL
    C->>G: Request with access token
    G->>G: Verify token, read session tenant
    G->>A: Check active membership and tenant status
    A-->>G: Permissions
    G->>S: Request context with user and tenant
    S->>D: BEGIN, set app.tenant_id
    S->>D: Query filtered by tenant_id
    D-->>S: Rows allowed by filter and RLS
    S->>D: COMMIT
```

One user may belong to several businesses (AD-17). Switching is a server operation that verifies membership and issues a new token; see [Authentication](authentication.md#businesses-and-tenant-context). A subdomain per business, if added, is only a hint checked against membership.

## Data access

- A single helper in `database/` runs work in a transaction, sets the tenant for that transaction and passes the transaction client to the caller. Feature modules do not receive the unscoped Prisma client.
- It fails if there is no tenant context.
- Implemented as `TenantDatabase.run`, which takes the tenant from the request context and uses `DatabaseService.withTenant`; see [Authentication](authentication.md#database-access-in-business-modules).
- Queries still filter by `tenant_id` explicitly, taken from the context. RLS is the backstop, not the primary filter.
- A Prisma client extension that injects the filter is not relied on: query extensions do not intercept nested operations or raw SQL.

## Composite constraints

Unique keys are `(tenant_id, ...)` and foreign keys are composite, as in [Database](database-architecture.md#keys-and-relationships). This matters because PostgreSQL's referential integrity checks bypass RLS.

## Application-level isolation versus RLS

| | Application only | With RLS |
| --- | --- | --- |
| Missed filter | Leaks data | Returns no foreign rows |
| Raw SQL and reports | Each must be correct | Covered |
| Cost | Simple | Transaction per operation, policy per table, extra database role |
| Debugging | Easy | Filtering is less visible |

RLS is recommended from the first tenant-owned table: a financial system's worst failure is cross-business exposure, and retrofitting it later means auditing every query.

### RLS requirements

- Set the tenant with `set_config('app.tenant_id', <id>, true)`, which lasts only for the transaction and so is safe with connection pooling. Never use a session-level `SET`.
- Policies define both `USING` and `WITH CHECK`, and compare against `NULLIF(current_setting('app.tenant_id', true), '')::uuid`, so a missing setting denies access instead of erroring.
- The application role is not the table owner, not a superuser and has no `BYPASSRLS`. Also use `FORCE ROW LEVEL SECURITY`.
- Views need `security_invoker` (PostgreSQL 15 or later). Materialized views are not protected by RLS.
- Platform administration across tenants, if needed, uses a separate, audited path and role. [The role](../decisions/ADR-011-platform-tenant-data-isolation.md) exists, its connection does not: it gets [no grant on business records](platform-super-admin-database-design.md#grants) and does not bypass RLS.

## Background jobs

- The server puts `tenantId` in the job payload at enqueue time; it is never copied from client input.
- The worker checks the tenant is active, establishes context and uses the same data helper.
- Scheduled jobs list tenants from the registry and process one tenant per job.
- Cache keys, file paths and rate-limit keys that hold tenant data include the tenant ID.

## Cross-tenant access prevention

- Another tenant's record returns `404`, the same as a missing one.
- IDs referenced in a request body (product, customer) are looked up within the tenant before use.
- Exports and reports run under the same context.
- Logs record the tenant ID for investigation.

## Isolation testing

Integration tests against PostgreSQL, using the non-owner application role and at least two tenants:

- Each endpoint: tenant B cannot read, list, update or act on tenant A's records.
- Referencing tenant A's IDs in tenant B's writes is rejected.
- A query with no tenant context returns nothing and writes nothing.
- A query deliberately missing the filter still returns no foreign rows.
- Jobs affect only their own tenant.
- A schema check fails the build if a table with `tenant_id` lacks an RLS policy.
