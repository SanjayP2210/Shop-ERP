# ADR-001: Modular Monolith

## Status

**Accepted** (AD-08 in [Architecture decisions](../ARCHITECTURE_DECISIONS.md)). The module map in [Backend architecture](../architecture/backend-architecture.md#module-boundaries) is **Proposed**.

## Context

Shop ERP serves one shop first and several businesses later. Sales, purchases, stock and ledgers must change together atomically. The team is small.

## Decision

Build one NestJS backend divided into business modules that own their data and expose services. Deploy it as an API process and, for background jobs, a worker process from the same codebase.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Microservices | Distributed transactions, more infrastructure and operations, no scaling need that justifies them |
| Layered monolith without module boundaries | Couples features and makes rules hard to locate and test |
| Serverless functions | Awkward for long transactions, connection pooling and workers |

## Advantages

- One database transaction covers a whole business operation.
- One codebase, deployment and test setup.
- Module boundaries keep a later extraction possible.

## Disadvantages

- Boundaries rely on discipline and review.
- The whole backend deploys and scales together.
- A severe fault can affect every feature.

## Consequences

- Modules use each other only through exports; the dependency graph stays acyclic.
- No network protocol or message bus between modules.

## Open questions

- Should boundaries be checked automatically (lint rule)? Decide with tooling.
- Repository layout and package manager (Pending confirmation).
