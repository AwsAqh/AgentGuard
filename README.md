# AgentGuard
[▶ Watch the AgentGuard explainer (50 seconds)](https://drive.google.com/file/d/15TSquAAIoWZNGt1362KIFKFagLLIRs2O/view?usp=sharing)

See the request flow, budget check, shared limits, and what happens when actual cost exceeds the estimate.



**Reserve estimated model cost before the provider call. Settle against usage afterward. Block a call when the budget has no headroom.**

AgentGuard is an in-process TypeScript spend guard for AI agents. The core has no runtime dependencies and needs no proxy, database, or API key for its local demo. The source is public at [github.com/AwsAqh/AgentGuard](https://github.com/AwsAqh/AgentGuard). The intended npm package name is `@awsaqh/agentguard-core`; its initial publish is pending npm authentication.

## Quickstart

After the initial npm publish is complete, install the package in an existing Node.js project:

```sh
npm install @awsaqh/agentguard-core
```

From this checkout, run:

```sh
npm install
npm run build
npm run demo
```

The demo uses a fake provider and no credentials. It admits three estimated $0.004 calls against a $0.01 run budget, settles $0.003 per call, and blocks the next request before the provider method is invoked.

### Figure 1 — What happens around each model request

```mermaid
flowchart LR
    A["Agent prepares a model request"] --> B["Estimate input and output cost"]
    B --> C["Reserve against every matching budget"]
    C --> D{"Enough headroom?"}
    D -- "No" --> E["Block before provider call"]
    D -- "Yes" --> F["Call model provider"]
    F --> G["Read reported token usage"]
    G --> H["Settle reservation to actual cost"]
    F -. "Error or missing usage" .-> I["Keep full reservation"]
```

### Figure 2 — Why the demo allows three calls

The estimate is $0.004 per call. Each fake response reports $0.003 actual cost, so unused reserved headroom is released after settlement.

```mermaid
flowchart LR
    A["Run cap: $0.010"] --> B["Call 1: reserve $0.004<br/>settle $0.003<br/>spent $0.003"]
    B --> C["Call 2: reserve $0.004<br/>settle $0.003<br/>spent $0.006"]
    C --> D["Call 3: reserve $0.004<br/>settle $0.003<br/>spent $0.009"]
    D --> E["Call 4: $0.009 + $0.004 = $0.013<br/>Block before provider call"]
```

### Figure 3 — If actual provider cost is higher than estimated

```mermaid
flowchart LR
    A["Budget: $0.010"] --> B["Reserve estimate: $0.003"]
    B --> C["Send request"]
    C --> D["Provider reports actual: $0.014"]
    D --> E["Record $0.014<br/>Budget is exceeded by $0.004"]
    E --> F["Block later requests"]
```

The provider charge in Figure 3 has already happened. AgentGuard records the reported overrun and blocks later calls; it cannot undo a completed provider charge. Input token estimates are approximate, and streaming aborts can only react after output chunks arrive. Keep provider-side spending limits as a backstop.

The core API can be exercised directly:

```js
import {
	createGuard,
	isBudgetExceededError,
	usdToMicroUsd,
} from "@awsaqh/agentguard-core";

const guard = createGuard({ budgets: [{ scope: "run", limit: 0.01 }] });
let completed = 0;
let blocked = false;
for (let attempt = 0; attempt < 4; attempt++) {
	try {
		const hold = await guard.reserve(
			{ runId: "quickstart-run" },
			usdToMicroUsd(0.004),
		);
		// This stands in for a provider call; no request leaves the process.
		await guard.settle(hold, usdToMicroUsd(0.003));
		completed++;
	} catch (error) {
		if (!isBudgetExceededError(error)) throw error;
		blocked = true;
	}
}
if (completed !== 3 || !blocked)
	throw new Error("Budget quickstart did not block as expected");
console.log(
	`Blocked after ${completed} completed calls; settled spend is $${(completed * 0.003).toFixed(3)}.`,
);
```

## Provider adapters

`wrapOpenAI(client, guard, context)` covers Chat Completions, Responses, Completions, and Embeddings create methods. `wrapAnthropic(client, guard, context)` covers Messages create. Both preserve the client’s TypeScript type and do not add the provider SDK as a runtime dependency.

Run the SDK-shaped fake-provider examples with `npm run example:openai` and `npm run example:anthropic`. Calls nested under `guard.run({ agentId, customerId }, callback)` inherit run identity and tags through AsyncLocalStorage. For app-side Vercel AI SDK middleware, see [vercel-ai-middleware.example.ts](vercel-ai-middleware.example.ts); install `ai` and `@ai-sdk/provider` in your app to use it.

```js
import { createGuard, wrapOpenAI } from "@awsaqh/agentguard-core";

const fakeOpenAI = {
	chat: {
		completions: {
			async create(request) {
				return {
					model: request.model,
					usage: { prompt_tokens: 12, completion_tokens: 8 },
				};
			},
		},
	},
};
const guard = createGuard({ budgets: [{ scope: "run", limit: 1 }] });
const openai = wrapOpenAI(fakeOpenAI, guard, { agentId: "support-bot" });
await guard.run({ runId: "provider-example" }, () =>
	openai.chat.completions.create({
		model: "gpt-6.2-sol",
		messages: [{ role: "user", content: "Hello" }],
		max_tokens: 300,
	}),
);
```

## Cloud reporting and alerts

Attach a cloud reporter to the guard's event bus to batch sanitized events to the ingest API. The reporter keeps a bounded in-memory queue, times out requests, retries failed batches on the next flush interval, and never waits on network work from a budget callback. It does not serialize prompts or completion content. Call `close()` during shutdown to flush pending events when possible.

Debounced Slack, Resend email, and generic HTTPS webhook notifiers are also available. Configure only the events you want to alert on; for example:

```js
import {
	createAlertNotifier,
	createCloudReporter,
	createGuard,
	GuardEvents,
	LoopDetector,
} from "@awsaqh/agentguard-core";

const events = new GuardEvents();
const reporter = createCloudReporter({
	apiKey: "ag_live_replace_with_your_workspace_key",
	endpoint: "https://your-agentguard-api.example",
});
reporter.attach(events);
const alerts = createAlertNotifier(events, {
	targets: [
		{
			type: "slack",
			webhookUrl: "https://hooks.slack.com/services/replace-with-your-webhook",
			events: ["block", "loop"],
			debounceMs: 30_000,
		},
	],
});
const guard = createGuard({
	budgets: [{ scope: "global", limit: 25 }],
	events,
});
// The same event bus reports loop stops too.
const loops = new LoopDetector({ events, maxCalls: 100 });
// During shutdown: await reporter.close(); await alerts.close();
void guard;
void loops;
```

Email targets use Resend and require `apiKey`, `from`, and `to`. Slack and generic webhook targets require HTTPS URLs. A webhook target may include custom headers. `onError` callbacks report delivery failures and are isolated from enforcement. The SDK dashboard rules remain local drafts; the notifiers are configured in the agent process.

The executable [cloud reporter example](examples/cloud-reporter.mjs) uses a local mock transport and makes no external requests.

## CLI

- `npm run demo` — fake runaway-agent demo; no API key or network call.
- `npm run init` — writes `agentguard.config.mjs` in the current directory; use `npm run init -- --force` to replace it.
- `npm run stress` — reproducible 250-call concurrency burst, oversized-settlement case, and simulated store outage. It prints measured local timings and overshoot; results vary by machine and are not comparisons with other tools.

The package exposes an `agentguard` executable through its `bin` entry. When installed or linked, use `agentguard demo`, `agentguard init`, or `agentguard stress`. Publishing a package under the unscoped `agentguard` name is not part of this candidate.

## Measured stress snapshot

One run of `npm run stress` on Node 24.14.1, Windows x64 (December 7, 2026) admitted 50 of 250 concurrent $0.001 reservations against the $0.05 global cap, blocked 200, and measured $0.000 burst overshoot. The deliberately oversized settlement reserved $0.010 and settled $0.015, measuring $0.005 overshoot; the simulated store outage was blocked by the default fail-closed behavior. The script reports its own timing each run; this snapshot is not a performance guarantee. See [the exact stress script](src/cli.ts).

## Persistent stores

`MemoryStore` is the zero-setup default and loses state when its process exits. Use `FileStore` to retain reservations and spend across restarts on one host:

```js
import { createGuard, FileStore } from "@awsaqh/agentguard-core";

const guard = createGuard({
	budgets: [{ scope: "global", limit: 5, window: "month" }],
	store: new FileStore({ path: "./.agentguard/state.json" }),
});
```

FileStore serializes cooperating processes with a lockfile and atomic replacement. Keep its data on a local filesystem; network filesystems may not provide the required lock and rename guarantees.

For shared state across hosts, use `RedisStore` with an ioredis-compatible client. It uses a Lua script for atomic reservations across every applicable budget scope and adds no Redis package to AgentGuard's runtime dependencies:

```ts
import Redis from "ioredis";
import { createGuard, RedisStore } from "@awsaqh/agentguard-core";

const redis = new Redis(process.env.REDIS_URL);
const guard = createGuard({
	budgets: [{ scope: "global", limit: 5, window: "month" }],
	store: new RedisStore({ client: redis }),
});
```

Configure Redis persistence and availability to match your durability needs. The Redis client is caller-owned; close it when your application shuts down. Both stores surface storage errors as `StoreUnavailableError`; the default `failMode: "closed"` blocks on those errors. Explicit `failMode: "open"` allows unmetered calls and logs one loud warning per process.

## Hosted ingest server

The optional server is isolated in `apps/server`; its dependencies do not enter the core package. It provides API-key-authenticated event ingest and paginated event reads backed by Postgres. From PowerShell:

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

The key command prints the plaintext key once; the database stores only its SHA-256 hash. `POST /v1/events` accepts up to 100 strictly validated records per batch and is idempotent by `(tenant, eventId)`. `GET /v1/events?limit=50&cursor=...` uses an opaque keyset cursor. Both routes enforce a database-backed per-key rate limit. Prompt and completion fields are rejected by the event schema. Set `PORT` to change the default port 8080. Apply migrations before starting the API.

The API and Postgres store use Express, Zod, `pg`, and Drizzle in the server package; the published core package keeps zero runtime dependencies. Postgres budget reservations use sorted advisory locks inside a transaction so overlapping scopes serialize across server instances. See [server setup and migration notes](apps/server/README.md).

## Dashboard

The optional React dashboard lives in `apps/dashboard`. Start it from PowerShell with:

```powershell
npm ci --prefix apps/dashboard
npm --prefix apps/dashboard run dev
```

Open the local URL printed by Vite and choose the demo workspace, or connect to a running API with a workspace key. The demo works without Postgres or credentials. Build with `npm --prefix apps/dashboard run build`; the Playwright smoke and axe accessibility checks run with `npm --prefix apps/dashboard run test:e2e` (install Chromium with `npm --prefix apps/dashboard exec -- playwright install chromium`). Dashboard budget and alert rules are local browser drafts. SDK enforcement and Stage 7 alert delivery are configured in the agent process; API keys are issued by the server CLI.

## Landing page and billing integration

The static landing page is in `apps/landing`; run `npm ci --prefix apps/landing` and `npm --prefix apps/landing run dev`, or build it with `npm --prefix apps/landing run build`. Set `VITE_GITHUB_URL` to the verified repository URL to enable the GitHub button. The Terms and Privacy routes are marked drafts and must be completed and reviewed before publication.

Landing-page prices ($29 Pro and $99 Team) and Free limits are planning hypotheses, not validated offers. Checkout is unavailable. The API has an optional Paddle provider behind `BillingProvider`; it requires `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_PRO`, `PADDLE_PRICE_TEAM`, and optionally `PADDLE_ENVIRONMENT=sandbox|live`. Configure the Paddle default payment link and approved checkout domain before sandbox checkout can return a URL. This integration does not add hosted signup, tenant provisioning, subscription entitlements, or a live merchant account. See [billing and launch setup](apps/landing/README.md) and [Stage 8 progress](docs/PROGRESS.md).

## Development checks

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run prices:check
npm run docs:check
npm run examples:check
npm --prefix apps/dashboard run build
npm --prefix apps/dashboard run test:e2e
npm --prefix apps/landing run build
```

See [decisions and limitations](docs/DECISIONS.md) and [stage-by-stage progress](docs/PROGRESS.md). Pricing entries are a small dated snapshot, and request token estimation is a conservative heuristic rather than a tokenizer guarantee.

## Roadmap

1. Core engine (complete)
2. Provider adapters and context (complete)
3. CLI, reproducible stress tooling, docs, and CI (complete)
4. File and Redis stores (complete)
5. Ingest service and Postgres store (complete)
6. Dashboard (complete; local drafts and API key lifecycle are documented limits)
7. Alerts and cloud reporter (complete)
8. Billing and landing page (complete; checkout disabled and legal drafts require owner review)
