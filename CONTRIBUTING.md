# Contributing

AgentGuard is being built in explicit stages. Check [docs/PROGRESS.md](docs/PROGRESS.md) and the supplied build prompt before taking on a change; keep work within the current stage unless the maintainer asks to advance it.

## Local checks

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run prices:check
npm run docs:check
npm run examples:check
```

Use small, focused changes. Update `docs/DECISIONS.md` when changing a safety or pricing assumption. Add a Changeset for user-visible release changes after the package name and publishing status are resolved. Do not publish this private candidate.
