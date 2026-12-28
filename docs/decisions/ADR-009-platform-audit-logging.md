# ADR-009: Platform audit logging

## Status

**Proposed** (2026-12-28). Not implemented. [Revisions](#revisions).

## Context

`audit_logs` is tenant-owned: `tenant_id` is required, `user_id` must be a membership of that business, and the application role can only insert and read. Platform events often concern no business, and their actor is not a member. Failed sign-ins are only written to the application log.

## Decision

- A new append-only table, `platform_audit_logs`, records every platform event, including failed and refused ones.
- An action that changes a business **also** writes to that business's `audit_logs`, with an empty `user_id`, so the owner can see what was done. The platform record names the administrator; the business record says "Platform operator" and carries the reason.
- An owner's approval, refusal or revocation of support access is written to both logs too, with the owner as actor.
- Both records are written in the transaction of the change. If either fails, nothing changes. Failures and refusals are written in their own transaction, so that a rollback cannot remove them.
- Starting, completing and abandoning an authenticator replacement are recorded (`platform.mfa.replace.*`).
- A trigger refuses update, delete and truncate of the platform log by any role.
- The platform role can add business entries only without an actor and with an action `platform.*`.
- Accepting an owner invitation is a business action, recorded in the business log by the new owner.
- The platform database role may only insert and read `platform_audit_logs`, and only insert into `audit_logs`.
- Actions are named `platform.<subject>.<verb>`. Business-side entries are classified in `audit-logs/value-visibility.ts` and labelled in the frontend.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| One table, with an optional tenant | Loses the simple RLS rule and lets platform rows reach business queries. Rejected |
| Platform log only | The owner cannot see what the operator did to their business. Rejected |
| Application log only | Not queryable, not transactional, rotated away. Rejected |

## Advantages

- Complete platform history, and transparency for the business.
- The existing business log and its API keep their rules.

## Disadvantages

- Two records for one action.

## Consequences

- Reading a business under support access is logged separately ([ADR-010](ADR-010-support-access.md)).

## Open questions

- Retention of platform records, and whether storing client IP addresses is acceptable ([OD-08](../architecture/platform-super-admin-architecture.md#open-decisions)).

## Revisions

| Date | Change |
| --- | --- |
| 2026-12-28 | First version, then changes from the first security review |
| 2026-12-28 | Task 1.1: separate transaction for refusals; protection against change; limits on what the platform role may add |
| 2026-12-28 | Task 1.2: authenticator replacement events |
