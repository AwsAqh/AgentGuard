# Decisions

## 2026-12-07 — Stage 1 core shape

- Keep Stage 1 as one TypeScript package. Split provider adapters and hosted components into later stages.
- Use integer micro-USD for budget comparisons. Public budget inputs are decimal USD; usage APIs expose integer token counts.
- Default unknown model handling is conservative and fail closed if no known price exists for that provider. The bundled table is intentionally small and must be maintained from provider pricing pages.
- The bundled pricing snapshot remains a small curated set rather than a complete catalog. OpenAI rates were checked against the [official pricing page](https://developers.openai.com/api/docs/pricing), and Claude 5.5 rates against [Anthropic’s model pricing announcements](https://www.anthropic.com/claude-opus-5-5) and [Haiku pricing](https://www.anthropic.com/claude/haiku).
- Anthropic’s Haiku pricing varies with prompt length; the bundled record uses the higher published tier to avoid under-reserving. Cache writes and provider-specific surcharges are not modeled yet.
- MemoryStore uses a serialized async critical section for atomic reserve checks and settlement. It is process-local and loses state on restart.
- Event callbacks are isolated from enforcement: callback exceptions are swallowed so instrumentation cannot break the guarded application.
- A warn budget is explicitly non-blocking; it emits an event when the threshold or cap is crossed.
- Failed verification of the store blocks by default. Explicit `failMode: "open"` is available for callers accepting unmetered calls during storage faults.
- Reservation TTL is 120 seconds by default. Expired reservations are released only when the caller invokes `sweepExpired`; Stage 1 does not create a background timer.
- Prompt hashing uses SHA-256; the detector retains hashes and timestamps rather than the input messages.

## 2026-12-07 — Stage 2 adapters and context

- Keep provider wrappers in the core package for now and implement them structurally. This preserves the SDK client type and avoids provider SDK runtime dependencies; callers install their chosen SDK.
- OpenAI interception covers `chat.completions.create`, `responses.create`, `completions.create`, and `embeddings.create`. Anthropic interception covers `messages.create`.
- Input tokens use a JSON-text length estimate (characters divided by three, multiplied by 1.2). This is a rough reserve estimate, not a tokenizer guarantee. A caller can use `guard.wrap` with a stronger estimator.
- If generation requests omit an output token ceiling, adapters reserve against 4,096 output tokens by default and emit one warning per model. Configure `defaultMaxOutputTokens` to change that ceiling.
- If provider usage is missing or incomplete after a call, the full reservation is settled. This is conservative when a request may have been processed.
- Streaming wrappers stop forwarding after observed cost exceeds the reservation, abort/cancel the upstream stream where supported, and settle the observed cost. Provider stream APIs differ; the adapters add a signal to the provider request options and retain the consumer's existing signal.
- AsyncLocalStorage context is process-global so nested guards and provider wrappers inherit the active run context. Explicit adapter context overrides inherited identity fields; tags are merged.
- The Vercel AI SDK 5+ example converts its Web ReadableStream to an async iterable inside `guard.wrap`, so settlement follows stream consumption. It remains an optional example and does not add AI SDK dependencies to the core.

## 2026-12-07 — Stage 3 CLI, stress suite, and release candidate

- Keep the CLI and adapters in the single `@agentguard/core` package for this candidate. The CLI is exposed as the `agentguard` bin, but the scoped package remains private until the product name and distribution path are resolved.
- Implemented `demo`, `init`, and `stress` with fake providers and no network calls. `init` refuses to replace a config unless `--force` is supplied.
- Stress checks use the in-memory store for 250 parallel calls, a deliberately oversized settlement, and an injected store outage. Process restart/persistence is not measured until Stage 4 provides a persistent store.
- Report the actual stress outputs and runtime environment in README. Timings are machine-specific; do not turn them into performance guarantees or competitor comparisons.
- Use npm and the existing lockfile for this single package. Add Changesets v2 as a dev tool to retain Node 20 compatibility; Changesets status needs Git metadata and the configured base branch.
- Add CI for Node 20, 22, and 24. README JavaScript blocks and fake-provider examples are executed by local scripts and CI after build.
- Package remains `private: true` at `0.1.0`. Do not publish or tag a release until name availability and repository ownership are resolved.

## 2026-12-07 — Stage 4 persistent stores

- `FileStore` reuses MemoryStore's reservation rules while holding an exclusive lockfile around each operation. It fsyncs a temporary snapshot and atomically renames it into place. It is intended for cooperating processes on one host and a local filesystem; it is not a distributed lock service.
- Lock records include host and PID. A local live PID prevents an aged lock from being reclaimed; an abandoned old lock can be removed after `staleLockMs`. Corrupt or unsupported snapshots fail closed as `StoreUnavailableError`.
- `RedisStore` uses one Lua `EVAL` to check every scope and write a reservation atomically. Redis keys share a hash tag for Redis Cluster. The store accepts the ioredis `eval`/`hgetall`/`smembers` surface without adding a runtime dependency; Redis client lifecycle and persistence remain application-owned.
- `failMode: "open"` emits one process-wide `console.error` when storage first fails and continues with an unmetered reservation. The default remains fail-closed.
- Chaos tests cover independent FileStore instances, restart persistence, stale/live lock behavior, corrupt data, Redis outages, and both fail modes. No Redis server is installed in the local environment, so the Lua reserve path is built and type-checked but not exercised against a live Redis instance in this stage.

## 2026-12-07 — Stage 5 server and Postgres

- Keep the hosted API in `apps/server` as its own private npm package. Express 5 handles HTTP, Zod validates strict requests, `pg` manages connections, and Drizzle builds parameterized queries/matches the project stack; none of these dependencies enter the core package.
- Store only SHA-256 digests of random API keys. The create-key command returns plaintext once; tenant creation is owned by a future control plane and tenant UUIDs are supplied by the operator.
- Event payloads are allow-listed and reject unknown keys so prompts/completions are not persisted. Event IDs are unique per tenant for idempotency. The server exposes bounded pages ordered by generated identity IDs; this avoids timestamp precision loss in cursors.
- Use a fixed-window rate counter in Postgres with an atomic upsert so multiple server instances share the same limit. Counts saturate after the threshold to avoid unbounded integer growth under continued 429 traffic.
- PostgresStore acquires transaction advisory locks for distinct scope keys in sorted order, then reads spend/holds and inserts all scope holds in the same transaction. Sorting avoids lock-order deadlocks; parameter binding keeps untrusted keys out of SQL text.
- CI starts a disposable PostgreSQL 17 service for integration tests. Locally the same tests ran against a temporary Postgres 17 Docker container; no database volume or production data was used.
- `apps/server` currently supports ingestion and event history only. It has no tenant provisioning, self-service key management UI, alert delivery, or dashboard in this stage.

## 2026-12-07 — Stage 6 dashboard

- Keep the dashboard in `apps/dashboard` with its own npm lockfile and dependencies so the core package remains free of browser runtime dependencies. Use React, Vite, TanStack Query, React Router, Tailwind CSS, and Recharts for the client UI and chart.
- The live dashboard reads the existing API event endpoint and keeps the API key in `sessionStorage`. It does not imply hosted authentication or key lifecycle support that the Stage 5 API does not provide.
- Budget and alert editors save local drafts in browser storage because the server API has no management endpoints. Budget enforcement stays in SDK configuration; at Stage 6, SDK alert delivery had not yet been added.
- Keep the demo workspace independent of the API so the dashboard can be explored without credentials or database setup. First-event guidance uses the actual event ingest contract.
- Verify primary user paths with Playwright and scan the main screens with axe-core. Split chart and general vendor dependencies into separate Vite chunks to avoid a single oversized bundle.

## 2026-12-07 — Stage 7 alerts and cloud reporter

- Subscribe the cloud reporter to the existing `GuardEvents` bus instead of coupling it to reservations or provider adapters. Map events to the server allow-list so prompt text, completions, arbitrary error messages, and tags are never uploaded. Keep a bounded memory queue and finite request timeout; telemetry failure cannot affect enforcement, and pending events may be lost if the process exits before delivery.
- Batch at most 100 events per request to match the ingest API. Requeue failed batches for a later interval and expose dropped-event and `onError` signals instead of blocking callers.
- Implement Slack, Resend, and generic HTTPS alert targets in the SDK process. Debounce each target/event pair using a trailing quiet period, filter event types per target, and keep delivery exceptions inside `onError`.
- Publish loop detector failures on the event bus and widen the stored event enum through an ordered migration so existing databases receive the additive event type safely.
- Keep dashboard alert drafts local until a hosted tenant alert-management API and delivery log exist; the SDK notifiers are operational independently of the dashboard UI.

## 2026-12-07 — Stage 8 billing and landing page

- Put checkout and webhook behavior behind `BillingProvider` and isolate Paddle credentials, API calls, and signature verification in its adapter. Keep the provider optional; absent full configuration means billing endpoints are unavailable. API calls use distinct sandbox/live hosts and never accept client-supplied Paddle price IDs.
- Use a server-created Paddle transaction with tenant and plan metadata; verify webhook signatures against the exact raw request bytes and reject stale timestamps. Persist event IDs and subscription state in Postgres transactionally so retries do not reapply events.
- Billing configuration wires a checkout API, but no hosted signup, tenant provisioning, plan entitlement enforcement, or payment management is claimed. Account/catalog/payment-link configuration and sandbox lifecycle validation are launch work; the live API endpoint exists in the adapter but no live credentials or catalog are configured.
- Treat landing prices and Free limits as hypotheses, not an offer. Show checkout unavailable and avoid unsupported competitor rankings. Enable the GitHub link only when the owner supplies a confirmed canonical URL.
- Terms and Privacy pages are review drafts. Entity, jurisdiction, contact, hosting/log retention, user-rights, and final paid-service disclosures require owner completion and qualified review before publication.
- Paddle’s current API requires versioned API headers, a configured default payment link for transaction checkout, and HMAC webhook verification; see [Paddle API versioning](https://developer.paddle.com/api-reference/about/versioning/), [default payment link](https://developer.paddle.com/build/transactions/default-payment-link/), and [signature verification](https://developer.paddle.com/webhooks/about/signature-verification/). Seller eligibility must be confirmed directly with Paddle before relying on availability.

## 2026-12-08 — Real-world scenario validation

- Use deterministic fake provider clients for ordinary CI scenarios so no test can incur API charges. Reserve real-provider checks for an explicit, tiny pilot with provider-side caps.
- Explain the distinction between pre-call reservation and post-call settlement. Reservations prevent simultaneous calls from all consuming the same known headroom; provider calls that exceed estimates can still overshoot because completed charges cannot be reversed.
- Present `LoopDetector` as opt-in because callers must invoke it before model/tool attempts; do not imply the SDK proxy automatically installs loop checks into arbitrary agent frameworks.
- Treat developer interviews, bill comparisons, framework coverage, and the proposed in-process integration niche as validation work, not proven differentiation. Gateway budgets and other Node pre-call guard packages already exist.

## 2026-12-08 — Public source repository

- Publish source at `https://github.com/AwsAqh/AgentGuard` on `master`. Exclude generated `output/` and `tmp/` files from the repository.
- Configure `@agentguard/core` for public npm access only after authenticated scope access is accepted. A successful source push or dry run does not imply npm publication; npm two-factor authentication must complete the publish.
