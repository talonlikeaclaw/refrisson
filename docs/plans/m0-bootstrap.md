# M0 bootstrap plan

## Goal

Create the first working foundation slice for Refrisson: a pnpm workspace, a shared contract package, a Hono API with health and demo streaming routes, an installable Vite React PWA shell with the Chat preview, tests, CI, and container files.

## Non-goals

- Real accounts, passkeys, or sessions.
- Real provider calls or Pi SDK integration.
- SQLite schema and migrations.
- Memory, notes, and search persistence.
- Notification push delivery.
- Real iOS device signoff.

These stay in M0 spikes or later milestones.

## Acceptance criteria

- `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` pass.
- The web app builds with a manifest and service worker.
- The API serves `/api/health`, `/api/version`, and `/api/demo/chat` with SSE.
- The built API serves the built web app and falls back to `index.html` for client routes.
- The chat preview streams a demo reply, shows citations, draws provenance ribbons, and handles a pending memory proposal.
- The shell has safe-area layout, light/dark themes, reduced transparency, offline status, and an iOS Safari install hint.
- Playwright WebKit smoke tests pass.
- Docker image builds and serves the app.

## Selected defaults

These resolve open choices for the bootstrap slice only. Record them in ADR 0001.

- CSS custom properties instead of Tailwind.
- Biome for lint and format.
- Work Sans and JetBrains Mono via Fontsource for self-hosted type.
- React Router for client routes.
- Placeholder app icons until brand assets exist.

## Verification

- Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` under Node 24.
- Run `pnpm e2e` under Playwright WebKit.
- Start the built container and check `/api/health` and the web shell.
- Capture a first-viewport screenshot of the chat surface.
- Run the Impeccable detector on the web source.

## Risks

- Node 24 is the target, but the host default `node` was 20.20.2 during bootstrap. Verification uses a Node 24 binary.
- The demo data is synthetic and must stay labeled as demo.
- The placeholder icon is not a brand asset.
- The seeded DESIGN.md tokens need a finish pass after the first real surface build.
