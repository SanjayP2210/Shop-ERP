# Platform Super Admin: Database Design

**Status: the parts of [R-A](../platform-super-admin-implementation-roadmap.md#r-a-identity-and-database-foundation-mvp) are implemented (2026-12-28) in the migration `platform_foundation`; the rest is proposed.** No application code uses them yet. Context: [architecture](platform-super-admin-architecture.md), [ADR-011](../decisions/ADR-011-platform-tenant-data-isolation.md).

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

R-A creates none of `platform_credentials`, `platform_recovery_codes`, `platform_setup_tokens`, `platform_mfa_replacements`, `platform_sessions` or `platform_refresh_tokens`. Their design depends on ADR-006 and ADR-008, which are still proposed: they, and their grants, come with [R-B](../platform-super-admin-implementation-roadmap.md#r-b-authentication-and-authorization-mvp) after approval. Until then a row in `platform_administrators` cannot sign in, and no other table holds a password or authenticator secret for it.

Reused: `businesses`, `users`, `business_memberships`, `roles`, `role_permissions`, `permissions`, `audit_logs` and the configuration tables of a new business. `password_reset_tokens` is **not** used by the platform.

## Changes to existing tables

| Change | Detail |
| --- | --- |
| `businesses.status` | New enum `BusinessStatus` (`ACTIVE`, `INACTIVE`, `SUSPENDED`). Existing values convert unchanged |
| `businesses.status_before_suspension` | Nullable `BusinessStatus`. A check keeps it set exactly while `SUSPENDED`, and only to `ACTIVE` or `INACTIVE`. Records what lifting the suspension returns to; no access check reads it |
| `businesses.first_activated_at` | When a first owner set a password. **Default `now()`**; only platform provisioning inserts `NULL`. Existing rows get `created_at`. Once set, it never changes |
| `business_memberships.disabled_by_platform_at` | Nullable. Set when the platform disables an owner, cleared on any activation |
| `users.email_verified_at` | Nullable. Set when an invitation delivered by email is redeemed. Sign-in of existing users does not depend on it |
| Index | `businesses (status, created_at)` |
| `permissions` | `ownership:approve-support-access` (Phase 2), by the seed |

Why `status_before_suspension` is needed: `status` holds `SUSPENDED` meanwhile, and without it, lifting could reopen a business that its owner had closed. The audit log also has the earlier status, but the platform role cannot read it.

**Added in R-E, not in R-A**, to end business access for good ([rules](platform-super-admin-security-design.md#ending-business-access-of-existing-sessions)):

| Needed | Form |
| --- | --- |
| `businesses.sessions_valid_after`, set when the business is suspended, or closed by its owner | Nullable `timestamptz(3)` ([OD-18](platform-super-admin-architecture.md#decided), approved) |
| The last reactivation of the business, set when it becomes `ACTIVE` again | Open: [OD-19](platform-super-admin-architecture.md#open-decisions) |
| A time on `business_memberships`, set when a membership is disabled and when it is enabled | Open: OD-19 |
| A record of the latest session time, for a clock set back | Open: part of the R-E migration design |
| `sessions.created_at` from the database clock, and unchangeable | Trigger |

All are set by the database with the status change, and never cleared or moved back by any role. Because triggers set them, the platform role needs no further grant. The design is to be validated in PostgreSQL before the migration is written. No business may be suspended before it exists.

A business created any other way, such as the runbook SQL, counts as activated, so the platform role is refused when it tries to add an owner to it.

## Platform tables

None has `tenant_id`.

| Table | Columns | Constraints and indexes |
| --- | --- | --- |
| `platform_administrators` | `id`, `name`, `email` (lower case), `role` (`PLATFORM_SUPER_ADMIN`), `status` (`PENDING`, `ACTIVE`, `INACTIVE`), `setup_completed_at` (never cleared), `created_by_id`, `created_at`, `updated_at` | Unique `email`; index `status` |
| `platform_credentials` | `administrator_id`, `password_hash`, `totp_secret_encrypted`, `totp_confirmed_at`, `totp_last_step`, `failed_attempts`, `locked_until`, `updated_at` | PK and FK `administrator_id`. No row until setup is complete |
| `platform_recovery_codes` | `id`, `administrator_id`, `code_hash`, `used_at`, `created_at` | Unique `code_hash`; index `administrator_id` |
| `platform_setup_tokens` | `administrator_id`, `token_hash`, `purpose` (`BOOTSTRAP`, `INVITE`, `RESET`), `totp_secret_encrypted` (pending enrolment), `expires_at`, `created_by_id`, `created_at` | PK `administrator_id`, so at most one; unique `token_hash` |
| `platform_mfa_replacements` | `administrator_id`, `session_id`, `totp_secret_encrypted`, `failed_attempts`, `expires_at` (10 minutes), `created_at` | PK `administrator_id`, so one pending replacement; FK `session_id`; check `expires_at` at most 10 minutes after `created_at`, `failed_attempts` at most 5. Always deleted before its session ([cleanup](#cleanup-of-platform-sessions)) |
| `platform_sessions` | `id`, `administrator_id`, `mfa_method` (`TOTP`, `RECOVERY_CODE`), `mfa_verified_at` (required), `expires_at`, `idle_expires_at`, `revoked_at`, `created_at` | Index `(administrator_id, expires_at)` |
| `platform_refresh_tokens` | `id`, `session_id`, `token_hash`, `used_at`, `created_at` | Unique `token_hash`; index `session_id` |

### Cleanup of platform sessions

`session_id` of a pending replacement refers to its session with `RESTRICT`, like every foreign key here. The cleanup therefore deletes, in one transaction and in this order:

1. Pending replacements that have expired, or whose session has ended or expired.
2. Refresh tokens of the sessions to delete.
3. Those sessions.

An abandoned replacement then never blocks the cleanup. No cascade is used, so nothing disappears that the code does not name.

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
| `reason`, `before`, `after`, `request_id` | No secrets |
| `ip_address` | Nullable, and left empty until a privacy and legal review allows collection ([OD-08](platform-super-admin-architecture.md#decided)) |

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

Index `(business_id, user_id)`. A check allows at most one of `consumed_at` and `revoked_at`. Partial unique index: **one live invitation per business** (both empty). It has no RLS, because it is read before the tenant is known; only `platform` and `auth` use it.

A check keeps `expires_at` after `created_at` and at most 24 hours later, and a trigger sets `created_at` from the database clock, so no row can be made to live longer. For `MANUAL` delivery the limit is one hour.

| Task | Builds |
| --- | --- |
| R-A | The table, its constraints, guards and grants, and their database tests. Nothing issues or redeems an invitation |
| R-B | Platform sign-in, needed before an administrator can issue one |
| R-E | Issuing, delivery, and redemption by the public endpoint. It creates the owner's **business** password and has nothing to do with platform sign-in |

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
2. **Lock the business row** (`FOR NO KEY UPDATE`), and set `app.tenant_id` to this business for the transaction. The endpoint is public, so nothing has set it, and without it the owner role and the audit log cannot be read or written.
3. Read again under the lock and require all of: `first_activated_at` empty; business `ACTIVE`; invitation live by the database clock at this moment (`clock_timestamp()`, so that waiting for the lock cannot outlive it); account `ACTIVE` without a password; membership an active owner without the platform mark.
4. Insert the password and mark the invitation consumed.
5. Set `first_activated_at`, only where it is empty. If no row changes, abort.
6. In the same statement's trigger, still under the lock:
   - Require **exactly one consumed invitation** of the business, and an active owner membership of its user. Otherwise refuse the activation.
   - **Revoke every other invitation** of the business.
   - Set **every membership except the redeemer's** to `INACTIVE`, whether or not its account has a password, and clear `disabled_by_platform_at` on all of them.

So exactly one person is a member when a business opens. Anyone else whom the platform added, a second intended owner included, has to be activated by that owner.

**Before activation**, adding another owner and inviting them is the way past a mistyped email. **After it**, an owner who did not redeem is left behind: the account has no password, can no longer be invited, and nothing else gives it one, so they could not sign in even if activated. Solving this belongs to [NF-05](platform-super-admin-security-review.md#risk-register); until then a business starts with one owner.

**A business that was never activated admits nobody.** Selecting it, and every request in it, also requires `first_activated_at`. Without this rule, a prepared member who got a password through another business could use it while it is still open to the platform.

The platform's inserts of invitations, memberships and configuration lock the same business row inside their triggers. So each either finishes before the redemption, or waits for it and sees an activated business. Invitations and memberships that finished before are swept by step 6. Configuration that finished before stays: it is what the business was provisioned with.

**The lock is `FOR NO KEY UPDATE` everywhere**, in the redemption and in each trigger, and the trigger reads `first_activated_at` in a new statement after it holds the lock. `FOR KEY SHARE`, which foreign keys take by themselves, does not conflict with it and would silently undo this. The trigger functions are `VOLATILE`, so that the new statement sees what was committed during the wait. The platform's inserts and the use of an invitation are refused in any other isolation level, because an old snapshot would also hide that an account got a password meanwhile. The redemption itself must be `READ COMMITTED`, or its sweep could miss a row committed while it waited, so the activation trigger refuses any other isolation level.

Platform operations on owners take the business lock first, in the application; the trigger lock is the backstop, and a deadlock aborts one transaction without effect. A revocation that commits during a redemption is caught by the trigger on `consumed_at`. R-E retries a redemption that a deadlock ended.

A never-activated account is left in `users` without a password. It cannot sign in, and after step 6 it has no active membership there, unless its owner activates one. Reusing its email is [NF-05](platform-super-admin-security-review.md#risk-register).

## Support access tables (Phase 2)

### support_access_grants

| Column | Notes |
| --- | --- |
| `id` | PK |
| `business_id`, `administrator_id` | FKs |
| `platform_session_id` | The requesting session. **No foreign key**: grants are kept and sessions are deleted. A session that is missing counts as ended |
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
| `shop_erp_app` with login `shop_erp_api` (exist) | Business connection | As before the platform, except inserting businesses and users, plus the columns and tables below |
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
| `owner_invitations` | S of every column except `token_hash`; I; U of `revoked_at` | S; U of `consumed_at`, `revoked_at` |
| `businesses` | S I; U of `status`, `status_before_suspension`, `updated_at` | S U. `INSERT` was revoked (NF-04): only the platform and the schema owner create one |
| `users` | S I | The same |
| `business_memberships` | S I; U of `status`, `disabled_by_platform_at`, `updated_at` | unchanged |
| `user_credentials` | S of `user_id` only | unchanged |
| `permissions` | S | unchanged |
| `roles` | S I, under RLS | unchanged |
| `role_permissions`, `payment_methods`, `payment_method_accounts`, `expense_categories` | S I, under RLS, never-activated business only | unchanged |
| `financial_accounts` | I; S of `id`, `tenant_id`, `kind`; never-activated business only | unchanged |
| `audit_logs` | I, under RLS | as before, except actions `platform.*` |
| `support_access_grants`, `support_access_events` | S I, U of `status` and `revoked_at`; events S | S U; events S I |
| `sessions`, `refresh_tokens`, `password_reset_tokens` | **none** | unchanged |
| Products, stock, parties, documents, payments, ledgers, account entries, expenses and every other table | **none** | unchanged |

## Guards

Grants alone are not enough, because this role manages identities and can set `app.tenant_id` to any business. These guards apply to members of `shop_erp_platform` and do not depend on the tenant setting.

| Guard | Kind | Stops |
| --- | --- | --- |
| Membership insert only while `first_activated_at` is empty, after locking the business row; only as `ACTIVE` without the platform mark, and only for an account without a password | Trigger | Adding itself to a running business, also in parallel with activation, or planting a member to enable later |
| Only the platform sets `disabled_by_platform_at`, and only on an `INACTIVE` membership. Any status that another role writes clears it, also an unchanged one | Trigger and check | Undoing what the business decided (NF-11) |
| Membership update only `ACTIVE` to `INACTIVE` setting `disabled_by_platform_at`, or back when it was set, after locking the business row | Trigger | Re-activating someone the business removed, or faking the mark |
| Invitation insert only while `first_activated_at` is empty and the user has no password, after locking the business row; `consumed_at` and `revoked_at` must be empty (the last part for every role) | Trigger | Taking over an account or a running business |
| `consumed_at` and `revoked_at` only from empty to set; business, user, token, creation and expiry never change (every role) | Trigger | Reviving or extending an invitation |
| Setting `consumed_at` requires a live invitation and a business not yet activated (every role) | Trigger | A late or repeated redemption |
| Setting `first_activated_at` requires an `ACTIVE` business and exactly one consumed invitation, revokes the others, deactivates every membership except the redeemer's and clears all platform marks (every role) | Trigger | An invitation or membership prepared before activation surviving it |
| Configuration tables except `roles`: any access only while `first_activated_at` is empty; `roles` insert the same | Restrictive RLS policy | Changing permissions or settings of a running business |
| Insert into `roles` and the configuration tables: the same condition again, after locking the business row | Trigger | An insert held open across the activation |
| `audit_logs` insert only with an empty `user_id` and an action `platform.*` | Restrictive RLS policy | Recording an action as a member |
| `shop_erp_app` adds no `audit_logs` entry with an action `platform.*` | Restrictive RLS policy | A business-side fault writing an entry in the name of the platform |
| `first_activated_at` never changes once set (every role) | Trigger | Reopening a business to the platform |
| Only the platform sets or lifts `SUSPENDED` (refused to `shop_erp_app`) | Trigger | A business-side fault lifting a suspension |
| `SUSPENDED` only from `ACTIVE` or `INACTIVE`, recording it in `status_before_suspension`; out of it only to the recorded status, clearing it (every role) | Trigger | A suspension that returns to the wrong status |
| Phase 2: grant insert only as `PENDING`; update never to `APPROVED` | RLS policy | Approving its own request |

"Locking the business row" always means `FOR NO KEY UPDATE` and then a new read ([why](#redemption-and-first-activation)). The platform role can take this lock because it may update columns of `businesses`.

The guards for the platform group do not apply to other roles, a superuser included, so test setup still works. Guards marked "every role" also bind `shop_erp_owner`, which runs the migrations and is not a superuser. The migration therefore fills `first_activated_at` of existing businesses **before** it creates the triggers. A trigger that cannot read what it needs refuses.

**What enforces what.** The guards above are database rules. That a password is created only through redemption is **application** logic: the business role can insert credentials. The schema owner and the server operator are restrained by none of this. The guards of R-A are [tested](#proof-by-tests) in PostgreSQL; the redemption steps are, too, as SQL, because the endpoint comes with R-E.

The time of a platform audit record, and of a record that the platform adds to a business's log, is always that of the database. So are the times at which an invitation is used or revoked, a business is activated, a member is disabled by the platform and a setup is completed. `setup_completed_at` cannot be cleared.

**The password check of these guards is not the last barrier.** An account can get its password in another business while an invitation to this one is being added. So redemption (R-E) checks it again under the lock and only ever inserts a password, never updates or upserts one. A test of R-E tries an account that has one.

**The database does not know which administrator acts.** All share one login, so `administrator_id`, `operator_name` and `created_by_id` are as true as the code that writes them. The application role cannot add an entry `platform.*` to a business's log (D-4).

Not restricted by the database: the platform may set `ACTIVE` to `INACTIVE` ([OD-13](platform-super-admin-architecture.md#open-decisions) is open), and disable the last owner (a rule of R-F).

## Views, functions and procedures

- Today: no views, no `SECURITY DEFINER` functions. The functions of the schema run with the rights of the caller, so calling one gives no access.
- Rule: no `SECURITY DEFINER` function, and any view uses `security_invoker` and gets no platform grant. A schema test enforces both.

## Prisma

**Not part of R-A.** Which process holds the platform connection is open ([OD-16](platform-super-admin-architecture.md#open-decisions)). What follows applies wherever it ends up.

- A `PrismaClient` of its own for the platform, with a small pool. Its type is narrowed to the granted models, but **the database is the barrier**: raw queries and relation loads are refused by the same grants.
- Prisma returns every column of a created row unless told otherwise. Where a column is not readable, use `select` or `createMany`.
- Tenant context is set per transaction, as today, so a pooled connection keeps none.
- Startup refuses either connection if its role is a superuser, has `BYPASSRLS`, owns tables or is a member of the other group, of `pg_read_all_data` or of the owner.

## What the platform role can still see

- Every business profile, and every account's name, email, phone and memberships, including staff. The API returns owners and administrators only.
- Role names of every business.
- The configuration of businesses that no owner has activated.

## Limits of this isolation

Code that uses the business connection with another tenant's ID is not stopped by the platform role. If one process held both connections, a fault that controls it would not be stopped either. Whether one does is open ([OD-16](platform-super-admin-architecture.md#open-decisions)).

## Proof by tests

Against PostgreSQL, signed in as a login of `shop_erp_platform`: `backend/test/platform-role.test.ts`, `platform-lifecycle.test.ts` and `platform-migration.test.ts`. [`verify-database.sh`](../../.github/scripts/verify-database.sh) repeats the main checks as `shop_erp_platform_api`, with the roles of staging.

| Test | Expects |
| --- | --- |
| Compare every table and column grant with an exact list | No difference, also after a new migration |
| `SELECT`, `INSERT`, `UPDATE`, `DELETE` on each business table, with no tenant and with a real tenant set | Permission denied |
| Each guard row above | Refused, also with the tenant setting missing |
| Each guard marked "every role", signed in as `shop_erp_api` too | Refused |
| Membership prepared for an account with a password, with a platform mark, or as `INACTIVE` | Insert refused |
| Activation with extra memberships, one of which got a password through another business | Only the redeemer is an active member; no platform mark is left |
| Activation with no consumed invitation, or with two | Refused |
| Suspending with a wrong or empty earlier status, and lifting to another status than the recorded one | Refused |
| Membership, invitation and configuration inserts held open across an activation, and the reverse | Swept or refused, never left over; configuration refused if it waits |
| `SET ROLE` to `shop_erp_app`, the owner or `pg_read_all_data` | Refused |
| Role attributes and memberships | As listed |
| `SECURITY DEFINER` functions and views in `public` | None |
| As `shop_erp_app`: platform tables | Denied |

## Deploying to an existing installation

The steps are in the [runbook](../deployment/staging-runbook.md#add-the-platform-roles).

1. An operator creates both new roles: `01-roles.sh` runs only on an empty volume. On a server, the login gets **no password** until OD-16 is decided, so nothing can use it. Tests set one in their own throwaway database.
2. Without them, `release` and `init` stop before the migration. The migration itself would fail, because the schema owner may not create roles: it changes no table, but Prisma marks it as failed and refuses every later one.
3. `staging.sh` compares the list of roles exactly, and its `restore` grants `CONNECT` to named roles only. Both accept a server with and without the new roles, from the release before R-A on (NF-08).
4. From R-B on, dumps hold platform password hashes and encrypted TOTP secrets. The MFA key is kept apart and must survive for a restore to work.
