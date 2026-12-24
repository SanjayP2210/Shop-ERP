# ADR-003: Multi-Tenancy Strategy

## Status

**Accepted** (AD-10, 2026-12-24), including Row-Level Security from the first migration.

## Context

The first release serves one business, and others must be added later without redesign. Data of one business must never be visible to another.

## Decision

Shared database and shared schema with `tenant_id` on tenant-owned tables, tenant derived from the authenticated session, application-level scoping, composite tenant-aware constraints and PostgreSQL RLS as a second layer. Details: [Multi-tenancy architecture](../architecture/multi-tenancy-architecture.md).

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Shared schema, application filtering only | One missed filter leaks data |
| Schema per tenant | Migrations multiply per tenant; awkward with Prisma |
| Database per tenant | Strongest isolation, but provisioning, migration and cost overhead are not justified |
| Single-tenant now, convert later | Expensive and risky retrofit; contradicts AD-09 |

## Advantages

- One migration and deployment for all businesses.
- Low cost per business.
- Two independent isolation layers.

## Disadvantages

- Every tenant-owned query needs a transaction that sets the tenant.
- More migration work (policies, grants, composite keys).
- Restoring or exporting a single business is harder.
- Heavy use by one business can affect others.

## Consequences

- Separate application and migration database roles.
- Isolation tests are mandatory for every tenant-owned feature.
- Moving a large customer to its own database later remains possible because all rows carry `tenant_id`.

## Open questions

- Will one user belong to several businesses? The schema allows it; whether the product offers it is Pending confirmation.
- Is platform-level administration needed, and who performs it? (Pending confirmation)
- Which reference data is shared and which is per business? (Pending confirmation)
- Is RLS overhead acceptable? Measure in Phase 1.
