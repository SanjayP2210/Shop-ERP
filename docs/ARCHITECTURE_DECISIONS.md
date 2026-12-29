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
| AD-32 | Suppliers and customers have no PAN field. Superseded by AD-89 | Neither the schema nor the requirements have one, and a regular GSTIN contains it. Adding it later is one optional column. |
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
| AD-55 | Payments record their method, but there are no cash or bank accounts yet (replaced by AD-68). Refunds are included. A sale and its payment are two requests for now | [Accounting](accounting-financial-management.md) |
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
| AD-68 | A business has any number of cash and bank accounts, and every payment and expense names one. A payment method has a default account, and the user may choose another that fits: cash methods use cash accounts, UPI, bank transfers and cheques use bank accounts, `OTHER` may use either. Only an empty account that no active method uses by default is deactivated. Only the last four digits of a bank account number are stored. Replaces the first part of AD-55 | [Accounts](modules/cash-bank-expense-management.md#accounts) |
| AD-69 | A balance is the sum of append-only account entries and is never stored. An opening balance is the balance at the start of its date, and older entries do not count. It is corrected by reversing it. When something older is reversed, the user says whether money moved. An opening balance is refused between a document and its reversal if nobody was asked | The system never guesses. [Opening balances](modules/cash-bank-expense-management.md#opening-balances) |
| AD-70 | A bank account may be negative. A payout takes a cash account below zero only after a confirmation, which is audited. Reversals are always allowed | [Balance](modules/cash-bank-expense-management.md#balance) |
| AD-71 | Money of the owner, count differences and other movements are account adjustments with mandatory notes, and never income or expense. Transfers move money between any two accounts of the business, without a fee, and cover cash deposits and withdrawals | [Transfers and adjustments](modules/cash-bank-expense-management.md#transfers-and-adjustments) |
| AD-72 | An expense is recorded when it is paid, in full, without approval. It is never edited, and is reversed as a whole with a reason. Each business has its own categories | [Expenses](modules/cash-bank-expense-management.md#expenses) |
| AD-73 | GST details of an expense are copied from the bill, complete or absent, and add up exactly, with a visible round-off of at most 1.00. A bill that also has items without GST is two expenses. No tax is calculated, and there is no TDS | For manual entry in the external GST software. [GST details](modules/cash-bank-expense-management.md#gst-details) |
| AD-74 | A UPI or bank reference is looked for on payments, expenses and transfers together. It, or an equal expense or transfer, needs a confirmation, which is audited. Extends AD-61 | [Similar documents](modules/cash-bank-expense-management.md#similar-documents) |
| AD-75 | Eight permissions for accounts and expenses, for owner and admin only. Staff see names of accounts, but no balance. Recording a customer receipt needs none of them: its account entry is part of its transaction | [API](modules/cash-bank-expense-management.md#api) |
| AD-76 | Tasks 9 and 10 are deployed together. The migration of Task 10 refuses, without changing anything, if any payment exists | Every payment has an account from the start. [Migration](modules/cash-bank-expense-management.md#migration) |
| AD-77 | One migration for all of Task 10, in one transaction, instead of one per stage. The deployment rules of AD-76 are unchanged. At commit, the database compares every payment, expense, transfer and adjustment with its account entries | A mistake in the application cannot save money without its document, or the reverse. [Integrity](modules/cash-bank-expense-management.md#integrity-and-concurrency) |
| AD-78 | An expense category can be renamed only until an expense uses it, as payment methods (AD-64). A used one can still be deactivated. `settings` also reads whether an expense uses a method, as an [exception to table ownership](architecture/backend-architecture.md#dependencies) | Existing expenses keep their original category. [Expenses](modules/cash-bank-expense-management.md#expenses) |
| AD-79 | The frontend is tested with Vitest, Testing Library and jsdom. Its API client uses `fetch` instead of Axios, and there is no Redux Toolkit until something needs global state | One configuration for the build and the tests, and fewer dependencies. [Reasons](architecture/frontend-architecture.md#tooling) |
| AD-80 | A batch is near expiry from 90 days before its expiry date up to that date. This is the first rule, and it is fixed: neither a business nor a product has a period of its own | Every screen means the same by near expiry. The API has no setting for it, so the frontend sends the 90 days. The [requirement](requirements/module-requirements.md#inventory-management) of a configurable period stays open. [Near expiry](modules/purchase-inventory-screens.md#near-expiry) |
| AD-81 | Platform administrators are a separate identity, with their own roles, sessions and tokens | Approved by the maintainer on 2026-12-28; not built. [ADR-005](decisions/ADR-005-platform-identity.md). |
| AD-82 | A separate, append-only platform audit log | Approved by the maintainer on 2026-12-28; not built. [ADR-009](decisions/ADR-009-platform-audit-logging.md). |
| AD-83 | The platform uses its own database role, credentials and connection, with no access to business operational data | Approved by the maintainer on 2026-12-28; not built. [ADR-011](decisions/ADR-011-platform-tenant-data-isolation.md). |
| AD-84 | Controlled business lifecycle and owner provisioning, with one status enum: `ACTIVE`, `INACTIVE`, `SUSPENDED` | Approved by the maintainer on 2026-12-28; not built. Will replace AD-24 as the usual way to reactivate. [ADR-012](decisions/ADR-012-business-lifecycle-and-owner-provisioning.md). |
| AD-85 | Platform audit records are protected, and none is deleted automatically in R-A | Approved by the maintainer on 2026-12-28; not built. Retention period and IP address collection wait for review. [Conditions](decisions/ADR-009-platform-audit-logging.md#approval). |
| AD-86 | Suspending a business permanently invalidates the sessions created before it, by a `sessions_valid_after` time on the business (OD-18) | Approved by the maintainer on 2026-12-28; not built. For that business only; reactivation does not reset it. Needs a migration in R-E. [Rules](architecture/platform-super-admin-security-design.md#ending-business-access-of-existing-sessions). |
| AD-87 | Closing a business by its owner and disabling a member end the business access of existing sessions for good too, and a session opened during a suspension does not work after reactivation | Approved by the maintainer on 2026-12-28; not built. Extends AD-86 without changing it. A new sign-in is needed; other businesses of the user are not affected. Storage is open (OD-19). [Controls](architecture/platform-super-admin-security-design.md#controls). |
| AD-88 | Users read debtor and creditor. Internal names, API paths, permissions and web addresses keep customer and supplier | No compatibility risk, and older ledger texts stay as posted. [Details](modules/business-owner-requirements.md#wording) |
| AD-89 | Debtors and creditors have PAN, licence numbers and an optional trade type. All drug licence numbers are one text. Only the name is required: the state follows the GSTIN or the business. Supersedes AD-32 | [Details](modules/business-owner-requirements.md#debtors-and-creditors) |
| AD-90 | Bank details and the payment QR code of a business are in a table of their own with Row-Level Security. The QR code is a checked PNG or JPEG image in PostgreSQL | The project has no file storage. The whole account number is only for the documents of the business; AD-68 still holds for cash and bank accounts. [Details](modules/business-owner-requirements.md#business-profile) |
| AD-91 | A purchase bill, draft or confirmed, can be edited for 30 days after it was entered. A confirmed one is corrected by cancelling it, reversing its stock and ledger entries, and confirming a new bill in its place. Extends AD-35 and changes BR-25 | Nothing confirmed changes or disappears, and the database checks it at commit. [Details](modules/business-owner-requirements.md#editing-for-30-days) |
| AD-92 | The reversal of a corrected purchase takes its goods out at the cost they came in at. This is the only stock out that changes the average cost. Exception to AD-33 | Otherwise a wrong price would stay in the value of the stock. [Details](modules/business-owner-requirements.md#editing-for-30-days) |
| AD-93 | A sales line may have another GST rate than its product, entered with `products:update-prices`. Its discount is measured without GST, at the rate of the product for the list price and that of the line for its price | Extends AD-27 and AD-49. [Details](modules/business-owner-requirements.md#sales) |
| AD-94 | A counter sale saves its debtor and its draft together, and uses an existing debtor with the same phone number and name | One sales engine. Replaces the shared walk-in record as the usual way (OQ-22). [Details](modules/business-owner-requirements.md#sales) |
| AD-95 | Bills are printed by the browser, with one layout for purchase and sales, from the form or the saved bill | No PDF library. [Details](modules/business-owner-requirements.md#printing) |
| AD-96 | `inventory` also reads the names of parties and the price of purchase lines, for the history and the details of stock | Extends the exception of AD-37. [Details](modules/business-owner-requirements.md#stock) |
| AD-97 | Ledger lists of all debtors or creditors read the numbers of sales, purchases, returns and payments, and add up the balance of each entry | `accounting` reads these tables and never writes them, like AD-63. [Details](modules/business-owner-requirements.md#ledgers) |

AD-10 to AD-12 were approved by the project maintainer on 2026-12-24 (Task 1). AD-13 and AD-14 follow the maintainer's Task 2 brief of the same date; the error body also carries the `code` and request ID required by the [error handling rules](DEVELOPMENT_RULES.md#error-handling). AD-15 to AD-18 follow the maintainer's Task 3 brief of the same date. The brief does not say how the refresh token travels; the cookie comes from the [security architecture](architecture/security-architecture.md#authentication-and-sessions), and was approved with AD-19 to AD-21 by the maintainer on 2026-12-24. Details are in [Authentication](architecture/authentication.md). AD-22 to AD-24 were approved by the maintainer on 2026-12-25 in the review of Task 4. AD-25 to AD-28 follow the maintainer's Task 5 brief of 2026-12-25. For AD-26 the brief asks only to ignore case. Ignoring surrounding spaces too, as for supplier invoice numbers ([BR-04](requirements/business-rules.md#identity-and-uniqueness)), was approved with AD-29 by the maintainer on 2026-12-25 in the review of Task 5. AD-30 to AD-32 were approved by the maintainer on 2026-12-25 in the review of Task 6. AD-33 to AD-35 were approved by the maintainer on 2026-12-25 (Task 7). AD-36 to AD-38 come from the implementation of Task 7 and await the maintainer's review. AD-39 to AD-48 were approved by the maintainer on 2026-12-25 (Task 8). AD-49 to AD-54 were approved by the maintainer on 2026-12-25 in the review of Task 8. AD-55 to AD-61 were approved by the maintainer on 2026-12-25 (Task 9). AD-62 to AD-64 come from the implementation of Task 9. They were decided on 2026-12-25 in the review of PR #15, as the maintainer's brief for it recommends, and became final when the maintainer approved that PR on 2026-12-26. Refusing to rename a used payment method (AD-64) and AD-65 were approved by the maintainer on 2026-12-26. AD-66 follows the maintainer's brief of that date and was approved with that PR. AD-67 was approved by the maintainer on 2026-12-26, as option A of two. AD-68 to AD-76 were approved by the business/project owner on 2026-12-26 (Task 10), as decisions CB-01 to CB-30 of its [scope](task-10-cash-bank-expense-scope.md#14-decisions). AD-77 and AD-78 come from the implementation of Task 10 and were approved by the project maintainer on 2026-12-26. AD-79 comes from the frontend foundation and was approved by the maintainer on 2026-12-26 with the merge of PR #23. AD-80 was approved by the maintainer on 2026-12-26 with PR #25.

AD-88 to AD-97 implement the requirements of the business owner that the maintainer gave on 2026-12-28. The requirements are the maintainer's; how they are met is proposed with the pull request, and its approval confirms it. Already approved on 2026-12-29: the 30 days of AD-91 for drafts and confirmed bills alike, its new number for a corrected bill, the permission of AD-93 for another GST rate, and the label Price on purchase and sales bills, all by the maintainer. [What to confirm](modules/business-owner-requirements.md#to-confirm) is listed with the details.

The audit log read API follows AL-01 to AL-13, which keep the IDs of its [scope](audit-log-read-api-scope.md#9-decisions). They were approved by the project maintainer on 2026-12-27 (Task 11), except for the retention period in AL-08.

GitHub Actions is the chosen CI/CD tool.

## Detailed records

Design documents start at [system architecture](architecture/system-architecture.md). They contain proposals that do not change the pending items below until approved.

- [ADR-001 Modular monolith](decisions/ADR-001-modular-monolith.md): accepted (AD-08)
- [ADR-002 PostgreSQL and Prisma](decisions/ADR-002-postgresql-and-prisma.md): accepted (AD-04, AD-05)
- [ADR-003 Multi-tenancy strategy](decisions/ADR-003-multi-tenancy-strategy.md): accepted (AD-10)
- [ADR-004 Financial data precision](decisions/ADR-004-financial-data-precision.md): accepted (AD-11); rounding of purchases (AD-34) and sales (AD-40) decided

## Platform Super Admin

**Nothing is implemented.** ADR-005, 009, 011 and 012 are approved (AD-81 to AD-87). ADR-006, 007, 008 and 010 are **proposed** and receive IDs when approved. [Open and decided questions](architecture/platform-super-admin-architecture.md#open-decisions) are listed with the design, as are the [security review and risk register](architecture/platform-super-admin-security-review.md) and [testing](platform-super-admin-testing.md). Changes to an ADR are listed under its revisions.

- [ADR-005 Platform identity separate from tenant identity](decisions/ADR-005-platform-identity.md): approved (AD-81)
- [ADR-006 Platform authentication and token separation](decisions/ADR-006-platform-authentication.md)
- [ADR-007 Platform authorization and permissions](decisions/ADR-007-platform-authorization.md)
- [ADR-008 Platform administrator bootstrap and recovery](decisions/ADR-008-platform-bootstrap.md)
- [ADR-009 Platform audit logging](decisions/ADR-009-platform-audit-logging.md): approved (AD-82, AD-85)
- [ADR-010 Controlled business support access](decisions/ADR-010-support-access.md)
- [ADR-011 Platform and tenant data isolation](decisions/ADR-011-platform-tenant-data-isolation.md): approved (AD-83)
- [ADR-012 Business lifecycle and owner provisioning](decisions/ADR-012-business-lifecycle-and-owner-provisioning.md): approved (AD-84, AD-86, AD-87)

## Pending technical decisions

- Delivery of password reset tokens (email or SMS), and multi-factor authentication.
- How the first business and user of an installation are created.
- Production Node.js, PostgreSQL and Redis versions. The schema needs PostgreSQL 15 or later.
- Hosting, environments, backup and recovery.
- How long audit records are kept ([AL-08](audit-log-read-api-scope.md#al-08-retention)). An accountant must confirm the period. Until then nothing is deleted, which is not a decision to keep everything forever.
- How long platform audit records are kept, and whether client IP addresses may be stored ([ADR-009](decisions/ADR-009-platform-audit-logging.md#open-questions)). Needed before production.
- Whether the platform runs as its own process or as a separate connection in the existing one ([OD-16](architecture/platform-super-admin-architecture.md#deferred-od-16)). Deferred; needed for R-B, not for R-A.

## Pending business decisions

These are open questions for the business owner, not agreed requirements. Recommended defaults are in [Open questions](requirements/open-questions.md), which also lists [architecture gaps](requirements/open-questions.md#architecture-gaps) to resolve.

- Full scope and priority of features for the first release.
- Sales invoice format. Confirming the GST rules with an accountant.
- Product details, units of measure and which products need batch or expiry tracking.
- Cancellation of purchases and of sales returns.
- Credit terms.
- Discounts, write-offs and deducted tax at settlement.
- Bank reconciliation by hand and attachments of expenses, both deferred by Task 10.
- With an accountant: [cash limits, GST on advances, and mandatory fields of receipts](accounting-financial-management.md#to-confirm-with-an-accountant).
- Required reports and dashboards.
- Migration of existing data.
- Printing, hardware, language and offline needs.
- SaaS timing, pricing and onboarding.

## Recording changes

Add new decisions with the next ID. When a pending item is decided, move it to the confirmed list with the date and who approved it. Mark replaced decisions as superseded instead of deleting them.
