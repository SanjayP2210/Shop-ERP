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
| Revocation | Deactivation, reset, password or factor change end sessions at once, including one that is just being opened ([order](#sign-in-and-revocation-at-the-same-moment)) |
| Rate limit | Per address and account, stricter than business sign-in; also on setup, password change and step-up |
| Lockout | After 5 failures, a delay doubling from 1 to 15 minutes, stored in the database. Never permanent. Failed step-up codes count. Unlocked by another administrator or the server command |
| Step-up | A new TOTP code with the action (`X-Platform-Otp`) on every endpoint marked **S** in the [API design](platform-super-admin-api-design.md). Nothing is remembered. Recovery codes do not count |

### Sign-in and revocation at the same moment

A sign-in that checked the old credential must not open a session after a revocation, and a setup link must not outlive one. So each operation below **first locks the row of the administrator whose sign-in, credential or status it concerns** in `platform_administrators` with `FOR NO KEY UPDATE`, in a `READ COMMITTED` transaction, holds it until it commits, and reads everything it checks in **new statements after it has the lock**. That row always exists, also before setup, when there is no credential.

| Operation | Under the lock |
| --- | --- |
| Sign-in, with a TOTP or a recovery code | Password hash unchanged since it was verified, account `ACTIVE`, no lockout. Then check the code, mark it used and insert the session. A failure is counted and committed |
| Step-up | Check the code and mark it used. Committed by itself **before** the action, so that no transaction holds the rows of two administrators and two who act on each other cannot deadlock. A code is spent even if the action then fails |
| Setup, start and completion | Account `PENDING`, and the token still there, the same and not expired. Completion creates the credential, sets `ACTIVE` and deletes the token |
| Start and confirmation of a new authenticator, password change, new recovery codes | Session still open. Make the change, then end sessions where the operation does |
| Sign-out everywhere, revoking sessions | End the sessions |
| Disabling, reset, enabling, recovery command | Change the status, credential or token, then end the sessions |
| Reissuing a setup link (bootstrap command) | Account still `PENDING`. Replace the token |
| Unlocking | Clear the lockout |

Whichever comes second sees what the first committed: a revocation ends the new session, and a sign-in or setup that comes later is refused with its usual answer. Passwords are hashed before the lock is taken, so that slow hashing does not hold it. An operation that also needs the lock for the last administrator takes that one first.

Business sign-in uses the same idea for password changes only: it locks the credential and does not read the account's status again. That is existing behaviour and not part of this design.

### Replacing the authenticator

The working authenticator stays in force until the new one is proven. The new secret waits in `platform_mfa_replacements`, apart from the active one, encrypted under the same separately kept key.

| Step | Rule |
| --- | --- |
| Start | Password, and a current code (a restricted recovery session needs only the password). Locks the [administrator's row](#sign-in-and-revocation-at-the-same-moment), then creates or replaces the one pending secret, bound to this session, for 10 minutes |
| Confirm | A code of the **new** authenticator, in the same open session. Takes the same lock and checks the pending row again |
| Success, one transaction | New secret becomes active, its code marked used, new recovery codes, pending row deleted, **every session ended** including this one, audit record |
| Wrong code | Counted and committed; after 5 the pending row is deleted. The old authenticator is unchanged |
| Abandoned | Refused once expired; deleted at the next start or sign-in, and by the [cleanup](platform-super-admin-database-design.md#cleanup-of-platform-sessions) |
| Cancelled | Sign-out, password change, reset or disabling deletes it |

A second start replaces the first, whose confirmation then fails. If confirmation keeps failing, sign in with the old authenticator, or with another recovery code, and start again. Recovery codes change only on success.

### MFA recovery

- Signing in with a recovery code gives a **restricted session**: it can only replace the authenticator, read `me` and sign out. A recovery code is useless without the password.
- Without authenticator and codes, another administrator resets the account, or the [server command](../decisions/ADR-008-platform-bootstrap.md) is used. Never by email alone.

### Ways around the second factor, closed

No session comes from setup, password change or refresh without a verified factor. There is no "remember this device". The factor cannot be removed, only replaced.

## Administrator lifecycle

| Action | Who | Effect |
| --- | --- | --- |
| Create | An administrator with step-up, or the bootstrap command | `PENDING`, setup token; no access |
| Activate after setup | The person, with the token | `ACTIVE`, only from `PENDING` |
| Disable | Another administrator | `INACTIVE`, all sessions ended, any setup token deleted |
| Enable again | Another administrator | `ACTIVE` if it has a password and factor, else `PENDING` without a token: a reset issues a new one |
| Revoke sessions, unlock | Another administrator | |
| Reset password and factor | Another administrator, or the server | Credential, codes and earlier token deleted, sessions ended; `PENDING`, new token |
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
| Has a password | Credential exists | Disable or enable the membership. No invitation and no reset |
| Membership disabled | By platform or by the business | Enable only what it disabled |
| Account disabled | `users.status` | Nothing; no screen changes it |
| Temporarily rate limited | Today's sign-in limit | Nothing |
| Forgot the password | Has a password | Nothing until password reset by email exists ([OD-03](platform-super-admin-architecture.md#open-decisions)) |

The first activation of a business is recorded once. After it, the platform API and the platform database role are refused when they add a member or issue an invitation there ([limits](platform-super-admin-database-design.md#guards)).

### Invitation redemption

The business row is locked, activation and the token are checked again under the lock, the password is **inserted**, never updated, and activation revokes every other invitation and deactivates every other membership of that business ([steps](platform-super-admin-database-design.md#redemption-and-first-activation)). No session is issued.

Safeguards of the token: 256 random bits from the existing `createToken`, only its hash stored, and the hash never in a response, log or audit entry. There is no attempt counter on an invitation, because a wrong token matches no row; the rate limit per address protects the public endpoint, and a password is hashed only after a live invitation was found. The request names no business: it comes from the invitation, which can never change its business or user.

### Manual links are for tests only

A manual link lets whoever holds it set the owner's password, and then hand that password over while still knowing it. Therefore:

- **Forbidden for any real business, and never enabled in production.** This is not a workaround that can be accepted in writing.
- Allowed only in an isolated test environment holding synthetic data.
- The setting `DEPLOYMENT_ENVIRONMENT` decides: `production`, `staging` or `test`, written exactly so. It is optional, and unset means `production`. **Startup fails** for any other value, and if `PLATFORM_MANUAL_INVITATIONS` is on in anything but `test`. `NODE_ENV` cannot decide this: staging runs with `production`.
- **Redeeming checks it too.** An invitation with `MANUAL` delivery is refused outside `test`, with the same answer as an unknown token. So a link does not work in a copy of a test database either.
- `staging.sh` writes `DEPLOYMENT_ENVIRONMENT=staging`, and refuses to start or release with `test` or with the switch on.
- With the switch on, every start logs a warning that manual links are enabled and that the server must not hold real data or be reachable from the internet.
- This guards against mistakes. It does not restrain someone who controls the server, and a server started without `staging.sh` that is wrongly labelled `test` is only warned about.

Staging is reachable from the internet, so it is not treated as isolated. Without an approved delivery method, the portal can create no business outside a test environment.

### Email invitations

Single use, 24 hours, only a hash stored, sent to the address on the account. The administrator does not receive the link.

| It does | It does not |
| --- | --- |
| Keep the link from the administrator and verify that the address is reachable | Prove who owns the address: the administrator types it, and could give one they control |

So it reduces the risk and does not remove it. Further controls to decide with [OD-03](platform-super-admin-architecture.md#open-decisions): the address confirmed by the business through a second channel, and every administrator told of a new owner. It needs approval of email itself, a provider, outbound network access and no token kept in a queue in plain text.

### Claim codes (a proposal, not approved)

For owners without email. **The order matters.** A code handed out before the password is set, and able to set one, would be a manual link under another name. So:

1. The administrator tells the owner, in person or by phone, to open the public claim page.
2. The owner enters their name and email and chooses a password there.
3. The page shows a short code once. Nothing can sign in yet.
4. The owner reads the code to the administrator through a channel on which the administrator can recognise them.
5. The administrator enters it on the business, sees the name and email, and confirms. Account, membership, password and first activation are created together.

The administrator never receives or chooses the owner's password. Requirements before it could be approved: at least 40 random bits, stored hashed, 30 minutes, few attempts, single use, one business; a rate limited public page that does not reveal whether an email exists; a written rule for recognising the caller; audit of claim and binding; and a binding step that does **not** give the platform database role the right to write a password, which is not designed. Remaining risks: the administrator can still pose as the owner with a claim of their own (the real owner then finds the business taken), and an attacker can talk an administrator into accepting theirs.

### What invitations cannot protect against

The administrator who creates a business decides who its first owner is, by any method. What limits it: a business never activated holds no data, and after activation the platform cannot add another. An intended owner who finds the business already taken must report it; reusing their email then needs [NF-05](platform-super-admin-security-review.md#risk-register). Someone who does hold another's password loses it only when that person uses the existing change password, which also ends other sessions.

## Ending business access of existing sessions

**Decided by the maintainer on 2026-12-28. Not built: R-E builds it and so closes [NF-06](platform-super-admin-security-review.md#risk-register).** Suspending a business, closing it (its owner sets it to `INACTIVE`) and disabling a member each end the access of existing sessions **for good**. Reactivating, reopening or enabling again does not bring it back: the person signs in again.

Three things are kept apart:

| | Question | Decided by | Affected by these events |
| --- | --- | --- | --- |
| Account-level authentication | Who is it? | The session: open, account active | No. Signing in works, and the session stays open |
| Business-level authorization | May this person work in this business now? | Business `ACTIVE` and activated, membership `ACTIVE`, role | Yes, while suspended, closed or disabled |
| Business-specific session validity | Is **this session** new enough for this business? | The controls below | Yes, for good |

A request needs all three. The third is what is missing today.

Today a session belongs to a user. The business is chosen after sign-in and can be switched, and every request reads the session and the membership again. A status check alone refuses a suspended business, and lets the same sessions in again afterwards.

| | A. Revoke the sessions | B1. Generation number stored in the session | B2. `sessions_valid_after` (approved) |
| --- | --- | --- | --- |
| How | Suspending sets `revoked_at` | Suspending raises the number of the business; a session with another number is refused | Suspending moves a time on the business; a session **created** at or before it is refused there |
| Security | Misses sessions that have another business selected, or none, unless every member is signed out everywhere | A number stored when the business is selected lets an old session select again and get the new number. Safe only with one stored per session and business | Covers every session, whatever it has selected. An old one can never qualify, because its creation time never changes |
| Database | No column, but the platform role needs `UPDATE` on `sessions`, which [ADR-011](../decisions/ADR-011-platform-tenant-data-isolation.md) denies | A column on the business and a new table | One column. `sessions.created_at` exists |
| Cost per request | None | One more lookup | None: both rows are read already |
| Sign-in at the same moment | Survives if it commits after the revocation, unless sign-in also locks the business | Depends on when the number is read | Refused by its creation time, whenever it commits |
| Failure | Safe in one transaction | Safe in one statement | Safe in one statement |

### Controls

| Control | Set when | Refuses in that business | Status |
| --- | --- | --- | --- |
| 1. `businesses.sessions_valid_after` | The business is suspended or closed | Sessions created at or before it | Approved: [OD-18](platform-super-admin-architecture.md#decided) for suspension, extended to closure |
| 2. Reactivation time of the business | The business becomes `ACTIVE` again, from either status and by any way, `business:reactivate` included | Sessions created at or before it, so also those opened **while** it was suspended or closed | Behaviour required by the maintainer. Storage: [OD-19](platform-super-admin-architecture.md#open-decisions) |
| 3. Membership time | A membership is disabled, and again when it is enabled | Sessions of **that member** created at or before it | Behaviour required by the maintainer. Storage: OD-19 |

Why control 1 is not enough: reactivation does not reset it, so a session opened during a suspension is newer than it and would work after reactivation. And it belongs to the whole business: using it for one member would sign everyone out. OD-18 itself is unchanged.

A session may use a business only if it is newer than **every** time that is set. An empty time means that the event never happened.

### Rules

- The database sets each time in the **same statement** as the status change, after the row is locked. Neither changes without the other, whichever code path makes the change.
- All times are UTC and come from the database clock (`clock_timestamp()`), never from the API. R-E has to make sure of this for `sessions.created_at`.
- The creation time of a session never changes. Refreshing keeps the session, so it cannot revive anything. A trigger refuses a change by any role.
- **Nothing resets a time:** it is never cleared or moved back. Reactivation leaves `sessions_valid_after` as it is.
- One function decides on session validity: on every request, when selecting or switching a business, and for the list of businesses. It reads rows that each request reads already.
- Only that business, or that membership, is concerned. The user's other businesses stay open in the same session, and the user is told to sign in again for this one.
- The moment of an event is its stored time. A sign-in after a stored reactivation time counts as after it. The status change is therefore the last change before the commit.
- A membership is never deleted, only disabled, or its time would be lost. The application does not delete any today; R-E makes sure that its database role cannot.
- A request that passed the check before the event committed may finish.
- Platform sessions belong to no business and are not ended. Support grants of Phase 2 must end too (C-8).

What this does not cover: disabling the whole **account** (`users.status`) and enabling it again. No screen or endpoint does that today. Whoever adds one has to end the sessions of the account.

### Clock rollback

This applies to all three controls. A clock set back after an event changes nothing for old sessions: both times are stored. A clock set back **before** an event is the danger, because the stored time could then lie before the creation of an existing session. Therefore:

- The stored time is the **latest** of the database clock, its own earlier value, and the latest creation time of any session so far. So it is never earlier than an existing session.
- If that latest time cannot be read, the change of status fails and nothing changes. Whoever asked for it sees the error.
- **Fail closed:** while the clock is behind the stored time, new sessions are refused in that business, or for that member, too, until the clock has passed it. Access is lost for a while; no old session is let in.
- The platform role may not read `sessions`, and [ADR-011](../decisions/ADR-011-platform-tenant-data-isolation.md) stays as it is. R-E therefore needs a record of the latest session time that each of these events can read, updated under a lock by each sign-in. Its form is part of the R-E migration design, which is not written.

Operational controls, to be added to the runbook with R-E:

- Time synchronisation on the database host that corrects gradually, with an alert on drift or loss of synchronisation.
- Nobody sets the clock back while the API runs. After a jump, or after resuming a VM snapshot, check the clock before starting the API.
- A stored time that lies in the future, from a clock that was ahead, is corrected by a reviewed operator procedure, not by the application.
- Restoring a dump from before an event also loses the event and its time: that is [NF-07](platform-super-admin-security-review.md#risk-register).

### Acceptance scenarios of SR-24

All are tests of R-E. "Old" means created before the event.

| # | Scenario |
| --- | --- |
| 1 | Suspension: an old session is refused during it and after reactivation |
| 2 | Closure by the owner: an old session, the owner's own included, is refused while closed and after reopening, by the portal and by `business:reactivate` |
| 3 | Disabling a member: an old session of that member is refused while disabled and after enabling again. Other members of the business are not affected |
| 4 | Another business of the same user stays accessible in the same session, in 1, 2 and 3 |
| 5 | A session opened **during** a suspension or closure, or while the member is disabled, works in other active businesses, is refused in this one, and is still refused after reactivation or enabling |
| 6 | A sign-in after reactivation, reopening or enabling gives access |
| 7 | Refreshing, during or after the event, does not restore access |
| 8 | Selecting or switching to the business does not restore access, whatever the session had selected before |
| 9 | Sign-in, refresh and selecting a business, each held open across each event and across its reversal, leave no old session valid. Two events at the same moment do not either |
| 10 | With the clock set back before the event, after it, and before its reversal, no old session works |
| 11 | An event that fails at any step, the audit record included, changes neither status nor time |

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

- Each entry: actor, action, target, business, time, outcome, request ID, reason, and the changed values from an allow-list. An IP address is **not collected** until a privacy and legal review allows it ([OD-08](platform-super-admin-architecture.md#decided)).
- No record is deleted automatically. The retention period is a production policy still to be set.
- A change and its record commit together. **Failures and refusals are written in their own transaction**, so a rollback cannot remove them.
- Never recorded: passwords, codes, tokens, links, hashes, secrets, or what was typed into a failed sign-in.
- Nobody can change or delete entries through the application. The schema owner and the server operator can; off-host backups are the check. A fault in the platform process could insert false entries.

## Secrets

- New secrets: `PLATFORM_JWT_SECRET`, `PLATFORM_MFA_KEY`, `PLATFORM_DATABASE_URL`. New settings: `DEPLOYMENT_ENVIRONMENT`, `PLATFORM_MANUAL_INVITATIONS`. All are validated at startup. None is added in R-A: `PLATFORM_DATABASE_URL` waits for [OD-16](platform-super-admin-architecture.md#open-decisions).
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
| SR-09 | Revocation is immediate | The next request after disabling, sign-out, revoking or reset is refused, also in a session whose sign-in overlapped it. A setup link of a disabled or reset account is refused |
| SR-10 | One first administrator | A second or concurrent bootstrap changes nothing; none is possible after any setup completed |
| SR-11 | No plaintext credentials | No password, code or token in the database, logs, audit values or process arguments |
| SR-12 | Every change and refusal is audited | A test per endpoint finds the record; a failed audit write leaves no change; a refused action leaves a record |
| SR-13 | No administrator chooses a password for another account through the API | No endpoint accepts one; redemption only inserts |
| SR-14 | Suspension is effective | Members are refused at once; neither the business role nor `business:reactivate` lifts it |
| SR-24 | Suspension, closure and disabling a member end business access for good | A session opened before or during one of them is refused in that business, also after it is reversed; a new sign-in is needed. Other businesses are not affected. The eleven [scenarios](#acceptance-scenarios-of-sr-24) pass, clock rollback included. Not built ([NF-06](platform-super-admin-security-review.md#risk-register)) |
| SR-15 | An activated business is closed to the platform role and API | After first activation, adding a member, inviting and changing its configuration are refused, also when attempted in parallel with activation. Of what the platform prepared before, no invitation and no membership but the redeemer's stays active; the configuration stays. Nobody can use a business that was never activated |
| SR-16 | Support access expires and is revocable | Refused after expiry, revocation and sign-out |
| SR-17 | Support access is read-only and recorded | No support route changes data; each request has a record |
| SR-18 | Step-up is enforced | A marked action without a new code answers `403 STEP_UP_REQUIRED` |
| SR-19 | Invitations work once, before activation only | A used, revoked or expired token, one for an account with a password or for an activated business is refused; revoked and used marks cannot be cleared, nor expiry extended |
| SR-20 | No IDOR | An ID of another business or a non-owner in a path answers `404` |
| SR-21 | Audit records cannot be altered | Update, delete and truncate are refused to every application role |
| SR-22 | Replacing an authenticator is safe | The old one works until the new one is confirmed; failure, expiry and a second start change nothing active; success ends all sessions, one being opened at that moment included, and is audited |
| SR-23 | Manual links exist only in tests | Outside `test`, unset and misspelt values included: startup fails with the switch on, no link is returned and none can be redeemed. `staging.sh` refuses `test` |
