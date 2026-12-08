# AgentGuard hosted server

This is the optional Phase 2 API package. Its dependencies are not added to the core package.

## Setup

Requirements: Node 20+ and PostgreSQL 13+. From the repository root, build core first so the local package dependency can resolve, then install the server dependencies:

```powershell
npm run build
npm ci --prefix apps/server
$env:DATABASE_URL = "postgres://postgres:postgres@localhost:5432/agentguard"
npm --prefix apps/server run db:migrate
npm --prefix apps/server run build
$env:TENANT_ID = "<tenant UUID>"
npm --prefix apps/server run create-key
npm --prefix apps/server run dev
```

`TENANT_ID` is an existing tenant UUID supplied by your control plane. Key creation prints the plaintext key once. Store it securely; only its SHA-256 digest is persisted. `DATABASE_URL` is required for migrations, key creation, and server startup. `PORT` defaults to 8080.

## API

- `POST /v1/events`: bearer authentication; JSON array of 1–100 strict event records; returns `202` with accepted and duplicate counts. `(tenant_id,event_id)` is unique, so retries do not duplicate rows.
- `GET /v1/events?limit=50&cursor=<opaque>`: tenant-scoped keyset pagination, with a maximum page size of 100.
- `GET /healthz`: process health only; it does not claim the database is healthy.

Event records contain event identity/type/time, budget scope IDs, model, integer micro-USD cost, and token counts. Types include `warn`, `block`, `loop`, `settle`, and `error`. Prompt/completion fields and other unknown fields are rejected. Error responses do not include database or credential details. The default rate is 600 authenticated requests per API key per fixed 60-second window; configure it in `createApp` when embedding the server. The `0002_loop_event` migration updates existing installations to accept loop-stop events.

The database-backed rate counter uses a single atomic upsert. PostgresStore takes sorted transaction advisory locks for all requested budget scope keys, checks spend and holds within the transaction, then inserts the reservation only if every blocking scope passes. Its SQL uses bound parameters. Run the Postgres integration suite with `AGENTGUARD_TEST_DATABASE_URL` set; CI runs it against a disposable Postgres service.

## Dependencies

Express handles HTTP routing, Zod validates request shapes, `pg` owns the connection pool, and Drizzle provides schema and parameterized query construction. These dependencies are isolated in this server package; the core SDK and PostgresStore implementation itself have no driver dependency.

## Current limits

- Tenant provisioning and administrative key revocation UI are not included; provision tenant UUIDs through your deployment/control plane and revoke a key by setting `revoked_at`.
- There is no web dashboard in this stage. Stage 6 covers the dashboard.
- Alert delivery runs from the SDK process using its Slack, Resend, or HTTPS webhook notifiers; this server does not store alert rules or delivery logs.
- `/healthz` reports process health only; add a separate readiness check to your deployment if it should include database availability.
