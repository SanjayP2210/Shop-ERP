# ADR-006: Platform authentication and token separation

## Status

**Approved** by the maintainer on 2026-12-31, with changes: a password only, on the existing site. Implemented in R-B. Details in the [security design](../architecture/platform-super-admin-security-design.md). [Revisions](#revisions).

## Context

Access tokens are HS256 JWTs signed with `JWT_ACCESS_SECRET`, with the claims `sub`, `sid` and `tid`. No issuer or audience is set or checked. A global guard applies to every route that is not public. The refresh token is in a cookie scoped to `/api/v1/auth`.

## Decision

- Separate endpoints under `/api/v1/platform/auth`.
- **Sign-in needs an email address and a password, and no second factor.** The maintainer decided this after being told that a stolen password alone then opens the account. There are no recovery codes: a forgotten password is replaced by a [server command](ADR-008-platform-bootstrap.md).
- **The portal is served on the existing site, below `/platform`.** No second host name.
- Separate signing key (`PLATFORM_JWT_SECRET`, which must differ from the business key). The platform checks algorithm, signature, issuer, audience, type and expiry, then the session and the account in its own tables ([rules](../architecture/platform-super-admin-security-design.md#tokens)).
- Separate tables for platform sessions and refresh tokens, so a session ID of one kind is unknown to the other.
- Separate cookie (`shop_erp_platform_refresh`, path `/api/v1/platform/auth`, `SameSite=Strict`).
- Access tokens of 10 minutes; sessions end after 30 minutes without use and 8 hours after sign-in.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Same tokens with a platform claim | One missed check accepts a token in the wrong place. Rejected |
| Same key, different audience only | Works if every verification checks it. A second key makes a missing check fail too |
| A host name of its own for the portal | A script injected into the Business Portal could then not use the platform cookie of an operator who is signed in. Needs a DNS record and a certificate. Not chosen; can be added later |
| TOTP as a second factor | Protects the account when the password is known. Needs an encryption key, recovery codes and enrolment. Not chosen; can be added later |
| External identity provider | Strong, but a new dependency and cost for a few operators. Can be reconsidered |

## Advantages

- A token of one kind fails signature and session checks in the other.
- Nothing to set up but a password, and nothing new to run: no host, certificate or second key store.

## Disadvantages

- Whoever learns the password can sign in. What limits this: at least 14 characters, a [lock](../architecture/platform-super-admin-security-design.md#authentication) after five wrong attempts, short sessions and the audit log.
- A script injected into the Business Portal while an operator is signed in, in the same browser, could act as that operator. What limits this: the Content Security Policy, and the refresh cookie that no script can read.

## Consequences

- **Business tokens are unchanged.** They carry no issuer or audience. The other key and the other session table already refuse a platform token on each business route, and a test tries every one.
- Rate limits stay in the memory of one API process until a shared store exists. The lock of an account is in the database.

## Revisions

| Date | Change |
| --- | --- |
| 2026-12-28 | First version, then changes from the first security review |
| 2026-12-28 | Task 1.1: issuer and type added to the checks; restricted session after a recovery code |
| 2026-12-28 | Task 1.2: NF-03: authenticator replacement with a separate pending secret |
| 2026-12-31 | Approved with changes: password only, existing site. TOTP, recovery codes, authenticator replacement and the change of business tokens removed |
