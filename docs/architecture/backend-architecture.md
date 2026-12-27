# Backend Architecture

NestJS modular monolith on Node.js with TypeScript (strict), REST and Prisma (Accepted, [ADR-001](../decisions/ADR-001-modular-monolith.md)). Status labels are defined in [System Architecture](system-architecture.md#status-labels). What exists so far is described in [Backend foundation](backend-foundation.md).

## Module boundaries

A module owns its tables. Only the owner writes them; others go through its exported service. Workflows inside a module are Pending confirmation.

| Area requested | Module | Owns | Boundary decision |
| --- | --- | --- | --- |
| Authentication | `auth` | Credentials, sessions, tokens | Separate: security-sensitive and runs before tenant context |
| Users and permissions | `access` | Users, memberships, roles, permissions | Separate from `auth`: who you are versus what you may do |
| Tenant management | `tenants` | Business registry, profile, time zone, currency and lifecycle | Separate: platform-level data. One table, so one owner |
| Company settings, financial year | `settings` | Payment methods, financial years, document number series, idempotency keys | Merged: small, related configuration |
| Suppliers | `suppliers` | Supplier master data | Separate. Whether one party can be both supplier and customer is Pending confirmation |
| Customers | `customers` | Customer master data | Separate, as above. Rules that both share are in `parties`, which owns no table |
| Products, categories, brands | `catalog` | Products, categories, brands, units | Merged: categories and brands have no independent behaviour |
| Purchases | `purchases` | Purchase documents, purchase returns | Returns share the document's rules |
| Sales | `sales` | Sales documents, sales returns | As above |
| Inventory, batch management | `inventory` | Stock movements, balances, batches | Merged: batch rules cannot be enforced apart from stock |
| Receipts, payments | `payments` | Receipts, supplier payments, refunds, allocations; outstanding queries | Merged: one set of allocation rules for both directions |
| Accounting | `accounting` | Ledger entries, statements, opening balances | Separate: the single place that posts to ledgers. No double entry |
| Cash and bank | `cash-bank` | Cash and bank accounts, their entries, transfers, adjustments, default accounts of payment methods | Separate: the single place that moves money in an account (AD-68) |
| Expenses | `expenses` | Expense records and categories | Separate. Paid expenses only, so nothing is posted to a party ledger (AD-72) |
| Reports, dashboard | `reporting` | No tables; read-only queries | Merged: both are read models |
| Audit logs | `audit` | Audit trail | Separate, used by all. Only writes |
| Reading the audit log | `audit-logs` | No tables; read-only queries | Separate from `audit`, on which every module depends, so that no cycle arises (AL-10) |

Dispatches belong to `sales`, as they are part of what becomes of an invoice ([Sales and dispatch](../modules/sales-dispatch-management.md)).

## Dependencies

Arrows mean "calls the exported service of". The graph must stay acyclic. Every business module also uses `audit`, `settings` and the database layer, and reads the state and time zone of the business through `tenants`; those arrows are omitted.

```mermaid
flowchart TD
    payments --> sales
    payments --> purchases
    payments --> accounting
    payments --> cashbank["cash-bank"]
    accounting --> customers
    accounting --> suppliers
    expenses --> cashbank
    sales --> inventory
    sales --> accounting
    sales --> customers
    sales --> catalog
    purchases --> inventory
    purchases --> accounting
    purchases --> suppliers
    purchases --> catalog
    inventory --> catalog
    auth --> access
    tenants --> access
    auditlogs["audit-logs"] --> inventory
```

- `sales` and `purchases` never call `payments`. Each document keeps its settled amount, which `payments` updates through an exported method.
- `accounting` and `inventory` receive the source document type and ID; they never call back into the source module.
- `reporting` may read other modules' tables, through read-only queries or views.
- `catalog` may read whether `stock_movements` exist, to [protect the unit and batch tracking](product-management.md#rules). It cannot ask `inventory`, which depends on it (AD-29).
- `inventory` reads products, units and the numbers of the documents behind movements, for its lists (AD-37).
- `payments` reads documents, returns and opening balances for the outstanding lists, and the numbers of what it allocated (AD-63).
- `settings` reads whether a payment or expense uses a payment method, before it renames the method. It cannot ask `payments` or `expenses`, which depend on it (AD-64, AD-78).
- `audit-logs` reads the table of `audit`, and asks `inventory` whether the user may see costs (AL-10). No module depends on it.
- These are the only exceptions to table ownership. None of them writes.

## Layers

| Element | Responsibility |
| --- | --- |
| Module | Declares the boundary; exports only its public services |
| Controller | Route, DTO, permission metadata; calls one service method. No business logic |
| Service | Business rules and transaction boundary |
| Data access | Prisma queries, inside the service or a module-private repository when queries are reused or complex |
| DTO | Request and response shapes; Prisma models are never returned directly |
| Pipe | Validation and parsing: global `ValidationPipe` with whitelist and rejection of unknown fields (`class-validator`, Proposed) |
| Guard | Authentication, then tenant membership, then permission |
| Interceptor | Request logging, response serialization |
| Exception filter | Maps domain errors to the standard error body |

Request pipeline:

```mermaid
flowchart LR
    Req["Request"] --> MW["Middleware: request ID, context"] --> G["Guards: auth, tenant, permission"] --> I["Interceptors"] --> P["Pipes"] --> C["Controller"] --> S["Service"] --> DB[("PostgreSQL")]
    S -.->|"domain error"| F["Exception filter"]
```

Request context (request ID, user, tenant) uses Node's `AsyncLocalStorage`: middleware opens the context and the auth guard fills it.

## Dependency injection and cross-module communication

- Constructor injection. Providers are singletons; avoid request-scoped providers.
- Interfaces and tokens are introduced only for real variation, such as an external provider.
- Modules communicate by direct method calls on exported services. No `forwardRef`; a cycle means the boundary is wrong.
- A method that takes part in a caller's transaction receives the transaction client as an explicit parameter. It does not open its own.
- Effects that must be consistent (stock, ledger, audit) are direct calls in the same transaction, not events.
- Asynchronous follow-up work goes through BullMQ. No in-process event bus until a concrete need exists.

## Folder structure

Relative to the backend root (repository location Pending).

```text
src/
├── main.ts               # API entry point
├── worker.ts             # Job worker entry point
├── app.module.ts
├── common/               # Guards, filters, interceptors, pipes, decorators, context, decimal helpers
├── config/               # Environment loading, validated at startup
├── database/             # Prisma client and the tenant-scoped transaction helper
├── queue/                # BullMQ connection and registration
└── modules/
    └── <module>/
        ├── <module>.module.ts
        ├── <module>.controller.ts
        ├── <module>.service.ts
        ├── dto/
        ├── jobs/         # Only if the module has background work
        └── index.ts      # Public exports
prisma/                   # Schema and migrations
scripts/                  # Commands for operators
test/                     # Integration tests
```

`common/` holds technical code only, never business rules. Each rule is implemented once, in its owning module. Test tooling is Pending; testing requirements are in [Development rules](../DEVELOPMENT_RULES.md#testing-standards).
