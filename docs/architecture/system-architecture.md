# System Architecture

Entry point for the Shop ERP architecture. The documents marked as implemented describe what exists; the others describe the intended design.

## Status labels

Used across `docs/architecture/` and `docs/decisions/`:

| Label | Meaning |
| --- | --- |
| **Accepted** | Already confirmed in [ARCHITECTURE_DECISIONS.md](../ARCHITECTURE_DECISIONS.md) or required by [CLAUDE.md](../../CLAUDE.md). |
| **Proposed** | Recommended design, awaiting technical approval. Unlabelled design detail in these documents is Proposed. |
| **Pending confirmation** | Needs an answer from the business owner or a later technical decision. Do not implement on an assumption. |

## Documents

| Document | Covers |
| --- | --- |
| [Frontend](frontend-architecture.md) | React application structure and patterns |
| [Backend](backend-architecture.md) | NestJS modules, layers and communication |
| [Backend foundation](backend-foundation.md) | Implemented: API conventions, database access, logging, tenant transactions |
| [Backend environment](backend-environment.md) | Environment variables |
| [Authentication](authentication.md) | Implemented: sign-in, sessions, roles and permissions |
| [Business management](business-management.md) | Implemented: business profile, settings, members, audit trail |
| [Product management](product-management.md) | Implemented: products, categories, brands, units |
| [Database](database-architecture.md) | PostgreSQL and Prisma rules |
| [Database design](database-design.md) | Implemented schema: tenancy, integrity, financial modelling |
| [Database entities](database-entities.md) | Every table, with ER diagrams |
| [Multi-tenancy](multi-tenancy-architecture.md) | Tenant context and isolation |
| [Security](security-architecture.md) | Authentication, authorization, hardening |
| [Transactions](transaction-architecture.md) | Financial and stock consistency |
| [ADR-001](../decisions/ADR-001-modular-monolith.md) | Modular monolith |
| [ADR-002](../decisions/ADR-002-postgresql-and-prisma.md) | PostgreSQL and Prisma |
| [ADR-003](../decisions/ADR-003-multi-tenancy-strategy.md) | Multi-tenancy strategy |
| [ADR-004](../decisions/ADR-004-financial-data-precision.md) | Money and quantity precision |

## Overview

One React single-page application talks to one NestJS backend over a versioned REST API. PostgreSQL is the only system of record.

```mermaid
flowchart LR
    U["Shop users"] --> SPA["React SPA"]
    SPA -->|"HTTPS, JSON, /api/v1"| API["NestJS API"]
    API -->|"Prisma"| PG[("PostgreSQL")]
    API -->|"enqueue jobs, rate limits"| R[("Redis")]
    W["NestJS worker"] -->|"consume jobs"| R
    W -->|"Prisma"| PG
    API -.->|"adapter"| EXT["External services (none confirmed)"]
    W -.->|"adapter"| EXT
```

The API and worker are two processes built from the same codebase and modules. This is still a modular monolith.

## Frontend and backend communication

- REST over HTTPS with JSON. Path versioned (`/api/v1`). Naming, validation, pagination, money and timestamp formats follow the [API standards](../DEVELOPMENT_RULES.md#api-standards).
- Date-only business values (such as an invoice date) travel as ISO 8601 dates (`YYYY-MM-DD`), not timestamps.
- State changes that are not plain create or update use an action sub-resource, for example `POST /api/v1/<documents>/{id}/confirm`.
- Requests that create financial or stock effects carry an `Idempotency-Key` header. See [Transactions](transaction-architecture.md#duplicate-submission-and-idempotency).
- Success and error bodies are defined in [Backend foundation](backend-foundation.md#requests-and-responses).

- The API publishes an OpenAPI description (Proposed; adds `@nestjs/swagger`), not exposed publicly in production.

## Database communication

Only the backend (API and worker) connects to PostgreSQL, through Prisma. Tenant-owned data is reached through one tenant-scoped transaction helper. See [Multi-tenancy](multi-tenancy-architecture.md#data-access).

## Redis and BullMQ

| Use | Notes |
| --- | --- |
| BullMQ queues | Work that may run after the response: notifications, exports, imports, scheduled checks. Which of these are needed is Pending confirmation. |
| Rate-limit counters | Shared across API instances. |
| Short-lived cache | Only when a measured need appears. None at first. |

Rules:

- Redis is never the source of truth. Losing it must not lose or corrupt business data.
- Stock, ledger and payment effects are written synchronously in the database transaction, never by a job.
- Jobs can run more than once, so handlers are idempotent.
- A job is enqueued only after the database commit. If losing a job would be unacceptable, write an outbox row in the same transaction and dispatch from it. Add the outbox when the first such job exists.
- Redis used for BullMQ needs `maxmemory-policy noeviction`.

## External service integrations

No external service is confirmed. When one is added:

- The owning module defines an interface; a provider adapter implements it. Other modules do not call the provider.
- No network call happens inside a database transaction.
- Calls have timeouts and bounded retries; incoming webhooks are authenticated and idempotent.
- Credentials come from environment configuration.

## Deployment

Hosting, backup and recovery are **Pending**. The proposed container layout is host-independent:

```mermaid
flowchart TB
    Browser["Browser"] -->|"HTTPS"| Proxy["Reverse proxy: TLS, SPA files, /api routing"]
    Proxy --> API["API container"]
    API --> PG[("PostgreSQL")]
    API --> R[("Redis")]
    Worker["Worker container"] --> R
    Worker --> PG
    Migrate["One-off migration step"] --> PG
```

- SPA and API share one origin, which avoids CORS in production and keeps cookies same-site.
- Migrations run once per release (`prisma migrate deploy`) before the new API starts, never from application startup.
- The API is stateless, so it can be replicated later.
- Health endpoints cover liveness and readiness.
- Logs are structured, carry a request identifier and contain no secrets.

## Environments

| Concern | Development | Production |
| --- | --- | --- |
| Frontend | Vite dev server, proxying `/api` | Static build behind the reverse proxy |
| PostgreSQL and Redis | Local Docker containers | Managed or self-hosted (Pending), private network only |
| Schema changes | `prisma migrate dev` | `prisma migrate deploy` |
| Data | Synthetic seed data only | Real data, backed up, restores tested |
| Secrets | Untracked `.env`; example file committed | Injected by the hosting platform or secret store |
| Errors and logs | Verbose | No internal details returned to clients |

A staging environment is recommended before real business data is used (Pending with hosting).

GitHub Actions (Accepted) runs lint, type check, tests and builds on each pull request ([continuous integration](../ci-cd/github-actions-ci.md)). Deployment automation is designed with hosting.
