# Platform Super Admin: Testing and CI

**Status: Proposed (2026-12-28). No platform test and no CI pipeline exists.** [Roadmap](platform-super-admin-implementation-roadmap.md) | [Security requirements](architecture/platform-super-admin-security-design.md#security-requirements)

## CI today

Verified on 2026-12-28: the repository has **no CI**. There is no `.github` folder, GitHub lists no workflow, `main` has no branch protection and there are no Git hooks. GitHub Actions is the [chosen tool](ARCHITECTURE_DECISIONS.md), not an existing setup.

The checks below exist as scripts that a developer runs by hand.

| Check | Where | Script |
| --- | --- | --- |
| Type check | Backend, frontend | `typecheck` |
| Lint, format | Backend, frontend | `lint`, `format:check` |
| Unit tests | Backend (Jest) | `test` |
| Component tests | Frontend (Vitest) | `test` |
| Database tests, with tenant isolation and grants | Backend | `test:db` |
| API tests, with authorization and cross-tenant cases | Backend | `test:e2e` |
| Build | Backend, frontend | `build` |
| Schema validation, format, drift | Backend | `db:validate`, `db:format:check`, `db:drift` |

Missing altogether: running any of them automatically, dependency and secret scanning, an image build check, and every platform test.

## Recommended pipeline

On every pull request and on `main`, with Node 22 and a PostgreSQL 18 service that is thrown away afterwards, as staging runs 18.

| Job | Steps |
| --- | --- |
| Frontend | `npm ci`, `typecheck`, `lint`, `format:check`, `test`, `build` |
| Backend static | `npm ci`, `db:generate`, `db:validate`, `db:format:check`, `typecheck`, `lint`, `format:check`, `test`, `build` |
| Database | `db:migrate:deploy` on an empty database, `db:drift` with a shadow database, `test:db` |
| API | `test:e2e`, which includes authorization and isolation |
| Security | Dependency audit and secret scan (tools to be chosen) |

`main` then requires these jobs before a merge. Test secrets are generated in the run; no real secret is stored for pull requests.

### When each check arrives

| Before platform implementation (its own pull request) | With the platform tasks |
| --- | --- |
| All jobs above, for what exists today, and branch protection | Grant matrix and guard tests (R-A) |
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
| Concurrency | Two bootstraps; two administrators disabling each other; two redemptions of one invitation; redemption held open while an invitation or membership is inserted; two authenticator replacements |
| Audit | Each changing endpoint; a failed audit write; a refused action |
| Frontend | Guards, hidden actions, step-up, one-time display of links and codes |

| Must be proven | By |
| --- | --- |
| Business users cannot use platform APIs | SR-01 |
| Platform tokens cannot use business APIs, and the reverse | SR-02 |
| No business reads another | SR-06, the existing tests |
| The platform cannot read business records or enter an activated business | SR-04, SR-15 |
| Invitations work once and only before activation | SR-19: replay after activation, clearing a revoked mark, a far-future expiry, expiry during a lock wait |
| Replacing an authenticator never strands or weakens an account | SR-22 |
| Manual links cannot run in production | SR-23, as a configuration test |
| Support access ends at expiry (Phase 2) | SR-16 |

Each open finding names its tests in the [risk register](architecture/platform-super-admin-security-review.md#risk-register).

Coverage of requirements: each `SR-` row names at least one test in the pull request that implements it.
