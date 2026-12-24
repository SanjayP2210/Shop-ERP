# Architecture Decisions

Technical decisions below are confirmed. Business requirements are **not** yet approved by the business owner (Vipul).

## Confirmed technical decisions

| ID | Decision | Purpose and consequences |
| --- | --- | --- |
| AD-01 | React 19 + Vite for the frontend | Single-page application with a fast build. Uses Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form and Zod. |
| AD-02 | NestJS on Node.js for the backend | Module system and dependency injection. Exposes a REST API. |
| AD-03 | TypeScript across frontend and backend | One language with strict type checking. |
| AD-04 | PostgreSQL as the database | Relational integrity and transactions for financial and stock data. |
| AD-05 | Prisma ORM | Typed database access and versioned migrations. |
| AD-06 | Redis + BullMQ | Background job processing. |
| AD-07 | Docker | Consistent environments. |
| AD-08 | Modular monolith | One deployable backend with clear module boundaries, avoiding the overhead of microservices. |
| AD-09 | Multi-tenant SaaS direction | One shop at first, but data access is tenant-aware from the start. |

GitHub Actions is the chosen CI/CD tool.

## Detailed records

Design documents start at [system architecture](architecture/system-architecture.md). They contain proposals that do not change the pending items below until approved.

- [ADR-001 Modular monolith](decisions/ADR-001-modular-monolith.md): accepted (AD-08)
- [ADR-002 PostgreSQL and Prisma](decisions/ADR-002-postgresql-and-prisma.md): accepted (AD-04, AD-05)
- [ADR-003 Multi-tenancy strategy](decisions/ADR-003-multi-tenancy-strategy.md): proposed
- [ADR-004 Financial data precision](decisions/ADR-004-financial-data-precision.md): proposed representation

## Pending technical decisions

- Tenant isolation model (for example shared tables with a tenant key, or separate schemas or databases).
- Authentication and session mechanism.
- Monetary representation: `Decimal` or integer minor units, and rounding rules.
- Repository layout and package manager.
- Node.js, PostgreSQL and Redis versions.
- Test frameworks and tooling.
- Hosting, environments, backup and recovery.

## Pending business decisions

These are open questions for the business owner, not agreed requirements. Recommended defaults are in [Open questions](requirements/open-questions.md), which also lists [architecture gaps](requirements/open-questions.md#architecture-gaps) to resolve.

- Full scope and priority of features for the first release.
- User roles and permissions, including what the owner and staff may each do.
- Tax and GST handling, invoice format and numbering.
- Product details, units of measure and which products need batch or expiry tracking.
- Purchase, sales, return and cancellation workflows.
- Credit terms, payment methods and payment allocation.
- Dispatch process.
- Inventory valuation method and handling of expired or damaged stock.
- Accounting scope and financial year rules.
- Required reports and dashboards.
- Migration of existing data and opening balances.
- Printing, hardware, language and offline needs.
- SaaS timing, pricing and onboarding.

## Recording changes

Add new decisions with the next ID. When a pending item is decided, move it to the confirmed list with the date and who approved it. Mark replaced decisions as superseded instead of deleting them.
