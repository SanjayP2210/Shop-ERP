# ADR-006: Platform authentication and token separation

## Status

**Proposed** (2026-12-28). Not implemented. Details in the [security design](../architecture/platform-super-admin-security-design.md). [Revisions](#revisions).

## Context

Access tokens are HS256 JWTs signed with `JWT_ACCESS_SECRET`, with the claims `sub`, `sid` and `tid`. No issuer or audience is set or checked. A global guard applies to every route that is not public. The refresh token is in a cookie scoped to `/api/v1/auth`.

## Decision

- Separate endpoints under `/api/v1/platform/auth`.
- Separate signing key (`PLATFORM_JWT_SECRET`, which must differ from the business key). Each guard checks algorithm, signature, issuer, audience, type and expiry, then the session and the account in its own tables ([rules](../architecture/platform-super-admin-security-design.md#tokens)).
- A sign-in with a recovery code can only replace the authenticator.
- Replacing an authenticator keeps the old one until the new one is confirmed; the pending secret is stored apart and expires ([process](../architecture/platform-super-admin-security-design.md#replacing-the-authenticator)).
- Separate tables for platform sessions and refresh tokens, so a session ID of one kind is unknown to the other.
- Separate cookie (`shop_erp_platform_refresh`, path `/api/v1/platform/auth`, `SameSite=Strict`).
- TOTP as a second factor is mandatory. There is no sign-in with a password alone.
- Access tokens of at most 10 minutes; sessions end after 30 minutes without use and 8 hours after sign-in.
- The Platform Portal is served on its own host name (recommended, [OD-01](../architecture/platform-super-admin-architecture.md#open-decisions)).

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Same tokens with a platform claim | One missed check accepts a token in the wrong place. Rejected |
| Same key, different audience only | Works if every verification checks it. A second key makes a missing check fail too |
| Portal under a path of the business host | Simpler to deploy. But a script injected into the Business Portal is same-origin and can use the platform refresh cookie of an operator who is signed in |
| External identity provider | Strong, but a new dependency and cost for a few operators. Can be reconsidered |

## Advantages

- A token of one kind fails signature, audience and session checks in the other.
- A business-side script cannot act as the platform when the hosts differ.

## Disadvantages

- A second host name, certificate and frontend entry point.
- TOTP needs an encryption key, recovery codes and a recovery procedure.

## Consequences

- Business tokens issued before the new claims are refused once; the client refreshes and continues.
- Rate limits stay in the memory of one API process until a shared store exists. The application does not use Redis yet.

## Open questions

- Is WebAuthn (security keys) wanted later in place of TOTP?

## Revisions

| Date | Change |
| --- | --- |
| 2026-12-28 | First version, then changes from the first security review |
| 2026-12-28 | Task 1.1: issuer and type added to the checks; restricted session after a recovery code |
| 2026-12-28 | Task 1.2: NF-03: authenticator replacement with a separate pending secret |
