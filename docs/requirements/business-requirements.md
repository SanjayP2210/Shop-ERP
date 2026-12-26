# Business Requirements

Entry point for the Shop ERP business requirements and workflow specification (Task 0.3). What is implemented so far is in [Project status](../PROJECT_STATUS.md).

**Approval:** this specification is awaiting review by the business owner (Vipul). Nothing labelled Proposed or Pending is an agreed requirement.

## Documents

| Document | Covers |
| --- | --- |
| This document | Business overview, roles and permissions, non-functional requirements, scope |
| [Module requirements](module-requirements.md) | Each business module |
| [Workflows](workflows.md) | End-to-end workflows with validations, effects and failures |
| [Business rules](business-rules.md) | Calculations, validations and consistency rules (`BR-nn`) |
| [Open questions](open-questions.md) | Decisions awaiting confirmation (`OQ-nn`) and architecture gaps (`AG-nn`) |

## Status labels

| Label | Meaning |
| --- | --- |
| **Required** | Stated in the Task 0.3 brief or [CLAUDE.md](../../CLAUDE.md). |
| **Proposed** | Recommended default, awaiting business confirmation. Unlabelled design detail is Proposed. |
| **Pending** | Depends on an [open question](open-questions.md). Do not implement on an assumption. |

A recommended default is not permission to build. Confirm the related `OQ-nn` before implementing the affected part.

## Business overview

### Introduction

Shop ERP is a shop management system. The first business to use it, VD Surgical, trades surgical products: it buys from suppliers and manufacturers and sells to individuals, hospitals, clinics, doctors and other businesses.

The business name is data held in company settings. It never appears in application code.

### Objectives

| Objective | Why it matters |
| --- | --- |
| One record of products, parties and transactions | Removes repeated entry and conflicting figures |
| Stock that matches the shelves | Avoids selling what is not available and running out unnoticed |
| Known amounts to collect and to pay | Supports collection follow-up and supplier settlement |
| Correct, reproducible invoices | Tax and totals must be defensible later |
| Traceable history | Every change to money or stock can be explained |
| Useful reports without manual compilation | Supports purchasing and pricing decisions |

### Current business challenges

These are assumptions typical of a shop without an integrated system. They have **not** been confirmed with VD Surgical ([OQ-26](open-questions.md#oq-26-existing-data-and-opening-balances)).

- Stock, sales and purchases are recorded separately, so stock figures drift.
- Outstanding balances need manual calculation.
- Expiring or low stock is noticed late.
- Past transactions are hard to trace or verify.
- Profit is difficult to separate from sales turnover.

### Proposed solution

A web application in which a confirmed business document (purchase, sale, return, payment, adjustment) updates stock, ledgers and audit history together. Technical design is in [System architecture](../architecture/system-architecture.md).

### Business scope

| Area | Needed for |
| --- | --- |
| Suppliers and manufacturers | Knowing who goods come from and what is owed |
| Products and categories | A single price, tax and stock identity for each item |
| Purchases and purchase returns | Recording goods received and the resulting liability |
| Inventory | Knowing what is available and why it changed |
| Customers | Knowing who buys and what they owe |
| Sales and sales returns | Invoicing, and reducing stock and recording receivables |
| Payments | Recording money in and out and settling invoices |
| Cash and bank accounts, expenses | Knowing where the money is, and what is spent besides goods |
| Customer and supplier ledgers | An explainable balance for every party |
| Reports and dashboard | Acting on the recorded data |

### Initial implementation scope

One business, one stock location, INR, used by the owner and staff in a web browser, covering the areas above. Delivery order follows the [roadmap](../PROJECT_STATUS.md#roadmap).

Cash and bank accounts and expenses were decided in Task 10 ([OQ-01](open-questions.md#oq-01-expenses-cash-and-bank-accounts)), and dispatch in Task 8 ([OQ-02](open-questions.md#oq-02-dispatch)). Payments happen outside the system, and users record them by hand.

### Future SaaS vision

Other independent businesses will later use the same application with complete data isolation (AD-09). The first release therefore keeps every record owned by a business and keeps business-specific values (name, tax details, numbering, payment methods) in settings. Self-service onboarding, subscriptions and billing are not part of the first release. See [Multi-tenancy](../architecture/multi-tenancy-architecture.md).

### Assumptions

- The business operates in India and records GST. Registration type is regular ([OQ-05](open-questions.md#oq-05-gst-registration-and-tax-treatment)).
- Users work online with a reliable connection ([OQ-25](open-questions.md#oq-25-printing-hardware-language-and-offline-use)).
- A small number of users work at the same time.
- GST returns are prepared outside the system, using its reports.

### Constraints

- Technology and architecture follow the [confirmed decisions](../ARCHITECTURE_DECISIONS.md).
- No floating-point money, no deletion of confirmed financial records, no unexplained stock changes, no overselling (Required).
- Applicable tax and trade rules take priority over preferences here and must be confirmed with the business's accountant.

## User roles and responsibilities

The three roles and their permissions are Decided ([OQ-03](open-questions.md#oq-03-staff-permissions)). They replace the earlier proposal with one role for owner and admin.

| Role | Responsibilities |
| --- | --- |
| Owner (`BUSINESS_OWNER`) | Everything, including ownership of the business |
| Admin (`BUSINESS_ADMIN`) | Runs the business: settings, users, prices and master data, purchases, supplier payments, corrections (cancellations, reversals, stock adjustments), reports including cost and profit |
| Staff (`STAFF`) | Daily operation: customers, sales from draft to confirmed invoice, customer receipts, and looking up products, stock, purchases and ledgers |

### Permission matrix

These are the defaults of a new business. The permission code of each capability is in the [permission catalogue](../../backend/src/modules/access/permission-catalogue.ts).

| Capability | Owner | Admin | Staff |
| --- | --- | --- | --- |
| **Ownership:** transfer it, deactivate the business, change or remove an owner, ownership-level settings | Yes | No | No |
| **Settings:** business profile, financial years, numbering, payment methods | Yes | Yes | No |
| Choose from the payment methods when recording a payment (AD-64) | Yes | Yes | Yes |
| Manage users and roles, view audit log | Yes | Yes | No |
| **View** suppliers, customers, products, categories, stock quantities, purchases, sales | Yes | Yes | Yes |
| View customer and supplier ledgers | Yes | Yes | Yes |
| View returns, and the list of payments | Yes | Yes | No |
| View stock cost (including a product's purchase price), stock value and margin | Yes | Yes | No |
| **Create and edit** customers | Yes | Yes | Yes |
| Create and edit suppliers, products, categories (with brands and units) | Yes | Yes | No |
| Edit product prices and tax rate | Yes | Yes | No |
| **Deactivate** master data | Yes | Yes | No |
| **Sales:** create, edit drafts, confirm | Yes | Yes | Yes |
| Record and view dispatches | Yes | Yes | Yes |
| Delete draft sales | Yes | Yes | No |
| Authorize an exceptional discount on a sale ([OQ-29](open-questions.md#oq-29-exceptional-discounts)) | Yes | Yes | No |
| **Purchases and returns:** create, edit, delete drafts, confirm | Yes | Yes | No |
| **Correct:** cancel or reverse confirmed records | Yes | Yes | No |
| Post stock adjustments and opening values | Yes | Yes | No |
| Confirm a sale, purchase, return or adjustment, or record a dispatch, payment, expense, transfer, account adjustment or opening balance, dated more than 7 days back ([OQ-09](open-questions.md#oq-09-financial-year-and-backdating)) | Yes | No | No |
| **Payments:** record customer receipts | Yes | Yes | Yes |
| Record supplier payments and refunds, reverse or reallocate payments | Yes | Yes | No |
| Choose from the names of the cash and bank accounts when recording a payment (AD-75) | Yes | Yes | Yes |
| **Cash and bank:** see balances and statements, manage accounts, record and reverse transfers and adjustments | Yes | Yes | No |
| **Expenses:** view, record, reverse, manage categories | Yes | Yes | No |
| **Reports:** sales, stock quantities, customer outstanding | Yes | Yes | Yes |
| Reports: purchase, supplier outstanding, payment, stock value, profit | Yes | Yes | No |

No role may edit or delete a confirmed financial transaction, a stock movement, a ledger entry or an audit record (Required).

### Extensibility

Each capability maps to `resource:action` permissions, and roles are sets of permissions, as described in [Security](../architecture/security-architecture.md#authorization-and-rbac). New roles (for example accountant or storekeeper) are added by defining a permission set, without code that checks role names. A user-facing role editor is not in the first release.

## Non-functional requirements

Numeric targets are Proposed ([OQ-28](open-questions.md#oq-28-service-targets)).

| Area | Expectation | Design reference |
| --- | --- | --- |
| Security | OWASP practices; secrets protected; input treated as untrusted | [Security](../architecture/security-architecture.md) |
| Authentication and authorization | Named user accounts, no shared sign-in; the backend enforces every permission | [Security](../architecture/security-architecture.md#authentication-and-sessions) |
| Data isolation | No business can read or change another's data | [Multi-tenancy](../architecture/multi-tenancy-architecture.md) |
| Auditability | Who did what and when for every confirmation, cancellation, reversal, adjustment, price and permission change | [Audit data](../architecture/database-architecture.md#audit-data) |
| Performance | With 10,000 products, 100,000 invoices and 10 concurrent users: search and lists within 2 s, confirmation within 3 s, standard reports within 10 s | |
| Data validation | Every rule enforced on the server; the browser checks only for convenience | [Business rules](business-rules.md) |
| Reliability | A failed operation leaves no partial data; retrying never duplicates it | [Transactions](../architecture/transaction-architecture.md) |
| Backup and recovery | At least daily encrypted backups held off the server; lose at most 24 hours of data; restore within one business day; restores tested | Hosting is [Pending](../ARCHITECTURE_DECISIONS.md#pending-technical-decisions) |
| Scalability | More businesses and volume without redesign; no speculative infrastructure | [Deployment](../architecture/system-architecture.md#deployment) |
| Maintainability | Modular boundaries, tests for money and stock, documentation kept current | [Development rules](../DEVELOPMENT_RULES.md) |

## Out of scope

Not part of the first release. Adding any of these needs explicit approval.

| Feature | Note |
| --- | --- |
| Multiple warehouses or branches | One stock location |
| Advanced accounting | No chart of accounts, journals, trial balance or balance sheet; party ledgers only |
| Payroll and HR | |
| Manufacturing | |
| E-commerce | |
| Mobile applications | The web application is used in a browser |
| Payment processing | Confirmed by the business owner on 2026-12-26: payments happen outside Shop ERP and are [recorded by hand](module-requirements.md#payment-management). No payment gateway, payment links, online checkout, automatic collection, payment webhooks, bank or UPI synchronization, or automatic bank reconciliation |
| Other third-party integrations | Includes messaging |
| Automated GST filing, e-invoicing, e-way bills | If legally required for the business, scope must be revisited ([OQ-27](open-questions.md#oq-27-regulatory-requirements)) |
| Purchase orders, quotations, delivery challans | Pending ([OQ-24](open-questions.md#oq-24-orders-quotations-and-challans)) |
| Multiple currencies, price lists, loyalty schemes, serial-number tracking | |
| SaaS subscription billing and self-service onboarding | |
