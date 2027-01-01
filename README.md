# ShopLedgix

A web-based shop management ERP.

## Business objective

Give a shop a single system to run its master data, purchasing, inventory, sales, dispatch, accounting and reporting.

The initial business is **VD Surgical**, a surgical shop (business owner: Vipul; staff member: Rakesh). The product starts with this one shop and is designed to grow into a multi-tenant SaaS serving multiple independent businesses.

Business requirements are [specified](docs/requirements/business-requirements.md) but not yet approved. See [open questions](docs/requirements/open-questions.md).

## Technology stack

| Area | Technology |
| --- | --- |
| Frontend | React 19, Vite, TypeScript, Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form, Zod |
| Backend | Node.js, NestJS, TypeScript, REST API, Prisma ORM |
| Data and jobs | PostgreSQL, Redis, BullMQ |
| Infrastructure | Docker, GitHub Actions |

## High-level architecture

The system is a **modular monolith**: one backend application divided into modules with clear boundaries.

```text
Browser (React SPA)
        |  versioned REST API
        v
NestJS application (modules)
        |-- Prisma --> PostgreSQL
        `-- BullMQ --> Redis
```

## Repository structure

```text
.
├── .github/             # Continuous integration
├── CLAUDE.md
├── README.md
├── backend/
│   ├── prisma/          # Database schema, migrations and seed
│   ├── src/             # NestJS application
│   └── test/            # Database and end-to-end tests
├── frontend/
│   ├── src/             # React application
│   └── test/            # Tests
└── docs/
    ├── architecture/
    ├── decisions/
    ├── requirements/
    ├── ARCHITECTURE_DECISIONS.md
    ├── DEVELOPMENT_RULES.md
    └── PROJECT_STATUS.md
```

## Development prerequisites

- Git
- Node.js 22.13 or later, with npm
- PostgreSQL 15 or later (Docker is convenient locally)

Redis is not used yet.

## Local setup

```bash
git clone https://github.com/SanjayP2210/Shop-ERP.git
```

Then follow the [backend README](backend/README.md), which covers the database, configuration, commands and tests, and then the [frontend README](frontend/README.md).

## Continuous integration

GitHub Actions checks every pull request to `main`: types, lint, format, tests on PostgreSQL, builds, Docker images and security scans. See [continuous integration](docs/ci-cd/github-actions-ci.md), also for running the same checks locally.

## Documentation

- [Project status](docs/PROJECT_STATUS.md)
- [Business requirements](docs/requirements/business-requirements.md)
- [Development rules](docs/DEVELOPMENT_RULES.md)
- [Architecture decisions](docs/ARCHITECTURE_DECISIONS.md)
- [System architecture](docs/architecture/system-architecture.md)
- [Backend foundation](docs/architecture/backend-foundation.md)
- [Authentication and authorization](docs/architecture/authentication.md)
- [Business and member management](docs/architecture/business-management.md)
- [Product management](docs/architecture/product-management.md)
- [Supplier and customer management](docs/architecture/supplier-customer-management.md)
- [Purchase management](docs/architecture/purchase-management.md)
- [Inventory management](docs/architecture/inventory-management.md)
- [Frontend architecture](docs/architecture/frontend-architecture.md)
- [Business profile and invoice](docs/modules/business-profile-and-invoice.md)
- [Purchase and inventory screens](docs/modules/purchase-inventory-screens.md)
- [Cash, bank and expense screens](docs/frontend/cash-bank-expense-screens.md)
- [Admin, settings and report screens](docs/frontend/admin-settings-reports.md)
- [Backend environment](docs/architecture/backend-environment.md)
- [Database design](docs/architecture/database-design.md)
- [Accounting and financial management](docs/accounting-financial-management.md), with the steps for its deployment
- [Claude Code instructions](CLAUDE.md)

## Development status

The database schema, the backend foundation, authentication and authorization are in place. The API offers sign-in, health checks, business and member management, product management, supplier and customer management, purchases and purchase returns, inventory, sales, dispatches, sales returns, receipts, supplier payments, refunds, opening balances, ledgers, outstanding amounts, cash and bank accounts, expenses, and [reading the audit log](docs/audit-log-read-api-scope.md). The [frontend](frontend/README.md) has the dashboard, products and their categories, brands and units, suppliers, customers, purchases, inventory, sales bills, dispatches, sales returns, receipts, payments, refunds, ledgers, cash and bank accounts, expenses, the business profile and settings, payment methods, members and roles. It also has [reports](docs/frontend/admin-settings-reports.md#reports) on sales, purchases, GST, payments, expenses and stock value. [Other reports](docs/frontend/admin-settings-reports.md#not-available), such as profit and loss and GST returns, and a screen for the audit log do not exist yet. See [project status](docs/PROJECT_STATUS.md).
