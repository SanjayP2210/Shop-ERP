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
| AD-10 | Shared tables with `tenant_id`, composite foreign keys and Row-Level Security | Two independent isolation layers. Every tenant-owned query runs in a transaction that sets the tenant. |
| AD-11 | Money as `NUMERIC(18,2)`, unit prices and costs `NUMERIC(18,4)`, quantities `NUMERIC(18,3)`, rates `NUMERIC(7,4)` | Exact decimals. Rounding rules are still pending. |
| AD-12 | `backend/` folder managed with npm | Self-contained backend; the frontend is added beside it. No workspace tooling. |
| AD-13 | Jest and Supertest for backend unit and API tests, `class-validator` for DTOs | Database schema tests from Task 1 stay on the Node.js built-in runner. |
| AD-14 | One response envelope for success and errors | Format in [Backend foundation](architecture/backend-foundation.md#requests-and-responses). |
| AD-15 | JWT access tokens of 15 minutes, with rotating refresh tokens in an `HttpOnly` cookie | Sessions are stored in PostgreSQL and checked on every request, so revocation is immediate. Needs a same-origin deployment. |
| AD-16 | Argon2id password hashing with `@node-rs/argon2` | Prebuilt binaries for Windows, Linux and macOS. |
| AD-17 | A user may belong to several businesses and selects one per session | The access token names the business. Membership and permissions are read from the database on every request. |
| AD-18 | Business modules reach the database only through `TenantDatabase` | The tenant comes from the request context. The unrestricted client is limited to identity modules. |
| AD-19 | Sessions end after 7 days without use and 30 days after sign-in | Enforced by the server. Refreshing counts as use. Replaces the fixed 7 days. |
| AD-20 | Permission catalogue in code, written to the database by an idempotent seed | The seed never changes what a business customized. Ownership permissions work only for the owner. |
| AD-21 | Refresh cookie with `SameSite=Lax`; cookie endpoints also require `X-CSRF-Protection` and check `Origin` | Clients send one constant header. Works only on the same origin. |
| AD-22 | Business endpoints act on the business selected in the session and take no business ID | [The tenant never comes from the request](architecture/multi-tenancy-architecture.md#tenant-identification-and-context). |
| AD-23 | Owners and admins add registered users without an invitation, in the first release with a single business | A user who belongs to another business cannot be added, so no account information crosses businesses. An [invitation with acceptance](architecture/business-management.md#adding-members) must exist before unrelated businesses share users. |
| AD-24 | A deactivated business is reactivated by an operator command, not by an endpoint | No user of the application can do it, and the reason is audited. The owner depends on the operator. [Options and impact](architecture/business-management.md#reactivation). |
| AD-25 | A product has one mandatory product code. No separate SKU, category hierarchy or category code | One identifier to enter and search. [Product fields](architecture/product-management.md#fields). |
| AD-26 | Category, brand and unit names, unit symbols and product codes are unique in a business, ignoring case and surrounding spaces | Enforced by unique indexes on expressions, which exist only in the [migration](architecture/product-management.md#migration), not in the Prisma schema. |
| AD-27 | The purchase price is returned only with `inventory:view-cost`. Prices and the tax rate change only with `products:update-prices` | The margin stays hidden, and price changes have their [own audit action](architecture/product-management.md#audit-trail). |
| AD-28 | Product search uses `ILIKE`, without a trigram index | [Row-Level Security keeps PostgreSQL from using one](architecture/product-management.md#search-performance). |
| AD-29 | `catalog` may read whether stock movements exist. Next to `reporting`, this is the second exception to table ownership | A product's unit and batch tracking are fixed once its stock has moved. `catalog` cannot ask `inventory`, which [depends on it](architecture/backend-architecture.md#dependencies), and never writes the table. |
| AD-30 | A supplier or customer entered without a code gets the next free one in its business: `SUP-0001`, `CUS-0001` | The database requires a code, but registration does not ask for one. [Codes](architecture/supplier-customer-management.md#codes). |
| AD-31 | Activating a supplier or customer needs the permission to deactivate it, unlike products and members, where the permission to edit is enough | Staff, who may edit customers, cannot undo a deactivation by an admin. [Endpoints](architecture/supplier-customer-management.md#endpoints). |
| AD-32 | Suppliers and customers have no PAN field | Neither the schema nor the requirements have one, and a regular GSTIN contains it. Adding it later is one optional column. |
| AD-33 | Stock is valued at the moving weighted average cost per product, excluding GST and freight, kept on every movement | No separate cost table can drift, and replaying the ledger gives the same values ([cost](architecture/inventory-management.md#cost)). |
| AD-34 | Regular GST registration: CGST and SGST within the state, IGST otherwise. Purchase prices exclude tax. Each tax is rounded half-up per line, with a small round-off to match the supplier's invoice | [Calculation](architecture/purchase-management.md#calculation). Selling prices and sales round-off are not decided. |
| AD-35 | Document numbers such as `PUR/26-27/00001`, a series per type and financial year (April to March). No future dates; only the owner confirms a document dated more than 7 days back | [Numbers](architecture/purchase-management.md#numbers) and [dates](architecture/purchase-management.md#dates-and-financial-years). |
| AD-36 | Only the `inventory` module writes stock. Postings lock each product `FOR NO KEY UPDATE`, and deadlocked transactions are retried | Movements of a product happen one at a time, without blocking foreign key checks ([transactions](architecture/transaction-architecture.md#isolation-and-locking)). |
| AD-37 | `inventory` may read products, units and the numbers of source documents for its lists, and never writes them | Like AD-29 and `reporting`, an [exception to table ownership](architecture/backend-architecture.md#dependencies). |
| AD-38 | Stock adjustments are drafted and then confirmed. An idempotency key stores only the record ID | A confirmed adjustment is immutable, enforced by PostgreSQL. A repeated request shows only what the user may see now. |
| AD-39 | Selling prices include GST by default. A business setting changes it, and each sale keeps the basis it was created with | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-40 | The total of a sales invoice is rounded to the whole rupee, half up, with a separate round-off line. Tax is rounded to paise on each line, as for purchases | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-41 | A discount above 5 percent of the whole invoice against list prices, a lowered price included, needs an owner or admin. The threshold is not a setting | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-42 | The GST type of a sale follows the customer's state, or else the business's | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-43 | A selling price including GST may not exceed the MRP | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-44 | The user picks the batch of every sales line. Nothing is allocated automatically, and expired batches are blocked | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-45 | Dispatch is a separate numbered document: partial dispatches, no editing, cancellation by owner or admin with a reason, no delivery tracking and no stock change. Staff may view and record dispatches | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-46 | An owner or admin cancels a confirmed sale, with a reason, in an open financial year, while it has no return, no active dispatch, and no allocated payment or credit. Stock and receivable are reversed with new records | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-47 | A sales return names its confirmed invoice, without a time limit. Goods are sellable, damaged or expired; only sellable goods go back, into their batch | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-48 | A confirmed sales return is a credit note. It first lowers what is owed for the invoice; the rest is customer credit. The return itself pays no money out. That there is no cash refund at all is superseded by AD-55 | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-49 | How the 5 percent is measured: without GST, not rounding the tax taken out, rounded up, over the whole invoice against selling prices on its price basis. Goods without a selling price are left out, and the invoice discount counts against the rest. A discount that grew since the draft was saved is not authorized before the draft is saved again | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-50 | The MRP is compared with the unit price before discounts. The rupee round-off is not compared | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-51 | The return that brings back the last of an invoice credits exactly what is left of its rounded total, and no earlier return credits more than that | [Sales and dispatch](modules/sales-dispatch-management.md) |
| AD-52 | Goods returned before they were dispatched are no longer dispatchable. A dispatch is not cancelled once any of its goods were returned after it | [Sales and dispatch](modules/sales-dispatch-management.md#what-can-be-dispatched) |
| AD-53 | A return does not say whether its goods had been dispatched, nor with which dispatch. They count as dispatched as far as the customer had any of the line then, and as possibly part of every dispatch before the return. The dates of the documents decide what came before, and on one date the times of entry: a return counts from its draft for what can be dispatched, and from its confirmation for cancelling a dispatch. A return is refused if later dispatches took more than it leaves | [Sales and dispatch](modules/sales-dispatch-management.md#what-can-be-dispatched) |
| AD-54 | Confirming a sale with an exceptional discount, or dated more than 7 days back, names the version of the draft that was reviewed, by its `updatedAt`. If the draft has changed since, it is refused with `409 SALE_OUTDATED` | [Sales and dispatch](modules/sales-dispatch-management.md#confirming-the-version-that-was-reviewed) |
| AD-55 | Payments record their method, but there are no cash or bank accounts yet. Refunds are included. A sale and its payment are two requests for now | [Accounting](accounting-financial-management.md) |
| AD-56 | A payment counts at once, without a draft. It is only reversed as a whole, dated today, which releases its allocations. The year of the payment may be closed. Extended by AD-67: also after part of it was refunded | [Accounting](accounting-financial-management.md#reversal) |
| AD-57 | The user names the invoices that a payment settles. The rest is an advance, and a short payment stays outstanding. Allocation never posts to a ledger | [Accounting](accounting-financial-management.md#allocation) |
| AD-58 | A cheque counts when it is received, but is not recorded before its own date. If it bounces, the receipt is reversed | [Accounting](accounting-financial-management.md#payments) |
| AD-59 | Without `inventory:view-cost`, supplier ledgers and payments show no amounts, as purchase bills do (AD-27) | [Accounting](accounting-financial-management.md#security) |
| AD-60 | One opening balance per customer or supplier, due or advance, corrected by reversing it | [Accounting](accounting-financial-management.md#opening-balances) |
| AD-61 | References are optional. A payment that looks like an existing one must be confirmed by the user, and the confirmation is audited | [Accounting](accounting-financial-management.md#repeated-and-similar-payments) |
| AD-62 | The database checks at commit that settled amounts equal their allocations, and that payments and opening balances are in the ledger. Extended by AD-67: a refund may lack what reversed payments covered of it | A mistake in the application cannot save inconsistent amounts. [Reason, impact and tests](accounting-financial-management.md#ad-62-checks-at-commit) |
| AD-63 | Outstanding lists read the tables of `sales`, `purchases` and `accounting` in one query, as an [exception to table ownership](architecture/backend-architecture.md#dependencies). They never write them | The ledger alone decides the balance, and no balance is stored. [Reason, impact and tests](accounting-financial-management.md#ad-63-outstanding-lists) |
| AD-64 | Creating a payment or allocation needs an `Idempotency-Key`. Whoever records or sees payments may list the payment methods without `settings:view`. A method that payments use is not renamed | `settings` reads whether a payment uses a method, as an [exception to table ownership](architecture/backend-architecture.md#dependencies). [Reason, impact and tests](accounting-financial-management.md#ad-64-idempotency-keys-and-payment-methods) |
| AD-65 | The credit of a return is not refunded while anything is owed for its own invoice or bill. It is allocated to that first, and only what is left can be refunded | A bounced cheque cannot turn returned goods into cash. [Reason, impact and tests](accounting-financial-management.md#ad-65-credit-of-a-return-with-an-unpaid-invoice) |
| AD-66 | A refund is reversed only with the audited confirmation that its money came back or was never paid out. Its second part, that a receipt is not reversed while part of it is refunded, is superseded by AD-67 | A refund cannot be hidden to make a bounced cheque reversible. [Reason, impact and tests](accounting-financial-management.md#ad-66-reversing-a-refund) |
| AD-67 | A payment is reversed as a whole although part of it was refunded. The refund stays, and what the payment covered of it is owed again at once, by the customer or to the supplier. It is settled like an invoice | A bounced cheque leaves the real debt in the ledger, and no advance. [Reason, impact and tests](accounting-financial-management.md#ad-67-reversing-a-payment-that-was-refunded-in-part) |

AD-10 to AD-12 were approved by the project maintainer on 2026-12-24 (Task 1). AD-13 and AD-14 follow the maintainer's Task 2 brief of the same date; the error body also carries the `code` and request ID required by the [error handling rules](DEVELOPMENT_RULES.md#error-handling). AD-15 to AD-18 follow the maintainer's Task 3 brief of the same date. The brief does not say how the refresh token travels; the cookie comes from the [security architecture](architecture/security-architecture.md#authentication-and-sessions), and was approved with AD-19 to AD-21 by the maintainer on 2026-12-24. Details are in [Authentication](architecture/authentication.md). AD-22 to AD-24 were approved by the maintainer on 2026-12-25 in the review of Task 4. AD-25 to AD-28 follow the maintainer's Task 5 brief of 2026-12-25. For AD-26 the brief asks only to ignore case. Ignoring surrounding spaces too, as for supplier invoice numbers ([BR-04](requirements/business-rules.md#identity-and-uniqueness)), was approved with AD-29 by the maintainer on 2026-12-25 in the review of Task 5. AD-30 to AD-32 were approved by the maintainer on 2026-12-25 in the review of Task 6. AD-33 to AD-35 were approved by the maintainer on 2026-12-25 (Task 7). AD-36 to AD-38 come from the implementation of Task 7 and await the maintainer's review. AD-39 to AD-48 were approved by the maintainer on 2026-12-25 (Task 8). AD-49 to AD-54 were approved by the maintainer on 2026-12-25 in the review of Task 8. AD-55 to AD-61 were approved by the maintainer on 2026-12-25 (Task 9). AD-62 to AD-64 come from the implementation of Task 9. They were decided on 2026-12-25 in the review of PR #15, as the maintainer's brief for it recommends, and became final when the maintainer approved that PR on 2026-12-26. Refusing to rename a used payment method (AD-64) and AD-65 were approved by the maintainer on 2026-12-26. AD-66 follows the maintainer's brief of that date and was approved with that PR. AD-67 was approved by the maintainer on 2026-12-26, as option A of two.

GitHub Actions is the chosen CI/CD tool.

## Detailed records

Design documents start at [system architecture](architecture/system-architecture.md). They contain proposals that do not change the pending items below until approved.

- [ADR-001 Modular monolith](decisions/ADR-001-modular-monolith.md): accepted (AD-08)
- [ADR-002 PostgreSQL and Prisma](decisions/ADR-002-postgresql-and-prisma.md): accepted (AD-04, AD-05)
- [ADR-003 Multi-tenancy strategy](decisions/ADR-003-multi-tenancy-strategy.md): accepted (AD-10)
- [ADR-004 Financial data precision](decisions/ADR-004-financial-data-precision.md): accepted (AD-11); rounding of purchases (AD-34) and sales (AD-40) decided

## Pending technical decisions

- Delivery of password reset tokens (email or SMS), and multi-factor authentication.
- How the first business and user of an installation are created.
- Production Node.js, PostgreSQL and Redis versions. The schema needs PostgreSQL 15 or later.
- Frontend test frameworks and tooling.
- Hosting, environments, backup and recovery.

## Pending business decisions

These are open questions for the business owner, not agreed requirements. Recommended defaults are in [Open questions](requirements/open-questions.md), which also lists [architecture gaps](requirements/open-questions.md#architecture-gaps) to resolve.

- Full scope and priority of features for the first release.
- Sales invoice format. Confirming the GST rules with an accountant.
- Product details, units of measure and which products need batch or expiry tracking.
- Cancellation of purchases and of sales returns.
- Credit terms, cash and bank accounts, and expenses.
- Discounts, write-offs and deducted tax at settlement.
- With an accountant: [cash limits, GST on advances, and mandatory fields of receipts](accounting-financial-management.md#to-confirm-with-an-accountant).
- Required reports and dashboards.
- Migration of existing data.
- Printing, hardware, language and offline needs.
- SaaS timing, pricing and onboarding.

## Recording changes

Add new decisions with the next ID. When a pending item is decided, move it to the confirmed list with the date and who approved it. Mark replaced decisions as superseded instead of deleting them.
