#!/bin/bash
# Operates the staging stack on its VM, as root. A person starts every command: nothing runs by itself.
# Each command stops at the first failure. Usage: docs/deployment/staging-runbook.md
set -euo pipefail
shopt -s inherit_errexit
umask 077
cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"

export ENV_DIR="${ENV_DIR:-$PWD/env}"
COMMIT='^[0-9a-f]{40}$'
# The only account the VM may run as. It can pull images and add backups, and nothing else.
SERVICE_ACCOUNT=shop-erp-staging-vm
# What to do next if a command stops early, and whether the previous API may simply continue.
ADVICE=""
RESTART_API=""

usage() {
  cat <<'TEXT'
Usage: ./staging.sh <command>
  configure <host> <backup bucket> <commit>  create the env files with new random secrets
  init                                       first start of the database, migrations and seed
  start                                      start or restart the API and Caddy, then check
  check                                      verify roles, tenant isolation, ports and health
  backup                                     dump the database and copy it to the bucket
  restore-test <dump>                        restore a dump beside the database and compare it
  release <commit>                           back up, migrate and start another version
  restore <dump>                             replace the database with a dump
  enable-platform                            let platform administrators sign in, from now on
  platform-admin bootstrap-admin|recover-admin --email <email> --operator <you> ...
                                             print a link with which an administrator sets a password
TEXT
}

say() { echo "==> $*"; }
die() {
  echo "ERROR: $*" >&2
  exit 1
}

on_exit() {
  local code=$?
  [ "$code" != 0 ] || return 0
  # From here on nothing may stop this, not even a closed terminal.
  set +e
  trap '' HUP INT TERM PIPE
  echo "STOPPED with an error." >&2
  if [ -n "$RESTART_API" ]; then
    dc start api || echo "The API did not start again. Run ./staging.sh start" >&2
  fi
  [ -z "$ADVICE" ] || echo "$ADVICE" >&2
}
trap on_exit EXIT
# Without these, a lost connection ends the script with the exit code of the last command, which may be 0.
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

dc() { docker compose --env-file "$ENV_DIR/compose.env" "$@"; }

# A one-off container. Without input, so that it cannot swallow what follows.
run() { dc run --rm -T "$@" </dev/null; }

# sql <user> <database>: runs the SQL from standard input, through the socket inside the container.
sql() { dc exec -T db psql -X -qAt -v ON_ERROR_STOP=1 -U "$1" -d "$2"; }

# pull <commit>: only what is missing, because a tag never changes. So going back needs no registry.
pull() { IMAGE_TAG=$1 dc --profile tools pull --quiet --policy missing; }

# Waits until a service is healthy. A container that keeps crashing would never end the wait by itself.
up() { dc up -d --wait --wait-timeout 180 "$1"; }

# If the command fails later, the API is started again, but only if it was running: a failed release
# leaves it stopped on purpose.
stop_api() {
  [ -z "$(dc ps -q api)" ] || RESTART_API=yes
  dc stop api
}

# setting <file> <name>: prints a value of an env file.
setting() { sed -n "s/^$2=//p" "$ENV_DIR/$1.env"; }

set_image_tag() {
  sed "s/^IMAGE_TAG=.*/IMAGE_TAG=$1/" "$ENV_DIR/compose.env" >"$ENV_DIR/compose.env.new"
  mv "$ENV_DIR/compose.env.new" "$ENV_DIR/compose.env"
}

configure() {
  [ $# = 3 ] || die "configure needs a host, a backup bucket and a commit"
  local host=$1 bucket=${2#gs://} commit=$3 owner api
  [[ $host =~ ^[a-z0-9.-]+$ ]] || die "Not a host name: $host"
  [[ $bucket =~ ^[a-z0-9._-]+$ ]] || die "Not a bucket name: $bucket"
  [[ $commit =~ $COMMIT ]] || die "Not a full commit SHA: $commit"
  ! compgen -G "$ENV_DIR/*.env" >/dev/null || die "$ENV_DIR has env files already. They are never overwritten"

  mkdir -p "$ENV_DIR" private backups
  chmod 700 "$ENV_DIR" private backups
  owner=$(openssl rand -hex 32)
  api=$(openssl rand -hex 32)
  cat >"$ENV_DIR/db.env" <<TEXT
POSTGRES_PASSWORD=$(openssl rand -hex 32)
OWNER_DB_PASSWORD=$owner
API_DB_PASSWORD=$api
TEXT
  cat >"$ENV_DIR/migrate.env" <<TEXT
MIGRATION_DATABASE_URL=postgresql://shop_erp_owner:$owner@db:5432/shop_erp
TEXT
  cat >"$ENV_DIR/api.env" <<TEXT
NODE_ENV=production
PORT=3000
API_PREFIX=api
LOG_LEVEL=log
CORS_ORIGIN=
TRUST_PROXY_HOPS=1
DATABASE_URL=postgresql://shop_erp_api:$api@db:5432/shop_erp
JWT_ACCESS_SECRET=$(openssl rand -hex 32)
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
SESSION_ABSOLUTE_EXPIRES_IN=30d
PASSWORD_RESET_EXPIRES_IN=30m
NODE_OPTIONS=--max-old-space-size=384
TEXT
  cat >"$ENV_DIR/compose.env" <<TEXT
REGISTRY=${REGISTRY:-asia-south1-docker.pkg.dev/shop-erp-staging/shop-erp}
IMAGE_TAG=$commit
SITE_HOST=$host
BACKUP_BUCKET=$bucket
TEXT
  preflight
  say "Created the env files in $ENV_DIR"
}

# Finds wrong settings before anything starts. Never prints a value.
preflight() {
  local file name
  for file in compose db migrate api; do
    [ -f "$ENV_DIR/$file.env" ] || die "$ENV_DIR/$file.env is missing. Run ./staging.sh configure"
    [ "$(stat -c '%u %a' "$ENV_DIR/$file.env")" = "0 600" ] || die "$ENV_DIR/$file.env must belong to root, with mode 600"
  done
  while read -r file name; do
    [ -n "$(setting "$file" "$name")" ] || die "$name is missing in $file.env"
  done <<'TEXT'
compose REGISTRY
compose SITE_HOST
compose BACKUP_BUCKET
db POSTGRES_PASSWORD
db OWNER_DB_PASSWORD
db API_DB_PASSWORD
api JWT_ACCESS_SECRET
TEXT
  [[ $(setting compose IMAGE_TAG) =~ $COMMIT ]] || die "IMAGE_TAG in compose.env must be a full commit SHA"
  [ "$(setting migrate MIGRATION_DATABASE_URL)" = "postgresql://shop_erp_owner:$(setting db OWNER_DB_PASSWORD)@db:5432/shop_erp" ] ||
    die "MIGRATION_DATABASE_URL in migrate.env does not match OWNER_DB_PASSWORD in db.env"
  [ "$(setting api DATABASE_URL)" = "postgresql://shop_erp_api:$(setting db API_DB_PASSWORD)@db:5432/shop_erp" ] ||
    die "DATABASE_URL in api.env does not match API_DB_PASSWORD in db.env"
  ! grep -q MIGRATION_DATABASE_URL "$ENV_DIR/api.env" || die "The API must not get MIGRATION_DATABASE_URL"
  # Present only after enable-platform.
  if [ -f "$ENV_DIR/platform.env" ]; then
    [ "$(stat -c '%u %a' "$ENV_DIR/platform.env")" = "0 600" ] || die "$ENV_DIR/platform.env must belong to root, with mode 600"
    [ -n "$(setting platform PLATFORM_DATABASE_URL)" ] || die "PLATFORM_DATABASE_URL is missing in platform.env"
    [ -n "$(setting api PLATFORM_JWT_SECRET)" ] || die "PLATFORM_JWT_SECRET is missing in api.env"
    [ "$(setting api PLATFORM_DATABASE_URL)" = "$(setting platform PLATFORM_DATABASE_URL)" ] ||
      die "PLATFORM_DATABASE_URL in api.env does not match platform.env"
  fi
  dc config --quiet
}

# Exactly the roles of 01-roles.sh: superuser, bypass RLS, create roles, create databases, log in, replication.
# The two roles of the platform may be missing: an operator adds them to a server from before them, and a
# version from before them must still run on a server that has them.
verify_roles() {
  verify_role_list
  verify_platform_login
}

verify_role_list() {
  local actual roles members platform_roles platform_members
  actual=$(
    sql postgres postgres <<'SQL'
SELECT string_agg(rolname || ':' || concat(rolsuper::int, rolbypassrls::int, rolcreaterole::int, rolcreatedb::int,
  rolcanlogin::int, rolreplication::int), ' ' ORDER BY rolname) FROM pg_roles WHERE rolname LIKE 'shop\_erp\_%';
SELECT string_agg(m.rolname || '<' || r.rolname, ' ' ORDER BY m.rolname, r.rolname)
  FROM pg_auth_members a JOIN pg_roles m ON m.oid = a.member JOIN pg_roles r ON r.oid = a.roleid
  WHERE m.rolname LIKE 'shop\_erp\_%';
SQL
  )
  roles="shop_erp_api:000010 shop_erp_app:000000 shop_erp_backup:010010 shop_erp_owner:000010"
  members="shop_erp_api<shop_erp_app shop_erp_backup<pg_read_all_data"
  platform_roles="shop_erp_platform:000000 shop_erp_platform_api:000010"
  platform_members="shop_erp_platform_api<shop_erp_platform"
  [ "$actual" = "$roles"$'\n'"$members" ] ||
    [ "$actual" = "$roles $platform_roles"$'\n'"$members $platform_members" ] ||
    die "The database roles are not as expected: $actual"
}

# Without a password nobody can sign in with the login of the platform over the network. It gets one from
# enable-platform and from nothing else.
verify_platform_login() {
  local actual expected=closed
  [ ! -f "$ENV_DIR/platform.env" ] || expected=open
  actual=$(
    sql postgres postgres <<'SQL'
SELECT CASE WHEN rolpassword IS NULL THEN 'closed' ELSE 'open' END FROM pg_authid WHERE rolname = 'shop_erp_platform_api';
SELECT 'without the right to connect to shop_erp' FROM pg_roles r, pg_database d
  WHERE r.rolname = 'shop_erp_platform_api' AND d.datname = 'shop_erp' AND NOT has_database_privilege(r.oid, d.oid, 'CONNECT');
SQL
  )
  # A server from before the platform has no such role.
  [ -n "$actual" ] || [ "$expected" = open ] || return 0
  [ "$actual" = "$expected" ] ||
    die "The database login shop_erp_platform_api is ${actual:-missing}, but should be $expected. If enable-platform stopped, run it again"
}

# verify_platform_roles <commit>: the schema owner may not create roles, so without them the migration that
# needs them would fail, and only after the API was stopped.
verify_platform_roles() {
  local migrations found
  migrations=$(IMAGE_TAG=$1 run migrate sh -c 'cat prisma/migrations/*/migration.sql')
  [[ $migrations == *shop_erp_platform* ]] || return 0
  found=$(
    sql postgres postgres <<'SQL'
SELECT count(*) FROM pg_roles WHERE rolname IN ('shop_erp_platform', 'shop_erp_platform_api');
SQL
  )
  [ "$found" = 2 ] ||
    die "Version $1 needs the database roles of the platform. See \"Add the platform roles\" in the runbook. Nothing was changed"
}

# verify_migrations <commit> <database>: it has exactly the migrations of that version, with the same
# content. "prisma migrate status" is not enough: it accepts a database that is newer than the version.
verify_migrations() {
  local expected actual
  expected=$(IMAGE_TAG=$1 run migrate sh -c 'cd prisma/migrations && sha256sum */migration.sql' |
    sed -E 's#^([0-9a-f]+) +(.*)/migration.sql$#\2 \1#' | LC_ALL=C sort)
  [ -n "$expected" ] || die "Version $1 has no migrations"
  actual=$(
    sql postgres "$2" <<'SQL' | LC_ALL=C sort
SELECT concat_ws(' ', migration_name, checksum, CASE WHEN finished_at IS NULL THEN 'FAILED' END)
  FROM _prisma_migrations WHERE rolled_back_at IS NULL;
SQL
  )
  [ "$expected" = "$actual" ] ||
    die "The database $2 does not match version $1. Differences: $(diff <(echo "$expected") <(echo "$actual") | grep '^[<>]' || true)"
}

# The database in use belongs to the version in compose.env. After a release that did not finish, it does
# not. No backup is made then, so the newest one is always the way back.
verify_current() {
  local newest
  # The names begin with the time. compgen does not sort them.
  newest=$(compgen -G 'backups/*.dump' | LC_ALL=C sort | tail -n 1 || true)
  if [ -n "$newest" ]; then
    ADVICE="A release has not finished. To go back to the version before it:
  ./staging.sh restore $newest"
  else
    ADVICE="The database is not ready. Run ./staging.sh init"
  fi
  verify_migrations "$(setting compose IMAGE_TAG)" shop_erp
  ADVICE=""
}

# verify_host <commit>: what must be right before anything is stopped or started.
verify_host() {
  local host output
  host=$(setting compose SITE_HOST)
  # Caddy requests a certificate at once, and failed requests are rate limited.
  getent hosts "$host" >/dev/null || die "$host has no DNS record yet. Nothing was started"
  verify_service_account
  output=$(IMAGE_TAG=$1 run --no-deps web caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1) ||
    die "The Caddyfile is not valid: $output"
}

# Whoever takes over the VM has the rights of its service account.
verify_service_account() {
  local account
  # Fails, and stays empty, if the VM has no service account at all.
  account=$(curl -sf --max-time 3 -H 'Metadata-Flavor: Google' \
    http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/email || true)
  [ -z "$account" ] || [[ $account == "$SERVICE_ACCOUNT"@* ]] ||
    die "The VM runs as $account instead of $SERVICE_ACCOUNT. See step 1 of the runbook"
}

# verify_isolation <database>: every table of a tenant has forced Row-Level Security, except the two that
# are read to find the tenant, and without a tenant the application sees no rows. Any other table without it
# must be known here, so that a new one is not overlooked. A version may lack some of them. The platform has no
# right on any table that is not listed, and the application cannot create businesses or users.
# A test in backend/test/platform-role.test.ts compares both lists with the migrations.
verify_isolation() {
  local actual
  actual=$(
    sql postgres "$1" <<'SQL'
SELECT string_agg(c.relname, ' ' ORDER BY c.relname) FILTER (WHERE NOT (c.relrowsecurity AND c.relforcerowsecurity)),
  count(*) FILTER (WHERE c.relrowsecurity AND c.relforcerowsecurity) > 0
  FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attname = 'tenant_id' AND NOT a.attisdropped;
SELECT coalesce(string_agg(n.nspname || '.' || c.relname, ' ' ORDER BY n.nspname, c.relname), 'none')
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
  AND NOT (n.nspname = 'public' AND ((c.relrowsecurity AND c.relforcerowsecurity)
    OR c.relname IN ('_prisma_migrations', 'business_memberships', 'businesses', 'owner_invitations',
      'password_reset_tokens', 'permissions', 'platform_administrators', 'platform_audit_logs',
      'platform_credentials', 'platform_refresh_tokens', 'platform_sessions', 'platform_setup_tokens',
      'refresh_tokens', 'sessions', 'user_credentials', 'users')));
SELECT coalesce(string_agg(wrong, ', ' ORDER BY wrong), 'none') FROM (
  SELECT 'the platform reaches ' || c.relname AS wrong FROM pg_class c, pg_roles r
    WHERE r.rolname = 'shop_erp_platform' AND c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm')
    AND (has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      OR has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
    AND c.relname NOT IN ('audit_logs', 'business_memberships', 'businesses', 'expense_categories',
      'financial_accounts', 'owner_invitations', 'payment_method_accounts', 'payment_methods', 'permissions',
      'platform_administrators', 'platform_audit_logs', 'platform_credentials', 'platform_refresh_tokens',
      'platform_sessions', 'platform_setup_tokens', 'role_permissions', 'roles', 'user_credentials', 'users')
  UNION ALL
  SELECT 'the application inserts into ' || c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('businesses', 'users')
    AND to_regclass('public.platform_administrators') IS NOT NULL
    AND (has_table_privilege('shop_erp_app', c.oid, 'INSERT') OR has_any_column_privilege('shop_erp_app', c.oid, 'INSERT'))
) AS found;
SET ROLE shop_erp_api;
SELECT count(*) FROM roles;
SQL
  )
  [ "$actual" = "business_memberships sessions|t
none
none
0" ] || die "Tenant isolation in $1 is not as expected: $actual"
}

# row_counts <dump>: reads the whole dump, so it also fails for one that is cut off.
row_counts() {
  dc exec -T db pg_restore -f - <"$1" | awk '
    copying && $0 == "\\." { print name, rows; copying = 0; next }
    copying { rows++; next }
    /^COPY public\./ { name = substr($2, 8); rows = 0; copying = 1 }' | LC_ALL=C sort
}

backup() {
  local bucket part counts
  bucket=$(setting compose BACKUP_BUCKET)
  # The name tells which version the data belongs to.
  BACKUP_FILE="backups/shop_erp_$(date -u +%Y%m%dT%H%M%SZ)_$(setting compose IMAGE_TAG).dump"
  part="$BACKUP_FILE.part"
  rm -f backups/*.part
  say "Backing up to $BACKUP_FILE"
  # Not as the schema owner: Row-Level Security would hide every tenant from it.
  if ! dc exec -T db pg_dump -U shop_erp_backup -d shop_erp -Fc </dev/null >"$part"; then
    rm -f "$part"
    die "pg_dump failed. There is no backup, and nothing was uploaded"
  fi
  if ! counts=$(row_counts "$part") || ! grep -q '^permissions [1-9]' <<<"$counts"; then
    rm -f "$part"
    die "The dump cannot be read or has no data. There is no backup, and nothing was uploaded"
  fi
  mv "$part" "$BACKUP_FILE"
  # One request, because the VM may create objects but not read or delete them.
  CLOUDSDK_STORAGE_PARALLEL_COMPOSITE_UPLOAD_ENABLED=False gcloud storage cp "$BACKUP_FILE" "gs://$bucket/" ||
    die "$BACKUP_FILE is complete, but exists only on this VM: the upload failed"
  say "Backup complete: $BACKUP_FILE, and in gs://$bucket"
}

# restore_into <dump> <new database>: restores and compares with the dump itself, not with the live
# database, which may have changed since.
restore_into() {
  local expected actual
  [ -s "$1" ] || die "No such dump, or it is empty: $1"
  expected=$(row_counts "$1")
  grep -q '^roles [1-9]' <<<"$expected" || die "$1 has no rows of any tenant"
  say "Restoring $1 into the new database $2"
  dc exec -T db createdb -U postgres -O shop_erp_owner "$2" </dev/null
  dc exec -T db pg_restore -U postgres -d "$2" --exit-on-error <"$1"
  actual=$(
    sql postgres "$2" <<'SQL' | LC_ALL=C sort
SELECT relname || ' ' || (xpath('/row/c/text()',
  query_to_xml(format('SELECT count(*) AS c FROM public.%I', relname), false, true, '')))[1]::text
  FROM pg_stat_user_tables WHERE schemaname = 'public';
SQL
  )
  [ "$expected" = "$actual" ] || die "The rows in $2 differ from the dump: $(diff <(echo "$expected") <(echo "$actual") || true)"
  verify_isolation "$2"
  say "The restored copy matches: $(wc -l <<<"$expected") tables, $(awk '{ n += $2 } END { print n }' <<<"$expected") rows"
}

restore_test() {
  [ $# = 1 ] || die "restore-test needs a dump, such as backups/<name>.dump"
  local copy
  copy="shop_erp_test_$(date +%s)"
  preflight
  ADVICE="THE RESTORE TEST FAILED. Do not rely on $1. If the database $copy exists, it is only the copy of this test."
  restore_into "$1" "$copy"
  # Created above by this run, under a name of its own.
  dc exec -T db dropdb -U postgres "$copy" </dev/null
  say "RESTORE TEST PASSED for $1"
}

check() {
  local service published host reach
  host=$(setting compose SITE_HOST)
  verify_service_account
  verify_roles
  verify_isolation shop_erp

  [ "$(docker inspect --format '{{.Config.Image}}' "$(dc ps -q api)")" = "$(setting compose REGISTRY)/api:$(setting compose IMAGE_TAG)" ] ||
    die "The running API is not the version in compose.env"

  published=$(for service in $(dc ps -q); do docker port "$service"; done | sed 's/ .*//' | sort -u | xargs)
  [ "$published" = "443/tcp 80/tcp" ] || die "Only ports 80 and 443 may be published, but these are: $published"

  # 0 if the metadata server answers. The containers must run, or this would pass without a test.
  reach='fetch("http://169.254.169.254/", { signal: AbortSignal.timeout(3000) }).then(() => process.exit(0), () => process.exit(9))'
  dc exec -T api true </dev/null
  dc exec -T web true </dev/null
  ! dc exec -T api node -e "$reach" </dev/null 2>/dev/null || die "The API can reach the metadata server"
  ! dc exec -T web nc -z -w 3 169.254.169.254 80 </dev/null 2>/dev/null ||
    die "Caddy can reach the metadata server. Install shop-erp-metadata.service"

  # Through Caddy on this VM, with a certificate that must be valid. The first one takes a moment.
  curl -fsS --max-time 10 --retry 12 --retry-delay 5 --retry-all-errors --resolve "$host:443:127.0.0.1" \
    "https://$host/api/v1/health" >/dev/null ||
    die "https://$host does not answer. See: docker compose --env-file env/compose.env logs web api"
  say "All checks passed for https://$host, version $(setting compose IMAGE_TAG)"
}

start() {
  preflight
  verify_host "$(setting compose IMAGE_TAG)"
  verify_current
  bring_up
}

# The callers have checked that the database matches the version.
bring_up() {
  up api
  # Recreated, because a replaced Caddyfile does not reach a running container.
  dc up -d --force-recreate --no-deps web
  check
}

init() {
  local businesses
  preflight
  verify_service_account
  pull "$(setting compose IMAGE_TAG)"
  ADVICE='If the database did not become healthy, see "The first start of the database fails" in the runbook.'
  up db
  verify_roles
  ADVICE=""
  businesses=$(
    sql postgres shop_erp <<'SQL'
SELECT to_regclass('public.businesses') IS NOT NULL AS migrated \gset
\if :migrated
SELECT count(*) FROM businesses;
\else
SELECT 0;
\endif
SQL
  )
  [ "$businesses" = 0 ] || die "The database is in use already. Use ./staging.sh release"
  verify_platform_roles "$(setting compose IMAGE_TAG)"
  ADVICE='If a migration did not finish, see "The first migrations fail" in the runbook.'
  run migrate npx prisma migrate deploy
  run migrate npx prisma db seed
  verify_isolation shop_erp
  ADVICE=""
  say "The database is ready. Create the first business and owner next"
}

release() {
  [ $# = 1 ] && [[ $1 =~ $COMMIT ]] || die "release needs the full SHA of a commit"
  local previous
  preflight
  previous=$(setting compose IMAGE_TAG)
  [ "$1" != "$previous" ] || die "$1 is the current version. Use ./staging.sh start"
  pull "$1"
  verify_host "$1"
  verify_current
  verify_roles
  verify_platform_roles "$1"

  # Stopped before the backup, so that nothing is saved after it.
  ADVICE="Nothing was migrated. The version is still $previous."
  stop_api
  backup

  RESTART_API=""
  ADVICE="The database may be migrated in part, so the API stays stopped. To go back to $previous:
  ./staging.sh restore $BACKUP_FILE"
  IMAGE_TAG=$1 run migrate npx prisma migrate deploy
  IMAGE_TAG=$1 run migrate npx prisma db seed
  verify_migrations "$1" shop_erp
  verify_isolation shop_erp
  set_image_tag "$1"
  ADVICE="The database is migrated, but version $1 does not pass its checks. To go back to $previous:
  ./staging.sh restore $BACKUP_FILE"
  bring_up
  ADVICE=""
  say "Released $1. Backup of $previous: $BACKUP_FILE"
}

# Gives the login of the platform a password, and the API the settings to use it. Until then the API has no platform at
# all. It can be repeated if it stopped before platform.env, which is written last. After that, "start" does the rest.
enable_platform() {
  local password url host answer
  preflight
  [ ! -f "$ENV_DIR/platform.env" ] || die "The platform is enabled already"
  verify_current
  verify_role_list
  verify_platform_roles "$(setting compose IMAGE_TAG)"
  [ "$(sql postgres shop_erp <<<"SELECT to_regclass('public.platform_credentials') IS NOT NULL")" = t ] ||
    die "Version $(setting compose IMAGE_TAG) has no sign-in for administrators. Release a newer one first. Nothing was changed"

  password=$(openssl rand -hex 32)
  url="postgresql://shop_erp_platform_api:$password@db:5432/shop_erp"
  # PostgreSQL logs statements that fail, and this one contains the password.
  sql postgres postgres <<SQL
SET log_min_error_statement = panic;
ALTER ROLE shop_erp_platform_api PASSWORD '$password';
SQL
  {
    grep -v '^PLATFORM_' "$ENV_DIR/api.env"
    echo "PLATFORM_DATABASE_URL=$url"
    echo "PLATFORM_JWT_SECRET=$(openssl rand -hex 32)"
  } >"$ENV_DIR/api.env.new"
  mv "$ENV_DIR/api.env.new" "$ENV_DIR/api.env"
  echo "PLATFORM_DATABASE_URL=$url" >"$ENV_DIR/platform.env.new"
  mv "$ENV_DIR/platform.env.new" "$ENV_DIR/platform.env"
  ADVICE="The settings of the platform are saved, so do not run enable-platform again. Run ./staging.sh start"
  bring_up

  # Not in check: businesses work without the platform, so its fault must not make a release look failed.
  host=$(setting compose SITE_HOST)
  answer=$(curl -sS --max-time 10 --resolve "$host:443:127.0.0.1" -o /dev/null -w '%{http_code}' \
    "https://$host/api/v1/platform/auth/me" || true)
  ADVICE="Businesses are not affected. See: docker compose --env-file env/compose.env logs api"
  # 401, because nobody is signed in. 503 if the API cannot use the database login of the platform.
  [ "$answer" = 401 ] || die "The settings of the platform are saved, but it answers ${answer:-nothing} instead of 401"
  ADVICE=""
  say "Platform administrators can sign in at https://$host/platform. Create the first one next"
}

# platform_admin <command> <options>: needs a terminal, because it prints a link that must not end up in a file.
platform_admin() {
  local command=${1:-}
  [ "$command" = bootstrap-admin ] || [ "$command" = recover-admin ] ||
    die "platform-admin needs bootstrap-admin or recover-admin"
  shift
  preflight
  [ -f "$ENV_DIR/platform.env" ] || die "Run ./staging.sh enable-platform first"
  [ -t 0 ] && [ -t 1 ] || die "Run this in a terminal"
  # Only the name of the variable, so that no process list shows the password.
  PLATFORM_DATABASE_URL=$(setting platform PLATFORM_DATABASE_URL) dc run --rm -e PLATFORM_DATABASE_URL platform-admin \
    npm run --silent "platform:$command" -- --site "https://$(setting compose SITE_HOST)" "$@"
}

restore() {
  [ $# = 1 ] || die "restore needs a dump, such as backups/<name>.dump"
  [[ $1 =~ _([0-9a-f]{40})\.dump$ ]] || die "The name of the dump must end with the commit it belongs to"
  local commit=${BASH_REMATCH[1]} stamp copy answer
  stamp=$(date +%s)
  copy="shop_erp_restored_$stamp"
  preflight
  echo "This replaces the database with $1 and starts version $commit."
  echo "Everything saved since that backup disappears from the application."
  read -rp "Type RESTORE to continue: " answer
  [ "$answer" = RESTORE ] || die "Cancelled. Nothing was changed"

  ADVICE="The database in use was not changed."
  pull "$commit"
  verify_host "$commit"
  up db
  verify_roles
  restore_into "$1" "$copy"
  verify_migrations "$commit" "$copy"

  stop_api
  # Both or none. The replaced database stays, under another name. A dump has no grants on the database.
  sql postgres postgres <<SQL
BEGIN;
REVOKE ALL ON DATABASE $copy FROM PUBLIC;
GRANT CONNECT ON DATABASE $copy TO shop_erp_app, shop_erp_backup;
SELECT 'GRANT CONNECT ON DATABASE $copy TO shop_erp_platform' FROM pg_roles WHERE rolname = 'shop_erp_platform' \gexec
ALTER DATABASE shop_erp RENAME TO shop_erp_replaced_$stamp;
ALTER DATABASE $copy RENAME TO shop_erp;
COMMIT;
SQL
  RESTART_API=""
  ADVICE="The database is restored. The previous one is kept as shop_erp_replaced_$stamp. Run ./staging.sh start"
  set_image_tag "$commit"
  bring_up
  ADVICE=""
  say "Restored. The previous database is kept as shop_erp_replaced_$stamp"
}

command=${1:-}
[ $# = 0 ] || shift
case "$command" in
  configure | init | start | check | backup | restore-test | release | restore | enable-platform | platform-admin) ;;
  *)
    usage
    trap - EXIT
    exit 2
    ;;
esac

# One at a time: a backup during a release would not be what its name says.
exec 9>.staging.lock
flock -n 9 || die "Another ./staging.sh is running"
case "$command" in
  check) preflight ;;
  # Otherwise the name of the dump would name the wrong version.
  backup)
    preflight
    verify_current
    ;;
esac
"${command//-/_}" "$@"
