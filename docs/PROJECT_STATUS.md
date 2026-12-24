# Project Status

## Roadmap

| Phase | Name | Status |
| --- | --- | --- |
| 0 | Requirements and Architecture | IN PROGRESS |
| 1 | Foundation, Authentication and Tenant Management | IN PROGRESS |
| 2 | Master Data Management | NOT STARTED |
| 3 | Purchase and Inventory | NOT STARTED |
| 4 | Sales and Dispatch | NOT STARTED |
| 5 | Accounting and Finance | NOT STARTED |
| 6 | Reports and Dashboard | NOT STARTED |
| 7 | Testing and Production Deployment | NOT STARTED |

## Task tracking

Task IDs use `<phase>.<sequence>`. Task statuses are `NOT STARTED`, `IN PROGRESS`, `BLOCKED`, `IN REVIEW` and `DONE`. A task is `DONE` once its branch is merged.

| Task ID | Task name | Branch | Status | Dependencies | Completion notes |
| --- | --- | --- | --- | --- | --- |
| 0.1 | Project governance | `docs/project-governance` | DONE | None | Governance documents created. Merged (PR #1). |
| 0.2 | System architecture documentation | `docs/system-architecture` | DONE | 0.1 | Architecture documents and ADR-001 to ADR-004 created. Merged (PR #2). |
| 0.3 | Business requirements and workflows | `docs/business-requirements` | DONE | 0.1, 0.2 | [Specification](requirements/business-requirements.md) written. Merged (PR #3). Business owner answers to the [open questions](requirements/open-questions.md) pending. |
| 1 | Database design and data modeling | `feat/task-1-database-design` | DONE | 0.1, 0.2, 0.3 | [Schema](architecture/database-design.md), migrations and database tests implemented. Merged (PR #4). [Assumptions](architecture/database-design.md#assumptions-to-confirm) need business confirmation. |
| 2 | Backend foundation | `feature/task-2-backend-foundation` | IN REVIEW | 0.2, 1 | [NestJS foundation](architecture/backend-foundation.md): configuration, database access, API conventions, logging, health checks and tests. Awaiting review and merge. |
