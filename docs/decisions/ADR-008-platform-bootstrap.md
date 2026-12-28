# ADR-008: Platform administrator bootstrap and recovery

## Status

**Proposed** (2026-12-28). Not implemented. No command of this ADR exists. [Revisions](#revisions).

## Context

No endpoint creates the first user of an installation; the [staging runbook](../deployment/staging-runbook.md) does it with SQL. The first platform administrator cannot be created by another one. The `api` image holds only the built application: operator scripts run from the `migrate` image.

## Decision

The server command creates a **pending** account and a one-time setup link. The person chooses the password and enrols the authenticator in the portal. No command ever handles a password, and no session exists before both are done.

### Commands

| Command | Inputs | Does |
| --- | --- | --- |
| `npm run platform:bootstrap-admin` | `--email`, `--name`, `--operator`; the host name typed at a prompt | Creates the first administrator, or issues a new link for that same pending one |
| `npm run platform:recover-admin` | `--email`, `--operator`, `--reason`; `--new --name` or `--cancel-pending`; host name | Resets an administrator, creates a replacement, or cancels a mistyped pending one |
| `npm run platform:unlock-admin` | `--email`, `--operator`, `--reason` | Clears a sign-in lock |

Identity is given explicitly; there is no default and no value from the environment.

### Who may run them

Whoever can start containers on the server. The command cannot authenticate the person: the operator name is what they typed. It connects as the platform database role, never as the schema owner, and needs an interactive terminal.

They run in a one-off `platform-admin` service on the `migrate` image, with `env/platform.env` (`PLATFORM_DATABASE_URL`, `PLATFORM_MFA_KEY`, `PLATFORM_HOST`) and **log driver `none`**, so that the printed link is not stored.

### Checks

- The typed host name equals `PLATFORM_HOST`.
- Bootstrap: no administrator has ever completed setup, and no pending one has another email. A transaction-level advisory lock stops two runs from both passing.
- Recovery: a reason is given; `--new` and `--cancel-pending` ask for confirmation.

### Setup token

| Stage | Rule |
| --- | --- |
| Creation | 256 random bits; only its SHA-256 is stored; 30 minutes |
| Delivery | Printed once to the terminal as a link. Never written to a file or log |
| Use | `setup/start` returns the authenticator secret; `setup/complete` takes password and code. Rate limited |
| End | Deleted on success. A new token replaces the old one. Expired tokens are refused |

### Failure handling

| Case | Result |
| --- | --- |
| The command fails | Nothing is saved: account, token and audit record are one transaction |
| Link lost or expired | Run bootstrap again with the same email: a new link |
| Wrong email | `recover-admin --cancel-pending`, then bootstrap again |
| Wrong password rules or code | The token stays until it expires; attempts are limited |
| Someone else used the link | The intended person finds it used. `recover-admin` for that account, and review the audit log. Someone who only opened it can keep the authenticator secret: open risk NF-10 |

### Audit events

`platform.bootstrap.create`, `platform.bootstrap.reissue`, `platform.bootstrap.refused`, `platform.recovery.reset`, `platform.recovery.create`, `platform.recovery.cancel`, `platform.recovery.unlock`, `platform.setup.complete`, `platform.setup.refused`; actor `OPERATOR` for commands.

### Operating instructions

1. Set the platform host, its DNS record and `env/platform.env`.
2. Run bootstrap and open the link at once, on the person's own device.
3. Set the password, scan the code, store the recovery codes offline.
4. Sign in, then create a second administrator.
5. Check the audit log for the events.

### Recovery

`recover-admin` deletes the password, factor, recovery codes and any setup token of the account, ends its sessions, sets it to pending and issues a link. Use it only when no other administrator can act. Who may, and who is told, is [OD-14](../architecture/platform-super-admin-architecture.md#open-decisions).

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Password and TOTP on the terminal | No link to protect. But the person must be at the server, and secrets pass through the operator's terminal |
| Manual SQL | No password rules, no second factor, no reliable record. Rejected |
| Credentials in environment variables | Stored in files and process listings. Rejected |
| A public first-run page | An exposed endpoint that creates the most privileged account. Rejected |
| Seed script | Runs at every release. Rejected |

## Advantages

- No public registration, and the person alone chooses the password.
- Cannot create a second first administrator.

## Disadvantages

- The link is a secret for up to 30 minutes, visible to whoever watches the terminal.

## Consequences

- The runbook gains a provisioning section when the command exists, and not before.

## Open questions

- [OD-14](../architecture/platform-super-admin-architecture.md#open-decisions).

## Revisions

| Date | Change |
| --- | --- |
| 2026-12-28 | First version: password and TOTP typed on the terminal |
| 2026-12-28 | Task 1.1: replaced by a pending account with a setup token; recovery and unlock commands specified |
| 2026-12-28 | Task 1.2: open risk NF-10 noted |
