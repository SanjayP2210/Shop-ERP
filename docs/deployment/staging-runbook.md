# Staging Runbook

How to deploy Shop ERP to the staging VM. Every step is started by a person: nothing deploys automatically.

| | |
| --- | --- |
| Address | `https://shop-erp-staging.duckdns.org`, static IP `34.93.196.145` |
| Google Cloud | Project `shop-erp-staging`, VM `shop-erp-staging-vm`, zone `asia-south1-a`, e2-medium (4 GB), Ubuntu 24.04 |
| Images | Artifact Registry in `asia-south1`: `api`, `migrate` and `web`, tagged with the full commit SHA |
| Files | [compose.yaml](../../deploy/staging/compose.yaml), [Caddyfile](../../deploy/staging/Caddyfile), [01-roles.sh](../../deploy/staging/initdb/01-roles.sh), [backend/Dockerfile](../../backend/Dockerfile), [frontend/Dockerfile](../../frontend/Dockerfile) |

```text
Internet -> Caddy :80, :443 -> static files
                            -> /api/* -> API :3000 -> PostgreSQL :5432 (internal network)
One-off:  migrate -> PostgreSQL
```

There is no Redis and no worker, because the application does not use them yet.

## Rules

- Synthetic data only. Never copy production data here.
- This GitHub repository is public. Never commit a password, a dump or an env file.
- Only `web` publishes ports. Docker bypasses UFW, so the Google Cloud firewall is what protects the VM.
- Never run `prisma migrate reset`, `prisma migrate dev`, `prisma db push` or `docker compose down --volumes` here. They can delete data.
- The API gets `DATABASE_URL` only. `MIGRATION_DATABASE_URL` belongs to the `migrate` service.
- No Basic Authentication in Caddy: it uses the same header as the access token.
- One API instance, because rate limits are counted in its memory.

## 1. Prepare Google Cloud (once)

Look first. These commands change nothing:

```bash
gcloud config set project shop-erp-staging
gcloud compute addresses list
gcloud compute firewall-rules list
gcloud compute instances describe shop-erp-staging-vm --zone asia-south1-a \
  --format="yaml(networkInterfaces,serviceAccounts,tags)"
```

Then create the registry and the firewall rules. Take `<NETWORK>` from the output above.

```bash
gcloud services enable artifactregistry.googleapis.com iap.googleapis.com
gcloud artifacts repositories create shop-erp --repository-format=docker --location=asia-south1

gcloud compute instances add-tags shop-erp-staging-vm --zone asia-south1-a --tags=shop-erp-web
gcloud compute firewall-rules create shop-erp-web --network=<NETWORK> \
  --allow=tcp:80,tcp:443 --source-ranges=0.0.0.0/0 --target-tags=shop-erp-web
gcloud compute firewall-rules create shop-erp-iap-ssh --network=<NETWORK> \
  --allow=tcp:22 --source-ranges=35.235.240.0/20 --target-tags=shop-erp-web
```

Sign in through IAP (step 4). Only when that works, remove the rules that open SSH or RDP to every address, usually `default-allow-ssh` and `default-allow-rdp`.

The service account of the VM needs `roles/artifactregistry.reader`, and `roles/storage.objectCreator` on a private bucket for backups. The default access scope of a VM can only read from storage; changing the scope requires stopping the VM.

## 2. DNS (once)

Register `shop-erp-staging` at DuckDNS and set its IPv4 address to `34.93.196.145`. Set no IPv6 address. The address is static, so no update client is needed. Keep the DuckDNS token private.

```bash
nslookup shop-erp-staging.duckdns.org    # must show 34.93.196.145 before Caddy starts
```

## 3. Build and push the images

On a computer with Docker, never on the VM. Build from an export of the commit, which contains no untracked file such as `backend/.env`.

```bash
git fetch origin
SHA=$(git rev-parse origin/main)
OUT=$(mktemp -d)
git -c core.autocrlf=false archive "$SHA" | tar -x -C "$OUT"

REGISTRY=asia-south1-docker.pkg.dev/shop-erp-staging/shop-erp
gcloud auth configure-docker asia-south1-docker.pkg.dev
build() { docker buildx build --platform linux/amd64 --label "org.opencontainers.image.revision=$SHA" "$@"; }
build --target api     -t "$REGISTRY/api:$SHA"     --push "$OUT/backend"
build --target migrate -t "$REGISTRY/migrate:$SHA" --push "$OUT/backend"
build                  -t "$REGISTRY/web:$SHA"     --push "$OUT/frontend"
```

Never use a tag again for another build.

## 4. Prepare the VM (once)

```bash
gcloud compute scp --recurse "$OUT/deploy/staging" shop-erp-staging-vm:~/staging \
  --zone asia-south1-a --tunnel-through-iap
gcloud compute ssh shop-erp-staging-vm --zone asia-south1-a --tunnel-through-iap
```

On the VM:

```bash
sudo install -d -m 755 /opt/shop-erp
sudo cp -r ~/staging/. /opt/shop-erp/
sudo chown -R root:root /opt/shop-erp
sudo chmod -R u=rwX,go=rX /opt/shop-erp
sudo chmod 755 /opt/shop-erp/initdb/01-roles.sh
sudo install -d -m 700 /opt/shop-erp/env /opt/shop-erp/private /opt/shop-erp/backups
sudo gcloud auth configure-docker asia-south1-docker.pkg.dev
```

Create four files in `/opt/shop-erp/env`, each with mode `600`. Generate every secret separately with `openssl rand -hex 32`, which needs no encoding in a URL.

`compose.env`

```text
REGISTRY=asia-south1-docker.pkg.dev/shop-erp-staging/shop-erp
IMAGE_TAG=<FULL_COMMIT_SHA>
SITE_HOST=shop-erp-staging.duckdns.org
```

`db.env`, read only when the database is created

```text
POSTGRES_PASSWORD=<SUPERUSER_PASSWORD>
OWNER_DB_PASSWORD=<OWNER_DB_PASSWORD>
API_DB_PASSWORD=<API_DB_PASSWORD>
```

`migrate.env`

```text
MIGRATION_DATABASE_URL=postgresql://shop_erp_owner:<OWNER_DB_PASSWORD>@db:5432/shop_erp
```

`api.env`, explained in [Backend environment](../architecture/backend-environment.md)

```text
NODE_ENV=production
PORT=3000
API_PREFIX=api
LOG_LEVEL=log
CORS_ORIGIN=
TRUST_PROXY_HOPS=1
DATABASE_URL=postgresql://shop_erp_api:<API_DB_PASSWORD>@db:5432/shop_erp
JWT_ACCESS_SECRET=<RANDOM_SECRET>
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
SESSION_ABSOLUTE_EXPIRES_IN=30d
PASSWORD_RESET_EXPIRES_IN=30m
NODE_OPTIONS=--max-old-space-size=384
```

## 5. First deployment

Every block from here on runs on the VM in a root shell with this function:

```bash
sudo -i
cd /opt/shop-erp
dc() { docker compose --env-file env/compose.env "$@"; }
```

Database, migrations and permissions:

```bash
dc config --quiet && dc --profile tools pull
dc up -d --wait db
dc run --rm migrate npx prisma migrate deploy
dc run --rm migrate npx prisma migrate status
dc run --rm migrate npx prisma db seed
```

### First business and owner

No endpoint creates them. Hash a new password of at least 12 characters, without leaving it in the shell history:

```bash
read -rs PW; printf %s "$PW" | dc run --rm -T --no-deps api node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>require('@node-rs/argon2').hash(s.normalize('NFKC'),{memoryCost:19456,timeCost:2,parallelism:1}).then(console.log))"; unset PW
```

Save this as `private/first-owner.sql` and replace `<HASH>`. Run it once.

```sql
BEGIN;
SELECT set_config('app.tenant_id', gen_random_uuid()::text, true);
INSERT INTO businesses (id, code, name, timezone, currency, updated_at)
  VALUES (current_setting('app.tenant_id')::uuid, 'STAGING', 'Staging Demo Shop', 'Asia/Kolkata', 'INR', now());
INSERT INTO roles (id, tenant_id, code, name, updated_at)
  VALUES (gen_random_uuid(), current_setting('app.tenant_id')::uuid, 'BUSINESS_OWNER', 'Owner', now());
INSERT INTO users (id, name, email, updated_at)
  VALUES (gen_random_uuid(), 'Staging Owner', 'owner@example.test', now());
INSERT INTO user_credentials (user_id, password_hash, updated_at)
  SELECT id, '<HASH>', now() FROM users WHERE email = 'owner@example.test';
INSERT INTO business_memberships (id, tenant_id, user_id, role_id, updated_at)
  SELECT gen_random_uuid(), r.tenant_id, u.id, r.id, now()
  FROM users u, roles r
  WHERE u.email = 'owner@example.test' AND r.tenant_id = current_setting('app.tenant_id')::uuid;
COMMIT;
```

The second seed gives the new business its roles, payment methods, accounts and expense categories:

```bash
dc exec -T db psql -X -U shop_erp_owner -d shop_erp -v ON_ERROR_STOP=1 < private/first-owner.sql
dc run --rm migrate npx prisma db seed
rm private/first-owner.sql
```

Every other tester also needs a user and credentials by SQL. After that, the owner can add the account as a member in the application.

### Start

```bash
dc up -d --wait api
dc up -d web
```

After the first sign-in, set up the accounts and enter the [opening balances](../modules/cash-bank-expense-management.md#deployment) before anyone records a payment or expense.

## 6. Check

```bash
curl -fsS https://shop-erp-staging.duckdns.org/api/v1/health
dc ps
docker stats --no-stream
free -h; df -h /
ss -tlnp          # 3000, 5432 and 6379 must not be listed

dc exec -T db psql -X -U postgres -d shop_erp <<'SQL'
-- Only shop_erp_backup may bypass RLS, and none may be a superuser.
SELECT rolname, rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolname LIKE 'shop_erp%' ORDER BY 1;
-- Tables of a tenant without forced RLS. Expected: business_memberships and sessions, which are read to find the tenant.
SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attname = 'tenant_id'
  AND NOT a.attisdropped AND NOT (c.relrowsecurity AND c.relforcerowsecurity) ORDER BY 1;
SQL

# Must be 0, although roles exist: without a tenant the application sees nothing.
dc exec -T db psql -X -U shop_erp_api -d shop_erp -Atc 'SELECT count(*) FROM roles'
```

In a browser: sign in, reload the page (this needs the refresh cookie), open a deep link such as `/products`, sign out, and look for Content Security Policy errors in the console. One about `eval` on each page load is expected: Zod tests whether `eval` is allowed and then works without it, so do not add `unsafe-eval`. From another network, check that ports 22, 3000 and 5432 do not answer.

## 7. Back up

Before every release, and every night once testing starts. Use `shop_erp_backup` only: the schema owner fails because of Row-Level Security, and with `--enable-row-security` it writes a dump **without the rows of any tenant** and reports success.

```bash
set -o pipefail; umask 077
FILE=backups/shop_erp_$(date +%Y%m%d_%H%M%S).dump
dc exec -T db pg_dump -U shop_erp_backup -d shop_erp -Fc > "$FILE" && ls -l "$FILE"
gcloud storage cp "$FILE" gs://<PRIVATE_BACKUP_BUCKET>/
```

A dump contains no roles. On a new server, `01-roles.sh` creates them first.

## 8. Test the restore

While nobody uses staging, because the row counts are compared. It restores into a second database and leaves the first alone.

```bash
dc exec -T db createdb -U postgres -O shop_erp_owner shop_erp_restore_test
dc exec -T db pg_restore -U postgres -d shop_erp_restore_test --exit-on-error < "$FILE"

COUNTS="SELECT relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', schemaname, relname), false, true, '')))[1]::text FROM pg_stat_user_tables ORDER BY 1"
for DB in shop_erp shop_erp_restore_test; do
  dc exec -T db psql -X -U postgres -d "$DB" -Atc "$COUNTS" > "private/$DB.txt"
done
diff private/shop_erp.txt private/shop_erp_restore_test.txt && echo MATCH
grep '^roles|' private/shop_erp_restore_test.txt    # must not be 0
```

Then repeat the two queries of [step 6](#6-check) on `shop_erp_restore_test`. Remove that database only after someone has approved it.

## 9. Later releases

1. Build and push the images of the new commit (step 3). Copy `compose.yaml`, `Caddyfile` and `initdb/` again if they changed.
2. Back up (step 7).
3. Note the old `IMAGE_TAG`, and set the new one in `env/compose.env`.
4. Run:

   ```bash
   dc --profile tools pull
   dc stop api
   dc run --rm migrate npx prisma migrate deploy
   dc run --rm migrate npx prisma db seed
   dc up -d --wait api
   dc up -d web
   ```

5. Check (step 6).

After a change of the `Caddyfile`, run `dc up -d --force-recreate web`.

**Roll back** by setting the old `IMAGE_TAG` and running `dc up -d`, but only if the release had no migration. Otherwise the backup must be restored as well, which loses everything entered since, so ask first.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| No certificate | DNS does not point to the VM, or port 80 or 443 is closed. See `dc logs web`. Fix the cause before restarting, because failed requests are rate limited |
| Sign-in answers `ORIGIN_NOT_ALLOWED` | The address in the browser differs from the `Host` that the API receives. Use the address above |
| Signed out after a reload | The site was opened without HTTPS, so the browser dropped the `Secure` cookie |
| `DATABASE_URL must use a login role that is granted shop_erp_app` | `api.env` uses a privileged role |
| `password authentication failed` | `db.env` is read only when the volume is empty. Changing it later does not change the roles |
| Everything answers 502 | The API is not running. See `dc logs api` |
| A container restarts with exit code 137 | It reached its memory limit. See `docker stats` |
