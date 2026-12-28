# Shop ERP Backend

NestJS API for Shop ERP. It currently contains the application foundation, authentication, authorization, business and member management, product management, supplier and customer management, purchases, inventory, sales, dispatches, sales returns, payments, ledgers, outstanding amounts, cash and bank accounts, expenses, [reading the audit log](../docs/audit-log-read-api-scope.md) and the database schema. Most [reports](../docs/frontend/admin-settings-reports.md#reports) have no endpoint of their own: the frontend adds them up from the records that the API returns.

How it works is described in [Backend foundation](../docs/architecture/backend-foundation.md), [Authentication](../docs/architecture/authentication.md), [Business management](../docs/architecture/business-management.md), [Product management](../docs/architecture/product-management.md), [Supplier and customer management](../docs/architecture/supplier-customer-management.md), [Purchase management](../docs/architecture/purchase-management.md), [Inventory management](../docs/architecture/inventory-management.md), [Sales and dispatch](../docs/modules/sales-dispatch-management.md) and [Accounting](../docs/accounting-financial-management.md), and every setting in [Backend environment](../docs/architecture/backend-environment.md).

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

2. Copy `.env.example` to `.env` and replace the placeholders. The application does not start with the placeholder of `JWT_ACCESS_SECRET`.

3. Create the database, then apply the migrations and create the permissions. Both use `MIGRATION_DATABASE_URL`. The migrations also create the `shop_erp_app` group role. Repeat both after pulling changes.

   ```bash
   npm run db:migrate:deploy
   npm run db:seed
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

### First user

There is no endpoint yet to create a business or user. For local development, create the hash of a password:

```bash
node -e "require('@node-rs/argon2').hash(process.argv[1], { memoryCost: 19456, timeCost: 2, parallelism: 1 }).then(console.log)" "<password>"
```

Then run this with the migration user, replacing `<hash>`:

```sql
BEGIN;
SELECT set_config('app.tenant_id', gen_random_uuid()::text, true);
INSERT INTO businesses (id, code, name, timezone, currency, updated_at)
  VALUES (current_setting('app.tenant_id')::uuid, 'DEMO', 'Demo Shop', 'Asia/Kolkata', 'INR', now());
INSERT INTO roles (id, tenant_id, code, name, updated_at)
  VALUES (gen_random_uuid(), current_setting('app.tenant_id')::uuid, 'BUSINESS_OWNER', 'Owner', now());
INSERT INTO users (id, name, email, updated_at)
  VALUES (gen_random_uuid(), 'Demo Owner', 'owner@example.test', now());
INSERT INTO user_credentials (user_id, password_hash, updated_at)
  SELECT id, '<hash>', now() FROM users WHERE email = 'owner@example.test';
INSERT INTO business_memberships (id, tenant_id, user_id, role_id, updated_at)
  SELECT gen_random_uuid(), r.tenant_id, u.id, r.id, now()
  FROM users u, roles r
  WHERE u.email = 'owner@example.test' AND r.tenant_id = current_setting('app.tenant_id')::uuid;
COMMIT;
```

A real business also needs `state_code`, `gstin`, `owner_name`, `pan` and `drug_licence_numbers`. Add them to the first `INSERT`, or enter them in the business profile, where its [bank details and payment QR code](../docs/modules/business-owner-requirements.md#business-profile) are entered too.

Run `npm run db:seed` again. It gives the owner role its permissions, and adds the admin and staff roles. Then sign in:

```bash
curl -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier":"owner@example.test","password":"<password>"}'
```

## Commands

| Command                                                               | Purpose                                                                           |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `npm run start`                                                       | Build and run                                                                     |
| `npm run start:dev`                                                   | Run and restart on changes                                                        |
| `npm run start:debug`                                                 | The same, with the Node.js inspector                                              |
| `npm run build`                                                       | Production build into `dist/`                                                     |
| `npm run start:prod`                                                  | Run the production build                                                          |
| `npm run typecheck`                                                   | Type check, including tests                                                       |
| `npm run lint`                                                        | ESLint                                                                            |
| `npm run format`, `npm run format:check`                              | Prettier                                                                          |
| `npm test`, `npm run test:watch`, `npm run test:cov`                  | Unit tests                                                                        |
| `npm run test:e2e`                                                    | API and database integration tests                                                |
| `npm run test:db`                                                     | Database schema tests                                                             |
| `npm run db:generate`                                                 | Generate the Prisma Client                                                        |
| `npm run db:migrate:dev`, `npm run db:migrate:deploy`                 | Create a migration, apply migrations                                              |
| `npm run db:seed`                                                     | Create what a business starts with, such as roles and accounts. Safe to repeat    |
| `npm run business:reactivate -- <code> "<reason>"`                    | [Reactivate a business](../docs/architecture/business-management.md#reactivation) |
| `npm run db:validate`, `npm run db:format`, `npm run db:format:check` | Check or format the Prisma schema                                                 |
| `npm run db:drift`                                                    | Compare migrations with the schema. Needs an empty `SHADOW_DATABASE_URL`          |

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
