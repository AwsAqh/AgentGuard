# AgentGuard build progress

Project location: `C:\Users\awsaq\Desktop\agentguard`
Source plan: `C:\Users\awsaq\Downloads\AGENTGUARD_CODEX_PROMPT.md`
Current phase: **All planned stages complete — Stage 8 delivered as a launch-preparation slice**

## Completed stages

### Stage 0 — Plan

- Reviewed competitor claims, package/domain collision risk, proposed structure, dependencies, and implementation risks.
- Recorded the name collision as unresolved. The package remains private and is not publishable yet.

### Stage 1 — Core engine

- Added micro-USD math, in-memory atomic reservations, budget windows, settlement/expiry sweep, pricing lookup, loop detection, errors, and event callbacks.
- Added unit and concurrency/property tests, strict TypeScript build, ESM/CJS output, and pricing freshness check.

### Stage 2 — Adapters and context

- Added OpenAI and Anthropic SDK-shaped wrappers, generic `guard.run`/`guard.wrap`, AsyncLocalStorage identity inheritance, and streaming settle/abort handling.
- Added fake-provider tests and the optional Vercel AI SDK middleware example.

## Stage 3 — Complete

- Implemented `demo`, `init`, and `stress` commands without API keys or network access.
- Added the 250-request concurrency measurement, oversized settlement, and simulated store-outage scenarios. Process-restart persistence waits for Stage 4 because the current store is in-memory.
- Rewrote the README around runnable quickstart examples and added scripts that execute each README JavaScript block and fake-provider example in CI.
- Added Node 20/22/24 GitHub Actions checks, Changesets configuration, MIT license, security/contribution guidance, and issue/PR templates.
- Kept the package private and unpublished while the name collision remains unresolved.

## Decisions and limits

- Use npm and the existing lockfile for this single-package candidate; a workspace tool adds no value until packages split.
- Pin Changesets to its Node 20-compatible v2 maintenance line; v3 currently requires Node 22.11+.
- Stress output records measured local values at runtime. README claims no unmeasured performance result or competitor comparison.
- Persistent-store restart testing remains deferred to Stage 4; no result is claimed for it here.

## Stage 3 completion record

Checks passed on Node 24.14.1: 17 tests; lint; strict typecheck; ESM/CJS build; pricing freshness; README snippets; fake provider examples; CLI demo and init safety checks; and package dry run. Production dependency audit: zero findings.

Measured stress snapshot: 250 parallel calls, 50 admitted, 200 blocked, $0.000 overshoot; oversized settlement $0.005 overshoot; simulated store outage blocked. Run duration is printed by the CLI and varies by machine.

The Changesets CLI is installed and configured. `changeset status` could not be verified because this Desktop folder does not have Git metadata or a `main` base branch yet. This is a release workflow setup limitation, not a failed code/build check. No publish or release operation was run.

## Stage 4 — Complete: optional persistent stores

- Added `FileStore` with process lockfiles, stale-lock recovery, validated snapshots, fsynced temporary writes, and atomic rename. State survives recreation of the store.
- Added `RedisStore` with Lua atomic multi-scope reservations, settlement, release, spend reads, and expiry/ledger cleanup. Redis remains an optional caller-provided dependency.
- Added loud once-per-process logging for explicit `failMode: "open"` and chaos tests for persistence, concurrent reservations across instances, stale/live locks, corrupt files, and storage outages.
- Added README store configuration and updated this decision record.
- A Redis server is not available locally, so live Lua execution still needs CI or deployment validation against Redis.

### Stage 4 completion record

On Node 24.14.1, all 22 tests passed, including five new persistent-store/outage scenarios. Strict typecheck, lint, dual ESM/CJS build, README executable snippets, fake-provider examples, and price freshness check passed. The Lua implementation has not been run against a live Redis server in this environment; Redis outage wrapping is covered with a failing client double.

## Stage 5 — Complete: ingest API and Postgres

- Added the isolated `apps/server` package using Express 5, Zod, `pg`, and Drizzle; the core package still has zero runtime dependencies.
- Added SHA-256 API-key issuance/authentication, strict batch event validation, tenant-scoped idempotent ingest, keyset event pagination, and an atomic database-backed fixed-window rate limit.
- Added Postgres schema and migration for API keys, events, rate limits, budget reservations/scopes, and settled spend entries.
- Added core `PostgresStore` with sorted transaction advisory locks, atomic multi-scope checks/reservations, settlement, release, spend reads, and expiry/ledger cleanup. Its Postgres client contract is structural, so core does not import `pg`.
- Added API tests plus live Postgres integration tests for API-key hashing, idempotent ingest, parameter-safe pagination, rate limits, concurrent budget reservations, settlement, and no partial holds when a scope blocks.
- Added a disposable Postgres service to CI and documented server setup, key issuance, migrations, API contract, and current limits.

### Stage 5 completion record

On Node 24.14.1 with PostgreSQL 17 in a disposable local container: 28 tests passed (including all live database tests); server and core strict typechecks/builds passed; lint passed. The SQL migration was also exercised by the integration tests. The API is ingest/read only; tenant provisioning, admin UI/key revocation workflow, dashboard, and deployment hardening remain future work.

## Stage 6 — Complete: dashboard

- Added an isolated React/Vite dashboard under `apps/dashboard` with responsive dark/light themes, overview metrics and spend chart, run timelines, budget drafts, alert rule drafts, API settings, empty/loading/error states, and first-event guidance.
- Added a demo workspace that works without an API key and a live workspace that reads the existing authenticated event endpoint. The browser smoke suite checks the demo, empty live workspace guidance, mobile navigation, and axe-core accessibility on the main screens.
- Added dashboard build and Chromium browser checks to CI and documented setup at both the repository root and in the dashboard package.
- Dashboard budgets and alert rules are local browser drafts only. Server-backed budget administration, alert delivery, hosted sign-in, and self-service API key lifecycle remain future work; local SDK budget enforcement is separate from this UI.

### Stage 6 completion record

Dashboard production build and three Playwright browser flows passed using installed Chrome, including axe-core scans for sign-in, overview, runs, budgets, alerts, and settings. Root lint passed with 10 non-blocking CSS selector-order warnings; strict typecheck, README snippets, fake-provider examples, and price freshness checks passed. The core suite passed 25 tests; three Postgres integration tests were skipped locally because no Postgres service was running (Stage 5’s earlier recorded run passed all 28 with its disposable database).

## Stage 7 — Complete: alerts and cloud reporter

- Added `CloudReporter`, which subscribes to `GuardEvents`, maps only allow-listed metadata, batches to `POST /v1/events`, bounds its in-memory queue, times out requests, and retries failed batches. Event listeners never await or perform network requests, so telemetry cannot delay budget enforcement.
- Added debounced Slack incoming webhook, Resend email, and generic HTTPS webhook notifiers with event filters and isolated `onError` callbacks. Alert content excludes prompts and completions.
- Added loop-stop events to `LoopDetector`, the cloud event contract, dashboard event rendering, and a forward-only Postgres migration. The server migration runner now applies ordered SQL migrations.
- Updated dashboard settings to show cloud reporter/notifier setup. Dashboard alert rows remain local drafts; the SDK sends alerts and the dashboard does not claim to provide a hosted delivery log.
- Added unit coverage for sanitization, retry, bounded queues, loop events, debouncing, notifier providers, and secure webhook URLs; added executable docs and mock-transport examples.

### Stage 7 completion record

Core suite: 35 passed, including all Postgres integration tests against a temporary PostgreSQL 17 container. The server migration runner applied `0001_init` and `0002_loop_event`, then reported the database up to date on a second run; the container was stopped and removed without a volume. Core/server/dashboard strict builds, root lint (10 non-blocking stylesheet selector-order warnings), typecheck, 4 executable README examples, 3 runnable examples, pricing freshness, and 3 Playwright/axe browser flows passed.

## Stage 8 — Complete: billing boundary and landing page

- Added a `BillingProvider` interface and optional Paddle Billing adapter with sandbox/live endpoints, server-owned price IDs, transaction checkout creation, HTTPS checkout URL validation, raw-body HMAC signature verification with timestamp tolerance, and subscription lifecycle mapping.
- Added a Postgres migration for subscriptions and webhook-event idempotency. Billing routes provide plan metadata, tenant subscription status, checkout-session creation, and a public Paddle webhook endpoint. The whole billing surface returns unavailable when credentials/catalog IDs are absent.
- Added adapter and API tests for checkout metadata, signature checks, webhook mapping/idempotency, auth scope, and unavailable behavior. Updated Postgres integration setup to include migration 0003.
- Created a responsive static landing page with the pre-call budget promise, illustrative terminal, copyable local demo command, benefits, capability comparison, FAQ, proposed pricing, and draft Terms/Privacy routes. Its GitHub button still needs the verified URL configured at deployment.
- Pricing ($29 Pro, $99 Team, proposed Free limits) is explicitly unvalidated. Signup, tenant provisioning, entitlement enforcement, and checkout are not implemented on the landing page. Paddle checkout requires operator-owned credentials, price IDs, default payment link, and approved checkout domain. Legal pages remain drafts with unresolved entity/contact/jurisdiction and policy review fields.
- Root README, landing README, lint scope, CI build, decisions, and this progress record describe feature boundaries. No credentials, catalog, external account, or live service were configured.

### Stage 8 verification

On Node 24.14.1 with a disposable PostgreSQL 17 container: all 42 tests passed, including billing signature/route tests and Postgres persistence/idempotency for migration 0003. Core strict typecheck/build, server strict build, landing strict TypeScript/production build, root lint, README executable snippets (4), runnable examples (3), and price freshness passed. Lint reports 24 non-blocking CSS selector-specificity warnings across the dashboard and landing stylesheets. The temporary database container was stopped and removed without a volume.

### Next step

All eight planned stages are implemented. The source repository is now public at https://github.com/AwsAqh/AgentGuard. Remaining launch work includes confirming npm package scope ownership and publishing access, reviewing legal terms and business identity, validating pricing and entitlements, completing hosted tenant/signup management, configuring Paddle sandbox products and payment link, and running a sandbox purchase/webhook lifecycle test. Keep live billing disabled until those operator-owned launch prerequisites are completed.

## Public source publication — 2026-12-08

- Created the first commit (`d44196e`) and pushed it to the empty `master` branch of the supplied GitHub repository. GitHub API confirmed the repository visibility is public and `master` is the default branch.
- Added the project source, docs, tests, CI, and MIT license. Generated `output/` and `tmp/` artifacts are excluded from Git.
- Prepared `@awsaqh/agentguard-core@0.1.0` for public npm access under the authenticated user's own scope. Publishing `@agentguard/core` returned 404 because the account does not have access to create packages in the `@agentguard` organization. Final publication is waiting for npm's interactive two-factor/passkey authorization; no npm package version is live yet.

## Real-world scenarios — Complete

- Added `docs/REAL_WORLD_SCENARIOS.md` to explain the request estimate → budget reservation → provider call → usage settlement algorithm in plain language.
- Mapped support workflows, parallel workers, retries, provider failures, streaming, unknown model prices, storage outages, telemetry outages, overruns, process restart, and missing customer identity to existing or new tests.
- Added cost-free fake-provider scenarios for customer shared caps, concurrent global budgets, repeated-call loop stopping, and a timed-out provider call followed by a blocked retry.
- Recorded key product limits: token estimates are heuristic; streaming stop is reactive; cost can exceed estimates; loop detection is opt-in; customer IDs must be supplied; live Redis and bill-accuracy validation remain outstanding.
- Compared current positioning against documented gateway budgets and a related Node pre-call guard package. The generic “prevent overspend” claim is not unique; possible local SDK integration convenience remains a hypothesis to validate with developers.

Verification on Node 24: all 42 active tests passed; 4 Postgres integration tests were skipped because no database service was running in this check. TypeScript typecheck and ESM/CJS production build passed. Root lint passed with 24 existing non-blocking CSS selector-specificity warnings (none in the new test file).
