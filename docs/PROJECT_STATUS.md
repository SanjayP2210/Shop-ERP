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
| 6 | Reports and Dashboard | NOT STARTED |
| 7 | Testing and Production Deployment | NOT STARTED |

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
| 9 | Accounting and financial management | `feature/task-9-accounting-financial-management` | IN REVIEW | 6, 7, 8 | [Receipts, supplier payments, refunds, allocation, reversal, opening balances, ledgers and outstanding amounts](accounting-financial-management.md), with one [migration](accounting-financial-management.md#migration) and no new permissions. Backend only. Its decisions, AD-55 to AD-66, are made; AD-62 to AD-64 and AD-66 await approval with PR #15. Open: [the debt after a bounced cheque](accounting-financial-management.md#open-debt-after-a-bounced-cheque), [invoices from before the deployment](accounting-financial-management.md#invoices-and-bills-from-before-the-deployment), [what is not included](accounting-financial-management.md#not-included) and [what an accountant must confirm](accounting-financial-management.md#to-confirm-with-an-accountant). |
