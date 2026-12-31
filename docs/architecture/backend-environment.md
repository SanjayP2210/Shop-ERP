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
| `TRUST_PROXY_HOPS` | No | `0` | 0 to 5. Reverse proxies in front of the application that add to `X-Forwarded-For` |
| `JWT_ACCESS_SECRET` | Yes | | At least 32 characters, random. Signs access tokens |
| `JWT_ACCESS_EXPIRES_IN` | No | `15m` | Duration, at most `1h` |
| `JWT_REFRESH_EXPIRES_IN` | No | `7d` | Duration, at most `30d`. A session ends when it is not used for this long |
| `SESSION_ABSOLUTE_EXPIRES_IN` | No | `30d` | Duration, at most `30d`. A session ends this long after sign-in, however much it is used |
| `PASSWORD_RESET_EXPIRES_IN` | No | `30m` | Duration, at most `24h`. Not used until resets can be delivered |
| `LOG_LEVEL` | No | `log` | `fatal`, `error`, `warn`, `log`, `debug` or `verbose`. Includes everything more severe |
| `PLATFORM_DATABASE_URL` | No | | `postgresql://` URL of a login role granted `shop_erp_platform` and nothing else. Without it there is no platform administration |
| `PLATFORM_JWT_SECRET` | With the one above | | At least 32 characters, random. Must differ from `JWT_ACCESS_SECRET` |

`NODE_ENV` has no default, so that a production deployment cannot silently run with development rules.

Durations are a whole number followed by `s`, `m`, `h` or `d`. Generate the secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

`TRUST_PROXY_HOPS` must match the deployment, because sign-in attempts are limited per client address. Too low, and all clients share one limit; too high, and clients can forge their address.

## Tool variables

Read by the Prisma CLI and the tests, never by the application.

| Variable | Used by |
| --- | --- |
| `MIGRATION_DATABASE_URL` | Prisma CLI, for migrations and `db:seed`. The role that owns the schema and may create roles |
| `SHADOW_DATABASE_URL` | `db:migrate:dev` and `db:drift`. An empty database |
| `PLATFORM_DATABASE_URL` | Also `platform:bootstrap-admin` and `platform:recover-admin` |
| `TEST_DATABASE_URL` | `test:e2e` and `test:db`. A disposable server whose user may create databases and roles |

`DATABASE_URL` and `MIGRATION_DATABASE_URL` are separate because the owner role gets around Row-Level Security and the append-only grants. The application checks its role and refuses to start with a privileged one.

## Per environment

| | Development | Test | Production |
| --- | --- | --- | --- |
| Source | Untracked `.env` | Set by the tests; `.env` supplies only `TEST_DATABASE_URL` | Injected by the platform or secret store |
| `CORS_ORIGIN` | Empty. Let Vite proxy `/api`, because sign-in works only on the same origin | Set by the tests | Empty for the same-origin deployment |
| Log format | Text | Captured by the tests | JSON lines |

Variables already set in the process win over `.env`.

## Production

- Give the running application `DATABASE_URL`, and `PLATFORM_DATABASE_URL` where the platform is administered. `MIGRATION_DATABASE_URL` belongs to the separate step that runs the migrations and then `db:seed`.
- Use a different `JWT_ACCESS_SECRET` in every environment. Changing it signs nobody out; clients refresh.
- The reverse proxy must pass the original `Host`, or `X-Forwarded-Host` with `TRUST_PROXY_HOPS` set. Otherwise the origin check refuses sign-in.
- Use different credentials in every environment, and TLS for a database on another host (`sslmode` in the URL).
- Never commit `.env`. Only `.env.example`, without real values, is tracked.
