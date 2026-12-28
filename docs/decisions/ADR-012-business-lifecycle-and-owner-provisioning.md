# ADR-012: Business lifecycle and owner provisioning

## Status

**Proposed** (2026-12-28). Not implemented. Would replace the operator command of AD-24 as the usual way to reactivate.

## Context

A business is `ACTIVE` or `INACTIVE`. An owner can deactivate it; `business:reactivate` undoes that. Nothing creates a business or a user. Password reset exists without delivery and without an endpoint.

## Decision

- Add `SUSPENDED`: set and lifted only by the platform. `INACTIVE` remains the owner's own closure. `businesses.status` gets its own enum type; `RecordStatus` is used by many tables and stays as it is.
- Every existing check asks for `ACTIVE`, so a suspended business is refused without changing those checks.
- Creating a business creates, in one transaction: the business, its default roles and permissions, payment methods, cash and bank accounts, expense categories, the owner's user and membership, a setup token and the audit records.
- The owner sets their own password with a single-use, expiring link. **No platform administrator sets or sees a password.**
- An **activated owner** has an active owner membership, an active account and a password.
- While a business has an activated owner, the platform adds no owner and issues no setup link for it.
- The platform disables an owner's **membership**, never the person's account, and never the last activated owner. Suspend the business instead.
- The platform enables only a membership that it disabled itself, never one that the business deactivated.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Extra suspension columns beside `status` | Every access check would need a second condition; one missed check lets a suspended business work |
| A temporary password chosen by the administrator | The administrator knows the owner's password. Rejected |
| Platform may add owners to any business | An administrator could add themself as owner and read everything, around [ADR-010](ADR-010-support-access.md). Rejected |

## Advantages

- Suspension fails closed, and the owner cannot lift it.
- No shared or known passwords.

## Disadvantages

- Without email, the link is handed over by the administrator, who could use it first ([OD-03](../architecture/platform-super-admin-architecture.md#open-decisions)).
- An owner who lost access to a business with no other owner needs the delivery channel or a reviewed manual procedure.

## Consequences

- `reactivateBusiness` must lift `INACTIVE` only. As written it would also lift a suspension.
- The seed functions become reusable for one business.

## Open questions

- Closing or deleting a business, and exporting its data, are not designed.
