# Platform Super Admin: Security Design

**Status: Proposed (2026-12-28). Not implemented.** Context: [architecture](platform-super-admin-architecture.md).

## Authorization boundaries

| Caller | `/api/v1/platform/**` | Business endpoints | Business records |
| --- | --- | --- | --- |
| Anonymous | Sign-in, refresh, sign-out, setup only | Public routes only | No |
| Owner, admin, staff | `401` | By their permissions, in their business | Their business |
| Platform administrator | By platform permissions | `401` | Only through an approved support grant |

A platform token is refused on a business route with `401`, not `403`: it is not a valid token there. No platform record grants a business permission, and no business record grants a platform permission.

## Authentication

| Item | Design |
| --- | --- |
| Identifier | Email only |
| Password | 14 to 128 characters; the existing common and personal password checks; Argon2id as today; no forced rotation |
| Second factor | TOTP (RFC 6238), mandatory. A code is accepted once. Secret encrypted with AES-256-GCM using `PLATFORM_MFA_KEY`, which is not in the database or its dumps |
| Recovery codes | Ten single-use codes, shown once, stored hashed |
| Sign-in | Password and code in one request, one answer for every failure |
| Access token | At most 10 minutes, in memory, own key, audience `shop-erp-platform` |
| Refresh token | As for business sessions: opaque, hashed, rotated, reuse revokes |
| Session | 30 minutes idle, 8 hours at most, checked on every request |
| Rate limit | Per address and per account, stricter than business sign-in |
| Lockout | After 5 failures, a delay that doubles from 1 to 15 minutes, stored in the database. Never permanent, so that knowing an email does not lock an administrator out for good. An operator can clear it |
| Revocation | Sign-out, sign-out everywhere, deactivation, password or factor reset end sessions at once |
| Step-up | A new TOTP code sent with the action itself (`X-Platform-Otp`), for every endpoint marked **S** in the [API design](platform-super-admin-api-design.md). No time window is remembered |
| Recovery | Another administrator issues a setup link. If there is none, `platform:recover-admin` on the server. Never by email alone |

## Browser

- Own host, host-only `Secure`, `HttpOnly`, `SameSite=Strict` cookie, the existing `Origin` and `X-CSRF-Protection` checks.
- The API answers platform routes only for the configured platform host, and business routes only for the business host.
- The same Content Security Policy as today; `Cache-Control: no-store` on platform responses.
- Setup links carry the token in the URL fragment, which is not sent to servers or logged, and expire within 24 hours.

## Permission catalogue

| Code | Allows | Release |
| --- | --- | --- |
| `platform:dashboard:view` | Dashboard | MVP |
| `platform:businesses:view` | List and view businesses | MVP |
| `platform:businesses:create` | Create a business with its owner | MVP |
| `platform:businesses:suspend` | Suspend. Step-up | MVP |
| `platform:businesses:reactivate` | Lift a suspension, reactivate. Step-up | MVP |
| `platform:owners:view` | Owners of a business | MVP |
| `platform:owners:create` | Add an owner to a business without an active one. Step-up | MVP |
| `platform:owners:update` | Disable and enable an owner membership. Step-up | MVP |
| `platform:owners:reset-password` | Issue a setup or reset link. Step-up | MVP |
| `platform:users:view` | Platform administrators | MVP |
| `platform:users:manage` | Invite, activate, deactivate, reset, end sessions. Step-up | MVP |
| `platform:audit-logs:view` | Platform audit log | MVP |
| `platform:support-access:request` | Request a grant and use it | Phase 2 |
| `platform:support-access:view` | See all grants | Phase 2 |
| `platform:support-access:revoke` | Revoke any grant | Phase 2 |
| `platform:monitoring:view` | Monitoring page | Phase 2 |
| `platform:subscriptions:view`, `platform:subscriptions:manage` | Plans and subscriptions | Future |

Changes to the suggested list:

- `support-access:grant` is removed: the platform does not grant access to itself. The business side gains `ownership:approve-support-access`, an owner-only permission of the business catalogue.
- `businesses:activate` and `deactivate` became `reactivate` and `suspend`, to match the [lifecycle](../requirements/platform-super-admin-requirements.md#business-lifecycle). Deactivation stays the owner's action.
- `businesses:update` and `settings:manage` are left out until there is something for them to do. The profile belongs to the business.

Invariants: nobody changes their own role or status; at least one administrator stays active; an invitation gives no access before password and factor are set.

## Support access controls

| Threat | Control |
| --- | --- |
| Permanent access | Duration of 5 to 240 minutes, checked in the database by a constraint and on every request. No extension |
| Privilege escalation | The grant lists areas; the guard maps them to view permissions only. No write route, read-only transaction |
| Other businesses | The business comes from the grant, never from the request; RLS applies |
| Missing records | The access record is committed before the response |
| Reuse of an expired grant | State and expiry are read on each request; a grant is also tied to the session that requested it, and ends with it |
| Self-approval | Only an owner membership of that business can approve |

A grant ends with its platform session, so an 8 hour session is the outer bound. If the owner approves after the administrator signed out, a new request is needed.

## Secrets and logging

- New secrets: `PLATFORM_JWT_SECRET`, `PLATFORM_MFA_KEY`, `PLATFORM_DATABASE_URL`. Validated at startup, which fails if the two signing keys are equal.
- Never logged or audited: passwords, codes, tokens, links, hashes, TOTP secrets.
- Monitoring returns states and versions, never connection strings, host names of internal services, environment values or stack traces.

## Security requirements

| ID | Requirement | Acceptance criteria |
| --- | --- | --- |
| SR-01 | Business users cannot use platform endpoints | Every platform route answers `401` to tokens of owner, admin and staff |
| SR-02 | Platform tokens are not business tokens | Every business route answers `401` to a platform token, and a token signed with the wrong key or audience is refused on both sides |
| SR-03 | Routes fail closed | A route inventory test fails for a platform route without a platform rule, and for the reverse |
| SR-04 | The platform cannot read business records | As `shop_erp_platform`, a select on each operational table is denied by PostgreSQL. A test compares the grants with an exact list |
| SR-05 | The tenant role cannot touch platform identity | As `shop_erp_app`, select and insert on platform identity tables, and reading platform audit records, are denied. The only insert allowed is an owner's support decision for its own business (Phase 2) |
| SR-06 | Tenant isolation is unchanged | The existing isolation tests pass; business A stays invisible to business B |
| SR-07 | A second factor is required | No session is created without a valid code; a used code is refused |
| SR-08 | Guessing is limited | The sixth failure within the window is delayed; the response does not reveal whether the account exists |
| SR-09 | Revocation is immediate | The next request after deactivation, sign-out or reset is refused |
| SR-10 | Bootstrap cannot add a second administrator | A second or concurrent run changes nothing and exits with an error |
| SR-11 | No plaintext credentials | No password, code or token appears in the database, logs, audit values or process arguments |
| SR-12 | Every platform change is audited | For each changing endpoint, a test finds the platform record, and the business record where a business is affected; a failed audit write leaves no change |
| SR-13 | No administrator chooses another's password | No endpoint accepts a password for another account |
| SR-14 | Suspension is effective | Members of a suspended business are refused at once; `business:reactivate` does not lift it |
| SR-15 | Owners cannot be silently added | While a business has an activated owner, adding an owner or issuing an owner setup link is refused; a membership deactivated by the business cannot be enabled by the platform |
| SR-16 | Support access expires and is revocable | Requests after expiry, after revocation and after sign-out are refused |
| SR-17 | Support access is read-only and complete | No support route changes data; each request has an access record |
| SR-18 | Step-up is enforced | A sensitive action without a fresh code is refused with `403 STEP_UP_REQUIRED` |
