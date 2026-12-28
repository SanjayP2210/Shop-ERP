# Platform Super Admin: Implementation Roadmap

**Status (2026-12-28): R-0 (CI) is done and R-A is in review. The other tasks are proposed.** Each task is its own branch and pull request, and needs approval. Tests and CI: [testing](platform-super-admin-testing.md).

## Before the first task

1. An independent [security review](architecture/platform-super-admin-security-review.md), done, and approval of the design. **ADR-005, 009, 011 and 012 and OD-04, 05, 08 and 18 are [approved](architecture/platform-super-admin-architecture.md#decided)**; ADR-006, 007, 008 and 010 are not.
2. **R-0: CI. Done** (PR #42): the [jobs](platform-super-admin-testing.md#ci-today) for the existing application, required on `main`. No platform code.

## Recommended order

Before R-A is deployed, a small release makes `staging.sh` tolerate the new roles (NF-08). R-0 (done), then A, B, C, E, F, G, H, D, L1 (the **MVP**), then I, K, L2 (**Phase 2**), and J (**Future**).

Changes to the suggested order:

- The platform audit table belongs to **A** and its writer to **B**, the first task that has something to write. H is the reading side.
- The dashboard (**D**) comes after the data it counts.
- Security validation is split, so that the MVP is validated before it is used.
- TOTP is built in **B**, before the bootstrap command that enrols it.

## Tasks

The IDs `R-A` to `R-L` avoid a clash with the phase numbers in [Project status](PROJECT_STATUS.md). `SR-` refers to the [security requirements](architecture/platform-super-admin-security-design.md#security-requirements).

### R-A: Identity and database foundation (MVP)

| | |
| --- | --- |
| Scope | `platform_administrators`, `platform_audit_logs`, `owner_invitations`, `BusinessStatus`, `first_activated_at`, database roles, grants and guards. **No runtime platform connection** ([OD-16](architecture/platform-super-admin-architecture.md#deferred-od-16)). **No session, token or authenticator table**: see R-B |
| Depends on | R-0 (done); ADR-005, 009, 011, 012 and OD-04, 05, 08 (approved). [Prerequisites](#r-a-prerequisites) |
| Backend | No platform module, connection or setting. Only what the new status needs in existing code: `reactivateBusiness` lifts `INACTIVE` only |
| Frontend | None |
| Database | Migration; `01-roles.sh`, `staging.sh`, runbook step for the role |
| Security | Exact grant list; guards that hold without a tenant setting |
| Testing | Grant matrix and guards, existing isolation tests, migration on a copy with data |
| Accept | SR-04, 05, 06, 14, 21; current behaviour unchanged |
| Open risks | NF-04, 08, 11, 12, 15, 16, 17; N-1, 3, 4; A-4, 5, 7; C-3, 4, 6, 7 |

#### R-A prerequisites

Approving the ADRs does not start R-A. It is a separate task with its own review, tests and approval.

**Before R-A starts**

- [x] The maintainer approved R-A as a task on 2026-12-28.
- [x] `status_before_suspension` is kept ([ADR-012](decisions/ADR-012-business-lifecycle-and-owner-provisioning.md#settled-on-2026-12-28)).
- [x] OD-16 is [deferred](architecture/platform-super-admin-architecture.md#deferred-od-16) and does not block R-A: the platform role is used only in controlled tests and database validation.

**R-A delivers**

- [x] The platform identity table, `platform_administrators`, with no credential.
- [x] The separate platform role and login, with least-privilege grants and guards.
- [x] `BusinessStatus` and `first_activated_at`.
- [x] The platform audit table: append-only, no automatic deletion, no IP address collected.
- [x] Owner provisioning data: `owner_invitations` and the membership and user columns.

**R-A does not deliver** `platform_credentials`, `platform_recovery_codes`, `platform_setup_tokens`, `platform_mfa_replacements`, `platform_sessions` or `platform_refresh_tokens`. They are deferred until ADR-006 and ADR-008 are reviewed and approved. An invitation token belongs to owner provisioning (ADR-012, approved) and stays in R-A.

Until R-B is built, **no platform administrator can sign in**. R-A adds no temporary sign-in, does not reuse business sign-in, and stores no password or authenticator secret anywhere. It also adds no `PLATFORM_DATABASE_URL` or other runtime configuration.

**R-A is accepted when**

- [x] Tests signed in as the restricted PostgreSQL roles, not only a superuser, cover grants, RLS, triggers and cross-tenant isolation, and show that the platform role cannot reach business operational records ([proof by tests](architecture/platform-super-admin-database-design.md#proof-by-tests)).
- [x] The migration runs as `shop_erp_owner` on data, and rollback is rehearsed, both outside the VM: restoring the backup taken before the release. The previous version does not run on a migrated database ([runbook](deployment/staging-runbook.md)), so data entered since is lost.
- [x] Database-level security tests cover invitation redemption and business activation, replay and parallel attempts included. The public endpoint and its tests come with R-E.
- [ ] The R-A rows of the [risk register](architecture/platform-super-admin-security-review.md#risk-register) are closed or explicitly deferred. All but **NF-04**, where two documents contradict each other and the maintainer decides.

**Before the new roles are deployed**

- [ ] A release that makes `staging.sh` accept the new roles is deployed first (NF-08).
- [ ] An operator creates the roles ([steps](deployment/staging-runbook.md#add-the-platform-roles)). Each deployment step needs approval.

### R-B: Authentication and authorization (MVP)

| | |
| --- | --- |
| Scope | Sign-in with TOTP, setup, authenticator replacement, sessions, guards, permissions, claims of business tokens |
| Depends on | R-A; ADR-006, 007 and 008 approved; OD-01, 06, 09, 16. New TOTP and encryption code or dependency, to be reviewed |
| Backend | `platform` module, runtime connection with its startup role check, and audit writer, all after OD-16 is decided; `/platform/auth/*`, guards, lockout, step-up |
| Frontend | Portal entry, sign-in, set-up, profile, security |
| Database | Migration: credentials, recovery codes, setup tokens, MFA replacements, sessions and refresh tokens, with their grants |
| Security | Separate keys, cookie, host |
| Testing | Authentication, token confusion both ways, route inventory, sign-in overlapping each revocation, session cleanup |
| Accept | SR-01, 02, 03, 07, 08, 09, 11, 18, 22 |
| Open risks | NF-10, 13, 14; N-2, 6; A-1, 2; B-1 |

### R-C: Bootstrap and recovery (MVP)

| | |
| --- | --- |
| Scope | `platform:bootstrap-admin`, `recover-admin`, `unlock-admin` |
| Depends on | R-B; ADR-008; OD-14 |
| Backend | Commands and their `package.json` scripts, runnable from the `migrate` image |
| Frontend | None |
| Database | None |
| Security | Terminal only, no container log, token hashed, host confirmation |
| Testing | Empty, existing, concurrent, reissue, mistyped email, no terminal, rollback when the audit write fails |
| Accept | SR-10, 11; runbook section rehearsed |
| Open risks | NF-10, 13 |

### R-E: Business management (MVP)

| | |
| --- | --- |
| Scope | List, view, create with owner and invitation, accept invitation, suspend, reactivate |
| Depends on | R-B; OD-03, 11, 13, 17; OD-18 (approved); OD-19 |
| Backend | Single-business forms of the four seeds; provisioning transaction; endpoints; `POST /auth/accept-invitation`, which creates the credential; delivery: email if approved, and the test-only manual switch that startup and redemption refuse elsewhere; no access to a business before its activation; suspension, closure and disabling a member end the business access of existing sessions for good (NF-06), also in the existing calls of the Business Portal |
| Frontend | Businesses and details; accept invitation screen, suspended message and audit labels in the Business Portal |
| Database | **Migration required** for NF-06: `businesses.sessions_valid_after`, the reactivation time, a time on the membership, an unchangeable session creation time, and a record of the latest session time. The form of the second and third is OD-19 ([OD-18](architecture/platform-super-admin-security-design.md#ending-business-access-of-existing-sessions)). Designed and validated first; not written |
| Deployment | `staging.sh` writes `DEPLOYMENT_ENVIRONMENT=staging` and refuses `test` and the manual switch; clock controls in the runbook |
| Security | Both audit logs; platform actions classified for the business log |
| Testing | All or nothing on each failing step; the new business works end to end; suspension, closure and disabling a member, with the eleven [scenarios](architecture/platform-super-admin-security-design.md#acceptance-scenarios-of-sr-24) of SR-24, clock rollback included; repeated and parallel suspend and reactivate |
| Accept | SR-12, 13, 14, 19, 23, 24; a new owner can sign in and record a sale without SQL |
| Open risks | NF-02, 05, 06 (must be closed here), 17; N-1, 5; A-4, 6; C-1, 2, 9, 10 |

### R-F: Owner management (MVP)

| | |
| --- | --- |
| Scope | View, add, invite and revoke before activation; disable, enable |
| Depends on | R-E; OD-07 |
| Backend | Owner endpoints |
| Frontend | Owners tab |
| Database | None |
| Security | No password handled by an administrator; owner rules |
| Testing | Last owner, activated business refused, IDs of another business |
| Accept | SR-15, 20 |
| Open risks | NF-05, 11; A-6 |

### R-G: Platform users (MVP)

| | |
| --- | --- |
| Scope | Create, disable, enable, reset, unlock, revoke sessions |
| Depends on | R-B; OD-15 |
| Backend | `/platform/users` endpoints |
| Frontend | Platform users page |
| Database | None |
| Security | Own account and last administrator rules, locked against concurrent changes |
| Testing | Two administrators removing each other |
| Accept | SR-09, 12 |
| Open risks | NF-09; A-1 |

### R-H: Audit log viewing (MVP) and R-D: Dashboard (MVP)

| | |
| --- | --- |
| Scope | Reading the audit log, and the dashboard |
| Depends on | R-A, R-E |
| Backend | `/platform/audit-logs`, `/platform/dashboard` |
| Frontend | Audit log list and detail, dashboard |
| Database | Indexes only, if queries need them |
| Security | No secrets returned; health reveals states only |
| Testing | Filters, paging, permissions, counts |
| Accept | Every action of earlier tasks can be found; counts match the data |

### R-L1: Hardening and staging validation (MVP)

| | |
| --- | --- |
| Scope | Platform host in Caddy and DNS, secrets, IP restriction (OD-12), review against OWASP ASVS, backup and restore |
| Depends on | All MVP tasks. Each deployment step needs approval |
| Accept | Every MVP requirement (SR-01 to 15 and 18 to 24) passes; restore test passes; independent security review of the code; an approved delivery method for invitations (OD-03 or OD-17), manual links being no option |
| Open risks | NF-07, 08, and every [register](architecture/platform-super-admin-security-review.md#risk-register) row that blocks production |

### R-I: Support access (Phase 2)

| | |
| --- | --- |
| Scope | Request, approval, read-only endpoints, history |
| Depends on | MVP in use; ADR-010; OD-02; legal advice on data access |
| Backend | Grant lifecycle, support guard, read-only transaction in `TenantDatabase`, allow-listed endpoints |
| Frontend | Both portals |
| Database | Grant and event tables with RLS; business permission |
| Security | Threat review before code |
| Testing | Expiry, revocation, sign-out, other business, areas, writes refused |
| Accept | SR-16, 17 |
| Open risks | A-3; C-8 |

### R-K: Monitoring (Phase 2)

| | |
| --- | --- |
| Scope | Monitoring page. Job, Redis and error views wait until there is something to watch. No platform settings: none is identified |
| Depends on | R-B |
| Backend | `/platform/monitoring`; the commit passed to the API |
| Frontend | Monitoring page |
| Database | None |
| Security | States and versions only |
| Testing | Database down, permission, response content |
| Accept | No secret or internal address in any response |

### R-L2: Validation of Phase 2

The checks of R-L1, repeated after R-I and R-K, with SR-16 and 17.

### R-J: Subscriptions and plans (Future)

| | |
| --- | --- |
| Scope | Plans, trials, status, expiry, plan changes, suspension. Not specified |
| Depends on | Business decisions on price, trial, expiry and billing, and a change of the [out of scope](requirements/business-requirements.md#out-of-scope) list |
| Backend, frontend | To be specified |
| Database | Outline in the [database design](architecture/platform-super-admin-database-design.md#future-subscriptions) |
| Security | Money as exact decimals; who may lift a suspension for non-payment |
| Testing, acceptance | To be specified with the requirements |

## Testing

See [testing and CI](platform-super-admin-testing.md).
