# AgentGuard landing page

Static Vite/TypeScript marketing site, served independently from the SDK and API.

```powershell
npm ci --prefix apps/landing
npm --prefix apps/landing run dev
npm --prefix apps/landing run build
```

Set `VITE_GITHUB_URL` to the canonical HTTPS GitHub repository URL at build time to enable the repository link. It intentionally stays disabled until that URL is confirmed. `/terms` and `/privacy` are draft legal copy with owner and launch placeholders; obtain legal review and complete those fields before publication.

The displayed $29 Pro and $99 Team prices and Free limits are unvalidated planning hypotheses. The page does not offer checkout. The API-side Paddle adapter is optional and disabled unless all Paddle credentials and price IDs are configured; self-service tenant creation, plan entitlements, and production checkout are not implemented.
