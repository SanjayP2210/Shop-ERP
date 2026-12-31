# Platform Super Admin: Security Review

**Status: the three merge blockers of review 3 were verified as fixed in the design by review 4, at `d9dea00` (approved with conditions). Review 5 verified N-1 and N-3 to N-6, and N-2 for the reported case, at `843616e` (approved with conditions). Its own findings A-1 to A-7 were changed and verified in review 6, at `aad09f4`; A-6 stays open. After that only the wording that review 6 asked for was changed (B-1 to B-3). Review 7 is the author's own check of the approved decisions: its changes (C-1 to C-10) are not independently verified.**

**The code of R-B and R-C has not been reviewed independently.** The second factor that these reviews assumed was removed by the maintainer on 2026-12-31.

## Reviews so far

| # | Reviewer | Reviewed | Result |
| --- | --- | --- | --- |
| 1 | A separate AI agent (Claude Opus), read-only | Commit before `a99aa79` was made | 11 findings. Its report was not saved in the repository or the pull request; the table below was written from the author's session, where it was received |
| 2 | The author (AI), self-review in Task 1.1 | `a99aa79` | Further findings, fixed in the same revision. **Not independent** |
| 3 | A separate AI agent (Claude Opus), read-only, without the author's reasoning | `bd8688a` | Approved with conditions: 0 critical, 2 high, 9 medium, 5 low, 1 informational (NF-01 to NF-17) |
| 4 | A separate AI agent (Claude Opus), read-only, without the author's reasoning. Only NF-01 to NF-03 | `d9dea00` | Approved with conditions: NF-01, 02 and 03 verified fixed in the design. New: 2 medium, 4 low (N-1 to N-6) |
| 5 | A separate AI agent (Claude Opus), read-only, without the author's reasoning | `843616e` | Approved with conditions: N-1 and N-3 to N-6 fixed, N-2 fixed as reported, NF-01 to 03 hold. New: 1 medium, 5 low, 1 informational (A-1 to A-7) |
| 6 | The agent of review 5, which therefore knew the design | `aad09f4` | Approved with conditions: A-1 to A-5 and A-7 fixed, A-6 correctly open, earlier results hold. New: 2 low, 1 informational (B-1 to B-3) |
| 7 | The author (AI), on the maintainer's request, of PR #43 against the existing code. **Not independent** | `3a68b84` | New: 1 high, 4 medium, 3 low (C-1 to C-8). C-9 and C-10, both medium, were found while recording OD-18 and what followed |
| 8 | Two separate AI agents (Claude Opus), read-only, without the author's reasoning: one attacked the database as the restricted logins, one ran `staging.sh` with Docker replaced by stubs | `b4cdef0`, the code of R-A (PR #44) | Approved with conditions: 0 critical, 0 high, 2 medium, 8 low, 5 informational. No way found into business data, an activated business or a hash. The author reproduced the findings below and fixed them (D-1 to D-8) |

Reviews 1 and 3 to 6 are AI reviews of the same model family, not a human review. Nothing was executed in them: no code existed to test. Review 8 is the first one of code. It is an AI review of the same model family too, and did not see the fixes of its findings.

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

All findings of reviews 3 to 8, with their severities. NF- is review 3, N- is review 4, A- is review 5, B- is review 6, C- is review 7, D- is review 8. "Task" is where the work belongs. "Blocks task" follows the review. "Blocks production" follows the review for NF-07 to 09; for the others, N-, A-, B- and C- included, it is the author's proposal. **Open** means nothing was changed to remove the risk. **Verified in the design** means that an independent reader confirmed the text. **Tested in R-A** means that database tests with restricted roles prove the database part ([proof by tests](platform-super-admin-database-design.md#proof-by-tests)); its code had review 8.

| ID | Severity | Finding | Task | Required remediation | Required automated tests | Blocks task | Blocks production | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| NF-01 | High | Invitation can survive first activation | R-A, R-E | Lock and recheck at redemption; one-way marks; bounded expiry; sweep at activation | Replay, un-revoke, far expiry, parallel insert and redemption | Yes | Yes | Tested in R-A. The endpoint: R-E. Its wider claim: N-1, N-3, N-4 |
| NF-02 | High with manual links | Administrator can hold an owner's password | R-E | Manual links only in `test`; startup refuses otherwise | Configuration refusal; no link in any response elsewhere | Yes | Yes | Verified in the design (review 4). Rest: N-5 |
| NF-03 | Medium | Nowhere to hold a replacement authenticator | R-B | Pending table and replacement process | Failure, expiry, second start, old code works until confirm | Yes | Yes | No longer applies: no second factor (2026-12-31) |
| NF-04 | Medium | Business connection passes all platform guards | R-A | Revoke unused inserts on `businesses` and `users` from the business role (R-A); separate client type with the runtime connection (R-B, OD-16) | Insert refused as business role; import boundary | Yes | Yes | Inserts revoked and tested in R-A. Separate client type and import boundary (lint rule) built in R-B |
| NF-05 | Medium | A taken or mistyped owner email cannot be reused | R-E, R-F | Create the account at redemption, or release unactivated accounts; procedure for a taken business; a way to a password for a second owner, or none before activation (A-6) | Recreate with the same email; second owner | R-E | Yes | Open |
| NF-06 | Medium | Suspension and disabling leave sessions that work again | R-E | End business access for good at suspension, closure by the owner and disabling a member: three controls, the first being OD-18. The existing application has the gap for closure and disabling today | Eleven scenarios of SR-24 | R-E | Yes | Open. Behaviour decided by the maintainer, not built. Storage: OD-19 |
| NF-07 | Medium | Restore revives administrators, sessions and invitations | R-L1 | Revoke and reconcile before the API starts; operator audit | Restore rehearsal asserting each is dead | No | Yes | Open |
| NF-08 | Medium | Old `staging.sh` rejects the new roles, blocking rollback | Before R-A deploys | Tolerant role check released first | Rehearse release and rollback | R-A deployment | Yes | `staging.sh` accepts both. Its checks, the migration and the restore were rehearsed outside the VM. **Open until that version is deployed** |
| NF-09 | Medium | One administrator can add or disable others unnoticed | R-G | Notify all administrators and an outside address; second approval (OD-15) | Notification on create, enable, reset, recovery | R-G | Yes | Open |
| NF-10 | Medium | A link issuer can keep the authenticator secret | R-B, R-C | New secret on every start, audited, with a warning | Second start voids the first secret | R-B | Yes | No longer applies: no authenticator secret (2026-12-31) |
| NF-11 | Medium | "Disabled by platform" mark outlives the business's deactivation | R-A, R-F | Any business activation or deactivation clears it, also without a status change | Platform disable, business deactivate, platform enable refused | R-A, R-F | Yes | Database part tested in R-A. Open in R-F: `MembersService.setStatus` writes nothing when the status is the same, so it must write it for a marked member |
| NF-12 | Low | Temporary tables or search path could mislead a guard | R-A | Qualified names, fixed `search_path`, group checks, no `TEMP` | Temporary-table attack; `SET ROLE` | R-A | Yes | Tested in R-A |
| NF-13 | Low | No key versioning; recovery code strength unstated | R-B, R-C | Key version and escrow; no MFA key for commands; at least 80 bit codes | Rotation; decryption with old version | R-B, R-C | Yes | No longer applies: no key for a second factor, no recovery codes (2026-12-31) |
| NF-14 | Low | Reused rate limiter reads another field; lockout can be forced | R-B | Adapt limiter; failures never block open sessions; OD-12 | Per-account limit applies; open session unaffected | R-B | Yes | Limiter by email address, and open sessions unaffected: built and tested in R-B. A known address can still be locked, for up to 15 minutes at a time. OD-12 is open |
| NF-15 | Low | Audit entries can be backdated or flooded | R-A | Database time; separate command login; aggregate; off-host copy | Supplied timestamp ignored | R-A | No | Time tested in R-A. Records that anybody can cause are limited to 30 an hour (R-B). Deferred: a login of their own for commands, an off-host copy (R-L1) |
| NF-16 | Low | Isolation checks would skip new tables | R-A | Explicit list of all tables and their RLS state | Unknown table fails the check | R-A | Yes | Tested in R-A, in the database tests and in `staging.sh` |
| NF-17 | Informational | Email needs outbound access; suspension reason both internal and shown; `setup_completed_at` unguarded | R-A, R-E | Decide and clarify; guard the column | With the features | No | No | The column is guarded and tested in R-A. The rest is open |
| N-1 | Medium | A membership planted before activation survives it if its account has, or later gets, a password | R-A, R-E | Sweep every membership except the redeemer's; one consumed invitation required; stricter inserts; no use before activation | Planted with password, with mark, password gained elsewhere; activation with none or two consumed; use before activation | R-A | Yes | Tested in R-A, except use before activation, which R-E refuses |
| N-2 | Medium | A sign-in overlapping an authenticator replacement keeps its session | R-B | Sign-in and every revocation lock the administrator's row until commit | Sign-in by TOTP and by recovery code held open across confirm, password change, reset, disable, sign-out everywhere and revoking | R-B | Yes | Built and tested in R-B for sign-in against a reset, both orders. The rest concerned the authenticator |
| N-3 | Low | Configuration inserts are not serialised with activation | R-A | Locking trigger on these inserts; SR-15 says that earlier configuration stays | Configuration insert held open across activation | R-A | Yes | Tested in R-A |
| N-4 | Low | Lock mode of the triggers unstated; a weaker one undoes NF-01 | R-A | `FOR NO KEY UPDATE`, then a new read, everywhere | Each insert waits for an open redemption | R-A | Yes | Tested in R-A |
| N-5 | Low | An exposed server labelled `test` issues manual links | R-E | Refuse redemption outside `test`; exact values; `staging.sh` refuses `test`; warning at startup | Unset, misspelt, wrong case, `staging` and `production`, each with the switch on; redemption of a manual link outside `test` | R-E | Yes | Verified in the design (review 5). A mislabelled server outside `staging.sh` stays possible |
| N-6 | Low | An abandoned pending replacement blocks the session cleanup | R-B | Fixed order of deletion | Cleanup with an abandoned row | R-B | Yes | No longer applies: no pending replacement (2026-12-31) |
| A-1 | Medium | A disabled administrator who never finished setup can still use the setup link; after a reset, only a setup that overlaps it | R-B, R-G | Disabling and reset delete the token; setup only from `PENDING`, under the lock | Setup after disable and after reset, also overlapping | R-B, R-G | Yes | Reset and cancelling delete the token; setup only from `PENDING`, under the lock. Tested in R-B. Disabling comes with R-G |
| A-2 | Low | The lock of N-2 left out some revocations, and could read an old status | R-B | One lock on the administrator's row for all; new reads after it | Each operation against an open sign-in; disable, then enable | R-B | Yes | One lock for all, new reads after it. Built in R-B |
| A-3 | Low | Kept support grants would block the session cleanup | R-I | No foreign key to the session | Cleanup with an old grant | R-I | No | Verified in the design (review 6) |
| A-4 | Low | Redemption did not say that it sets the tenant, so it would always be refused | R-A, R-E | Set it with the lock | Redemption through the public endpoint | R-E | Yes | The steps are tested as SQL in R-A. The endpoint: R-E |
| A-5 | Low | The migration role is not a superuser, so guards could refuse the migration | R-A | Fill existing rows before creating the triggers | Migration as `shop_erp_owner` on a copy with data | R-A | Yes | Tested in R-A |
| A-6 | Low | A second owner added before activation can never get a password | R-E, R-F | With NF-05: a way to a password, or no second owner before activation | Second owner | R-F | No | Open. Limitation documented |
| A-7 | Informational | Wrong claim about business sign-in; one-hour limit of manual links not in the database design; isolation level assumed | R-A | Corrected; limit stated; trigger refuses other levels | Activation in `REPEATABLE READ` refused; manual link over one hour refused | R-A | No | Tested in R-A |
| B-1 | Low | Lock rule: isolation level, reissue and unlock not stated; two administrators acting on each other could deadlock | R-B, R-C | State them; commit step-up before the action | Reissue overlapping setup; two administrators revoking each other | R-B, R-C | No | Isolation level set, reissue under the lock. No step-up, so no transaction holds two administrators |
| B-2 | Low | Text on a second owner wrong before activation, and missing in the API design | R-E | Corrected | None | No | No | Design changed as proposed |
| B-3 | Informational | ADR-008 deletes sessions, the security design ends them | R-C | One wording: ended, and deleted by the cleanup | None | No | No | Design changed as proposed |
| C-1 | High | NF-06 had no design: revoking misses sessions of other businesses and overlapping sign-ins, and a number stored on selection would be renewed by an old session | R-E | Approaches compared; `sessions_valid_after` approved (OD-18), with a fail-closed rule for a clock set back | Eleven scenarios of SR-24 | R-E | Yes | Design decided by the maintainer, not verified, not built |
| C-2 | Medium | A repeated `reactivate` could lift a suspension and then undo the owner's deactivation | R-E | `expectedStatus` | Repeated and parallel requests | R-E | Yes | Design changed, not verified |
| C-3 | Medium | Values and transitions of `status_before_suspension` were not enforced | R-A | Check and trigger | Wrong earlier status; lifting to another status | R-A | Yes | Tested in R-A |
| C-4 | Medium | R-A builds the platform connection before OD-16 decides which process holds it | R-A | OD-16 deferred: R-A opens no runtime connection and uses the role only in tests | No platform setting or client in the application after R-A | No | Yes | Settled for R-A. OD-16 itself is open and blocks R-B |
| C-5 | Medium | The roadmap allowed rollback to the previous version, which does not run on a migrated database | R-A | Rollback is a restore | Restore rehearsal | R-A deployment | Yes | Rehearsed outside the VM. Repeat `restore-test` there |
| C-6 | Low | Strength of the invitation token, attempt limits and secrecy of its hash were not stated | R-A, R-E | Stated; the platform role cannot read the hash | Hash in no response, log or audit entry; column refused | R-A | Yes | The refused column is tested in R-A. Token, limits and answers: R-E |
| C-7 | Low | A consumed invitation could also be marked revoked, against its lifecycle | R-A | Check: at most one mark | Revoke after redemption refused | R-A | No | Tested in R-A |
| C-8 | Low | An approved support grant would work again after a suspension is lifted | R-I | End open grants at suspension | Grant refused after lift | R-I | No | Open |
| C-9 | Medium | A clock set back before a suspension could store a time earlier than an existing session, which would stay valid | R-E | Store the latest of clock, earlier value and latest session time; fail closed; clock controls in the runbook | Scenario 10 of SR-24 | R-E | Yes | Design changed, not verified |
| C-10 | Medium | With `sessions_valid_after` alone, a session opened during a suspension would work after reactivation, because reactivation does not reset it | R-E | A second control: the reactivation time. OD-18 unchanged | Scenario 5 of SR-24 | R-E | Yes | Behaviour required by the maintainer; storage in OD-19; not verified |
| D-1 | Medium | The tests passed with several guards removed: the sweep of invitations, the activation check at redemption, the owner role, two locking triggers, a lock, a policy | R-A | A test for each | Remove each guard: a test fails | R-A | No | Fixed and tested in R-A |
| D-2 | Medium | After an unfinished release, `staging.sh` could name an old dump as the way back. Older than R-A | R-A | Sort the dumps | Several dumps | R-A deployment | Yes | Fixed. Tried outside the VM |
| D-3 | Low | With an old snapshot, the platform could invite an account that has a password. At the same moment as another redemption it still can | R-A, R-E | Refuse other isolation levels (R-A); check again and only insert at redemption (R-E) | Old snapshot (R-A); account with a password (R-E) | R-E | Yes | R-A part fixed and tested. Open in R-E |
| D-4 | Low | The database cannot tell who acted: the platform login may name any administrator, and the application role may add `platform.*` entries, also backdated | R-A, R-B | State the limit; refuse `platform.*` to the application role | Entry refused | No | Yes | Limit documented. Refusal approved by the maintainer on 2026-12-31, built and tested in R-A. Which administrator acts stays open in R-B |
| D-5 | Low | A suspended business could be activated if the application did not check | R-A | Refuse it in the trigger | Activation while suspended | No | No | Fixed and tested in R-A |
| D-6 | Low | Times of invitations, setup and activation could be set freely | R-A | Database time | Supplied time ignored | No | No | Fixed and tested in R-A |
| D-7 | Low | `staging.sh` accepted a platform login with a password, with replication or without `CONNECT`, wrong grants, and noticed a wrong role only after migrating | R-A | Check all of these, and the roles before the API stops | Each fault | R-A deployment | Yes | Fixed. Tried outside the VM. CI does not run `staging.sh`; a test compares its lists |
| D-8 | Low | A failed migration hid its cause, and `init` did not check for the platform roles | R-A | No `BEGIN` in the file; check in `init` | Migration without the roles, and one that fails at its end | R-A deployment | No | Fixed. Tried outside the VM |
| D-9 | Informational | The platform login can hold locks on businesses for as long as it likes | R-B | `idle_in_transaction_session_timeout` and `statement_timeout` with the connection | Open transaction is ended | No | No | Both limits are 10 seconds, set with the connection in R-B |

Found by the author while fixing N-1, and confirmed by review 5: the platform role could insert an invitation already marked as consumed, and so spoil the search for the redeemer. Such inserts are now refused.

## For the next independent reviewer

Read-only. Check the fixes of D-1 to D-8, the wording changes for B-1 to B-3, and that the verified findings still hold. Try to break them: a membership that survives activation or is used before it, a session that survives a revocation, any way to a manual link in production, a deadlock or lock order that strands an account. Then check that the register is complete and its blocking flags are reasonable.
