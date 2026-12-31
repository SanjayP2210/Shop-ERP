# Platform Super Admin: Testing and CI

**Status (2026-12-28): the database tests of R-A exist and run in CI. The rest is proposed.** [Roadmap](platform-super-admin-implementation-roadmap.md) | [Security requirements](architecture/platform-super-admin-security-design.md#security-requirements)

## CI today

[GitHub Actions](ci-cd/github-actions-ci.md) checks every pull request to `main`: frontend, backend, database with the roles of staging, API tests, dependency and secret scans, code scanning and image builds. `main` requires the check `CI required`. Of the platform it covers the database foundation of R-A.

### When each check arrives

| Before platform implementation (done, PR #42) | With the platform tasks |
| --- | --- |
| All jobs, for what exists today, and branch protection | Grant matrix and guard tests, signed in as the platform role in a throwaway database (R-A); the platform roles in [`verify-database.sh`](../.github/scripts/verify-database.sh) |
| | Token separation, route inventory, MFA (R-B) |
| | Bootstrap concurrency and refusal (R-C) |
| | Provisioning, invitation, lifecycle (R-E, R-F) |
| | Image build, restore rehearsal and `staging.sh` role checks (R-L1) |
| | Support expiry and read-only (R-I) |

## Test strategy

| Level | What |
| --- | --- |
| Unit | Permission mapping, lockout delays, TOTP windows, invitation and lifecycle states |
| Database | [Grants, guards and role attributes](architecture/platform-super-admin-database-design.md#proof-by-tests), RLS, constraints, rollback of provisioning |
| API | Every route against every caller: anonymous, staff, admin, owner, platform, restricted session, wrong key, issuer, audience, type, revoked |
| Concurrency | Two bootstraps; two administrators disabling each other; two redemptions of one invitation; redemption held open while an invitation, membership or configuration row is inserted, and the reverse; redemption against a revocation, a disabled owner and a suspension; sign-in, refresh and selecting a business held open across a suspension, a closure, the disabling of a member, and each reversal; two suspensions, and two reactivations; sign-in held open across each revocation; setup held open across disabling and reset; confirming a new authenticator against a second start, a reset and a disable; parallel wrong codes, of which exactly five count |
| Configuration | `DEPLOYMENT_ENVIRONMENT` unset, misspelt, in the wrong case, `staging` and `production`, each with the manual switch on |
| Audit | Each changing endpoint; a failed audit write; a refused action |
| Frontend | Guards, hidden actions, step-up, one-time display of links and codes |

| Must be proven | By |
| --- | --- |
| Business users cannot use platform APIs | SR-01 |
| Platform tokens cannot use business APIs, and the reverse | SR-02 |
| No business reads another | SR-06, the existing tests |
| The platform cannot read business records or enter an activated business | SR-04, SR-15 |
| Invitations work once and only before activation | SR-19: replay after activation, clearing a revoked mark, a far-future expiry, expiry during a lock wait |
| Only the redeemer is a member after activation, and nobody uses a business before it | SR-15 |
| Replacing an authenticator never strands or weakens an account | SR-22 |
| No session survives a revocation that overlapped its sign-in | SR-09, SR-22 |
| No session from before or during a suspension, a closure or the disabling of a member gets the business back | SR-24, [eleven scenarios](architecture/platform-super-admin-security-design.md#acceptance-scenarios-of-sr-24), clock rollback, refresh, switching and a second business included |
| Manual links cannot run in production | SR-23, as a configuration test |
| Support access ends at expiry (Phase 2) | SR-16 |

Each open finding names its tests in the [risk register](architecture/platform-super-admin-security-review.md#risk-register).

Coverage of requirements: each `SR-` row names at least one test in the pull request that implements it.
