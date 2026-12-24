# Shop ERP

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
├── CLAUDE.md
├── README.md
├── backend/
│   ├── prisma/          # Database schema and migrations
│   └── test/            # Database integration tests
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
- Node.js 22.12 or later, with npm
- PostgreSQL 15 or later (Docker is convenient locally)

Redis is not used yet.

## Local setup

```bash
git clone https://github.com/SanjayP2210/Shop-ERP.git
```

There is no application to run yet, only the database. In `backend/`, copy `.env.example` to `.env`, fill it in, then:

```bash
npm install
npm run db:generate        # Prisma Client
npm run db:migrate:deploy  # Apply migrations to DATABASE_URL
npm run typecheck
npm test                   # Needs TEST_DATABASE_URL
```

The migrations create the `shop_erp_app` role, so the migration user must be allowed to create roles. Tests create and drop databases named `shop_erp_test_*`; point `TEST_DATABASE_URL` only at a disposable server.

After changing the schema, run `npm run db:validate`, `npm run db:format:check` and `npm run db:drift`. The last one needs an empty `SHADOW_DATABASE_URL`.

## Documentation

- [Project status](docs/PROJECT_STATUS.md)
- [Business requirements](docs/requirements/business-requirements.md)
- [Development rules](docs/DEVELOPMENT_RULES.md)
- [Architecture decisions](docs/ARCHITECTURE_DECISIONS.md)
- [System architecture](docs/architecture/system-architecture.md)
- [Database design](docs/architecture/database-design.md)
- [Claude Code instructions](CLAUDE.md)

## Development status

The database schema is in place. No API or user interface exists yet. See [project status](docs/PROJECT_STATUS.md).
