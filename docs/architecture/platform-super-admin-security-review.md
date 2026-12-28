# Platform Super Admin: Security Review

**Status: independently reviewed at `bd8688a` (approved with conditions). The fixes of its three merge blockers await independent verification.**

## Reviews so far

| # | Reviewer | Reviewed | Result |
| --- | --- | --- | --- |
| 1 | A separate AI agent (Claude Opus), read-only | Commit before `a99aa79` was made | 11 findings. Its report was not saved in the repository or the pull request; the table below was written from the author's session, where it was received |
| 2 | The author (AI), self-review in Task 1.1 | `a99aa79` | Further findings, fixed in the same revision. **Not independent** |

| 3 | A separate AI agent (Claude Opus), read-only, without the author's reasoning | `bd8688a` | Approved with conditions: 0 critical, 2 high, 9 medium, 5 low, 1 informational (NF-01 to NF-17) |

Reviews 1 and 3 are AI reviews of the same model family, not a human review. Nothing was executed: no code exists to test.

Review 3 judged the findings of review 1: **verified fixed in the design** 4, 6, 8, 9, 10, 11; **partially addressed** 1, 2 (NF-01, 04), 3 (NF-03), 5 (NF-04, 14), 7 (NF-08). The statuses in the table below are the author's, as they were before that review.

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

## Risk register

All findings of review 3, with its severities. "Task" is where the work belongs. "Blocks task" follows the review. "Blocks production" follows the review for NF-07 to 09; for the others it is the author's proposal. **Open** means nothing was changed to remove the risk. No finding is verified fixed.

| ID | Severity | Finding | Task | Required remediation | Required automated tests | Blocks task | Blocks production | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| NF-01 | High | Invitation can survive first activation | R-A, R-E | Lock and recheck at redemption; one-way marks; bounded expiry; sweep at activation | Replay, un-revoke, far expiry, parallel insert and redemption | Yes | Yes | Design changed; awaiting verification |
| NF-02 | High with manual links | Administrator can hold an owner's password | R-E | Manual links only in `test`; startup refuses otherwise | Configuration refusal; no link in any response elsewhere | Yes | Yes | Design changed; awaiting verification |
| NF-03 | Medium | Nowhere to hold a replacement authenticator | R-A, R-B | Pending table and replacement process | Failure, expiry, second start, old code works until confirm | Yes | Yes | Design changed; awaiting verification |
| NF-04 | Medium | Business connection passes all platform guards | R-A | Revoke unused inserts on `businesses` and `users` from the business role; separate client type | Insert refused as business role; import boundary | Yes | Yes | Open. Architecture wording corrected only |
| NF-05 | Medium | A taken or mistyped owner email cannot be reused | R-E, R-F | Create the account at redemption, or release unactivated accounts; procedure for a taken business | Recreate with the same email | R-E | Yes | Open |
| NF-06 | Medium | Suspension and disabling leave sessions that work again | R-E | A "sessions valid after" time on business and membership | Old session refused after lift and enable | R-E | Yes | Open |
| NF-07 | Medium | Restore revives administrators, sessions and invitations | R-L1 | Revoke and reconcile before the API starts; operator audit | Restore rehearsal asserting each is dead | No | Yes | Open |
| NF-08 | Medium | Old `staging.sh` rejects the new roles, blocking rollback | Before R-A deploys | Tolerant role check released first | Rehearse release and rollback | R-A deployment | Yes | Open |
| NF-09 | Medium | One administrator can add or disable others unnoticed | R-G | Notify all administrators and an outside address; second approval (OD-15) | Notification on create, enable, reset, recovery | R-G | Yes | Open |
| NF-10 | Medium | A link issuer can keep the authenticator secret | R-B, R-C | New secret on every start, audited, with a warning | Second start voids the first secret | R-B | Yes | Open |
| NF-11 | Medium | "Disabled by platform" mark outlives the business's deactivation | R-A, R-F | Any business activation or deactivation clears it, also without a status change | Platform disable, business deactivate, platform enable refused | R-A, R-F | Yes | Open |
| NF-12 | Low | Temporary tables or search path could mislead a guard | R-A | Qualified names, fixed `search_path`, group checks, no `TEMP` | Temporary-table attack; `SET ROLE` | R-A | Yes | Open |
| NF-13 | Low | No key versioning; recovery code strength unstated | R-B, R-C | Key version and escrow; no MFA key for commands; at least 80 bit codes | Rotation; decryption with old version | R-B, R-C | Yes | Open |
| NF-14 | Low | Reused rate limiter reads another field; lockout can be forced | R-B | Adapt limiter; failures never block open sessions; OD-12 | Per-account limit applies; open session unaffected | R-B | Yes | Open |
| NF-15 | Low | Audit entries can be backdated or flooded | R-A | Database time; separate command login; aggregate; off-host copy | Supplied timestamp ignored | R-A | No | Open |
| NF-16 | Low | Isolation checks would skip new tables | R-A | Explicit list of all tables and their RLS state | Unknown table fails the check | R-A | Yes | Open |
| NF-17 | Informational | Email needs outbound access; suspension reason both internal and shown; `setup_completed_at` unguarded | R-A, R-E | Decide and clarify; guard the column | With the features | No | No | Open |

## For the next independent reviewer

Read-only. Verify NF-01, 02 and 03 against the current text, and try to break them: an invitation or membership that survives activation, any way to a manual link in production, and any state in which replacing an authenticator weakens or strands an account. Then check that the register is complete and its blocking flags are reasonable.
