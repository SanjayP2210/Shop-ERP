# Platform Super Admin: Database Design

**Status: Proposed (2026-12-28). No model or migration exists for anything here.** Context: [architecture](platform-super-admin-architecture.md).

Conventions as in the [database architecture](database-architecture.md): UUID v7 primary keys, `timestamptz(3)` in UTC, foreign keys with `RESTRICT`, names in `snake_case`.

## Summary

| Table | Release |
| --- | --- |
| `platform_administrators`, `platform_credentials`, `platform_recovery_codes`, `platform_setup_tokens`, `platform_sessions`, `platform_refresh_tokens`, `platform_audit_logs` | MVP |
| `support_access_grants`, `support_access_events` | Phase 2 |
| `subscription_plans`, `business_subscriptions` | Future |
| Platform permission and role assignment tables | Only when a second platform role is approved ([ADR-007](../decisions/ADR-007-platform-authorization.md)) |

Reused: `businesses`, `users`, `business_memberships`, `roles`, `role_permissions`, `permissions`, `password_reset_tokens` (owner setup links), `audit_logs`, and the configuration tables of a new business.

## Changes to existing tables

| Change | Detail |
| --- | --- |
| `businesses.status` | New enum `BusinessStatus` (`ACTIVE`, `INACTIVE`, `SUSPENDED`). Existing values convert unchanged |
| `businesses.status_before_suspension` | Nullable `BusinessStatus`. A check keeps it set exactly while `SUSPENDED` |
| `business_memberships.disabled_by_platform_at` | Nullable. Set when the platform disables an owner, cleared when anyone activates the membership |
| Indexes | `businesses (status, created_at)` for lists. Name search uses `ILIKE`; the number of businesses is small |
| `permissions` | One row for `ownership:approve-support-access` (Phase 2), created by the seed |

No tenant-owned table changes. Existing rows are not rewritten except for the type of the status column.

## Platform tables

None has `tenant_id`, and none is visible to `shop_erp_app` unless stated.

### platform_administrators

Purpose: who operates the platform.

| Column | Notes |
| --- | --- |
| `id` | PK |
| `name`, `email` | Email in lower case, unique |
| `role` | Enum `PlatformRole`: `PLATFORM_SUPER_ADMIN` |
| `status` | `PENDING`, `ACTIVE`, `INACTIVE` |
| `created_at`, `updated_at`, `created_by_id` | Self-reference; empty for bootstrap |

Index: `(status)`. Never deleted: audit records refer to it. Audit: every insert and change.

### platform_credentials

Purpose: secrets of one administrator, apart from the profile.

`administrator_id` (PK, FK), `password_hash`, `totp_secret_encrypted`, `totp_confirmed_at`, `totp_last_step` (stops reuse of a code), `failed_attempts`, `locked_until`, `updated_at`. No row until setup is complete. Audit: that it changed, never a value.

### platform_recovery_codes

`id` (PK), `administrator_id` (FK, indexed), `code_hash` (unique), `used_at`, `created_at`. Replaced as a set. Audit: use and regeneration.

### platform_setup_tokens

Purpose: the outstanding invitation or reset, at most one per administrator.

`administrator_id` (PK, FK), `totp_secret_encrypted` (the secret being enrolled, set by `setup/start`, moved to the credential on completion), `token_hash` (unique), `purpose` (`INVITE`, `RESET`), `expires_at`, `created_at`, `created_by_id`. Deleted when used.

### platform_sessions and platform_refresh_tokens

As `sessions` and `refresh_tokens`, without a tenant: session with `administrator_id` (FK, index with `expires_at`), `expires_at`, `idle_expires_at`, `revoked_at`, `created_at`; refresh token with `session_id` (FK, indexed), `token_hash` (unique), `used_at`. Audit: sign-in and revocation.

### platform_audit_logs

| Column | Notes |
| --- | --- |
| `id`, `created_at` | |
| `actor_type` | `ADMINISTRATOR`, `OPERATOR`, `ANONYMOUS`; `BUSINESS_USER` from Phase 2 |
| `administrator_id` | FK; required exactly for `ADMINISTRATOR` |
| `operator_name` | Required exactly for `OPERATOR` (server commands) |
| `actor_user_id` | Phase 2; with `business_id`, the owner membership that decided on support access. Required exactly for `BUSINESS_USER` |
| `action`, `entity_type`, `entity_id` | `entity_id` optional, for a failed sign-in of an unknown account |
| `business_id` | Optional FK |
| `outcome` | `SUCCESS`, `FAILURE`, `DENIED` |
| `reason`, `before`, `after`, `request_id`, `ip_address` | No secrets |

Indexes: `(created_at)`, `(business_id, created_at)`, `(administrator_id, created_at)`, `(action, created_at)`. Append-only: select and insert.

From Phase 2, RLS also lets `shop_erp_app` insert, and nothing else: only `BUSINESS_USER` rows with `business_id` equal to `app.tenant_id` and an action `platform.support-access.*`. A policy for `shop_erp_platform` leaves its access as above.

## Support access tables (Phase 2)

One table holds the request and, once approved, the grant: they have one life.

### support_access_grants

| Column | Notes |
| --- | --- |
| `id` | PK |
| `business_id` | FK to `businesses` |
| `administrator_id`, `platform_session_id` | FKs |
| `reason` | Required |
| `areas` | Non-empty set of `catalog`, `inventory`, `sales`, `purchases`, `parties`, `finance`, `cost` |
| `duration_minutes` | Check 5 to 240 |
| `status` | `PENDING`, `APPROVED`, `REFUSED`, `CANCELLED`, `REVOKED`, `EXPIRED` |
| `requested_at`, `decided_at`, `expires_at`, `revoked_at` | A check keeps `expires_at` at most `duration_minutes` after `decided_at` |
| `decided_by_user_id` | With `business_id`, FK to `business_memberships (tenant_id, user_id)` |

- Partial unique index: one `PENDING` or `APPROVED` grant per administrator and business. A lapsed one, including one whose platform session has ended, is marked `EXPIRED` when the next request is made. Access itself never relies on that mark, only on `expires_at`, because nothing runs on a schedule.
- Forced RLS: `shop_erp_app` sees and decides only rows whose `business_id` equals `app.tenant_id`; `shop_erp_platform` has its own policy.
- Pending requests lapse after 24 hours.

### support_access_events

`id`, `grant_id` (FK, index with `created_at`), `business_id` (FK, for the same RLS rule), `method`, `route`, `entity_id`, `request_id`, `created_at`. Append-only. No response data.

## Future: subscriptions

Only to show that the design leaves room; nothing is decided.

| Table | Content |
| --- | --- |
| `subscription_plans` | `code` (unique), `name`, `price NUMERIC(18,2)`, `currency`, `billing_period`, `trial_days`, `status` |
| `business_subscriptions` | `business_id`, `plan_id`, `status` (`TRIAL`, `ACTIVE`, `PAST_DUE`, `EXPIRED`, `CANCELLED`), `starts_on`, `ends_on`; at most one current per business; history kept |

## Database roles and grants

`S` select, `I` insert, `U` update, `D` delete.

| Tables | `shop_erp_platform` | `shop_erp_app` |
| --- | --- | --- |
| Platform administrators, credentials | S I U | none |
| Recovery codes, setup tokens, platform sessions and tokens | S I U D | none |
| `platform_credentials`, additionally (reset clears it) | D | none |
| `platform_audit_logs` | S I | none; Phase 2: I of support decisions, under RLS |
| `businesses` | S I U | unchanged |
| `users` | S I | unchanged |
| `business_memberships` | S I; U on `status`, `disabled_by_platform_at`, `updated_at` | U also on the new column |
| `user_credentials` | S on `user_id` only, to show whether a password is set | unchanged |
| `sessions` | S on `id`, `user_id`, `tenant_id`, `revoked_at`; U on `revoked_at` | unchanged |
| `password_reset_tokens` | S I U D | unchanged |
| `permissions` | S | unchanged |
| `roles`, `role_permissions`, `payment_methods`, `payment_method_accounts`, `expense_categories` | S I, under RLS | unchanged |
| `financial_accounts` | I; S on `id`, `tenant_id`, `kind` only, under RLS | unchanged |
| `audit_logs` | I, under RLS | unchanged |
| `support_access_grants` | S I; U on `status`, `revoked_at` | S U |
| `support_access_events` | S | S I |
| Every other table | **none** | unchanged |

### Guards on the platform role

The platform manages identities, so grants on tables alone do not keep it out of a business. The migration also adds:

| Guard | Stops |
| --- | --- |
| A trigger refusing a reset token, inserted or updated by this role, for a user who has a password | Taking over an existing account |
| A trigger refusing an owner membership, inserted or re-activated by this role, while the business has an activated owner | Adding itself to a running business |
| On `support_access_grants`: update of `status` and `revoked_at` only, and an RLS check that this role never sets `APPROVED` | Approving its own request |
| No update of `users` | Redirecting an owner's email before a reset |

The writes to `audit_logs` use an insert without returning the row, since the platform role cannot read it.

The configuration tables are readable by the platform role for the business it sets. They hold no balances or amounts: balances are sums of `account_entries`, which it cannot read. Bank name, last digits and notes of accounts are withheld by column, so the single-business seed selects only the granted columns.

## Tenant isolation implications

- RLS policies of existing tables do not change and apply to the new role too.
- `backend/test/tenancy.test.ts` keeps its rule for `tenant_id` tables. New tests cover the grant matrix and the `business_id` policies.
- Provisioning sets `app.tenant_id` to the ID of the business being created, inside its transaction.
- Creating a repeated business fails on the unique `code`, so no idempotency table is needed.

## Deploying to an existing installation

1. An operator creates `shop_erp_platform` (`NOSUPERUSER NOBYPASSRLS`) with a password and `CONNECT`: `01-roles.sh` runs only on an empty volume.
2. The migration fails without changing anything if the role is missing, because the schema owner may not create roles.
3. `staging.sh` expects the exact list of roles, and its `restore` grants `CONNECT` to named roles only. Both gain the new role in the same release, or a restored database keeps the API down. The restore rehearsal covers it.
4. Dumps then hold platform password hashes and encrypted TOTP secrets. The MFA key is kept apart, and must survive for a restore to work.
