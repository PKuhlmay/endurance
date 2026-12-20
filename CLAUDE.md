# Endurance

A lean IDE built on Electron: several projects as tabs in one window, a code editor that
understands the code, Claude Code with multiple sessions per project, a terminal and everyday
git. Developed on macOS (Apple Silicon); see `README.md` for status and setup.

- Design reference (chosen variant "Werkbank"): `docs/design/*.dc.html`. These are
  design-canvas sources, not runnable pages; use them for layout, colors and type. They show the
  light palette only; the dark one (IDE-57) is in `styles/tokens.css`, see "Light and dark" in
  `docs/architecture.md`.

## Tech stack (pinned versions are in `package.json`)

Electron, Vue 3, TypeScript 6 strict, Pinia, xterm.js + node-pty, CodeMirror 6 with vtsls and
the Vue language server, Vitest, Playwright.

## Conventions

- Ticket keys `IDE-<n>` appear in code comments as pointers to the decision behind a line.
- UI text comes from the dictionary in `src/shared/i18n` (`t('area.key')`; German is the source, English
  the second language), never from a string in a component or in the main process. Code and
  comments are English.

## Dev commands and directory structure

pnpm only. `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm test:e2e` must be green.

| Command | Does |
|---|---|
| `pnpm install` | Dependencies and the Electron binary |
| `pnpm dev` | App with hot reload |
| `pnpm dev:own` | Like `pnpm dev`, with its own data folder `~/.endurance-dev`: use it while the installed Endurance runs, which has the real one |
| `pnpm build` | Build into `out/` (no packaged `.app` yet) |
| `pnpm release` | `pnpm build`, then the installer `dist/Endurance_<version>_macOS-arm64.dmg` (local, not notarized); on Linux an AppImage |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | `tsc` and `vue-tsc`, including `.vue` files |
| `pnpm test` | Vitest, `tests/unit/` |
| `pnpm test:e2e` | Build, then Playwright against the built app, `tests/e2e/` |

`ENDURANCE_USER_DATA=<folder>` replaces Electron's data folder.

| Path | Content |
|---|---|
| `src/main/` | Main process; `<domain>/`, `ipc/`, `environment/`, `window/` |
| `src/preload/` | Bridge, `window.endurance.<domain>` |
| `src/renderer/` | UI (Vue 3, Pinia): `src/stores/`, `src/components/` |
| `src/shared/` | Interface types and channel names per domain |

Read `docs/architecture.md` before adding a domain, an IPC channel or a child process. Child
processes get their environment from `getUserEnvironment()`, never from `process.env`.
