# Continuous integration with GitHub Actions

Every pull request to `main` is checked automatically by [the CI workflow](../../.github/workflows/ci.yml). It only checks: it deploys nothing, pushes no image and reads no repository secret.

## Triggers

| Event | Runs |
| --- | --- |
| Pull request to `main`: opened, reopened or updated | All jobs |
| Push to `main`, which includes a merge | All jobs |
| Started by hand (`workflow_dispatch`) | All jobs |

A newer push to a pull request cancels its older run. Runs of `main` always finish.

## Jobs

| Job (check name) | What it checks | Commands | Time limit |
| --- | --- | --- | --- |
| `Frontend` | Types, lint, format, unit and component tests, build | `npm ci`, `typecheck`, `lint`, `format:check`, `test`, `build` | 20 min |
| `Backend` | Types, lint, format, unit tests with coverage, build | `npm ci`, `db:generate`, `typecheck`, `lint`, `format:check`, `test:cov`, `build` | 20 min |
| `Database` | See [the database job](#the-database-job) | `db:validate`, `db:format:check`, `db:generate`, [`verify-database.sh`](../../.github/scripts/verify-database.sh), `test:db` | 20 min |
| `API tests` | API behaviour, authorization and tenant isolation, on PostgreSQL | `npm run test:e2e` | 40 min |
| `Dependencies and secrets` | Committed secrets and vulnerable packages | gitleaks, `npm audit --audit-level=high` | 10 min |
| `Code scanning` | Security analysis of TypeScript, JavaScript and the workflows | CodeQL | 30 min |
| `Docker images` | The `api`, `migrate` and `web` images build and are sound | `docker build`, then checks of the images | 20 min |
| `CI required` | Every job above succeeded | None | 5 min |

Node.js is 22.24.0, as in the Dockerfiles. PostgreSQL is the image of [staging](../../deploy/staging/compose.yaml), pinned by digest. Change these together.

Test reports are kept for 14 days as artifacts: `frontend-test-report` (JUnit), `api-test-report` (Jest JSON) and `backend-unit-coverage`. The database schema tests report in the log only.

## The database job

On an empty PostgreSQL server of its own, the job:

1. Refuses a pull request that changes or removes a migration of the base branch.
2. Creates the roles with [the script of staging](../../deploy/staging/initdb/01-roles.sh), so CI and staging cannot drift apart.
3. Applies every migration as `shop_erp_owner`, which is not a superuser.
4. Compares the Prisma schema with the migrations, and with the migrated database.
5. Runs the seed twice.
6. Signs in as `shop_erp_api`, the role of the application, and checks that it has no special privileges and owns nothing, that every tenant table has forced Row-Level Security, that no row is visible without a tenant, that one business cannot read, change or write rows of another, and that it cannot delete the audit log.
7. Starts the built application as `shop_erp_api` and calls its health endpoint. Then checks that it refuses to start as the schema owner.
8. Runs the database schema tests.

### Which role the tests use

The test harness connects as the `postgres` superuser of the disposable server, because it creates and drops databases and roles, and prepares data across businesses. The code under test does not: the schema tests switch to `shop_erp_app` with `SET LOCAL ROLE`, and the API tests start the application with a login role that is only a member of `shop_erp_app`. The superuser therefore proves nothing about isolation, and no check relies on it.

## Environment variables

All values are written in the workflow. None is a secret: the servers exist only while their job runs.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `TEST_DATABASE_URL` | Schema and API tests | The superuser of the disposable server |
| `PGHOST`, `PGPORT`, `PGPASSWORD` | `verify-database.sh` | The same server, for `psql` |
| `OWNER_DB_PASSWORD`, `API_DB_PASSWORD` | `verify-database.sh` | Passwords of the roles that it creates |
| `MIGRATION_DATABASE_URL`, `SHADOW_DATABASE_URL`, `DATABASE_URL`, `JWT_ACCESS_SECRET` | Set by `verify-database.sh` | Prisma and the application, as the roles above |

The API tests switch off `fsync` on their server, which is safe only for data that is thrown away.

## Security

- The token of a run can only read the repository. `Code scanning` may also write its results.
- `pull_request_target` and repository secrets are not used, so a pull request from a fork gets nothing privileged.
- Actions are pinned to full commit SHAs, and downloaded tools to a checksum.

| Action or tool | Version |
| --- | --- |
| `actions/checkout` | 7.0.1 |
| `actions/setup-node` | 7.2.0 |
| `actions/upload-artifact` | 7.0.2 |
| `github/codeql-action` | 4.39.7 |
| gitleaks | 8.30.1 |

### Secret scanning

gitleaks reads the whole history with its default rules and one for passwords in database URLs ([`.gitleaks.toml`](../../.gitleaks.toml)). Reviewed false positives are in [`.gitleaksignore`](../../.gitleaksignore). GitHub's own secret scanning and push protection are also enabled on the repository.

**A real secret that was found must be revoked and replaced.** Removing it from the files does not remove it from the history, and the repository is public.

### Dependencies

`npm audit` fails on a high or critical advisory, in production and development packages. Lower ones are listed in the log. When this was set up, the frontend had none and the backend had 14 moderate ones, all in development packages (Jest). A new advisory can fail a pull request that changed no dependency: update the package in its own pull request.

### Code scanning

The `Code scanning` job fails only if the analysis fails. Its findings are in the separate `CodeQL` check of a pull request and under **Security > Code scanning**. To block a merge on them, see [branch protection](#branch-protection).

## Branch protection

**Not enabled by this work.** When it was written, `main` was not protected, and the repository had one ruleset, `Protect`, which was disabled and applied to no branch. To enable it, after the workflow has run at least once:

1. Open **Settings > Rules > Rulesets > Protect**.
2. Set **Enforcement status** to **Active**.
3. Under **Target branches**, add **Include default branch**.
4. Keep **Restrict deletions** and **Block force pushes**.
5. Select **Require a pull request before merging**.
   - **Required approvals:** 0 while one person works on the repository, because an author cannot approve their own pull request. With a second reviewer, 1, together with **Dismiss stale pull request approvals when new commits are pushed**.
6. Select **Require status checks to pass**, then **Require branches to be up to date before merging**, and add the check **`CI required`** with **GitHub Actions** as its source. It covers every job.
7. Optional: **Require code scanning results** with the tool **CodeQL**, for security alerts of severity high or higher.
8. Save. Leave the bypass list empty.

## Running the checks locally

```bash
cd frontend
npm ci
npm run typecheck && npm run lint && npm run format:check && npm test && npm run build

cd ../backend
npm ci && npm run db:generate
npm run typecheck && npm run lint && npm run format:check && npm run test:cov && npm run build
npm run db:validate && npm run db:format:check
npm run test:db      # needs TEST_DATABASE_URL, a disposable server
npm run test:e2e     # the same; not at the same time on one server
```

`verify-database.sh` creates fixed role and database names, so run it only against a new, empty server, for example one made with `initdb` or a fresh container:

```bash
PGHOST=127.0.0.1 PGPORT=55440 PGPASSWORD=<superuser password> \
  OWNER_DB_PASSWORD=<password> API_DB_PASSWORD=<password> bash .github/scripts/verify-database.sh
```

The secret scan, from the repository root: `gitleaks git . --config=.gitleaks.toml --redact=100`.

## Troubleshooting

| Failure | What to do |
| --- | --- |
| `npm ci` says the lock file does not match | Run `npm install` in that folder and commit `package-lock.json` |
| Format check | `npm run format` in that folder |
| "A migration that is already on the base branch was changed" | Undo the edit and add a new migration |
| Drift or "difference detected" | The Prisma schema and the migrations disagree. Add the missing migration |
| `verify-database.sh` stops | The line after the last `==>` names the step. A failed isolation check is a security defect: do not loosen the check |
| API tests fail with "Unable to start a transaction in the given time" | The server was overloaded. Run the job again; if it repeats, lower `--maxWorkers` |
| gitleaks finds something | If real, revoke it first. If not, allow that exact value or add its fingerprint to `.gitleaksignore`, with the reason |
| `npm audit` | Update the package. Do not raise the audit level |
| Only `CI required` is red | Another job failed or was cancelled |

## Tenant isolation and authorization coverage

### Tested today

| Area | Where |
| --- | --- |
| Row-Level Security on every tenant table, `tenant_id` in foreign keys, no rewriting of history | `test/tenancy.test.ts`, `verify-database.sh` |
| Tenant never taken from a header, query or path; concurrent requests of different businesses; business selection without a membership | `test/e2e/authorization.e2e-spec.ts` |
| Permissions of the default roles, deny by default, ownership reserved | `permissions`, `authorization`, `access-seed`, `members` API tests |
| Records of another business, per module: business, members, catalogue, products, suppliers, customers, purchases, returns, stock, sales, dispatches, sales returns, payments, ledgers, cash and bank, expenses, audit log | The API tests of the module, and `test/support/party-suite.ts` |
| Costs hidden without `inventory:view-cost` | `products`, `inventory`, `purchase-bills`, `purchase-returns`, `stock-adjustments`, `sales`, `payments`, `audit-logs` API tests |

### Gaps

| Gap | Note |
| --- | --- |
| No test walks every route and proves that each one refuses a user without its permission, or an ID of another business | A new route is covered only if its author writes the test. A route without an access rule is closed by default |
| The identity tables, such as `businesses`, `users`, `business_memberships` and `sessions`, have no Row-Level Security | By [design](../architecture/authentication.md): only the application's code limits what is read from them |
| Cross-business attempts in the database are tried on some tables only | Every tenant table is checked to have a forced policy, not each behaviour |
| The API tests do not report coverage | Coverage is measured for unit tests only |

### Required with Platform Super Admin

Not implemented, so there is nothing to test yet. Each must run against real PostgreSQL restricted roles, never only mocks or a superuser: separation of platform and business tokens, isolation of the platform database role, business activation, owner invitations, bootstrap of the first administrator, MFA setup and replacement, recovery of a platform administrator, platform audit logging, privilege escalation, and restore of the database. A new platform role must be added to `verify-database.sh` and to the role script of staging.

## Known limitations

- Only PostgreSQL 18 is tested, although the minimum is 15.
- Tests run on Linux in UTC. Development is on Windows.
- The frontend has no coverage report: `@vitest/coverage-v8` is not installed.
- Images are not scanned for vulnerabilities, and the Docker layers are not cached.
- No scheduled run: a new advisory or CodeQL query is noticed with the next pull request.

## Recommended, not implemented

- Enable the **dependency graph** and Dependabot alerts in the repository settings, then add `actions/dependency-review-action` to report what a pull request adds.
- Dependabot version updates for npm, the pinned actions and the base images.
- A weekly scheduled run of the security jobs.
- An image scan, for example with Trivy, once somebody decides how to handle findings of the base images.
- A test that walks every route, as in the first gap above.
