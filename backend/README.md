# Shop ERP Backend

NestJS API for Shop ERP. It currently contains the application foundation (configuration, database access, error handling, health checks) and the database schema. No business module or authentication exists yet.

How it works is described in [Backend foundation](../docs/architecture/backend-foundation.md), and every setting in [Backend environment](../docs/architecture/backend-environment.md).

## Technology

Node.js, NestJS 12, TypeScript (strict, ES modules), PostgreSQL, Prisma 7, class-validator, Jest and Supertest.

## Prerequisites

- Node.js 22.12 or later, with npm
- PostgreSQL 15 or later. For local use, Docker is enough:

  ```bash
  docker run -d --name shop-erp-db -e POSTGRES_PASSWORD=<password> -p 5432:5432 postgres:17-alpine
  ```

## Setup

Run everything from `backend/`.

1. Install dependencies and generate the Prisma Client. It is not committed, so repeat `db:generate` after pulling schema changes.

   ```bash
   npm install
   npm run db:generate
   ```

2. Copy `.env.example` to `.env` and replace the placeholders.

3. Create the database, then apply the migrations. This uses `MIGRATION_DATABASE_URL`, and creates the `shop_erp_app` group role.

   ```bash
   npm run db:migrate:deploy
   ```

4. Create the login role the application uses in `DATABASE_URL`, as a PostgreSQL administrator:

   ```sql
   CREATE ROLE shop_erp_api LOGIN PASSWORD '<password>' IN ROLE shop_erp_app;
   ```

5. Start the application and check it:

   ```bash
   npm run start:dev
   curl http://localhost:3000/api/v1/health
   ```

> **Coming from Task 1?** `DATABASE_URL` used to be the migration connection. Rename it to `MIGRATION_DATABASE_URL` in your `.env`, and point `DATABASE_URL` at the role from step 4.

## Commands

| Command                                                               | Purpose                                                                  |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `npm run start`                                                       | Build and run                                                            |
| `npm run start:dev`                                                   | Run and restart on changes                                               |
| `npm run start:debug`                                                 | The same, with the Node.js inspector                                     |
| `npm run build`                                                       | Production build into `dist/`                                            |
| `npm run start:prod`                                                  | Run the production build                                                 |
| `npm run typecheck`                                                   | Type check, including tests                                              |
| `npm run lint`                                                        | ESLint                                                                   |
| `npm run format`, `npm run format:check`                              | Prettier                                                                 |
| `npm test`, `npm run test:watch`, `npm run test:cov`                  | Unit tests                                                               |
| `npm run test:e2e`                                                    | API and database integration tests                                       |
| `npm run test:db`                                                     | Database schema tests                                                    |
| `npm run db:generate`                                                 | Generate the Prisma Client                                               |
| `npm run db:migrate:dev`, `npm run db:migrate:deploy`                 | Create a migration, apply migrations                                     |
| `npm run db:validate`, `npm run db:format`, `npm run db:format:check` | Check or format the Prisma schema                                        |
| `npm run db:drift`                                                    | Compare migrations with the schema. Needs an empty `SHADOW_DATABASE_URL` |

## Tests

Unit tests sit next to the code as `*.spec.ts` and need no database.

`test:e2e` and `test:db` need `TEST_DATABASE_URL`. They create and drop databases and roles named `shop_erp_test_*`, so use only a disposable server, never production. Both rebuild the same template database first: do not run them at the same time against one server.

## Health endpoints

| Endpoint                  | Meaning                                                  | Failure                            |
| ------------------------- | -------------------------------------------------------- | ---------------------------------- |
| `GET /api/v1/health`      | Ready: the application and its database work             | `503`, code `DATABASE_UNAVAILABLE` |
| `GET /api/v1/health/live` | Alive: the process responds. Does not check the database | No response                        |

```json
{
  "success": true,
  "message": "Application is healthy",
  "data": { "status": "ok", "database": "connected" },
  "meta": null
}
```

## Troubleshooting

| Symptom                                                           | Cause and fix                                                                                                     |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `Invalid environment configuration`                               | The message lists each variable to fix                                                                            |
| `DATABASE_URL must use a login role that is granted shop_erp_app` | The URL uses a superuser or the schema owner, which would bypass tenant isolation. Use the role from setup step 4 |
| `Can't reach database server`                                     | PostgreSQL is not running, or the host or port is wrong                                                           |
| `password authentication failed`                                  | Wrong user or password. Percent-encode special characters in the URL                                              |
| `Cannot find module .../generated/prisma/client`                  | Run `npm run db:generate`                                                                                         |
| `permission denied for table`                                     | The login role lacks `shop_erp_app`, or a new table's migration has no grants                                     |
| Prisma CLI reports a missing or empty datasource URL              | Set `MIGRATION_DATABASE_URL`                                                                                      |
| `EADDRINUSE`                                                      | Another process uses `PORT`                                                                                       |
