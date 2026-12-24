# Backend Environment

Settings of the backend in `backend/`. The template is [.env.example](../../backend/.env.example).

## Application variables

Validated at startup by [environment.ts](../../backend/src/config/environment.ts). An invalid value stops the application with a message that names the variable but never shows its value.

| Variable | Required | Default | Rules |
| --- | --- | --- | --- |
| `NODE_ENV` | Yes | | `development`, `test` or `production` |
| `DATABASE_URL` | Yes | | `postgresql://` URL of a login role granted `shop_erp_app` |
| `PORT` | No | `3000` | 1 to 65535 |
| `API_PREFIX` | No | `api` | Lowercase path without outer slashes. The version follows it: `/api/v1` |
| `CORS_ORIGIN` | No | Empty | Comma-separated exact origins. Empty disables CORS. Wildcards are rejected; production accepts only `https` |
| `LOG_LEVEL` | No | `log` | `fatal`, `error`, `warn`, `log`, `debug` or `verbose`. Includes everything more severe |

`NODE_ENV` has no default, so that a production deployment cannot silently run with development rules.

## Tool variables

Read by the Prisma CLI and the tests, never by the application.

| Variable | Used by |
| --- | --- |
| `MIGRATION_DATABASE_URL` | Prisma CLI. The role that owns the schema and may create roles |
| `SHADOW_DATABASE_URL` | `db:migrate:dev` and `db:drift`. An empty database |
| `TEST_DATABASE_URL` | `test:e2e` and `test:db`. A disposable server whose user may create databases and roles |

`DATABASE_URL` and `MIGRATION_DATABASE_URL` are separate because the owner role gets around Row-Level Security and the append-only grants. The application checks its role and refuses to start with a privileged one.

## Per environment

| | Development | Test | Production |
| --- | --- | --- | --- |
| Source | Untracked `.env` | Set by the tests; `.env` supplies only `TEST_DATABASE_URL` | Injected by the platform or secret store |
| `CORS_ORIGIN` | Empty when Vite proxies `/api`, otherwise the Vite origin | Set by the tests | Empty for the same-origin deployment |
| Log format | Text | Captured by the tests | JSON lines |

Variables already set in the process win over `.env`.

## Production

- Give the running application `DATABASE_URL` only. `MIGRATION_DATABASE_URL` belongs to the separate migration step.
- Use different credentials in every environment, and TLS for a database on another host (`sslmode` in the URL).
- Never commit `.env`. Only `.env.example`, without real values, is tracked.
