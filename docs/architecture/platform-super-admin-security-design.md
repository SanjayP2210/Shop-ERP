# Platform Super Admin: Security Design

**Status: Proposed (2026-12-28). Not implemented.** Context: [architecture](platform-super-admin-architecture.md). Review history: [security review](platform-super-admin-security-review.md).

## Authorization boundaries

| Caller | `/api/v1/platform/**` | Business endpoints | Business records |
| --- | --- | --- | --- |
| Anonymous | Public platform routes only | Public routes only | No |
| Owner, admin, staff | `401` | By their permissions, in their business | Their business |
| Platform administrator | By platform permissions | `401` | No. Phase 2: only through an approved support grant |

No platform record grants a business permission, and no business record grants a platform permission. A platform session never becomes a business session: there is no exchange, no impersonation and no temporary membership.

## Tokens

Today a business access token is HS256 with `sub`, `sid` and `tid`; no issuer, audience or type is set or checked.

| Check | Business token | Platform token |
| --- | --- | --- |
| Algorithm | `HS256`, pinned | `HS256`, pinned |
| Signature key | `JWT_ACCESS_SECRET` | `PLATFORM_JWT_SECRET`; startup fails if equal |
| Issuer `iss` | `shop-erp/business-auth` | `shop-erp/platform-auth` |
| Audience `aud` | `shop-erp-business` | `shop-erp-platform` |
| Type (header `typ`) | `business-access+jwt` | `platform-access+jwt` |
| Lifetime `exp`, `iat` required | 15 minutes | 10 minutes |
| Claims | `sub`, `sid`, `tid` | `sub`, `sid`, `amr`; never `tid` |
| Session, on every request | In `sessions`: open, user `ACTIVE` | In `platform_sessions`: open, administrator `ACTIVE`, setup complete |
| Second factor | None today | The session's `mfa_verified_at`; the claim alone is not trusted |
| Context | Membership, role and business `ACTIVE` | Permissions from the role, read from the database |

Rejections, all `401`:

1. A business route refuses any token that fails one business check, so every platform token.
2. A platform route refuses any token that fails one platform check, so every business token.
3. A platform token carries no business, and `select-business` does not accept it.
4. The two refresh cookies have different names and paths, and each token exists only in its own table.

Each rejection rests on several independent checks (key, audience, issuer, type, session table), so one missed check does not open the door.

**Rollout.** Tokens issued before the new claims are refused once. The frontend already refreshes on `401`, and refresh tokens are unchanged, so nobody is signed out.

## Authentication

| Item | Design |
| --- | --- |
| Identifier | Email only |
| Password | 14 to 128 characters; the existing common and personal checks; Argon2id as today; no forced rotation |
| Second factor | TOTP (RFC 6238), mandatory. A code is accepted once. Secret encrypted with AES-256-GCM under `PLATFORM_MFA_KEY`, which is not in the database or its dumps |
| Recovery codes | Ten single-use codes, shown once, stored hashed |
| Sign-in | Password and code in one request; one answer for every failure |
| Refresh | Opaque, hashed, rotated; reuse revokes. Checks the session and the administrator again. Never raises what the session may do |
| Sign-out | Ends the session; "everywhere" ends all |
| Expiry | 30 minutes idle, 8 hours at most |
| Revocation | Deactivation, reset, password or factor change end sessions at once |
| Rate limit | Per address and account, stricter than business sign-in; also on setup, password change and step-up |
| Lockout | After 5 failures, a delay doubling from 1 to 15 minutes, stored in the database. Never permanent. Failed step-up codes count. Unlocked by another administrator or the server command |
| Step-up | A new TOTP code with the action (`X-Platform-Otp`) on every endpoint marked **S** in the [API design](platform-super-admin-api-design.md). Nothing is remembered. Recovery codes do not count |

### MFA recovery

- Signing in with a recovery code gives a **restricted session**: it can only replace the authenticator, read `me` and sign out. So a stolen recovery code list does not by itself give the platform; the password is needed too.
- Replacing the authenticator issues new recovery codes and ends other sessions.
- Without authenticator and codes, another administrator resets the account, or the [server command](../decisions/ADR-008-platform-bootstrap.md) is used. Never by email alone.

### Ways around the second factor, closed

No session comes from setup, password change or refresh without a verified factor. There is no "remember this device". The factor cannot be removed, only replaced.

## Administrator lifecycle

| Action | Who | Effect |
| --- | --- | --- |
| Create | An administrator with step-up, or the bootstrap command | `PENDING`, setup token; no access |
| Activate after setup | The person, with the token | `ACTIVE` |
| Disable | Another administrator | `INACTIVE`, all sessions ended |
| Enable again | Another administrator | `ACTIVE` if it has a password and factor, else `PENDING` |
| Revoke sessions, unlock | Another administrator | |
| Reset password and factor | Another administrator, or the server | Credential, codes and sessions deleted; `PENDING`, new token |
| Remove | Disable. Records are never deleted | |

- Nobody changes their own status or resets themself. At least one `ACTIVE` administrator remains; concurrent changes are serialised by a lock.
- There is one role, so nobody can raise their rights. The database role cannot update `role`.
- Without email, the administrator who creates or resets another one holds the link and could use it, and then act under that name. It gives no more rights, but it spoils attribution. The audit log records who issued the link.
- There is no two-person rule in this release.

## Privilege protection

| Principle | How |
| --- | --- |
| Deny by default | A platform route without a declared rule is refused; a database object without a grant is refused |
| Explicit checks | Every route names a permission, or is public or signed-in on purpose |
| Least privilege | Separate database role, column grants, [guards](platform-super-admin-database-design.md#guards) |
| IDOR | Every ID is looked up within its parent: an owner membership within the business of the path, and only if its role is owner |
| Business ID manipulation | Business endpoints take none (AD-22). Platform endpoints take one only for registry data. Support access takes the business from the grant |
| Separation of duties | The business approves support access. The server operator, not the API, recovers the last administrator |

## Owner accounts

| State | How known | The platform may |
| --- | --- | --- |
| Never set up | Member, no password | Before first activation: issue or revoke an invitation |
| Has a password | Credential exists | Disable or enable the membership. Never invite or reset |
| Membership disabled | By platform or by the business | Enable only what it disabled |
| Account disabled | `users.status` | Nothing; no screen changes it |
| Temporarily rate limited | Today's sign-in limit | Nothing |
| Forgot the password | Has a password | Nothing until password reset by email exists ([OD-03](platform-super-admin-architecture.md#open-decisions)) |

The first activation of a business is permanent. After it, the platform can never add a member or issue an invitation there, whatever happens to its owners.

### Invitation redemption

In one transaction: the token is live, its business is `ACTIVE`, the account is `ACTIVE` without a password, the membership is an active owner. Then the password is **inserted**, never updated; the token consumed; `first_activated_at` set; the email marked verified if it was delivered by email; and the business audit log written. No session is issued.

### What an invitation cannot protect against

The administrator who creates a business chooses who its first owner is, and with a manual link can redeem it. What limits the harm:

- A business that was never activated holds no business data.
- Once anyone activates it, no further invitation is possible, so the intended owner finds that they cannot, and reports it. The business is then suspended and created again.
- An administrator who redeems a link and passes the password on would keep knowing it. **Only email delivery to an address the administrator does not control prevents this**, and there is no password reset that would let the owner take it back until email exists.

So manual delivery is off unless it is switched on deliberately ([OD-03](platform-super-admin-architecture.md#open-decisions)).

## Browser

- Own host; host-only `Secure`, `HttpOnly`, `SameSite=Strict` cookie; the existing `Origin` and `X-CSRF-Protection` checks.
- Platform routes answer only on the platform host, business routes only on the business host. This stops browser cross-use; it is not authentication.
- Today's Content Security Policy; `Cache-Control: no-store`.
- Links carry the token in the URL fragment, which servers and proxies do not receive. The pages load no third-party code.

## Permission catalogue

| Code | Allows | Release |
| --- | --- | --- |
| `platform:dashboard:view` | Dashboard counts and health | MVP |
| `platform:businesses:view` | List and view businesses | MVP |
| `platform:businesses:create` | Create a business | MVP |
| `platform:businesses:suspend` | Suspend | MVP |
| `platform:businesses:reactivate` | Lift a suspension, reactivate | MVP |
| `platform:owners:view` | Owners of a business | MVP |
| `platform:owners:create` | Add an owner before first activation | MVP |
| `platform:owners:invite` | Issue and revoke invitations before first activation | MVP |
| `platform:owners:update` | Disable and enable an owner | MVP |
| `platform:users:view` | Platform administrators | MVP |
| `platform:users:manage` | Create, disable, enable, reset, unlock, end sessions | MVP |
| `platform:audit-logs:view` | Platform audit log | MVP |
| `platform:support-access:request`, `:view`, `:revoke` | Support grants | Phase 2 |
| `platform:monitoring:view` | Monitoring page | Phase 2 |
| `platform:subscriptions:view`, `:manage` | Plans and subscriptions | Future |

The platform cannot grant support access to itself: the business side gains the owner-only `ownership:approve-support-access`. There is no `platform:businesses:update` or `settings:manage` until there is something for them to do.

## Audit logging

The platform log is separate from business audit logs in table, writer, permission and screen ([ADR-009](../decisions/ADR-009-platform-audit-logging.md)).

| Recorded | Actions, all `platform.*` |
| --- | --- |
| Authentication | Sign-in success and failure, sign-out, refresh token reuse, lockout, failed step-up, refused permission |
| Credentials | Setup token issued, used, refused; password and factor changes; recovery code use; reset; unlock |
| Server commands | Bootstrap, recovery, unlock |
| Administrators | Create, disable, enable, sessions revoked |
| Businesses and owners | Create, suspend, lift, reactivate; owner add, disable, enable; invitation issue and revoke |
| Support (Phase 2) | Request, approval, refusal, cancel, revoke |

- Each entry: actor, action, target, business, time, outcome, request ID, IP address, reason, and the changed values from an allow-list.
- A change and its record commit together. **Failures and refusals are written in their own transaction**, so a rollback cannot remove them.
- Never recorded: passwords, codes, tokens, links, hashes, secrets, or what was typed into a failed sign-in.
- Nobody can change or delete entries through the application. The schema owner and the server operator can; off-host backups are the check. A fault in the platform process could insert false entries.

## Secrets

- New: `PLATFORM_JWT_SECRET`, `PLATFORM_MFA_KEY`, `PLATFORM_DATABASE_URL`, validated at startup.
- Monitoring returns states and versions only.

## Support access controls (Phase 2, not in the first release)

| Threat | Control |
| --- | --- |
| Permanent access | 5 to 240 minutes, constrained in the database and checked on every request. No extension |
| Privilege escalation | Areas map to view permissions only; no write route; read-only transaction |
| Other businesses | The business comes from the grant; RLS applies |
| Missing records | The access record is committed before the response |
| Reuse | State and expiry read on each request; tied to the requesting session, so 8 hours is the outer bound |
| Self-approval | Only an owner of the business approves; the platform role cannot set `APPROVED` |

No emergency override.

## Security requirements

| ID | Requirement | Acceptance criteria |
| --- | --- | --- |
| SR-01 | Business users cannot use platform endpoints | Every non-public platform route answers `401` to owner, admin and staff tokens |
| SR-02 | Token separation | Each business route refuses a platform token; a token with a wrong key, issuer, audience, type or table is refused on both sides |
| SR-03 | Routes fail closed | An inventory test fails for a platform route without a platform rule, and the reverse |
| SR-04 | No direct access to business records | The [database tests](platform-super-admin-database-design.md#proof-by-tests) pass |
| SR-05 | The business role cannot touch platform identity | Select and insert on platform tables are denied, except the Phase 2 support decision |
| SR-06 | Tenant isolation is unchanged | The existing isolation tests pass |
| SR-07 | A second factor is required | No session without a verified factor; a used code is refused; a recovery-code session can only replace the authenticator |
| SR-08 | Guessing is limited | The sixth failure is delayed; answers do not reveal whether an account exists |
| SR-09 | Revocation is immediate | The next request after disabling, sign-out or reset is refused |
| SR-10 | One first administrator | A second or concurrent bootstrap changes nothing; none is possible after any setup completed |
| SR-11 | No plaintext credentials | No password, code or token in the database, logs, audit values or process arguments |
| SR-12 | Every change and refusal is audited | A test per endpoint finds the record; a failed audit write leaves no change; a refused action leaves a record |
| SR-13 | No administrator chooses a password for another account through the API | No endpoint accepts one; redemption only inserts |
| SR-14 | Suspension is effective | Members are refused at once; neither the business role nor `business:reactivate` lifts it |
| SR-15 | An activated business is closed to the platform | After first activation, adding a member, inviting and changing its configuration are refused by the API and the database |
| SR-16 | Support access expires and is revocable | Refused after expiry, revocation and sign-out |
| SR-17 | Support access is read-only and recorded | No support route changes data; each request has a record |
| SR-18 | Step-up is enforced | A marked action without a new code answers `403 STEP_UP_REQUIRED` |
| SR-19 | Invitations are single-use | A used, revoked or expired token, or one for an account with a password, is refused |
| SR-20 | No IDOR | An ID of another business or a non-owner in a path answers `404` |
| SR-21 | Audit records cannot be altered | Update, delete and truncate are refused to every application role |
