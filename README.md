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

The repository currently contains documentation only. The application folder layout will be decided before development starts.

```text
.
├── CLAUDE.md
├── README.md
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
- Node.js
- Docker
- PostgreSQL and Redis

Required versions and the package manager are not yet decided.

## Local setup

```bash
git clone https://github.com/SanjayP2210/Shop-ERP.git
```

There is no application to install or run yet. Setup steps and environment variables will be documented when they are established.

## Documentation

- [Project status](docs/PROJECT_STATUS.md)
- [Business requirements](docs/requirements/business-requirements.md)
- [Development rules](docs/DEVELOPMENT_RULES.md)
- [Architecture decisions](docs/ARCHITECTURE_DECISIONS.md)
- [System architecture](docs/architecture/system-architecture.md)
- [Claude Code instructions](CLAUDE.md)

## Development status

**Phase 0: Requirements and Architecture** is in progress. No application code has been written.
