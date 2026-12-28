# Platform Super Admin: Requirements

**Status: Proposed (2026-12-28). Nothing here is implemented or approved.**

How it would be built: [architecture](../architecture/platform-super-admin-architecture.md), [security](../architecture/platform-super-admin-security-design.md), [database](../architecture/platform-super-admin-database-design.md), [API](../architecture/platform-super-admin-api-design.md), [screens](../frontend/platform-super-admin-ui-design.md) and [roadmap](../platform-super-admin-implementation-roadmap.md).

## Purpose

Let the operators of Shop ERP manage the platform: the businesses on it, their first owners and the platform accounts, without access to what the businesses record.

## Actors

| Actor | Works in | Can |
| --- | --- | --- |
| `PLATFORM_SUPER_ADMIN` | Platform Portal | Manage businesses, initial owners and platform administrators. Sees no business records |
| `BUSINESS_OWNER` | Business Portal | As today. Would also approve and revoke support access |
| `BUSINESS_ADMIN`, `STAFF` | Business Portal | As today. No platform access |
| Server operator | The server | Bootstrap and recover platform administrators |

## Releases

- **MVP**: what is needed to run several businesses safely.
- **Phase 2**: controlled support access and monitoring.
- **Future**: subscriptions and plans. SaaS billing is [out of scope](business-requirements.md#out-of-scope) of the first release of the product.

## Functional requirements

| ID | Requirement | Release |
| --- | --- | --- |
| PF-01 | Sign in to a separate portal with email, password and a second factor; sign out; end all sessions; change password | MVP |
| PF-02 | Create the first administrator by a server command, only when none exists | MVP |
| PF-03 | Dashboard: businesses in total, active, inactive and suspended; users in total and enabled; platform administrators; recent platform activity; health summary | MVP |
| PF-04 | List, search and filter businesses by name, code, status and creation date | MVP |
| PF-05 | View a business: profile, status, creation date and owners with account status | MVP |
| PF-06 | Create a business with its initial owner and defaults, all or nothing | MVP |
| PF-07 | Suspend a business with a reason, and lift the suspension | MVP |
| PF-08 | Reactivate a business that its owner deactivated, on the owner's request, with a reason | MVP |
| PF-09 | Issue a new setup link to an owner who has not set a password | MVP |
| PF-10 | Disable and enable an owner's membership, keeping at least one active owner | MVP |
| PF-11 | Start a password reset for an owner who has a password, delivered to the owner only | Needs a delivery channel ([OD-03](../architecture/platform-super-admin-architecture.md#open-decisions)) |
| PF-12 | Invite, deactivate, activate and reset platform administrators; end their sessions | MVP |
| PF-13 | View and filter platform audit records | MVP |
| PF-14 | Request, approve, use and revoke [support access](#support-access) | Phase 2 |
| PF-15 | Monitoring page: API, database and deployed version | Phase 2 |
| PF-16 | Background job and Redis health, and application error overview | When those exist. Today there is no Redis, no job queue and no error store |
| PF-17 | Subscription plans, trials, expiry and plan changes | Future |
| PF-18 | Platform settings | Future. No setting is identified yet |
| PF-19 | Platform roles besides Super Admin | Future |

## Business lifecycle

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: platform creates
    ACTIVE --> INACTIVE: owner deactivates
    INACTIVE --> ACTIVE: platform reactivates on request
    ACTIVE --> SUSPENDED: platform suspends
    INACTIVE --> SUSPENDED: platform suspends
    SUSPENDED --> ACTIVE: platform lifts, if it was active
    SUSPENDED --> INACTIVE: platform lifts, if it was inactive
```

- In `INACTIVE` and `SUSPENDED` nobody can work in the business. Its data stays.
- Lifting a suspension returns the business to what it was before.
- Deleting a business is not part of this design.
- A subscription that expires would suspend a business. It is Future, and would need its own rule about who may lift it.

## Support access

1. The administrator selects a business, writes a reason, chooses areas and a duration.
2. An owner of that business approves or refuses it.
3. The administrator reads the approved areas, read-only, until it expires or is revoked.
4. Every request is recorded, and the owner can see the history.

## Constraints

- Tenant isolation and the existing business roles and permissions do not change.
- No administrator sees or chooses another person's password.
- No plaintext credential is stored or logged.
- Money, stock and document rules are unaffected: the platform writes no business record.

## Success criteria

- A business user cannot use any platform endpoint.
- A platform administrator cannot read a business record without an approved, unexpired grant.
- A new business created from the portal can be used by its owner without any SQL.
- Every platform change can be traced to a person, a time and, where required, a reason.

Testable security requirements and their acceptance criteria are in the [security design](../architecture/platform-super-admin-security-design.md#security-requirements).
