# AgentGuard: real-world scenarios and test plan

Updated: 2026-12-08

This guide explains what the guard does in ordinary agent workflows, what we can test without spending money, and which failures still need real provider validation. All automated scenarios use fake clients; they make no network calls and incur no API charges.

## How a guarded call works

For each supported model request, the adapter estimates input tokens from the request text and reserves the requested output ceiling (4,096 tokens by default when the request omits one). It prices that estimate, then atomically asks the configured store whether the amount fits every applicable budget. A blocked reservation means the provider method is never called.

After a successful response, AgentGuard prices the provider's reported token usage and replaces the estimate with actual usage. If a provider call errors or usage is missing, it keeps the full reservation because the provider might already have processed and billed the request. Concurrent requests include their reservations in the same check so they cannot all spend the same remaining balance.

The loop detector is a separate, opt-in check. Agent code calls `beforeCall` before each model/tool attempt; it can stop repeated identical requests, too many calls/steps, long runs, rapid cost accumulation, or repeated tool failures. It hashes request material for matching rather than storing the prompt. Merely wrapping the SDK does not automatically enable this detector.

## Scenario catalog

| Real workflow or failure | Desired guard behavior | Current support and test |
| --- | --- | --- |
| Support assistant makes several model calls for one ticket | Stop before a customer, run, or agent limit is exceeded | Customer-scoped multi-run flow is tested in `real-world-scenarios.test.ts`; run/agent scopes are also covered in `reservation.test.ts` and adapter tests |
| Parallel workers share a company allowance | Count in-flight reservations atomically; reject calls that cannot fit | Twelve simultaneous fake requests against five micro-dollars admit exactly five in `real-world-scenarios.test.ts`; store invariants also have property/concurrency tests |
| Agent retries the same prompt/tool action forever | Stop repeat request before the next provider call | `LoopDetector` test plus integrated retry scenario; caller must invoke detector in its loop |
| Tool/provider returns an error or times out | Assume the request may have incurred cost; retain its reservation and prevent unsafe retry | Simulated timeout scenario verifies next call is blocked; no tool execution itself is billed by the LLM guard |
| Model produces a long stream | Abort when observed streamed cost exceeds its reservation; account observed cost | Over-budget stream and early consumer exit are tested in `adapters.test.ts` |
| Provider returns incomplete/missing usage | Charge the reserved estimate as a conservative fallback | Covered in adapter settlement behavior; this may overstate actual spend |
| Model name is new or absent from bundled price table | Use the most conservative known provider rate and warn, or reject by configuration | `pricing.test.ts`; only bundled/recognized provider families can get a fallback, otherwise pricing fails closed |
| Redis/Postgres/file store is unavailable | Default behavior blocks before the API call; optional fail-open permits unmetered calls with a warning | Store outage and fail-mode tests in `persistent-stores.test.ts`; this guide expects default fail-closed mode |
| Spend telemetry endpoint or alert service is down | Do not delay or change local enforcement; retry/drop telemetry according to queue policy | Reporter and notifier behavior covered by `cloud.test.ts` |
| Usage exceeds the estimate after a completed response | Record the actual overrun; future calls see it and can be blocked | Settlement and stress scenario covered; a completed provider charge cannot be undone, so one call can overshoot a cap |
| Process restarts or multiple app instances share limits | Persist and coordinate reservations with a shared store | FileStore restart and parallel instances are tested; Postgres integration was tested with temporary PostgreSQL; live Redis Lua execution remains unverified here |
| Customer identity is missing or inconsistent | Avoid silently assuming the correct customer; customer-scoped limit cannot apply without `customerId` | Current behavior skips an absent customer scope. Applications must pass stable IDs; this is a critical integration check |

## Run the safe tests

From the project root:

```sh
npm test
npm run typecheck
npm run build
npm run demo
npm run stress
```

`npm run demo` and `npm run stress` use local fake calls. The test suite also uses deterministic fake SDK-shaped clients. It does not prove provider invoice accuracy, SDK compatibility across every provider version, or performance in your deployment.

To inspect a concrete scenario, run:

```sh
npx vitest run test/real-world-scenarios.test.ts
```

## Carefully validate with a provider

Only after the fake tests pass, run a small opt-in pilot in a disposable application/account:

1. Set a low provider-side hard limit as a second safety net and use a fresh API key.
2. Configure AgentGuard with a tiny daily or per-run limit and stable customer/run IDs.
3. Start with one non-streaming call with a known, small output ceiling; compare AgentGuard's settlement to the provider usage response and invoice dashboard.
4. Repeat with a deliberate multi-step workflow, a retry, and a stream. Record whether each request was blocked before it reached the provider.
5. Simulate store failure locally; do not take down a production budget store to test this.

Never treat AgentGuard as an invoice or billing ledger. Provider pricing changes, surcharges, cached/reasoning token accounting, missing usage, and already-in-flight calls can make estimates differ from charges. Keep provider-side caps enabled.

## What competitors mean for this project

Spend caps are already available in gateway products. LiteLLM documents limits for proxy, organization, team, member, project, key, user, customer, and tag scopes. Langfuse's AI Gateway has budgets across key, user, group, and organization scopes. A related npm package, `@salimassili/ai-costguard`, also describes pre-call cost checks for Node.js agents. So “we stop AI overspending” by itself is not a defensible unique feature.

AgentGuard's plausible niche to validate is a small TypeScript library that can add a local pre-call gate to an existing provider SDK without routing traffic through a new gateway, with shared-store support when an app needs cross-process limits. That tradeoff matters to some teams and is not automatically better: gateways provide centralized administration and broad identity management, while a library depends on correct integration and identity propagation.

Before claiming an advantage, interview developers and test a specific outcome: can they install it in minutes, understand every block, trust its estimates, and cover the exact SDK/framework they already use? Candidate differentiators to investigate are framework-native integrations (Vercel AI SDK/LangChain/Mastra), a genuinely easy inspect-only/dry-run mode, explainable per-call budget decisions, and production-grade Redis/Postgres validation. This document does not claim those are unique or implemented unless the code says so.

## Known limits to resolve before relying on it

- Token estimation is a JSON-character heuristic, not provider tokenization. Large/multimodal inputs can be misestimated.
- Streaming enforcement is reactive: the over-budget chunk may already have been generated/billed when the SDK observes it and aborts.
- Usage/cost may exceed the reservation; a completed call cannot be uncharged.
- LoopDetector only works where the application calls it. It is not automatically placed around all agent frameworks or tools.
- Customer limits require applications to provide consistent customer IDs. Missing IDs omit the customer budget check.
- Redis atomic reservation code has not yet been exercised against a live Redis server in this environment.
- No broad accuracy study against provider bills or user validation of product-market fit has been completed.

These are the next learning targets: inspect each reservation in plain language, compare estimates with real usage under a tiny controlled pilot, and ask developers where their current gateway or provider caps still leave a gap.
