# Project Status

## Roadmap

| Phase | Name | Status |
| --- | --- | --- |
| 0 | Requirements and Architecture | IN PROGRESS |
| 1 | Foundation, Authentication and Tenant Management | IN PROGRESS |
| 2 | Master Data Management | IN PROGRESS |
| 3 | Purchase and Inventory | IN PROGRESS |
| 4 | Sales and Dispatch | IN PROGRESS |
| 5 | Accounting and Finance | IN PROGRESS |
| 6 | Reports and Dashboard | IN PROGRESS |
| 7 | Testing and Production Deployment | IN PROGRESS |

## Task tracking

Task IDs use `<phase>.<sequence>`. Task statuses are `NOT STARTED`, `IN PROGRESS`, `BLOCKED`, `IN REVIEW` and `DONE`. A task is `DONE` once its branch is merged.

| Task ID | Task name | Branch | Status | Dependencies | Completion notes |
| --- | --- | --- | --- | --- | --- |
| 0.1 | Project governance | `docs/project-governance` | DONE | None | Governance documents created. Merged (PR #1). |
| 0.2 | System architecture documentation | `docs/system-architecture` | DONE | 0.1 | Architecture documents and ADR-001 to ADR-004 created. Merged (PR #2). |
| 0.3 | Business requirements and workflows | `docs/business-requirements` | DONE | 0.1, 0.2 | [Specification](requirements/business-requirements.md) written. Merged (PR #3). Business owner answers to the [open questions](requirements/open-questions.md) pending. |
| 1 | Database design and data modeling | `feat/task-1-database-design` | DONE | 0.1, 0.2, 0.3 | [Schema](architecture/database-design.md), migrations and database tests implemented. Merged (PR #4). [Assumptions](architecture/database-design.md#assumptions-to-confirm) need business confirmation. |
| 2 | Backend foundation | `feature/task-2-backend-foundation` | DONE | 0.2, 1 | [NestJS foundation](architecture/backend-foundation.md): configuration, database access, API conventions, logging, health checks and tests. Merged (PR #5). |
| 3 | Authentication and authorization | `feature/task-3-authentication-authorization` | DONE | 1, 2 | [Sign-in, sessions, business selection, roles and permissions](architecture/authentication.md) implemented. Merged (PR #6). Open: delivery of password resets, and creating the first business and user. |
| 3.1 | Session limits, permission catalogue and CSRF protection | `feature/task-3-permissions-and-sessions` | DONE | 3 | The final Task 3 decisions, made after PR #6 was merged: [session expiry](architecture/authentication.md#tokens-and-sessions), [roles and their seed](architecture/authentication.md#roles-and-permissions-data), CSRF protection. Merged (PR #7). |
| 3.2 | Staff sales confirmation | `feature/task-3-staff-sales-confirmation` | DONE | 3.1 | Permissions for the [decision](requirements/open-questions.md#oq-03-staff-permissions) made after PR #7 was merged, including a migration for existing staff roles. Merged (PR #8). The sales module, which applies the rules, is Phase 4. Open: [which discounts are exceptional](requirements/open-questions.md#oq-29-exceptional-discounts). |
| 4 | Business (tenant) foundation and business management | `feature/task-4-business-tenant-foundation` | DONE | 3.2 | [Business profile, settings, deactivation, members and audit trail](architecture/business-management.md). No schema or permission changes. Merged (PR #9). Open: [what is not implemented](architecture/business-management.md#not-implemented). |
| 5 | Product and master data management | `feature/task-5-product-management` | DONE | 4 | [Categories, brands, units and products](architecture/product-management.md), with a [migration](architecture/product-management.md#migration) for case-insensitive uniqueness. Merged (PR #10). Open: [what is not implemented](architecture/product-management.md#not-implemented). |
| 6 | Supplier and customer management | `feature/task-6-supplier-customer-management` | DONE | 4, 5 | [Suppliers and customers](architecture/supplier-customer-management.md): API, search, status and audit trail. One additive [migration](architecture/supplier-customer-management.md#migration), no new permissions. Merged (PR #11). Open: [known limitations](architecture/supplier-customer-management.md#known-limitations). |
| 7 | Purchase and inventory management | `feature/task-7-purchase-inventory-management` | DONE | 5, 6 | [Purchase bills and returns](architecture/purchase-management.md), and [stock ledger, batches, adjustments, stock status and valuation](architecture/inventory-management.md), with a [migration](architecture/inventory-management.md#migration) and one new permission. Backend only. Merged (PR #13). Open: [choices to confirm](architecture/purchase-management.md#to-confirm), and no cancellation of confirmed documents. |
| 8 | Sales and dispatch management | `feature/task-8-sales-dispatch-management` | DONE | 7 | [Sales invoices, dispatches, sales returns and credit notes](modules/sales-dispatch-management.md), with two [migrations](modules/sales-dispatch-management.md#migration) and three new permissions. Backend only. Its decisions, AD-39 to AD-54, are approved. Merged (PR #14). Open: [known limitations](modules/sales-dispatch-management.md#known-limitations) and [what an accountant must confirm](modules/sales-dispatch-management.md#to-confirm). |
| 9 | Accounting and financial management | `feature/task-9-accounting-financial-management` | DONE | 6, 7, 8 | [Receipts, supplier payments, refunds, allocation, reversal, opening balances, ledgers and outstanding amounts](accounting-financial-management.md), with two [migrations](accounting-financial-management.md#migration) and no new permissions. Backend only. Its decisions, AD-55 to AD-67, are approved. Merged (PR #15, `00f1b5b`). **Not deployed.** See [Task 9](#task-9-accounting-and-financial-management). Open: [invoices from before the deployment](accounting-financial-management.md#invoices-and-bills-from-before-the-deployment), [what is not included](accounting-financial-management.md#not-included) and [what an accountant must confirm](accounting-financial-management.md#to-confirm-with-an-accountant). |
| 10 | Cash, bank and expense management | `feature/task-10-cash-bank-expense-management` | DONE | 9 | [Cash and bank accounts, opening balances, transfers, adjustments and expenses](modules/cash-bank-expense-management.md), with one [migration](modules/cash-bank-expense-management.md#migration) and eight new permissions. Backend only. Its decisions, AD-68 to AD-78, are approved. **Merged** (PR #21, `5e2d294`). Implementation complete, but **not deployed**: it must be deployed together with Task 9. See [Task 10](#task-10-cash-bank-and-expense-management). |
| 11 | Audit log read API | `feature/audit-log-read-api` | DONE | 4, F6 | [List and detail endpoints](audit-log-read-api-scope.md) for the audit log, read-only, with `audit-logs:view`. Costs are withheld without `inventory:view-cost`. No migration and no new permission. Backend only. Its decisions, AL-01 to AL-13, are approved. Merged (PR #36, `3207265`). **Not deployed**, neither to staging nor to production. The [audit log screen](frontend/admin-settings-reports.md#audit-log) is task F7. Open: the [retention period](audit-log-read-api-scope.md#al-08-retention), which an accountant must confirm, and the [known limitations](audit-log-read-api-scope.md#10-known-limitations). |
| F1 | Frontend foundation, dashboard and master data | `feature/frontend-foundation` | DONE | 3, 5, 6, 7, 8, 9, 10 | [React application](../frontend/README.md): sign-in, business selection, permission-based navigation, dashboard, products, categories, brands, units, suppliers and customers, on the existing API. No backend change and no demo data. Other modules are marked as coming soon. Its decision, AD-79, is approved. Merged (PR #23, `7ef50aa`). **Not deployed.** Open: [missing endpoints](../frontend/README.md#what-the-api-does-not-offer). |
| F2 | Purchase and inventory screens | `feature/frontend-purchase-inventory` | DONE | F1, 7 | [Screens](modules/purchase-inventory-screens.md) for purchase bills, purchase returns, stock, batches and expiry, stock movements, stock adjustments and stock valuation, on the existing API. No backend change and no demo data. Its decision, AD-80, is approved. Merged (PR #25, `900d68e`). **Not deployed.** Open: [known limitations](modules/purchase-inventory-screens.md#known-limitations). |
| F3 | Sales and dispatch screens | `feature/frontend-sales-dispatch` | DONE | F2, 8, 9 | [Screens](modules/sales-dispatch-screens.md) for sales bills, dispatches, sales returns with credit notes, and the customer ledger, on the existing API. No backend change and no demo data. Merged (PR #27, `9bbcdd4`). **Not deployed.** Open: [known limitations](modules/sales-dispatch-screens.md#known-limitations). |
| F4 | Accounting and financial management screens | `feature/frontend-accounting-management` | DONE | F3, 9 | [Screens](modules/accounting-screens.md) for receipts, supplier payments, refunds, advances, allocations, outstanding balances, ledgers and opening balances, on the existing API. No backend change and no demo data. Merged (PR #29, `2072658`). **Not deployed.** Open: [known limitations](modules/accounting-screens.md#known-limitations). |
| F5 | Cash, bank and expense screens | `feature/frontend-cash-bank-expenses` | DONE | F4, 10 | [Screens](frontend/cash-bank-expense-screens.md) for cash and bank accounts, statements, default accounts, transfers, adjustments, expense categories and expenses with GST details, on the existing API. No backend change and no demo data. Merged (PR #32, `719c828`). **Not deployed.** Open: [known limitations](frontend/cash-bank-expense-screens.md#known-limitations). |
| F6 | Admin, settings and report screens | `feature/frontend-admin-settings-reports` | DONE | F5, 4 | [Screens](frontend/admin-settings-reports.md) for the business profile, settings, payment methods, members, roles, and reports on sales, purchases, GST, payments, expenses and stock value, on the existing API. No backend change and no demo data. Merged (PR #34, `0591ceb`). **Not deployed.** Open: [known limitations](frontend/admin-settings-reports.md#known-limitations). The screen for the audit log is task F7. |
| F7 | Audit log screen | `feature/audit-log-frontend` | DONE | F6, 11 | [List and detail pages](frontend/admin-settings-reports.md#audit-log) for the audit log, read-only, with `audit-logs:view`, on the existing API. No backend change. Merged (PR #39, `4176b0d`). **Not deployed.** Open: [follow-ups of its security review](#task-f7-security-follow-ups). |
| F8 | Stage 7: dashboard, main navigation and report date filters | `feature/stage-7-dashboard-navigation` | DONE | F7 | [Main menu](../frontend/README.md#navigation) with 11 numbered items, and [Yesterday, Last 7 days, Last 15 days and a custom range](frontend/admin-settings-reports.md#reports) for reports, ledgers and account statements. The dashboard is unchanged. No backend change. Merged (PR #45, `7cfd63e`). On staging since 2026-12-30. The names Debtor and Creditor came with F11, and F12 replaced this menu |
| F9 | Stage 6: WhatsApp sharing | `feature/stage-6-whatsapp-integration` | DONE | F8 | [Sharing](frontend/whatsapp-sharing.md) of sales and purchase bills as PDF, and of the GST summary as CSV, confirmed by the user. No backend change. Merged (PR #47, `e00519f`). On staging since 2026-12-30. Open: GSTR-1, purchase GST, Excel and JSON exports do not exist yet |
| F10 | Stage 8: business profile and invoice layout | `feature/stage-8-business-profile-invoice` | DONE | F9 | [Owner, PAN, D.L. numbers, bank details and payment QR code](modules/business-profile-and-invoice.md) of the business, and a printable A4 invoice that keeps what it showed. Two additive [migrations](modules/business-profile-and-invoice.md#migrations), no new permissions. Merged (PR #48, `ebff64d`). On staging since 2026-12-30. Open: [what an accountant must confirm](modules/business-profile-and-invoice.md#to-confirm), before real invoices are issued |
| F11 | Business owner requirements, stages 1 to 4 | `feature/vipul-requirements-stage-1-to-4` | DONE | F10 | [Debtors and creditors, corrections of purchase bills, counter sales, stock details and ledgers](modules/business-owner-requirements.md), adapted to F10. Changed on 2026-12-29 by what the business owner confirmed: corrections in place with a history, mandatory details at the counter, and a GST classification (AD-104 to AD-107). Seven [migrations](modules/business-owner-requirements.md#migrations), no new permissions. Merged (PR #46, `ea67805`). Open: [what an accountant must confirm](modules/business-owner-requirements.md#to-confirm) |
| F12 | UX/UI redesign | `feature/ux-ui-redesign` | DONE | F11 | [Design system, grouped navigation, command centre, dashboard, sales and product pages](ux-redesign/IMPLEMENTATION-SUMMARY.md). Frontend only. Merged (PR #50, `25b9186`). On staging since 2026-12-31. Open: the grouped menu replaces the numbered menu of F8, to be confirmed by the business owner. Adapted to F11 on 2026-12-30 |
| F13 | New sign-in page, user guide and the name ShopLedgix | `feature/login-guide` | DONE | F12 | [Animated sign-in page in a light and a dark theme, PDF user guide in English and Gujarati, optional help contact](frontend/sign-in-and-user-guide.md). The application is called ShopLedgix, with a new logo. Technical names such as the database roles, the session cookie and `shop_erp` stay, because existing installations use them. No backend change. Merged (PR #51, `d7455a1`). On staging since 2027-01-01. Open: the Gujarati wording to be checked, and a dark theme for the other pages |
| F14 | Usability feedback of the shop | `feature/ui-usability-changes` | DONE | F13 | [New creditor and New debtor inside their lists](modules/business-owner-requirements.md#purchase-bills), [stock details below the list](modules/business-owner-requirements.md#stock), no gaps in the debtor and creditor form, a View button instead of a menu with one item, the scrollbar stays while a list is open, and the logo leads to the dashboard. Frontend only. Merged (PR #52, `3ad8120`). On staging since 2027-01-01. Open: the changed Gujarati sentence of the user guide to be checked |
| 7.1 | Continuous integration | `chore/github-actions-ci-foundation` | DONE | 2 | [GitHub Actions](ci-cd/github-actions-ci.md) checks each pull request: frontend, backend, database, API tests, security and Docker images. No application change. Merged (PR #42, `a8c3086`). [Branch protection](ci-cd/github-actions-ci.md#branch-protection) is enabled. Open: [test gaps](ci-cd/github-actions-ci.md#gaps). |
| B1 | Business owner requirements, stages 1 to 4 | `feature/vipul-requirements-stage-1-to-4` | DONE | F7, 9, 10 | [Debtors and creditors, business details, purchase corrections for 30 days, GST rate for each sales line, counter sale, printing, stock details, party names and ledger lists](modules/business-owner-requirements.md), with its [migrations](modules/business-owner-requirements.md#migrations) and no new permission. Its decisions, AD-88 to AD-97, are approved. F11 has the current state. Merged (PR #46, `ea67805`). On staging since 2026-12-30. Open: [what to confirm](modules/business-owner-requirements.md#to-confirm) and [known limitations](modules/business-owner-requirements.md#known-limitations). |

## Platform Super Admin

| Stage | Status |
| --- | --- |
| Architecture design | Merged (PR #41). [Independent AI reviews](architecture/platform-super-admin-security-review.md): approved with conditions; implementation blockers are in the risk register |
| Decisions | ADR-005 to 009, 011 and 012 approved. Decided on 2026-12-31: password only, on the existing site, in the existing process, first administrator by a server command (AD-110 to AD-113). [Open](architecture/platform-super-admin-architecture.md#open-decisions) before R-E: email provider, OD-11, 13, 17, 19, 20 |
| Implementation | R-A, the database foundation: merged (PR #44). R-B and R-C, [sign-in and server commands](platform-super-admin-implementation-roadmap.md#r-b-authentication-and-authorization-mvp): in review (`feature/platform-sign-in`). An administrator can sign in and manage the own account, and nothing else yet |
| Database changes | Two [migrations](architecture/platform-super-admin-database-design.md), `platform_foundation` and `platform_sign_in`, and the database role `shop_erp_platform` |
| Testing | Database, API, unit and frontend tests of R-A to R-C ([risk register](architecture/platform-super-admin-security-review.md#risk-register)). The code had independent [AI reviews](architecture/platform-super-admin-security-review.md#reviews-so-far); their findings on R-B and R-C are fixed or documented |
| Deployment | R-A is on staging since 2026-12-31. R-B and R-C are not. After their release an operator [enables the platform](deployment/staging-runbook.md#platform-administrators) |

[Requirements](requirements/platform-super-admin-requirements.md), [architecture](architecture/platform-super-admin-architecture.md) and [roadmap](platform-super-admin-implementation-roadmap.md). Each further task needs its own approval.

## Task F7: security follow-ups

The security review of [PR #39](https://github.com/SanjayP2210/Shop-ERP/pull/39) found nothing that blocked the merge. These items are older than the audit log screen or go beyond it, and are not fixed. The IDs are those of the review.

| ID | Severity | Item | Where |
| --- | --- | --- | --- |
| F-01 | Medium | A reload of the profile that answers late can show the previous business again after a switch. The API still checks every request | `frontend/src/lib/session.ts` |
| F-02 | Low | Data already loaded stays in the browser's cache when a permission is withdrawn during a session | `frontend/src/app/query-client.ts`, `frontend/src/lib/business.ts` |
| F-07 | Informational | Audit log answers do not set `Cache-Control: no-store`, like most of the API. A possible risk on a shared computer | Backend |

F-01 and F-02 change session handling for the whole application, so they need a security review of their own.

## Task 9: accounting and financial management

| | |
| --- | --- |
| Merged | 2026-12-26, [PR #15](https://github.com/SanjayP2210/Shop-ERP/pull/15), merge commit `00f1b5b27c9bf6140953e73ec79c7061f0471c7b` |
| Deployment | **NOT DEPLOYED.** No production migration, seed or data change was made, and no older receipt or payment was entered |
| Implemented | Customer receipts, supplier payments, refunds in both directions, allocation, advances, reversal, opening balances, both ledgers, outstanding amounts and payment methods. Backend only |
| Decisions | AD-55 to AD-67 in [Architecture decisions](ARCHITECTURE_DECISIONS.md), approved by the project maintainer. Not confirmed by the business owner or an accountant |
| Final review | Approved with low findings: none critical, high or medium |
| Tests | On `2f01ddd`, after which only documentation changed: unit 653, database 138 and E2E 868 passed. Typecheck, lint, format, build, Prisma validation and migration drift passed. Run locally, as the repository has no CI |
| Limitations | [Known limitations](accounting-financial-management.md#known-limitations) and [what is not included](accounting-financial-management.md#not-included). Cash and bank accounts and expenses followed in Task 10 |

### Before it is deployed

After the deployment, **existing invoices and bills may appear unpaid until their older receipts and payments are entered**, cash sales included. The business must first:

1. Take a database backup, and verify that it can be restored.
2. Run the [read-only checks](accounting-financial-management.md#migration) of the migration.
3. Plan who enters the older customer receipts and supplier payments by hand, from real evidence only, with the [documented steps](accounting-financial-management.md#invoices-and-bills-from-before-the-deployment).
4. Include older returns and refunds in that plan. Invoices whose goods were all returned are not in the outstanding lists.
5. Make sure that nobody collects from customers or pays suppliers from the outstanding lists before they are reconciled.

### Follow-up

Open unless marked done:

| Item | When |
| --- | --- |
| Test how long the migrations take and what they lock on a representative large or busy database. By reading, `payment_integrity` blocks writes to its tables while it runs | Before the deployment |
| Add a regression test for reversing a refund while a credit is allocated to it | **Done** in Task 10. It shows that both orders end in the right amounts. It cannot show that a lock is missing, because a deadlock is repeated |
| Consider tightening `assert_settled`, so that direct SQL cannot release the credit of a refund that a reversed payment once covered ([AD-62](accounting-financial-management.md#ad-62-checks-at-commit)). The API already refuses it | Later task |
| Review the legal [limits on cash](accounting-financial-management.md#to-confirm-with-an-accountant) | With an accountant |
| Review the [GST treatment of advances](accounting-financial-management.md#to-confirm-with-an-accountant) | With an accountant |
| Confirm the [mandatory fields of receipts](accounting-financial-management.md#to-confirm-with-an-accountant) and refund vouchers | With an accountant |

## Task 10: cash, bank and expense management

| | |
| --- | --- |
| State | **MERGED.** The implementation is complete |
| Merged | 2026-12-26, [PR #21](https://github.com/SanjayP2210/Shop-ERP/pull/21), merge commit `5e2d294d5a2350d8abb93a4de069969d4f5019d5` |
| Deployment | **NOT DEPLOYED.** No production migration, seed or data change was made |
| Implemented | Cash and bank accounts, default accounts of payment methods, balances and statements, opening balances, adjustments, transfers, expense categories, and paid expenses with GST details. Every payment names its account. Backend only |
| Decisions | AD-68 to AD-78 in [Architecture decisions](ARCHITECTURE_DECISIONS.md) are approved |
| Tests | Unit 705, database 147 and E2E 911 passed. Typecheck, lint, format, build, Prisma validation and migration drift passed. Run locally on PostgreSQL 18, as the repository has no CI |
| Deferred | Bank reconciliation, attachments and TDS. See [what is not included](modules/cash-bank-expense-management.md#not-included) |
| Limitations | [Known limitations](modules/cash-bank-expense-management.md#known-limitations) |

### Before Tasks 9 and 10 are deployed

1. Do everything that is listed for [Task 9](#before-it-is-deployed).
2. Follow the [steps before the deployment](modules/cash-bank-expense-management.md#before-the-deployment): a tested restore, the read-only checks, and a review of how long the migrations take and what they lock.
3. Enter the [opening balances](modules/cash-bank-expense-management.md#deployment) before anyone records a payment or expense.
4. Ask an accountant the [open questions](task-10-cash-bank-expense-scope.md#for-the-accountant).
