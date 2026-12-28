# Platform Super Admin: Implementation Roadmap and Testing

**Status: Proposed (2026-12-28). No task has started.** Each task is its own branch and pull request, and needs approval.

## Recommended order

A, B, C, E, F, G, H, D, L1 (the **MVP**), then I, K, L2 (**Phase 2**), and J (**Future**).

Changes to the suggested order:

- The platform audit table and writer belong to **A**: every later task writes to it. H is the reading side.
- The dashboard (**D**) comes after the data it counts.
- Security validation is split, so that the MVP is validated before it is used.
- TOTP is built in **B**, before the bootstrap command that enrols it.

## Tasks

The IDs `R-A` to `R-L` avoid a clash with the phase numbers in [Project status](PROJECT_STATUS.md). `SR-` refers to the [security requirements](architecture/platform-super-admin-security-design.md#security-requirements).

### R-A: Identity and database foundation (MVP)

| | |
| --- | --- |
| Scope | Platform tables, `BusinessStatus`, database role, grants, platform audit writer |
| Depends on | ADR-005, 009, 011, 012 approved; OD-04, 05, 08 |
| Backend | `platform` module skeleton, second connection with the role check; `reactivateBusiness` lifts `INACTIVE` only |
| Frontend | None |
| Database | Migration; `01-roles.sh`, `staging.sh`, runbook step for the role |
| Security | Exact grant list |
| Testing | Grant matrix, existing isolation tests, migration on a copy with data |
| Accept | SR-04, 05, 06, 14; current behaviour unchanged |

### R-B: Authentication and authorization (MVP)

| | |
| --- | --- |
| Scope | Sign-in with TOTP, sessions, guards, permission catalogue, audience on business tokens |
| Depends on | R-A; ADR-006, 007; OD-01, 06, 09. New TOTP and encryption code or dependency, to be reviewed |
| Backend | `/platform/auth/*`, guards, lockout, step-up |
| Frontend | Portal entry, sign-in, set-up, profile, security |
| Database | None |
| Security | Separate keys, cookie, host |
| Testing | Authentication, token confusion both ways, route inventory |
| Accept | SR-01, 02, 03, 07, 08, 09, 18 |

### R-C: Bootstrap and recovery (MVP)

| | |
| --- | --- |
| Scope | `platform:bootstrap-admin`, `platform:recover-admin` |
| Depends on | R-B; ADR-008 |
| Backend | Commands and their `package.json` scripts, runnable from the `migrate` image |
| Frontend | None |
| Database | None |
| Security | Terminal input only, audit, host confirmation |
| Testing | Empty, existing, concurrent, no terminal, rollback when the audit write fails |
| Accept | SR-10, 11; runbook section rehearsed |

### R-E: Business management (MVP)

| | |
| --- | --- |
| Scope | List, view, create with owner, suspend, reactivate |
| Depends on | R-B; OD-03, 11 |
| Backend | Single-business forms of the four seeds; provisioning transaction; endpoints; `POST /auth/set-password`, which creates the credential |
| Frontend | Businesses and details; set password screen, suspended message and audit labels in the Business Portal |
| Database | None |
| Security | Both audit logs; platform actions classified for the business log |
| Testing | All or nothing on each failing step; the new business works end to end; suspension |
| Accept | SR-12, 14; a new owner can sign in and record a sale without SQL |

### R-F: Owner management (MVP)

| | |
| --- | --- |
| Scope | View, add, disable, enable, new setup link |
| Depends on | R-E; OD-03, 07 |
| Backend | Owner endpoints |
| Frontend | Owners tab |
| Database | None |
| Security | No password handled by an administrator; owner rules |
| Testing | Single use, expiry, last owner, existing account refused |
| Accept | SR-13, 15 |

### R-G: Platform users (MVP)

| | |
| --- | --- |
| Scope | Invite, activate, deactivate, reset, revoke sessions |
| Depends on | R-B |
| Backend | `/platform/users` endpoints |
| Frontend | Platform users page |
| Database | None |
| Security | Own account and last administrator rules, locked against concurrent changes |
| Testing | Two administrators removing each other |
| Accept | SR-09, 12 |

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
| Accept | Every MVP requirement (SR-01 to 15, 18) passes; restore test passes; independent security review done |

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

## Testing strategy

| Level | What |
| --- | --- |
| Unit | Permission mapping, lockout delays, TOTP windows, grant state, lifecycle transitions |
| Integration (PostgreSQL) | Grant matrix per role, RLS, constraints, concurrent bootstrap, provisioning rollback |
| API and end to end | Every route against every kind of caller: anonymous, staff, admin, owner, platform, wrong key, wrong audience, revoked |
| Audit | One test per changing endpoint, and rollback when the audit write fails |
| Frontend | Guards, hidden actions, step-up, one-time display of links and codes |
| Security regression | The five statements below run on every change |

| Must be proven | By |
| --- | --- |
| Business users cannot use platform APIs | SR-01 matrix |
| Platform users cannot use business APIs | SR-02 matrix |
| No business reads another | Existing isolation tests, unchanged |
| Support access ends at expiry | Clock-controlled tests of SR-16 |
| No business record without a grant | SR-04 in the database, SR-17 in the API |

The repository has no CI, so these run on a developer's machine before each pull request. Adding GitHub Actions first is recommended: these guarantees are only as good as the last run.
