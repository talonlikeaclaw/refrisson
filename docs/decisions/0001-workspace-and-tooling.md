# 0001 — Workspace and tooling

- **Status:** accepted for bootstrap (2026-12-16)
- **Context:** The repository starts from planning docs only. The team needs one workspace, shared contracts, fast checks, and a PWA build without a large toolchain.
- **Decision:**
  - Use a pnpm workspace with `apps/web`, `apps/api`, and `packages/shared`.
  - Target Node 24. Pin pnpm 10.29.3 with `packageManager`.
  - Use strict TypeScript for all packages. Build `@refrisson/shared` before the API and web checks.
  - Use Biome for lint and format.
  - Use Vitest for unit and integration tests and Playwright WebKit for browser smoke tests.
  - Use CSS custom properties for tokens. Do not add Tailwind.
  - Use React Router for client routes.
  - Serve the built web app and the API from one Hono process in production.
  - Use self-hosted Work Sans and JetBrains Mono from Fontsource.
  - Generate provisional PWA icons from a simple source SVG. Replace them when brand assets exist.
- **Consequences:**
  - The shared package must be built before typecheck, test, and dev startup. A later change can add a watch build if it becomes slow.
  - CSS tokens live in `apps/web/src/styles/tokens.css`. The DESIGN.md seed gets replaced by resolved tokens after the first surface finish pass.
  - Bootstrap-only state (resolved): ADRs 0002-0004 added SQLite, auth, and Pi runtime credentials. The demo route is now for tests and local UI review and is disabled in production unless `ENABLE_DEMO=true`.
  - Placeholder icons are marked as provisional. They are not a logo.
