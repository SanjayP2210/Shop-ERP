#!/bin/bash
# Builds the database of an empty, disposable PostgreSQL server the way a deployment does, with the roles of
# staging, and checks what each role can do. The superuser only creates roles and databases.
#
# Needs: PGHOST, PGPORT and PGPASSWORD of the superuser "postgres", OWNER_DB_PASSWORD, API_DB_PASSWORD,
# and backend/node_modules with a generated Prisma Client. Never point it at a server with data to keep.
# It runs in CI: docs/ci-cd/github-actions-ci.md
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
: "${PGHOST:?}" "${PGPORT:?}" "${OWNER_DB_PASSWORD:?}" "${API_DB_PASSWORD:?}"

say() { echo "==> $*"; }

say "Creating the roles and the database with the script of staging"
bash "$root/deploy/staging/initdb/01-roles.sh"
psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres -c "CREATE DATABASE shop_erp_shadow OWNER shop_erp_owner"

export MIGRATION_DATABASE_URL="postgresql://shop_erp_owner:${OWNER_DB_PASSWORD}@${PGHOST}:${PGPORT}/shop_erp"
export SHADOW_DATABASE_URL="postgresql://shop_erp_owner:${OWNER_DB_PASSWORD}@${PGHOST}:${PGPORT}/shop_erp_shadow"

cd "$root/backend"
say "Applying all migrations to the empty database, as a schema owner that is not a superuser"
npm run db:migrate:deploy
npx prisma migrate status

say "Comparing the migrations with the Prisma schema"
npm run db:drift
say "Comparing the migrated database with the Prisma schema"
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema --exit-code

# Creates the permissions. Twice, because it must be safe to repeat.
say "Seeding"
npm run db:seed
npm run db:seed

say "Checking roles and tenant isolation"
# Two businesses, written by the owner. Row-Level Security is forced, so it has to name the tenant too.
PGPASSWORD=$OWNER_DB_PASSWORD psql -X -q -o /dev/null -v ON_ERROR_STOP=1 -U shop_erp_owner -d shop_erp <<'SQL'
BEGIN;
SELECT set_config('app.tenant_id', '11111111-1111-4111-8111-111111111111', true);
INSERT INTO businesses (id, code, name, timezone, currency, updated_at)
  VALUES (current_setting('app.tenant_id')::uuid, 'CI-A', 'CI business A', 'Asia/Kolkata', 'INR', now());
INSERT INTO roles (id, tenant_id, code, name, updated_at)
  VALUES (gen_random_uuid(), current_setting('app.tenant_id')::uuid, 'CI_ROLE', 'A', now());
SELECT set_config('app.tenant_id', '22222222-2222-4222-8222-222222222222', true);
INSERT INTO businesses (id, code, name, timezone, currency, updated_at)
  VALUES (current_setting('app.tenant_id')::uuid, 'CI-B', 'CI business B', 'Asia/Kolkata', 'INR', now());
INSERT INTO roles (id, tenant_id, code, name, updated_at)
  VALUES (gen_random_uuid(), current_setting('app.tenant_id')::uuid, 'CI_ROLE', 'B', now());
COMMIT;
SQL

# Signed in as the application signs in. Any failed check raises an error and ends the script.
PGPASSWORD=$API_DB_PASSWORD psql -X -q -v ON_ERROR_STOP=1 -U shop_erp_api -d shop_erp <<'SQL'
DO $$
DECLARE
  a constant uuid := '11111111-1111-4111-8111-111111111111';
  b constant uuid := '22222222-2222-4222-8222-222222222222';
  found text;
  changed bigint;
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = current_user
             AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) THEN
    RAISE EXCEPTION 'the application role has privileges that it must not have';
  END IF;
  IF pg_has_role(current_user, 'shop_erp_owner', 'MEMBER')
     OR EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user) THEN
    RAISE EXCEPTION 'the application role owns part of the schema';
  END IF;

  -- Memberships and sessions are read to find the tenant.
  SELECT string_agg(c.relname, ', ') INTO found
    FROM pg_class c JOIN pg_attribute t ON t.attrelid = c.oid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND t.attname = 'tenant_id' AND NOT t.attisdropped
      AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
      AND c.relname NOT IN ('business_memberships', 'sessions');
  IF found IS NOT NULL THEN
    RAISE EXCEPTION 'tables of a tenant without forced Row-Level Security: %', found;
  END IF;

  -- The identity tables, such as businesses and users, have no policy: they are read before there is a tenant.
  IF EXISTS (SELECT FROM roles) THEN
    RAISE EXCEPTION 'rows are visible without a tenant';
  END IF;

  PERFORM set_config('app.tenant_id', a::text, true);
  IF (SELECT count(*) FROM roles WHERE code = 'CI_ROLE') <> 1 OR EXISTS (SELECT FROM roles WHERE tenant_id <> a) THEN
    RAISE EXCEPTION 'business A does not see exactly its own rows';
  END IF;
  UPDATE roles SET name = 'x' WHERE tenant_id = b;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'business A changed a row of business B';
  END IF;
  BEGIN
    INSERT INTO roles (id, tenant_id, code, name, updated_at) VALUES (gen_random_uuid(), b, 'CI_OTHER', 'x', now());
    RAISE EXCEPTION 'business A wrote a row for business B';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- Refused by the policy.
  END;
  BEGIN
    DELETE FROM audit_logs;
    RAISE EXCEPTION 'the application may delete the audit log';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
SQL

say "Starting the built application"
npm run build
export NODE_ENV=test PORT=3999 API_PREFIX=api LOG_LEVEL=log
export JWT_ACCESS_SECRET="ci-only-secret-that-signs-nothing-real-0000"
log=$(mktemp)

DATABASE_URL="postgresql://shop_erp_api:${API_DB_PASSWORD}@${PGHOST}:${PGPORT}/shop_erp" node dist/main.js >"$log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
if ! curl --silent --fail --retry 30 --retry-delay 1 --retry-all-errors "http://127.0.0.1:$PORT/api/v1/health"; then
  cat "$log" >&2
  echo "The application did not become healthy as shop_erp_api" >&2
  exit 1
fi
echo
kill "$pid"
wait "$pid" 2>/dev/null || true

say "Checking that the application refuses the schema owner, which could switch isolation off"
if DATABASE_URL=$MIGRATION_DATABASE_URL timeout 60 node dist/main.js >"$log" 2>&1; then
  echo "The application started as the schema owner" >&2
  exit 1
fi
if ! grep -q "shop_erp_app" "$log"; then
  cat "$log" >&2
  echo "The application failed for another reason than its database role" >&2
  exit 1
fi

say "The database, its roles and tenant isolation are as expected"
