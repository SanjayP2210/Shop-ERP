# Platform Super Admin: Security Review

**Status: an independent review of the current design is still required.**

## Reviews so far

| # | Reviewer | Reviewed | Result |
| --- | --- | --- | --- |
| 1 | A separate AI agent (Claude Opus), read-only | Commit before `a99aa79` was made | 11 findings. Its report was not saved in the repository or the pull request; the table below was written from the author's session, where it was received |
| 2 | The author (AI), self-review in Task 1.1 | `a99aa79` | Further findings, fixed in the same revision. **Not independent** |

The fixes of review 1 and everything of Task 1.1 have **not** been reviewed independently. Nothing was executed: no code exists to test.

## Findings of review 1

Status `Addressed, unverified` means the design now describes a control; only an independent reader, and later a test, can confirm it.

| # | Severity | Original finding | Fixed in | Current design | How to check | Remaining concern | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | High | Enabling an owner and issuing a link let an administrator into a running business | [ADR-012](../decisions/ADR-012-business-lifecycle-and-owner-provisioning.md), API D | Invitations and new members only before a permanent first activation; enable only what the platform disabled | Trace: activate, disable all you can, try to add or invite. Triggers refuse, SR-15 | Before activation the creating administrator chooses the owner | Addressed, unverified |
| 2 | High | "The database prevents it" overstated: identity grants allowed a way in | [Database](platform-super-admin-database-design.md#guards), ADR-011 | Guards that do not depend on the tenant setting; no reset token or session grants; claim narrowed | Run each guard as the platform role with and without a tenant | One process holds both connections | Addressed, unverified |
| 3 | High | No place for the TOTP secret during enrolment; reset could not delete credentials | Database | Pending secret on the setup token; `D` on credentials | Follow setup and reset against the grants | | Addressed, unverified |
| 4 | High | Bootstrap had no access to the MFA key or host name | [ADR-008](../decisions/ADR-008-platform-bootstrap.md) | `env/platform.env` for a one-off service. The command no longer handles the factor | Compare with `deploy/staging` | The service does not exist yet | Addressed, unverified |
| 5 | Medium | Services named for reuse cannot serve a platform caller | [Architecture](platform-super-admin-architecture.md#module-boundaries) | New variants with explicit business, actor and transaction | Read the three services | Size of the refactoring is estimated only at implementation | Addressed, unverified |
| 6 | Medium | Owner count in the list would be zero under RLS | API C | Count removed | | | Addressed, unverified |
| 7 | Medium | Restore would not grant the new role `CONNECT` | Database, deployment | `staging.sh` change listed with the release | Restore rehearsal | Not rehearsed | Addressed, unverified |
| 8 | Medium | Platform role could read bank details | Database | Column grant, and only for never-activated businesses | Select those columns as the role | | Addressed, unverified |
| 9 | Medium | Business creation needed password redemption from a later task | [Roadmap](../platform-super-admin-implementation-roadmap.md) | Redemption is part of R-E | | | Addressed, unverified |
| 10 | Low | Step-up defined two ways | Security design | A code with each marked action; one list, the API design | Compare the lists | | Addressed, unverified |
| 11 | Low | A dead support grant blocked a new one | Database | Lapsed grants include ended sessions | Phase 2 test | | Addressed, unverified |

## Findings of the self-review

| # | Severity | Finding in `a99aa79` | Change |
| --- | --- | --- | --- |
| S1 | High | The owner-membership trigger read `roles` under RLS: with no tenant set it saw nothing and could let the insert through | No role lookup; refuse any platform membership after first activation |
| S2 | High | The platform role could **insert** a support grant already `APPROVED` | Insert only as `PENDING` |
| S3 | High | The platform role could add role permissions and settings in any running business | Restrictive policies: never-activated businesses only |
| S4 | Medium | "No activated owner" was a current state, so a business could reopen to the platform | Permanent `first_activated_at` |
| S5 | Medium | Invitations in `password_reset_tokens` gave the platform a table that resets passwords | Separate insert-only invitations; no grant on reset tokens |
| S6 | Medium | The platform role could write a business audit entry under a member's name | Restrictive policy: no actor, `platform.*` only |
| S7 | Medium | A recovery-code sign-in could not replace the authenticator, and nothing limited it | Restricted session and replacement endpoints |
| S8 | Medium | Failure records in the same transaction would be rolled back | Written separately |
| S9 | Medium | Bootstrap refused after a lost link or mistyped email | Reissue and cancel paths |
| S10 | Medium | The business role could lift a suspension | Trigger |
| S11 | Low | Unneeded grants on business sessions | Removed |

## For the independent reviewer

Read-only. Please try to break, rather than confirm:

1. Any sequence of platform endpoints, server commands and invitation redemptions that reaches the records of an activated business.
2. Any statement the `shop_erp_platform` role can run that reaches them, given the [grants and guards](platform-super-admin-database-design.md#grants), including with `app.tenant_id` unset or set to another business.
3. Whether the triggers and restrictive policies can work in PostgreSQL 18 with the existing schema and Prisma.
4. A platform token accepted as a business token or the reverse, and a session without a verified second factor.
5. Bootstrap and recovery as a way to gain or keep access unnoticed.
6. Claims about the current code that are wrong.
7. Contradictions between the documents and ADR-005 to ADR-012.

Report severity, file and line, evidence and a fix. Say which findings of the tables above you consider not addressed.
