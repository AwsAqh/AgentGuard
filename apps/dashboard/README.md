# AgentGuard dashboard

This private React/Vite application is the optional Stage 6 dashboard. It reads event history from `apps/server` and provides a no-credential demo workspace.

## Run locally

From the repository root in PowerShell:

```powershell
npm ci --prefix apps/dashboard
npm --prefix apps/dashboard run dev
```

To use a live workspace, start the Postgres-backed API as described in [server setup](../server/README.md), issue a workspace API key with the server CLI, then connect to `http://localhost:8080` from the dashboard. The browser stores the key in `sessionStorage` for the current session. The optional `VITE_AGENTGUARD_API_URL` environment variable changes the default API URL.

## Build and checks

```powershell
npm --prefix apps/dashboard run build
npm --prefix apps/dashboard exec -- playwright install chromium
npm --prefix apps/dashboard run test:e2e
```

The browser suite uses Chromium and scans the sign-in, overview, runs, budgets, alerts, and settings screens with axe-core.

## Current limits

- The dashboard reads events from the API. Budget entries and alert rules are drafts stored in this browser's local storage; they do not configure enforcement or persist to the server.
- Alert previews are local and do not send messages. Stage 7 SDK notifiers send debounced Slack, Resend email, or HTTPS webhook alerts from the agent process; the dashboard does not store delivery logs.
- API key creation and revocation remain server/operator tasks. Keys are not displayed after initial entry; a replacement key is verified against the API before being stored for the session.
- The first-event panel shows an example `POST /v1/events` request. The ingest API accepts event metadata and cost totals, not prompts or completions.
