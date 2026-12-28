# Platform Super Admin: API Design

**Status: Proposed (2026-12-28). None of these endpoints exists.** Context: [security design](platform-super-admin-security-design.md).

## Conventions

As in [Backend foundation](backend-foundation.md#requests-and-responses): prefix `/api/v1`, the success envelope `{ success, message, data, meta }`, the error body with `code`, `errors` and `requestId`, DTOs that reject unknown fields, and lists with `page`, `pageSize` (at most 100) and `total` in `meta`. Date filters are `from` and `to`. All paths below start with `/api/v1/platform`.

Errors of every signed-in route, not repeated below:

| Status and code | Meaning |
| --- | --- |
| `400 VALIDATION_FAILED` | Invalid body, query or path |
| `401 UNAUTHORIZED` | No valid platform token or session |
| `403 FORBIDDEN` | Permission missing |
| `403 STEP_UP_REQUIRED` | Marked **S**: send a fresh TOTP code in `X-Platform-Otp` |
| `429 TOO_MANY_REQUESTS` | Rate limit |

Every change is written to the platform audit log; **B** marks those also written to the business's audit log. "Reason" is 1 to 500 characters without control characters.

## A. Authentication

| Endpoint | Permission | Body and validation | `data` | Errors | Audit |
| --- | --- | --- | --- | --- | --- |
| `POST /auth/login` | Public, same origin | `email`, `password`, and `code` or `recoveryCode` | `accessToken`, `tokenType`, `expiresIn`, `administrator`, `permissions` | `401 INVALID_CREDENTIALS` for every failure | Success and failure |
| `POST /auth/refresh` | Cookie and CSRF header | none | As sign-in | `401 SESSION_ENDED`, `409 REFRESH_CONFLICT` | Reuse |
| `POST /auth/logout` | Cookie and CSRF header | none | `null` | | Yes |
| `POST /auth/logout-all` | Signed in | none | `null` | | Yes |
| `GET /auth/me` | Signed in | | `administrator`, `permissions` | | |
| `POST /auth/change-password` | Signed in, **S** | `currentPassword`, `newPassword` | `null` | `400` as for business users | Yes |
| `POST /auth/recovery-codes` | Signed in, **S** | none | New `codes`, once | | Yes |
| `POST /auth/setup/start` | Public, same origin | `token` | `totpUri` for the authenticator | `400 SETUP_TOKEN_INVALID` | |
| `POST /auth/setup/complete` | Public, same origin | `token`, `password`, `code` | `recoveryCodes` | `400 SETUP_TOKEN_INVALID`, `VALIDATION_FAILED` | Yes |

## B. Dashboard

| Endpoint | Permission | `data` |
| --- | --- | --- |
| `GET /dashboard` | `platform:dashboard:view` | `businesses` (`total`, `active`, `inactive`, `suspended`), `users` (`total`, `enabled`), `administrators` (`total`, `active`), `recentActivity` (10 audit entries), `health` |

"Enabled" users have status `ACTIVE`. Activity over time is not offered: no last sign-in is stored.

## C. Businesses

| Endpoint | Permission | Body or query | `data` | Errors | Audit |
| --- | --- | --- | --- | --- | --- |
| `GET /businesses` | `businesses:view` | `search` (name or code), `status`, `from`, `to`, `sortBy` (`name`, `createdAt`), `sortOrder` | `id`, `code`, `name`, `status`, `createdAt` | | |
| `GET /businesses/:businessId` | `businesses:view` | | Profile, `timezone`, `currency`, `status`, dates, `memberCount` | `404 BUSINESS_NOT_FOUND` | |
| `POST /businesses` | `businesses:create` and `owners:create`, **S** | `code` (1 to 30, `A-Z 0-9 -`), `name`, `timezone`, `currency` (`INR`), optional `gstin`, `stateCode`, `email`, `phone`, `address`; `owner`: `name`, `email` or `phone` | `201`: business, owner, `setupLink` (once, only for a new account) | `409 BUSINESS_CODE_EXISTS`, `409 OWNER_ACCOUNT_EXISTS` | **B** |
| `POST /businesses/:businessId/suspend` | `businesses:suspend`, **S** | `reason` | Business | `404`, `409 ALREADY_SUSPENDED` | **B** |
| `POST /businesses/:businessId/reactivate` | `businesses:reactivate`, **S** | `reason` | Business, with the status it returns to | `404`, `409 ALREADY_ACTIVE` | **B** |

- The permission codes are written without their `platform:` prefix in these tables.
- `OWNER_ACCOUNT_EXISTS`: an existing person cannot be made owner of a new business without their acceptance, which needs invitations (AD-23). Not in the MVP.
- `reactivate` lifts a suspension, or reactivates a business that its owner deactivated.
- All validation of the profile fields matches the business profile endpoints.

## D. Owners

| Endpoint | Permission | Body | `data` | Errors | Audit |
| --- | --- | --- | --- | --- | --- |
| `GET /businesses/:businessId/owners` | `owners:view` | | `membershipId`, `name`, `email`, `phone`, `membershipStatus`, `accountStatus`, `passwordSet`, `createdAt` | `404` | |
| `POST /businesses/:businessId/owners` | `owners:create`, **S** | `name`, `email` or `phone`, `reason` | `201`: owner, `setupLink` | `409 ACTIVATED_OWNER_EXISTS`, `409 OWNER_ACCOUNT_EXISTS` | **B** |
| `POST /businesses/:businessId/owners/:membershipId/disable` | `owners:update`, **S** | `reason` | Owner | `404 OWNER_NOT_FOUND`, `409 LAST_OWNER` | **B** |
| `POST /businesses/:businessId/owners/:membershipId/enable` | `owners:update`, **S** | `reason` | Owner | `404`, `409 NOT_DISABLED_BY_PLATFORM` | **B** |
| `POST /businesses/:businessId/owners/:membershipId/setup-link` | `owners:reset-password`, **S** | `reason` | `setupLink`, `expiresAt` | `409 PASSWORD_ALREADY_SET`, `409 ACTIVATED_OWNER_EXISTS` | **B** |

An activated owner has an active membership, an active account and a password. `LAST_OWNER` counts activated owners only ([ADR-012](../decisions/ADR-012-business-lifecycle-and-owner-provisioning.md)).

`POST .../password-reset` is added when a delivery channel exists. Its response will never contain a link.

## E. Platform users

| Endpoint | Permission | Body or query | `data` | Errors |
| --- | --- | --- | --- | --- |
| `GET /users`, `GET /users/:id` | `users:view` | `status` | `id`, `name`, `email`, `role`, `status`, dates | `404` |
| `POST /users` | `users:manage`, **S** | `name`, `email` | `201`: administrator, `setupLink` | `409 ADMINISTRATOR_EXISTS` |
| `POST /users/:id/activate`, `/deactivate` | `users:manage`, **S** | `reason` | Administrator | `403 OWN_ACCOUNT`, `409 LAST_ADMINISTRATOR` |
| `POST /users/:id/reset` | `users:manage`, **S** | `reason` | `setupLink`; password, factor and sessions are cleared | `403 OWN_ACCOUNT` |
| `POST /users/:id/revoke-sessions` | `users:manage`, **S** | none | `null` | `404` |

All are audited. A change of role needs a second role and is not designed.

## F. Audit logs

| Endpoint | Permission | Query | `data` |
| --- | --- | --- | --- |
| `GET /audit-logs` | `audit-logs:view` | `from`, `to`, `administratorId`, `businessId`, `action`, `outcome` | Entries, newest first |
| `GET /audit-logs/:id` | `audit-logs:view` | | Entry with `before` and `after` |

Read-only. Values that look like secrets are withheld, as in the business audit log.

## G. Support access (Phase 2)

Platform side:

| Endpoint | Permission | Body | Errors | Audit |
| --- | --- | --- | --- | --- |
| `POST /support/grants` | `support-access:request`, **S** | `businessId`, `reason`, `areas`, `durationMinutes` (5 to 240, default 60) | `409 GRANT_EXISTS`, `409 BUSINESS_NOT_ACTIVE` | **B** |
| `GET /support/grants` | `support-access:request` sees own, `support-access:view` all | | | |
| `POST /support/grants/:id/cancel` | Own request | none | `409 GRANT_NOT_PENDING` | **B** |
| `POST /support/grants/:id/revoke` | Own grant, or `support-access:revoke` | `reason` | `409 GRANT_NOT_ACTIVE` | **B** |
| `GET /support/grants/:id/{resource}[/:recordId]` | Own grant, approved, unexpired, same session, area included | List query as the business endpoint | `404` for a record or area outside the grant, `403 GRANT_NOT_ACTIVE` | Access record |

`{resource}` is an explicit allow-list per area, such as `products`, `stock`, `sales`, `purchases`, `customers`, `suppliers`, `ledgers`. Responses match the business `GET` of the same record; cost fields follow the `cost` area.

Business side, under `/api/v1/business`, with a business token:

| Endpoint | Permission | Body | Audit |
| --- | --- | --- | --- |
| `GET /support-access` | `ownership:approve-support-access` | | |
| `POST /support-access/:id/approve`, `/refuse` | Same | none | Both logs |
| `POST /support-access/:id/revoke` | Same | `reason` | Both logs |

## H. Subscriptions (Future)

Reserved, not specified: `/plans` and `/businesses/:businessId/subscription` with `platform:subscriptions:view` and `manage`. They are specified when plans and billing are decided.

## I. Monitoring (Phase 2)

| Endpoint | Permission | `data` |
| --- | --- | --- |
| `GET /monitoring` | `monitoring:view` | `api` (`status`, `uptimeSeconds`), `database` (`status`), `version` (commit), `jobs` and `redis`: `NOT_IN_USE` |

The version needs the commit to be passed to the API, which does not receive it today. The public `GET /api/v1/health` stays as it is. There is no error overview: errors exist only in the container logs.

## Addition to business authentication

| Endpoint | Purpose | Body | Errors |
| --- | --- | --- | --- |
| `POST /api/v1/auth/set-password` | An owner redeems a setup link. Public, same origin, rate limited | `token`, `newPassword` | `400 RESET_TOKEN_INVALID`, `VALIDATION_FAILED` |
