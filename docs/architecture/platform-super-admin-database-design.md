# Platform Super Admin: Database Design

**Status: Proposed (2026-12-28). No model, migration, role or grant exists for anything here.** Context: [architecture](platform-super-admin-architecture.md), [ADR-011](../decisions/ADR-011-platform-tenant-data-isolation.md).

Conventions as in the [database architecture](database-architecture.md): UUID v7 primary keys, `timestamptz(3)` in UTC, foreign keys with `RESTRICT`, names in `snake_case`. Everything stays in the one schema, `public`.

## Summary

| Table | Owner module | Life | Release |
| --- | --- | --- | --- |
| `platform_administrators` | `platform` | Never deleted | MVP |
| `platform_credentials`, `platform_recovery_codes`, `platform_setup_tokens`, `platform_mfa_replacements` | `platform` | Replaced or deleted on use and reset | MVP |
| `platform_sessions`, `platform_refresh_tokens` | `platform` | Deleted some time after expiry | MVP |
| `platform_audit_logs` | `platform` | Append-only | MVP |
| `owner_invitations` | `platform` creates, `auth` redeems | Kept as history | MVP |
| `support_access_grants`, `support_access_events` | `platform` | Kept | Phase 2 |
| `subscription_plans`, `business_subscriptions` | Not designed | | Future |
| Platform permission tables | | | Only with a second platform role |

Reused: `businesses`, `users`, `business_memberships`, `roles`, `role_permissions`, `permissions`, `audit_logs` and the configuration tables of a new business. `password_reset_tokens` is **not** used by the platform.

## Changes to existing tables

| Change | Detail |
| --- | --- |
| `businesses.status` | New enum `BusinessStatus` (`ACTIVE`, `INACTIVE`, `SUSPENDED`). Existing values convert unchanged |
| `businesses.status_before_suspension` | Nullable. A check keeps it set exactly while `SUSPENDED` |
| `businesses.first_activated_at` | When a first owner set a password. **Default `now()`**; only platform provisioning inserts `NULL`. Existing rows get `created_at`. Once set, it never changes |
| `business_memberships.disabled_by_platform_at` | Nullable. Set when the platform disables an owner, cleared on any activation |
| `users.email_verified_at` | Nullable. Set when an invitation delivered by email is redeemed. Sign-in of existing users does not depend on it |
| Index | `businesses (status, created_at)` |
| `permissions` | `ownership:approve-support-access` (Phase 2), by the seed |

A business created any other way, such as the runbook SQL, counts as activated, so the platform role is refused when it tries to add an owner to it.

## Platform tables

None has `tenant_id`.

| Table | Columns | Constraints and indexes |
| --- | --- | --- |
| `platform_administrators` | `id`, `name`, `email` (lower case), `role` (`PLATFORM_SUPER_ADMIN`), `status` (`PENDING`, `ACTIVE`, `INACTIVE`), `setup_completed_at` (never cleared), `created_by_id`, `created_at`, `updated_at` | Unique `email`; index `status` |
| `platform_credentials` | `administrator_id`, `password_hash`, `totp_secret_encrypted`, `totp_confirmed_at`, `totp_last_step`, `failed_attempts`, `locked_until`, `updated_at` | PK and FK `administrator_id`. No row until setup is complete |
| `platform_recovery_codes` | `id`, `administrator_id`, `code_hash`, `used_at`, `created_at` | Unique `code_hash`; index `administrator_id` |
| `platform_setup_tokens` | `administrator_id`, `token_hash`, `purpose` (`BOOTSTRAP`, `INVITE`, `RESET`), `totp_secret_encrypted` (pending enrolment), `expires_at`, `created_by_id`, `created_at` | PK `administrator_id`, so at most one; unique `token_hash` |
| `platform_mfa_replacements` | `administrator_id`, `session_id`, `totp_secret_encrypted`, `failed_attempts`, `expires_at` (10 minutes), `created_at` | PK `administrator_id`, so one pending replacement; FK `session_id`; check `expires_at` at most 10 minutes after `created_at`, `failed_attempts` at most 5 |
| `platform_sessions` | `id`, `administrator_id`, `mfa_method` (`TOTP`, `RECOVERY_CODE`), `mfa_verified_at` (required), `expires_at`, `idle_expires_at`, `revoked_at`, `created_at` | Index `(administrator_id, expires_at)` |
| `platform_refresh_tokens` | `id`, `session_id`, `token_hash`, `used_at`, `created_at` | Unique `token_hash`; index `session_id` |

### platform_audit_logs

| Column | Notes |
| --- | --- |
| `id`, `created_at` | |
| `actor_type` | `ADMINISTRATOR`, `OPERATOR`, `ANONYMOUS`; `BUSINESS_USER` from Phase 2 |
| `administrator_id` | FK; required exactly for `ADMINISTRATOR` |
| `operator_name` | Required exactly for `OPERATOR` |
| `actor_user_id` | Phase 2: the owner who decided on support access. Required exactly for `BUSINESS_USER` |
| `action`, `entity_type`, `entity_id` | `entity_id` optional |
| `business_id` | Optional FK |
| `outcome` | `SUCCESS`, `FAILURE`, `DENIED` |
| `reason`, `before`, `after`, `request_id`, `ip_address` | No secrets |

Indexes: `(created_at)`, `(business_id, created_at)`, `(administrator_id, created_at)`, `(action, created_at)`. Insert and read only; a trigger also refuses `UPDATE`, `DELETE` and `TRUNCATE` by any role.

### owner_invitations

The only way a platform-created owner gets a password. Separate from password reset, so that it can never change an existing password.

| Column | Notes |
| --- | --- |
| `id` | PK |
| `business_id`, `user_id` | FK to `business_memberships (tenant_id, user_id)` |
| `token_hash` | Unique. SHA-256; the token is never stored |
| `delivery` | `EMAIL`, `MANUAL` |
| `expires_at`, `created_at`, `created_by_id` | `created_by_id` is the administrator |
| `consumed_at`, `revoked_at` | |

Partial unique index: **one live invitation per business** (`consumed_at` and `revoked_at` empty). It has no RLS, because it is read before the tenant is known; only `platform` and `auth` use it.

A check keeps `expires_at` after `created_at` and at most 24 hours later, and a trigger sets `created_at` from the database clock, so no row can be made to live longer.

### Invitation lifecycle

| State | Meaning | Can become |
| --- | --- | --- |
| Live | Not used, not revoked, not expired | Consumed, revoked, expired |
| Expired | `expires_at` passed. No job marks it; every use compares the clock | Revoked, when a new one is issued |
| Consumed | `consumed_at` set | Nothing |
| Revoked | `revoked_at` set | Nothing |

### Redemption and first activation

One `READ COMMITTED` transaction on the business connection:

1. Find the invitation by token hash, only to learn its business.
2. **Lock the business row** (`FOR NO KEY UPDATE`).
3. Read again under the lock and require all of: `first_activated_at` empty; business `ACTIVE`; invitation live by the database clock at this moment (`clock_timestamp()`, so that waiting for the lock cannot outlive it); account `ACTIVE` without a password; membership an active owner.
4. Insert the password and mark the invitation consumed.
5. Set `first_activated_at`, only where it is empty. If no row changes, abort.
6. In the same statement's trigger: **revoke every other invitation** of the business and set every membership whose account has no password to `INACTIVE`, without the platform mark.

The platform's inserts of invitations and memberships lock the same business row inside their triggers. So each either finishes before the redemption, and is then swept by step 6, or waits for it and sees an activated business.

Platform operations on owners take the business lock first, in the application; the trigger lock is the backstop, and a deadlock aborts one transaction without effect. A revocation that commits during a redemption is caught by the trigger on `consumed_at`.

A never-activated account is left in `users` without a password. It cannot sign in, and after step 6 it has no active membership there. Reusing its email is [NF-05](platform-super-admin-security-review.md#risk-register).

## Support access tables (Phase 2)

### support_access_grants

| Column | Notes |
| --- | --- |
| `id` | PK |
| `business_id`, `administrator_id`, `platform_session_id` | FKs |
| `reason` | Required |
| `areas` | Non-empty set of `catalog`, `inventory`, `sales`, `purchases`, `parties`, `finance`, `cost` |
| `duration_minutes` | Check 5 to 240 |
| `status` | `PENDING`, `APPROVED`, `REFUSED`, `CANCELLED`, `REVOKED`, `EXPIRED` |
| `requested_at`, `decided_at`, `expires_at`, `revoked_at` | `expires_at` at most `duration_minutes` after `decided_at` |
| `decided_by_user_id` | With `business_id`, FK to `business_memberships` |

- One `PENDING` or `APPROVED` grant per administrator and business (partial unique index). A lapsed one, including one whose session ended, is marked `EXPIRED` when the next request is made. Access never relies on the mark.
- Pending requests lapse after 24 hours.
- Forced RLS: the business side sees and decides only its own; the platform role may insert only `PENDING` rows and never sets `APPROVED`.

`support_access_events`: `id`, `grant_id`, `business_id`, `method`, `route`, `entity_id`, `request_id`, `created_at`. Append-only, no response data.

## Future: subscriptions

Nothing is decided. A likely shape: `subscription_plans` (unique `code`, `price NUMERIC(18,2)`, `currency`, `billing_period`, `trial_days`) and `business_subscriptions` (`business_id`, `plan_id`, `status`, `starts_on`, `ends_on`; one current per business, history kept).

## Database roles

As today, grants go to a group role and the application signs in as a member.

| Role | Used by | Rights |
| --- | --- | --- |
| `shop_erp_owner` (exists) | Migrations and seed, in the `migrate` container | Owns the schema. Never given to the API or the platform commands |
| `shop_erp_app` with login `shop_erp_api` (exist) | Business connection | As today, plus the columns and tables below |
| `shop_erp_platform` with login `shop_erp_platform_api` (new) | Platform connection and platform commands | Only the list below |
| `shop_erp_backup` (exists) | `pg_dump` through the local socket | Reads everything, as today |

Both platform roles are `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`, own nothing and are members of nothing but that one pair: not of `shop_erp_app`, not of `pg_read_all_data`. They get `CONNECT` and `USAGE` on `public`.

## Grants

`S` select, `I` insert, `U` update, `D` delete. **A table or column not listed has no grant.** New tables of later migrations get none by default.

| Table | `shop_erp_platform` | `shop_erp_app` |
| --- | --- | --- |
| `platform_administrators` | S I; U of `name`, `status`, `setup_completed_at`, `updated_at` (never `role`) | none |
| `platform_credentials`, recovery codes, setup tokens, MFA replacements, platform sessions and refresh tokens | S I U D | none |
| `platform_audit_logs` | S I | none; Phase 2: I of support decisions under RLS |
| `owner_invitations` | S I; U of `revoked_at` | S; U of `consumed_at`, `revoked_at` |
| `businesses` | S I; U of `status`, `status_before_suspension`, `updated_at` | unchanged |
| `users` | S I | unchanged |
| `business_memberships` | S I; U of `status`, `disabled_by_platform_at`, `updated_at` | unchanged |
| `user_credentials` | S of `user_id` only | unchanged |
| `permissions` | S | unchanged |
| `roles` | S I, under RLS | unchanged |
| `role_permissions`, `payment_methods`, `payment_method_accounts`, `expense_categories` | S I, under RLS, never-activated business only | unchanged |
| `financial_accounts` | I; S of `id`, `tenant_id`, `kind`; never-activated business only | unchanged |
| `audit_logs` | I, under RLS | unchanged |
| `support_access_grants`, `support_access_events` | S I, U of `status` and `revoked_at`; events S | S U; events S I |
| `sessions`, `refresh_tokens`, `password_reset_tokens` | **none** | unchanged |
| Products, stock, parties, documents, payments, ledgers, account entries, expenses and every other table | **none** | unchanged |

## Guards

Grants alone are not enough, because this role manages identities and can set `app.tenant_id` to any business. These guards apply to members of `shop_erp_platform` and do not depend on the tenant setting.

| Guard | Kind | Stops |
| --- | --- | --- |
| Membership insert only while `first_activated_at` is empty, after locking the business row | Trigger | Adding itself to a running business, also in parallel with activation |
| Membership update only `ACTIVE` to `INACTIVE` setting `disabled_by_platform_at`, or back when it was set, after locking the business row | Trigger | Re-activating someone the business removed, or faking the mark |
| Invitation insert only while `first_activated_at` is empty and the user has no password, after locking the business row | Trigger | Taking over an account or a running business |
| `consumed_at` and `revoked_at` only from empty to set; business, user, token, creation and expiry never change (every role) | Trigger | Reviving or extending an invitation |
| Setting `consumed_at` requires a live invitation and a business not yet activated (every role) | Trigger | A late or repeated redemption |
| Setting `first_activated_at` revokes remaining invitations and deactivates memberships without a password (every role) | Trigger | Anything prepared before activation surviving it |
| Configuration tables except `roles`: any access only while `first_activated_at` is empty; `roles` insert the same | Restrictive RLS policy | Changing permissions or settings of a running business |
| `audit_logs` insert only with an empty `user_id` and an action `platform.*` | Restrictive RLS policy | Recording an action as a member |
| `first_activated_at` never changes once set (every role) | Trigger | Reopening a business to the platform |
| Only the platform sets or lifts `SUSPENDED` (refused to `shop_erp_app`) | Trigger | A business-side fault lifting a suspension |
| Phase 2: grant insert only as `PENDING`; update never to `APPROVED` | RLS policy | Approving its own request |

The triggers treat a superuser as outside the group, so that migrations and test setup still work. A trigger that cannot read what it needs refuses.

**What enforces what.** The guards above are database rules. That a password is created only through redemption is **application** logic: the business role can insert credentials. The schema owner and the server operator are restrained by none of this. None of it has been run in PostgreSQL.

## Views, functions and procedures

- Today: no views, no `SECURITY DEFINER` functions. The functions of the schema run with the rights of the caller, so calling one gives no access.
- Rule: no `SECURITY DEFINER` function, and any view uses `security_invoker` and gets no platform grant. A schema test enforces both.

## Prisma

- A second `PrismaClient` in the `platform` module, with its own small pool. Its type is narrowed to the granted models, but **the database is the barrier**: raw queries and relation loads are refused by the same grants.
- Prisma returns every column of a created row unless told otherwise. Where a column is not readable, use `select` or `createMany`.
- Tenant context is set per transaction, as today, so a pooled connection keeps none.
- Startup refuses either connection if its role is a superuser, has `BYPASSRLS`, owns tables or is a member of the other group, of `pg_read_all_data` or of the owner.

## What the platform role can still see

- Every business profile, and every account's name, email, phone and memberships, including staff. The API returns owners and administrators only.
- Role names of every business.
- The configuration of businesses that no owner has activated.

## Limits of this isolation

The API process holds both connection strings. A fault that controls the process, or code that uses the business connection with another tenant's ID, is not stopped by the platform role. Running the platform as its own process is the next step if that is not acceptable.

## Proof by tests

Against PostgreSQL, signed in as `shop_erp_platform_api`:

| Test | Expects |
| --- | --- |
| Compare every table and column grant with an exact list | No difference, also after a new migration |
| `SELECT`, `INSERT`, `UPDATE`, `DELETE` on each business table, with no tenant and with a real tenant set | Permission denied |
| Each guard row above | Refused, also with the tenant setting missing |
| `SET ROLE` to `shop_erp_app`, the owner or `pg_read_all_data` | Refused |
| Role attributes and memberships | As listed |
| `SECURITY DEFINER` functions and views in `public` | None |
| As `shop_erp_app`: platform tables | Denied |

## Deploying to an existing installation

1. An operator creates both new roles: `01-roles.sh` runs only on an empty volume.
2. The migration fails without changing anything if they are missing, because the schema owner may not create roles.
3. `staging.sh` compares the list of roles exactly, and its `restore` grants `CONNECT` to named roles only. Both gain the new roles in the same release, or a restored database keeps the API down.
4. Dumps then hold platform password hashes and encrypted TOTP secrets. The MFA key is kept apart and must survive for a restore to work.
