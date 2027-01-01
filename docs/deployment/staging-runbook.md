# Staging Runbook

How to deploy Shop ERP to the staging VM. Every step is started by a person: nothing deploys automatically.

| | |
| --- | --- |
| Address | `https://shop-erp-staging.duckdns.org`, static IP `34.93.196.145` |
| Google Cloud | Project `shop-erp-staging`, VM `shop-erp-staging-vm`, zone `asia-south1-a`, e2-medium (4 GB), Ubuntu 24.04 |
| Images | Artifact Registry in `asia-south1`: `api`, `migrate` and `web`, tagged with the full commit SHA |
| Files | [staging.sh](../../deploy/staging/staging.sh), [compose.yaml](../../deploy/staging/compose.yaml), [Caddyfile](../../deploy/staging/Caddyfile), [01-roles.sh](../../deploy/staging/initdb/01-roles.sh), [shop-erp-metadata.service](../../deploy/staging/shop-erp-metadata.service), [backend/Dockerfile](../../backend/Dockerfile), [frontend/Dockerfile](../../frontend/Dockerfile) |

```text
Internet -> Caddy :80, :443 -> static files
                            -> /api/* -> API :3000 -> PostgreSQL :5432 (internal networks)
One-off:  migrate -> PostgreSQL
```

There is no Redis and no worker, because the application does not use them yet.

## Rules

- Synthetic data only. Never copy production data here.
- This GitHub repository is public. Never commit a password, a dump or an env file.
- On the VM, work with `staging.sh`. It stops at the first failure. Pasted commands do not.
- Only `web` publishes ports. Docker bypasses UFW, so the Google Cloud firewall is what protects the VM.
- Never run `prisma migrate reset`, `prisma migrate dev`, `prisma db push` or `docker compose down --volumes` here. They can delete data.
- The API gets `DATABASE_URL` only. `MIGRATION_DATABASE_URL` belongs to the `migrate` service.
- No Basic Authentication in Caddy: it uses the same header as the access token.
- One API instance, because rate limits are counted in its memory.

## 1. Prepare Google Cloud (once)

You need the Google Cloud CLI, signed in with `gcloud auth login` as an owner of the project, and Docker on your computer. The VM needs Docker Engine with Compose. Look first. These commands change nothing:

```bash
gcloud config set project shop-erp-staging
gcloud compute addresses list                  # 34.93.196.145 must be listed, or it changes when the VM stops
gcloud compute firewall-rules list
gcloud compute instances describe shop-erp-staging-vm --zone asia-south1-a \
  --format="yaml(networkInterfaces,serviceAccounts,tags)"
```

### Registry and backup bucket

With `--immutable-tags` the registry itself refuses to move or delete a tag, so a commit always means the same image. Bucket names are unique across Google Cloud: choose `<BACKUP_BUCKET>`.

```bash
gcloud services enable artifactregistry.googleapis.com iam.googleapis.com iap.googleapis.com
gcloud artifacts repositories create shop-erp --repository-format=docker --location=asia-south1 --immutable-tags
gcloud storage buckets create gs://<BACKUP_BUCKET> --location=asia-south1 \
  --uniform-bucket-level-access --public-access-prevention
```

For a registry that exists already: `gcloud artifacts repositories update shop-erp --location=asia-south1 --immutable-tags`.

### Service account of the VM

A new VM often runs as the default service account, which can have the Editor role: whoever takes over the VM then controls the project. Use an account of its own that can only pull images and add backups. It cannot read, replace or delete a backup. `staging.sh` refuses to start with any other account.

```bash
SA=shop-erp-staging-vm@shop-erp-staging.iam.gserviceaccount.com
gcloud iam service-accounts create shop-erp-staging-vm --display-name="Staging VM"
gcloud artifacts repositories add-iam-policy-binding shop-erp --location=asia-south1 \
  --member="serviceAccount:$SA" --role=roles/artifactregistry.reader    # if the account is not found, wait a minute and repeat
gcloud storage buckets add-iam-policy-binding gs://<BACKUP_BUCKET> \
  --member="serviceAccount:$SA" --role=roles/storage.objectCreator

gcloud compute instances stop shop-erp-staging-vm --zone asia-south1-a
gcloud compute instances set-service-account shop-erp-staging-vm --zone asia-south1-a \
  --service-account="$SA" --scopes=cloud-platform
gcloud compute instances start shop-erp-staging-vm --zone asia-south1-a
```

The scope `cloud-platform` gives no rights by itself: the two roles above are the limit. Give this account no role on the project. The first two commands must show the account, and the last one must print nothing:

```bash
gcloud artifacts repositories get-iam-policy shop-erp --location=asia-south1
gcloud storage buckets get-iam-policy gs://<BACKUP_BUCKET>
gcloud projects get-iam-policy shop-erp-staging --flatten="bindings[].members" \
  --filter="bindings.members:$SA" --format="value(bindings.role)"
```

### Firewall

`<NETWORK>` is the last part of `network` in the output of `describe` above, usually `default`.

```bash
gcloud compute instances add-tags shop-erp-staging-vm --zone asia-south1-a --tags=shop-erp-web
gcloud compute firewall-rules create shop-erp-web --network=<NETWORK> \
  --allow=tcp:80,tcp:443 --source-ranges=0.0.0.0/0 --target-tags=shop-erp-web
gcloud compute firewall-rules create shop-erp-iap-ssh --network=<NETWORK> \
  --allow=tcp:22 --source-ranges=35.235.240.0/20 --target-tags=shop-erp-web
```

Sign in through IAP (step 4). Only when that works, remove the rules that open SSH or RDP to every address, usually `default-allow-ssh` and `default-allow-rdp`.

## 2. DNS (once)

Register `shop-erp-staging` at DuckDNS and set its IPv4 address to `34.93.196.145`. Set no IPv6 address. The address is static, so no update client is needed. Keep the DuckDNS token private.

```bash
nslookup shop-erp-staging.duckdns.org    # must show 34.93.196.145 before Caddy starts
```

## 3. Build and push the images

On a computer with Docker, never on the VM, and in Bash. It builds from an export of the commit, which contains no untracked file such as `backend/.env`. The brackets make it stop at the first failure. It can be repeated: images that were pushed already are kept.

```bash
gcloud auth configure-docker asia-south1-docker.pkg.dev
(
  set -euo pipefail
  REGISTRY=asia-south1-docker.pkg.dev/shop-erp-staging/shop-erp
  git fetch origin
  SHA=$(git rev-parse origin/main)
  OUT=$(mktemp -d)
  git -c core.autocrlf=false archive "$SHA" | tar -x -C "$OUT"
  push() {
    local name=$1 folder=$2
    shift 2
    if docker buildx imagetools inspect "$REGISTRY/$name:$SHA" >/dev/null 2>&1; then
      echo "$name:$SHA exists already"
    else
      docker buildx build --platform linux/amd64 --label "org.opencontainers.image.revision=$SHA" "$@" \
        -t "$REGISTRY/$name:$SHA" --push "$OUT/$folder"
    fi
  }
  push api backend --target api
  push migrate backend --target migrate
  push web frontend
  git -c core.autocrlf=false -c tar.umask=022 archive --format=tar.gz -o "$HOME/staging-$SHA.tgz" "$SHA:deploy/staging"
  echo "Done: $SHA, and $HOME/staging-$SHA.tgz"
)
```

## 4. Copy the files to the VM

The same for the first deployment and for later ones. The archive replaces the files of the stack and touches neither the secrets nor the backups. `<SHA>` is the commit that step 3 printed.

```bash
gcloud compute scp "$HOME/staging-<SHA>.tgz" shop-erp-staging-vm: --zone asia-south1-a --tunnel-through-iap
gcloud compute ssh shop-erp-staging-vm --zone asia-south1-a --tunnel-through-iap
```

On the VM:

```bash
sudo mkdir -p /opt/shop-erp && sudo tar -xzf ~/staging-<SHA>.tgz -C /opt/shop-erp && rm ~/staging-<SHA>.tgz
```

## 5. First deployment

Open a root shell, and wait for its prompt before pasting anything else. If the connection drops during a command, sign in again and run `./staging.sh start`: it starts nothing on a database that does not fit.

```bash
sudo -i
```

Keep containers away from the credentials of the VM, let Docker pull the images, and create the settings. `configure` generates every secret, writes them with mode `600`, and never overwrites a file.

```bash
cd /opt/shop-erp
cp shop-erp-metadata.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now shop-erp-metadata
gcloud auth configure-docker asia-south1-docker.pkg.dev
./staging.sh configure shop-erp-staging.duckdns.org <BACKUP_BUCKET> <SHA>
```

The settings in `api.env` are explained in [Backend environment](../architecture/backend-environment.md).

Start the database, and run the migrations and the seed:

```bash
./staging.sh init
```

### First business and owner

No endpoint creates them. Hash a new password of at least 12 characters, without leaving it in the shell history:

```bash
read -rs PW; printf %s "$PW" | docker compose --env-file env/compose.env run --rm -T --no-deps api node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>require('@node-rs/argon2').hash(s.normalize('NFKC'),{memoryCost:19456,timeCost:2,parallelism:1}).then(console.log))"; unset PW
```

Save this as `private/first-owner.sql`. Replace `<HASH>`, and `<LOGIN>` in three places with an address in lower case. Choose one that is not written in this public repository: whoever knows it can block the account with wrong passwords. Run it once.

```sql
BEGIN;
SELECT set_config('app.tenant_id', gen_random_uuid()::text, true);
INSERT INTO businesses (id, code, name, timezone, currency, updated_at)
  VALUES (current_setting('app.tenant_id')::uuid, 'STAGING', 'Staging Demo Shop', 'Asia/Kolkata', 'INR', now());
INSERT INTO roles (id, tenant_id, code, name, updated_at)
  VALUES (gen_random_uuid(), current_setting('app.tenant_id')::uuid, 'BUSINESS_OWNER', 'Owner', now());
INSERT INTO users (id, name, email, updated_at)
  VALUES (gen_random_uuid(), 'Staging Owner', '<LOGIN>', now());
INSERT INTO user_credentials (user_id, password_hash, updated_at)
  SELECT id, '<HASH>', now() FROM users WHERE email = '<LOGIN>';
INSERT INTO business_memberships (id, tenant_id, user_id, role_id, updated_at)
  SELECT gen_random_uuid(), r.tenant_id, u.id, r.id, now()
  FROM users u, roles r
  WHERE u.email = '<LOGIN>' AND r.tenant_id = current_setting('app.tenant_id')::uuid;
COMMIT;
```

The second seed gives the new business its roles, payment methods, accounts and expense categories:

```bash
docker compose --env-file env/compose.env exec -T db psql -X -U shop_erp_owner -d shop_erp -v ON_ERROR_STOP=1 < private/first-owner.sql \
  && docker compose --env-file env/compose.env run --rm -T migrate npx prisma db seed < /dev/null \
  && rm private/first-owner.sql
```

Every other tester also needs a user and credentials by SQL. After that, the owner can add the account as a member in the application.

### Start, and prove the backup

```bash
./staging.sh start
```

It ends with `All checks passed`: the database roles, tenant isolation, published ports, the metadata server and HTTPS.

**Give nobody the address before both of these succeed.** Until then, a mistake can lose what the testers enter.

```bash
./staging.sh backup                          # prints the name of the dump
./staging.sh restore-test backups/<DUMP>     # must end with RESTORE TEST PASSED
```

After the first sign-in, set up the accounts and enter the [opening balances](../modules/cash-bank-expense-management.md#deployment) before anyone records a payment or expense.

## 6. Check

`./staging.sh check` repeats the checks at any time. By hand:

- **Browser:** sign in, reload the page (this needs the refresh cookie), open a deep link such as `/products`, sign out, and look for Content Security Policy errors in the console. One about `eval` on each page load is expected: Zod tests whether `eval` is allowed and then works without it, so do not add `unsafe-eval`.
- **Another network:** ports 22, 3000 and 5432 must not answer.
- **Resources:** `docker stats --no-stream`, `free -h` and `df -h /`.

## 7. Back up

```bash
./staging.sh backup
```

A release does this by itself. **Until backups are automated, also run it at the end of every day of testing.** It reads the complete dump before giving it its name, so a file that ends in `.dump` is complete, and only those are uploaded. A command that ends with an error means there is no new backup in the bucket.

It uses `shop_erp_backup`. The schema owner cannot: Row-Level Security makes it fail, and with `--enable-row-security` it writes a dump **without the rows of any tenant** and reports success.

Test a restore now and then, and always after a change of the schema. It works in a database of its own, so testers can continue:

```bash
./staging.sh restore-test backups/<DUMP>
```

## 8. Recover

`restore` first restores the dump beside the database and compares it. Only then does it stop the API and exchange the two, together with the version the dump belongs to. If the restore fails, the database in use is unchanged.

```bash
./staging.sh restore backups/<DUMP>
```

What was entered after the backup is no longer in the application, so ask the testers first. It is not deleted: the replaced database stays as `shop_erp_replaced_<number>`. Remove it only after someone has approved that.

**The VM is lost.** Create one like it: e2-medium, Ubuntu 24.04, 30 GB disk, 2 GB swap, Docker Engine with Compose, and the reserved address `34.93.196.145`. Give it its service account and tag (step 1), copy the files (step 4), and follow step 5 up to and including `init`, with the commit in the name of the dump. The registry, the bucket and DNS still exist.

Its service account cannot read the bucket, on purpose. Copy the dump with your own account, on your computer, and not into the folder of the repository:

```bash
gcloud storage cp gs://<BACKUP_BUCKET>/<DUMP> "$HOME/"
gcloud compute scp "$HOME/<DUMP>" shop-erp-staging-vm: --zone asia-south1-a --tunnel-through-iap && rm "$HOME/<DUMP>"
```

Then, as root on the new VM:

```bash
cd /opt/shop-erp && mv /home/<USER>/<DUMP> backups/ && ./staging.sh restore backups/<DUMP>
```

The secrets of the old VM are not needed: a dump contains no database roles or their passwords. It does contain the password hashes of the users and their open sessions, and new secrets do not end those. **After a break-in**, use a dump from before it, end all sessions, and change the passwords:

```bash
docker compose --env-file env/compose.env exec -T db psql -X -U postgres -d shop_erp -c 'UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL'
```

If [platform administrators](#platform-administrators) are enabled, also run `recover-admin` for each of them. It ends their sessions and takes the old password away.

## 9. Later releases

1. Build and push the new commit (step 3), and copy its files (step 4).
2. As root on the VM:

   ```bash
   cd /opt/shop-erp && ./staging.sh release <SHA>
   ```

The application is offline from the backup until the new version answers. What happens on a failure:

| Fails | Result |
| --- | --- |
| Pulling the images, or the Caddyfile | Nothing was stopped or changed |
| The backup or its upload, or the connection drops before the migration | Nothing was migrated. The previous version starts again |
| The migration or the seed | The API stays stopped, and the command to restore the backup is printed |
| The new version does not start or answer | The same command is printed |

**Go back** with the `restore` command that `release` printed. If the release had no migration, `./staging.sh release <OLD_SHA>` keeps the data entered since. With one it stops, because the old version does not match the database. If the files of the stack changed too, first copy those of the old commit (step 4), but none from before the [platform roles](#add-the-platform-roles) once these exist, and none from before the sign-in of [platform administrators](#platform-administrators) once it is enabled.

### Add the platform roles

Once, on a server from before Platform Super Admin, whose `01-roles.sh` did not create them. Each step needs approval.

1. **Release a version whose `staging.sh` accepts these roles, and which does not need them yet.** That is `99ca3a0fac76547ea6b040e1e5564a29ed9b6efb`: in step 3, set `SHA` to it instead of `git rev-parse origin/main`. An older `staging.sh` stops at every command once they exist, also when going back.
2. Create the roles, as root on the VM. All or nothing. The login gets **no password**, so nobody can sign in with it over the network:

   ```bash
   cd /opt/shop-erp && docker compose --env-file env/compose.env exec -T db psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
   BEGIN;
   CREATE ROLE shop_erp_platform NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
   CREATE ROLE shop_erp_platform_api LOGIN
     NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE shop_erp_platform;
   GRANT CONNECT ON DATABASE shop_erp TO shop_erp_platform;
   COMMIT;
   SQL
   ./staging.sh check
   ```

3. Release the version that needs them, as above. Its migration gives them their grants. Without the roles, or with wrong ones, `release` stops before it changes anything.

Going back keeps the roles: a `staging.sh` from step 1 or later accepts a database with and without them. Do not copy an older one.

### Platform administrators

After the release of a version with platform sign-in. Each step needs approval. Until step 1, the application has no platform, and nothing changes for businesses.

1. Enable it once, as root on the VM. This gives the database login of the platform a password, writes `env/platform.env`, adds two settings to `env/api.env` and restarts the API:

   ```bash
   cd /opt/shop-erp && ./staging.sh enable-platform
   ```

   If it stops, do what it prints. Without advice, run it again. Once the settings are saved, `./staging.sh start` does the rest. Afterwards do not copy a `staging.sh` from before this version: it expects a login without a password, and stops at every command.

2. Create the first administrator. The link is shown once, works once and for 30 minutes. Give it only to that person:

   ```bash
   ./staging.sh platform-admin bootstrap-admin --email <EMAIL> --name "<NAME>" --operator "<YOUR NAME>"
   ```

3. The person opens the link, sets a password of at least 14 characters and signs in at `https://<HOST>/platform`.

| Later | Command, after `./staging.sh platform-admin` |
| --- | --- |
| The link was lost or has expired | The same as in step 2, with the same address |
| The address was wrong | `recover-admin --cancel-pending --email <EMAIL> --operator "<YOU>" --reason "<WHY>"`, then step 2 |
| The password was forgotten | `recover-admin --email <EMAIL> --operator "<YOU>" --reason "<WHY>"`. Ends every session of that person |
| Nobody who can sign in is left | `recover-admin --new --email <EMAIL> --name "<NAME>" --operator "<YOU>" --reason "<WHY>"` |

Old images stay on the disk. Remove those of old versions with `docker rmi`, but keep the previous one.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| No certificate | DNS does not point to the VM, or port 80 or 443 is closed. See the logs of `web`. Fix the cause before restarting, because failed requests are rate limited |
| Images cannot be pulled | The VM does not run as its service account, or that account lacks the role on the registry (step 1). Or `gcloud auth configure-docker` was not run as root (step 5) |
| `Caddy can reach the metadata server` | `systemctl status shop-erp-metadata` |
| `The VM runs as ...` | The VM does not use its own service account (step 1) |
| `The database does not match version ...` | A release did not finish, or the version is older than the database. Do not start the API by hand. First run the `restore` command that is printed, then release a corrected commit. Prisma refuses every migration after a failed one |
| Sign-in answers `ORIGIN_NOT_ALLOWED` | The address in the browser differs from the `Host` that the API receives. Use the address above |
| Signed out after a reload | The site was opened without HTTPS, so the browser dropped the `Secure` cookie |
| Everything answers 502 | The API is not running. See its logs |
| A container restarts with exit code 137 | It reached its memory limit. See `docker stats` |

Logs: `docker compose --env-file env/compose.env logs --tail 100 api`, or `web` or `db`.

### The first start of the database fails

PostgreSQL creates its files before it runs `01-roles.sh`, and skips that script afterwards. After a failure it therefore runs without the roles of Shop ERP, and stays `unhealthy`. No data exists yet. Find the cause in the logs of `db`, correct it, and run the script again:

```bash
docker compose --env-file env/compose.env up -d db
docker compose --env-file env/compose.env exec -T db bash /docker-entrypoint-initdb.d/01-roles.sh < /dev/null \
  && docker compose --env-file env/compose.env restart db && ./staging.sh init
```

If it reports that a role exists already, stop and ask. Never remove the volume of a database that was in use.

### The first migrations fail

If `init` stops during the migrations, for example because the connection dropped, Prisma refuses to continue. As long as no business exists there is no data. Put the unfinished database aside, create an empty one, and start again:

```bash
docker compose --env-file env/compose.env exec -T db psql -X -U postgres -v ON_ERROR_STOP=1 <<'SQL'
ALTER DATABASE shop_erp RENAME TO shop_erp_unfinished;
CREATE DATABASE shop_erp OWNER shop_erp_owner;
REVOKE ALL ON DATABASE shop_erp FROM PUBLIC;
GRANT CONNECT ON DATABASE shop_erp TO shop_erp_app, shop_erp_backup;
SELECT 'GRANT CONNECT ON DATABASE shop_erp TO shop_erp_platform' FROM pg_roles WHERE rolname = 'shop_erp_platform' \gexec
SQL
./staging.sh init
```
