# Platform Super Admin: API Design

**Status: Proposed (2026-12-28). None of these endpoints exists.** Context: [security design](platform-super-admin-security-design.md).

## Conventions

As in [Backend foundation](backend-foundation.md#requests-and-responses): prefix `/api/v1`, the success envelope `{ success, message, data, meta }`, the error body with `code`, `errors` and `requestId`, DTOs that reject unknown fields, lists with `page`, `pageSize` (at most 100) and `total`, date filters `from` and `to`. Paths below start with `/api/v1/platform`.

**Access** column: `public` (no token; same-origin or CSRF check and rate limit), `signed-in` (any administrator), or the permission without its `platform:` prefix. **S** means a new TOTP code. A route with none of these is refused.

| Status and code, on every signed-in route | Meaning |
| --- | --- |
| `400 VALIDATION_FAILED` | Invalid input |
| `401 UNAUTHORIZED` | No valid platform token or session |
| `403 FORBIDDEN` | Permission missing |
| `403 STEP_UP_REQUIRED` | **S** without a valid code |
| `403 MFA_REPLACEMENT_REQUIRED` | Restricted session after a recovery code |
| `429 TOO_MANY_REQUESTS` | Rate limit |

Every change and refusal is written to the platform audit log; **B** marks changes also written to the business's audit log. A "reason" is 1 to 500 characters without control characters.

## A. Authentication

| Endpoint | Access | Body | `data` | Errors |
| --- | --- | --- | --- | --- |
| `POST /auth/login` | public | `email`, `password`, `code` or `recoveryCode` | `accessToken`, `tokenType`, `expiresIn`, `administrator`, `permissions`, `restricted` | `401 INVALID_CREDENTIALS` for every failure |
| `POST /auth/refresh` | public, cookie and CSRF header | none | As sign-in | `401 SESSION_ENDED`, `409 REFRESH_CONFLICT` |
| `POST /auth/logout` | public, cookie and CSRF header | none | `null` | |
| `POST /auth/logout-all` | signed-in | none | `null` | |
| `GET /auth/me` | signed-in, also restricted | | `administrator`, `permissions`, `restricted` | |
| `POST /auth/change-password` | signed-in **S** | `currentPassword`, `newPassword` | `null` | `400` as for business users |
| `POST /auth/recovery-codes` | signed-in **S** | none | New `codes`, once | |
| `POST /auth/mfa/start` | signed-in **S**, also restricted (no code then) | `password` | `totpUri`, `expiresAt`; replaces any pending one | `400` |
| `POST /auth/mfa/confirm` | signed-in, also restricted | `code` of the new authenticator | `recoveryCodes`; all sessions end | `400 MFA_CODE_INVALID`, `409 MFA_REPLACEMENT_EXPIRED` |
| `POST /auth/setup/start` | public | `token` | `totpUri` | `400 SETUP_TOKEN_INVALID` |
| `POST /auth/setup/complete` | public | `token`, `password`, `code` | `recoveryCodes`; no session | `400 SETUP_TOKEN_INVALID`, `VALIDATION_FAILED` |

## B. Dashboard

| Endpoint | Access | `data` |
| --- | --- | --- |
| `GET /dashboard` | `dashboard:view` | `businesses` (`total`, `active`, `inactive`, `suspended`, `awaitingOwner`), `users` (`total`, `enabled`), `administrators` (`total`, `active`), `health`; `recentActivity` only with `audit-logs:view` |

"Enabled" users have status `ACTIVE`. No last sign-in is stored, so activity over time is not offered.

## C. Businesses

| Endpoint | Access | Body or query | `data` | Errors | Audit |
| --- | --- | --- | --- | --- | --- |
| `GET /businesses` | `businesses:view` | `search`, `status`, `awaitingOwner`, `from`, `to`, `sortBy` (`name`, `createdAt`), `sortOrder` | `id`, `code`, `name`, `status`, `createdAt`, `firstActivatedAt` | | |
| `GET /businesses/:businessId` | `businesses:view` | | Profile, `timezone`, `currency`, `status`, dates, `memberCount` | `404 BUSINESS_NOT_FOUND` | |
| `POST /businesses` | `businesses:create` and `owners:create` and `owners:invite`, **S** | `code` (1 to 30, `A-Z 0-9 -`), `name`, `timezone`, `currency` (`INR`), optional profile fields; `owner`: `name`, `email` | `201`: business, owner, `invitation` | `409 BUSINESS_CODE_EXISTS`, `409 OWNER_ACCOUNT_EXISTS`, `409 INVITATION_DELIVERY_UNAVAILABLE` | **B** |
| `POST /businesses/:businessId/suspend` | `businesses:suspend` **S** | `reason` | Business | `404`, `409 ALREADY_SUSPENDED` | **B** |
| `POST /businesses/:businessId/reactivate` | `businesses:reactivate` **S** | `reason`, `expectedStatus` (`SUSPENDED` or `INACTIVE`) | Business, with the status it returns to | `404`, `409 ALREADY_ACTIVE`, `409 STATUS_CHANGED` | **B** |

- `invitation`: `delivery`, `expiresAt`, and `link` **only for `MANUAL` delivery, which exists only in a `test` environment** ([rules](platform-super-admin-security-design.md#manual-links-are-for-tests-only)).
- [Claim codes](platform-super-admin-security-design.md#claim-codes-a-proposal-not-approved) are not approved, so no endpoint for them is specified.
- An owner's email is required, so that it can be verified. Phone-only owners are not created by the platform.
- `OWNER_ACCOUNT_EXISTS`: an existing account is not made owner of another business without its holder's acceptance (AD-23). Not in the MVP.
- `reactivate` lifts a suspension or undoes the owner's deactivation. It touches no membership. `expectedStatus` is the status the administrator saw: without it, a repeated request could first lift a suspension to `INACTIVE` and then also undo the owner's deactivation.
- `suspend` also sets `sessions_valid_after`. `reactivate` does not change it, and records the time of the reactivation, so that sessions opened meanwhile stay refused.
- `suspend` and `reactivate` lock the business row and read the status again. A second suspension answers `409` and leaves `status_before_suspension` as it is.
- Profile fields are validated as on the business profile endpoints.

## D. Owners

| Endpoint | Access | Body | `data` | Errors | Audit |
| --- | --- | --- | --- | --- | --- |
| `GET /businesses/:businessId/owners` | `owners:view` | | `membershipId`, `name`, `email`, `membershipStatus`, `accountStatus`, `passwordSet`, `emailVerified`, open invitation without its token | `404` | |
| `POST /businesses/:businessId/owners` | `owners:create` and `owners:invite`, **S** | `name`, `email`, `reason` | `201`: owner, `invitation` | `409 BUSINESS_ACTIVATED`, `409 OWNER_ACCOUNT_EXISTS` | **B** |
| `POST /businesses/:businessId/owners/:membershipId/invitations` | `owners:invite` **S** | `reason` | `invitation`; earlier ones are revoked | `404`, `409 BUSINESS_ACTIVATED`, `409 PASSWORD_ALREADY_SET`, `409 INVITATION_DELIVERY_UNAVAILABLE` | **B** |
| `POST /businesses/:businessId/owners/:membershipId/invitations/revoke` | `owners:invite` **S** | `reason` | `null` | `404` | **B** |
| `POST /businesses/:businessId/owners/:membershipId/disable` | `owners:update` **S** | `reason` | Owner; open invitation revoked | `404 OWNER_NOT_FOUND`, `409 LAST_OWNER` | **B** |
| `POST /businesses/:businessId/owners/:membershipId/enable` | `owners:update` **S** | `reason` | Owner | `404`, `409 NOT_DISABLED_BY_PLATFORM` | **B** |

At first activation only the owner who redeemed keeps an active membership; any other is deactivated and has [no way to a password yet](platform-super-admin-database-design.md#redemption-and-first-activation). `:membershipId` must be an owner membership of `:businessId`, else `404`. After first activation, `LAST_OWNER` keeps one owner that has an active membership, an active account and a password.

## E. Platform users

| Endpoint | Access | Body or query | `data` | Errors |
| --- | --- | --- | --- | --- |
| `GET /users`, `GET /users/:id` | `users:view` | `status` | `id`, `name`, `email`, `role`, `status`, `setupCompletedAt`, `lockedUntil` | `404` |
| `POST /users` | `users:manage` **S** | `name`, `email` | `201`: administrator, `setupLink` or emailed | `409 ADMINISTRATOR_EXISTS` |
| `POST /users/:id/enable`, `/disable` | `users:manage` **S** | `reason` | Administrator | `403 OWN_ACCOUNT`, `409 LAST_ADMINISTRATOR` |
| `POST /users/:id/reset` | `users:manage` **S** | `reason` | `setupLink` or emailed | `403 OWN_ACCOUNT`, `409 LAST_ADMINISTRATOR` |
| `POST /users/:id/unlock` | `users:manage` **S** | `reason` | Administrator | `403 OWN_ACCOUNT` |
| `POST /users/:id/revoke-sessions` | `users:manage` **S** | `reason` | `null` | `404` |

## F. Audit logs

| Endpoint | Access | Query | `data` |
| --- | --- | --- | --- |
| `GET /audit-logs` | `audit-logs:view` | `from`, `to`, `administratorId`, `businessId`, `action`, `outcome` | Entries, newest first |
| `GET /audit-logs/:id` | `audit-logs:view` | | Entry with `before` and `after` |

Read-only.

## G. Support access (Phase 2, not in the first release)

| Endpoint | Access | Body | Errors | Audit |
| --- | --- | --- | --- | --- |
| `POST /support/grants` | `support-access:request` **S** | `businessId`, `reason`, `areas`, `durationMinutes` (5 to 240, default 60) | `409 GRANT_EXISTS`, `409 BUSINESS_NOT_ACTIVE` | **B** |
| `GET /support/grants` | `support-access:request` (own) or `:view` (all) | | | |
| `POST /support/grants/:id/cancel` | `support-access:request`, own | none | `409 GRANT_NOT_PENDING` | **B** |
| `POST /support/grants/:id/revoke` | `support-access:request` (own) or `:revoke` | `reason` | `409 GRANT_NOT_ACTIVE` | **B** |
| `GET /support/grants/:id/{resource}[/:recordId]` | `support-access:request`, own, approved, unexpired, same session, area included | List query of the business endpoint | `404` outside the grant, `403 GRANT_NOT_ACTIVE` | Access record |

`{resource}` is an allow-list per area. Cost fields follow the `cost` area.

Business side, under `/api/v1/business`, with a business token and `ownership:approve-support-access`:

| Endpoint | Body | Audit |
| --- | --- | --- |
| `GET /support-access` | | |
| `POST /support-access/:id/approve`, `/refuse` | none | Both logs |
| `POST /support-access/:id/revoke` | `reason` | Both logs |

## H. Subscriptions (Future)

Reserved, not specified: `/plans` and `/businesses/:businessId/subscription`, with `subscriptions:view` and `:manage`.

## I. Monitoring (Phase 2)

| Endpoint | Access | `data` |
| --- | --- | --- |
| `GET /monitoring` | `monitoring:view` | `api` (`status`, `uptimeSeconds`), `database` (`status`), `version`, `jobs` and `redis`: `NOT_IN_USE` |

The API does not receive its commit today. The public `GET /api/v1/health` stays as it is.

## Addition to business authentication

| Endpoint | Access | Body | `data` | Errors |
| --- | --- | --- | --- | --- |
| `POST /api/v1/auth/accept-invitation` | public, same origin, rate limited | `token`, `newPassword` | `null`; no session | `400 INVITATION_INVALID` for every refused token, `VALIDATION_FAILED` |

Its audit record is in the business audit log, as the new owner (`member.accept-invitation`).

### Sessions older than a suspension, closure or disabling

With R-E, business authentication checks whether the session is new enough for the business ([controls](platform-super-admin-security-design.md#ending-business-access-of-existing-sessions)). No request field or token claim can influence this.

The existing calls that close a business and that activate or deactivate a member keep their requests and answers. Their effect becomes permanent for existing sessions.

| Existing call | With a session from before or during the event, also after it is reversed |
| --- | --- |
| `POST /api/v1/auth/login` | Works during the event: it is account-level. The new session does not list this business |
| Any business endpoint | Refused for that business |
| `POST /api/v1/auth/select-business` | Refused for that business, and works for the user's others |
| `POST /api/v1/auth/refresh` | May succeed, because the session still serves other businesses. It does not list this business or make it active |

After the reversal the answer has to tell the user to sign in again. Its error code is chosen in R-E; it must not be `401`, which makes the frontend refresh and repeat.
