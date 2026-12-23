# Attributions

Refrisson is built with open-source software and draws on several public interface designs and reference implementations. This file lists the direct dependencies and the main project credits. Exact installed versions are pinned in `pnpm-lock.yaml`. Transitive dependencies keep their own licenses and notices in their packages.

## Runtime and platform

| Project                               | Version                 | License                                 | Source                                              |
| ------------------------------------- | ----------------------- | --------------------------------------- | --------------------------------------------------- |
| Node.js                               | 24                      | MIT                                     | [nodejs.org](https://nodejs.org/)                   |
| pnpm                                  | 10.29.3                 | MIT                                     | [pnpm.io](https://pnpm.io/)                         |
| SQLite                                | via better-sqlite3      | Public domain                           | [sqlite.org](https://www.sqlite.org/copyright.html) |
| Docker Official Image, Node 24 Debian | `node:24-bookworm-slim` | Node.js MIT and Debian package licenses | [Docker Hub](https://hub.docker.com/_/node)         |

## Application libraries

### API and domain

| Package                           | Version | License    | Source                                                                                           |
| --------------------------------- | ------- | ---------- | ------------------------------------------------------------------------------------------------ |
| `@better-auth/passkey`            | 1.7.30  | MIT        | [better-auth.com](https://www.better-auth.com/docs/plugins/passkey)                              |
| `better-auth`                     | 1.7.30  | MIT        | [better-auth.com](https://better-auth.com)                                                       |
| `@earendil-works/pi-coding-agent` | 1.10.0  | MIT        | [github.com/earendil-works/pi](https://github.com/earendil-works/pi)                             |
| `@hono/node-server`               | 2.1.13  | MIT        | [github.com/honojs/node-server](https://github.com/honojs/node-server)                           |
| `hono`                            | 5.0.3   | MIT        | [hono.dev](https://hono.dev)                                                                     |
| `@mozilla/readability`            | 0.6.0   | Apache-2.0 | [github.com/mozilla/readability](https://github.com/mozilla/readability)                         |
| `better-sqlite3`                  | 13.2.0  | MIT        | [github.com/WiseLibs/better-sqlite3](https://github.com/WiseLibs/better-sqlite3)                 |
| `drizzle-orm`                     | 0.45.4  | Apache-2.0 | [orm.drizzle.team](https://orm.drizzle.team)                                                     |
| `linkedom`                        | 0.18.15 | ISC        | [github.com/WebReflection/linkedom](https://github.com/WebReflection/linkedom)                   |
| `turndown`                        | 7.2.5   | MIT        | [github.com/mixmark-io/turndown](https://github.com/mixmark-io/turndown)                         |
| `turndown-plugin-gfm`             | 1.0.2   | MIT        | [github.com/domchristie/turndown-plugin-gfm](https://github.com/domchristie/turndown-plugin-gfm) |
| `typebox`                         | 1.3.27  | MIT        | [github.com/sinclairzx81/typebox](https://github.com/sinclairzx81/typebox)                       |
| `zod`                             | 4.6.7   | MIT        | [zod.dev](https://zod.dev)                                                                       |

### Web and interface

| Package                               | Version       | License      | Source                                                                               |
| ------------------------------------- | ------------- | ------------ | ------------------------------------------------------------------------------------ |
| `react`                               | 19.3.1        | MIT          | [react.dev](https://react.dev/)                                                      |
| `react-dom`                           | 19.3.1        | MIT          | [react.dev](https://react.dev/)                                                      |
| `react-router-dom`                    | 7.18.8        | MIT          | [github.com/remix-run/react-router](https://github.com/remix-run/react-router)       |
| `react-markdown`                      | 10.1.0        | MIT          | [github.com/remarkjs/react-markdown](https://github.com/remarkjs/react-markdown)     |
| `remark-gfm`                          | 4.0.1         | MIT          | [github.com/remarkjs/remark-gfm](https://github.com/remarkjs/remark-gfm)             |
| `rehype-highlight`                    | 7.0.2         | MIT          | [github.com/rehypejs/rehype-highlight](https://github.com/rehypejs/rehype-highlight) |
| `lowlight`                            | 3.3.0         | MIT          | [github.com/wooorm/lowlight](https://github.com/wooorm/lowlight)                     |
| `highlight.js`                        | 11.11.2       | BSD-3-Clause | [github.com/highlightjs/highlight.js](https://github.com/highlightjs/highlight.js)   |
| `@ui-sdk/core`                        | 0.1.0-beta.13 | Apache-2.0   | [github.com/vercel-labs/ui](https://github.com/vercel-labs/ui)                       |
| `@ui-sdk/react`                       | 0.1.0-beta.13 | Apache-2.0   | [github.com/vercel-labs/ui](https://github.com/vercel-labs/ui)                       |
| `@fontsource-variable/work-sans`      | 5.3.1         | OFL-1.1      | [fontsource.org/fonts/work-sans](https://fontsource.org/fonts/work-sans)             |
| `@fontsource-variable/jetbrains-mono` | 5.3.1         | OFL-1.1      | [fontsource.org/fonts/jetbrains-mono](https://fontsource.org/fonts/jetbrains-mono)   |
| `zod`                                 | 4.6.7         | MIT          | [zod.dev](https://zod.dev)                                                           |

### Shared contracts

| Package | Version | License | Source                     |
| ------- | ------- | ------- | -------------------------- |
| `zod`   | 4.6.7   | MIT     | [zod.dev](https://zod.dev) |

## Development and CI tools

| Tool                    | Version          | License           | Source                                                                                           |
| ----------------------- | ---------------- | ----------------- | ------------------------------------------------------------------------------------------------ |
| `@biomejs/biome`        | 2.6.11           | MIT OR Apache-2.0 | [biomejs.dev](https://biomejs.dev)                                                               |
| `typescript`            | 7.0.2            | Apache-2.0        | [typescriptlang.org](https://www.typescriptlang.org/)                                            |
| `vite`                  | 8.4.4            | MIT               | [vite.dev](https://vite.dev)                                                                     |
| `@vitejs/plugin-react`  | 6.3.1            | MIT               | [github.com/vitejs/vite-plugin-react](https://github.com/vitejs/vite-plugin-react)               |
| `vite-plugin-pwa`       | 2.0.0            | MIT               | [github.com/vite-pwa/vite-plugin-pwa](https://github.com/vite-pwa/vite-plugin-pwa)               |
| `tailwindcss`           | 4.3.5            | MIT               | [tailwindcss.com](https://tailwindcss.com)                                                       |
| `@tailwindcss/vite`     | 4.3.5            | MIT               | [github.com/tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss)               |
| `vitest`                | 5.1.2            | MIT               | [vitest.dev](https://vitest.dev)                                                                 |
| `@playwright/test`      | 1.66.0           | Apache-2.0        | [playwright.dev](https://playwright.dev)                                                         |
| `drizzle-kit`           | 0.31.11          | MIT               | [orm.drizzle.team](https://orm.drizzle.team)                                                     |
| `tsx`                   | 4.23.16          | MIT               | [tsx.hirok.io](https://tsx.hirok.io)                                                             |
| `@levischuck/tiny-cbor` | 0.2.13           | MIT               | [github.com/LeviSchuck/tiny-cbor](https://github.com/LeviSchuck/tiny-cbor)                       |
| `@types/node`           | 24.19.5          | MIT               | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) |
| `@types/react`          | 19.3.4           | MIT               | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) |
| `@types/react-dom`      | 19.3.0           | MIT               | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) |
| `@types/better-sqlite3` | 9.6.0            | MIT               | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) |
| `@types/turndown`       | 5.0.6            | MIT               | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) |
| Gitleaks                | GitHub Action v2 | MIT               | [github.com/gitleaks/gitleaks](https://github.com/gitleaks/gitleaks)                             |

## Visual and design credits

The Liquid Glass implementation in `apps/web/src/components/liquid-glass/` adapts public MIT-licensed work. Source files retain their original notices. Key credits:

| Project                 | Author        | License          | Source                                                                                     |
| ----------------------- | ------------- | ---------------- | ------------------------------------------------------------------------------------------ |
| Liquid Glass UI         | Bilal Gursen  | MIT              | [github.com/bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass)         |
| `liquid-glass` 0.0.2    | Glass HQ      | MIT              | [github.com/Glass-HQ/liquid-glass](https://github.com/Glass-HQ/liquid-glass)               |
| Glisse                  | 0kzh          | MIT              | [github.com/0kzh/glisse](https://github.com/0kzh/glisse)                                   |
| Liquid Glass Studio     | iyinchao      | MIT              | [github.com/iyinchao/liquid-glass-studio](https://github.com/iyinchao/liquid-glass-studio) |
| glimm                   | Noman Ijaz    | MIT              | [glimm.dev](https://glimm.dev)                                                             |
| Distortion Waves        | Jakub Antalik | MIT              | [libraries.dev/waves](https://libraries.dev/waves)                                         |
| Lué Studio contact form | Lué Studio    | Reference credit | [lue.studio/contact](https://lue.studio/contact)                                           |

UI SDK from Vercel Labs, listed under web libraries, supplies accessible behaviors used by the glass controls. The Refrisson name, icon, carafe illustration, and project-specific interface code are original to this repository.

## Development process

Refrisson is primarily developed with agentic AI using **Oh My Pi (`omp`)** and the **`impeccable`** design skill. See the `How this is built` section in [`README.md`](README.md) and the repository contract in [`AGENTS.md`](AGENTS.md).

## Notes

- License names and versions above come from the installed package metadata and repository manifests at the time of writing.
- This file is an attribution index and does not replace the full license text shipped with each package. Keep the license files in distributed dependencies when you redistribute a build.
- Packages from the pnpm lockfile that are not listed here are transitive dependencies. Their own licenses and notices apply.
