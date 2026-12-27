# Backend Foundation

What Task 2 implemented. The overall design, including parts not built yet, is in [Backend architecture](backend-architecture.md). Setup and commands are in the [backend README](../../backend/README.md), and settings in [Backend environment](backend-environment.md).

Task 3 added [authentication and authorization](authentication.md), Task 4 [business management](business-management.md), Task 5 [product management](product-management.md), Task 6 [suppliers and customers](supplier-customer-management.md), Task 7 [purchases](purchase-management.md) and [inventory](inventory-management.md), Task 8 [sales](../modules/sales-dispatch-management.md), and Task 9 [payments and ledgers](../accounting-financial-management.md). Redis, the job worker and reports are **not** implemented.

## Structure

```text
backend/src/
├── main.ts                 # Reads the configuration, starts the server, reports startup failures
├── configure-app.ts        # HTTP setup shared by main.ts and the e2e tests
├── app.module.ts           # Imports modules; registers the global pipe, interceptor and filter
├── common/                 # Technical code without business rules, request context, rate limit
├── config/                 # Validated environment, logger
├── database/               # Prisma Client and tenant transactions
├── health/
├── modules/                # access, accounting, audit, audit-logs, auth, cash-bank, catalog, customers, expenses,
│                           # inventory, parties, payments, purchases, sales, settings, suppliers, tenants
└── generated/prisma/       # Generated, not committed
```

Business modules go in `src/modules/<module>/` and are imported in `app.module.ts`.

Shared helpers: validation decorators in `common/decorators/validation.decorators.ts`, `PageQueryDto` for paged lists in `common/dto/page-query.dto.ts`, `containsText` (literal, case-insensitive search) in `database/text-filter.ts`, and `violatedIndex` (which unique index a write broke) in `database/unique-violation.ts`. Exact calculation is in `common/decimal.ts`, business dates in `common/business-date.ts`, and errors that name a field in `common/errors.ts`.

The project uses ES modules. Relative imports carry the `.ts` extension, which the build rewrites to `.js`.

## Dependency injection

Services receive dependencies through their constructor. Any provider can inject `Environment` (typed, validated settings) and `TenantDatabase` (the database, limited to the current business) without importing a module. The unrestricted `DatabaseService` needs an import of `DatabaseModule`, which only `auth`, `access`, `tenants` and `health` have. Do not read `process.env` or create a `PrismaClient` elsewhere.

## Requests and responses

```mermaid
flowchart LR
    R["Request"] --> M["Request ID and context, helmet, CORS"] --> G["Guards"] --> P["ValidationPipe"] --> C["Controller"] --> S["Service"]
    S --> I["Success interceptor"] --> OK["Success body"]
    M & G & P & C & S -. "exception" .-> F["Exception filter"] --> ERR["Error body"]
```

**Versioning.** Routes are `/<API_PREFIX>/v<version>/...`. Version 1 is the default: `@Controller("health")` serves `/api/v1/health`. Add a version to a controller only for an incompatible change.

**Validation.** Declare a DTO class with `class-validator` decorators and use it as the parameter type. Unknown properties are rejected. Types are not converted implicitly, because that would turn decimal strings into floating-point numbers; use `@Type()` where a query value must become a number.

**Success.** Return plain data and it is wrapped. To set the message or metadata, return `new ApiSuccess(data, { message, meta })`; it is not wrapped again. File streams are not wrapped.

```json
{ "success": true, "message": "Request completed successfully", "data": {}, "meta": null }
```

**Errors.** Every failure, including unknown routes and unreadable bodies, has this form:

```json
{
  "success": false,
  "statusCode": 400,
  "code": "VALIDATION_FAILED",
  "message": "Validation failed",
  "errors": [{ "field": "lines.0.quantity", "message": "quantity must be a number string" }],
  "requestId": "2c81a540-3637-4766-a167-5e4b3450b14a",
  "timestamp": "2026-12-24T10:00:00.000Z",
  "path": "/api/v1/example"
}
```

- Clients should branch on `code`, not on `message`.
- Throw a NestJS HTTP exception for an expected failure: `new ConflictException({ code: "STOCK_INSUFFICIENT", message: "Not enough stock" })`. Its message is sent to the client, so never put internal details in it.
- Anything else, including every Prisma error, becomes a `500` with a fixed message in all environments. Services translate the database errors they expect, such as a duplicate code, into HTTP exceptions.

## Logging

NestJS `ConsoleLogger`: JSON lines in production, text elsewhere, filtered by `LOG_LEVEL`. Use `private readonly logger = new Logger(ClassName.name)`.

- Startup, shutdown, and gaining or losing the database are logged.
- Failed requests are logged with method, path, status, code and request ID: `4xx` as warnings, `5xx` as errors with the stack. The ID is also in the `X-Request-Id` response header.
- Bodies, headers and query strings are never logged. Prisma uses its `minimal` error format, because the others print query arguments.

## Database

`DatabaseService` owns the only Prisma Client and connection pool.

Prisma 7 differs from earlier versions:

- The client is generated as TypeScript into `src/generated/prisma`, and imported from there instead of from `@prisma/client`.
- It connects through a driver adapter (`@prisma/adapter-pg`) that receives the URL in code. The CLI takes its own URL from `prisma.config.ts`.
- With an adapter, `$connect()` succeeds even when the server is unreachable. Startup therefore runs a real query.

The adapter also drops the offset of every `timestamptz` and treats the rest as UTC. `DatabaseService` therefore sets the time zone of its connections to UTC. Any other Prisma Client must do the same, or its times are shifted on a server in another time zone.

| Event | Behaviour |
| --- | --- |
| Startup | Connects and checks the role. If the server is unreachable or the role is privileged, the process logs the reason and exits with code 1 |
| Connection lost while running | The process stays up, readiness returns `503`, and queries reconnect when the server is back |
| `SIGTERM` or `SIGINT` | The HTTP server finishes its requests, then the pool closes |

Migrations never run at application startup.

## Tenant context

Every tenant-owned table has [Row-Level Security](multi-tenancy-architecture.md#rls-requirements). **An ordinary Prisma query sets no tenant**, so it returns no tenant-owned rows and cannot write any. Business modules use `TenantDatabase`, which supplies the tenant of the current request:

```ts
await this.database.run(async (tx, { tenantId }) => {
  const product = await tx.product.findFirst({ where: { tenantId, id } });
  // Other modules that take part receive `tx` as a parameter.
});
```

It calls `DatabaseService.withTenant`, which opens a transaction, runs `set_config('app.tenant_id', <id>, true)` and passes the transaction client to the callback. The setting ends with the transaction, on commit and rollback, so it cannot reach the next user of a pooled connection. The installed adapter keeps an interactive transaction on one connection, and the e2e tests verify the isolation under concurrent reuse.

Rules for future services:

- `tenantId` comes from the callback's second argument, never from a body, query, path or header.
- Use only `tx` inside the callback, and pass it to other services. A nested `run` opens a second, independent transaction.
- Filter by `tenantId` explicitly as well. RLS is the backstop.
- Never use a session-level `SET` or `set_config(..., false)`; it would stay on the pooled connection.
- Keep the work short and free of network calls. Prisma rolls back an interactive transaction after 5 seconds by default.
- Work that posts documents or stock uses `TenantDatabase.post`, with [longer limits and a retry after deadlocks](transaction-architecture.md#isolation-and-locking). The work may run again, so it has no effects outside the database.
- `DatabaseService.unscoped` is only for the global and identity tables, in `auth`, `access` and `tenants`.

## Security

`helmet` sets the security headers. CORS is off unless `CORS_ORIGIN` lists origins, and never allows credentials. The refresh cookie relies on the same-origin deployment.

## Tests

| Suite | Covers |
| --- | --- |
| Unit (Jest, `src/**/*.spec.ts`) | Configuration, validation, log level, health, access guards, permission catalogue, password rules, cookie, origin and CSRF checks, shared, catalog, supplier and customer input rules, search text, audit values, exact calculation, dates, costs, purchase and return amounts |
| End-to-end (Jest and Supertest, `test/e2e/`) | The real application on real PostgreSQL, as a restricted login role: startup, shutdown, outage, responses, errors, CORS, authentication, authorization, the permissions of each role, the permission seed, business and member management, product and master data management, suppliers and customers, purchases, returns, stock adjustments and stock views, tenant isolation |
| Database (Node.js runner, `test/*.test.ts`) | What the schema guarantees: tenant isolation, documents, stock, payments, confirming a sale, uniqueness in the catalog with its migration, suppliers and customers, stock adjustments and batches |

`createApplication` in `test/support/application.ts` starts the application for a test, optionally with test-only controllers.
