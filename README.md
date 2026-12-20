# Endurance

[![CI](https://github.com/PKuhlmay/endurance/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/PKuhlmay/endurance/actions/workflows/ci.yml)

A lean IDE built on Electron: several projects as tabs in one window, a code editor that
understands the code, Claude Code with several sessions per project, a terminal and everyday git.

![Endurance with an example project](docs/screenshot.png)

## What it does

- **Project tabs.** Every project is a tab with its own file tree, editor tabs, terminals and
  Claude sessions. The last session is restored on start.
- **Editor.** CodeMirror 6 with language servers: TypeScript and JavaScript, Vue, CSS and SCSS,
  Python and Swift (through the language server of Xcode), plus Markdown preview, an image viewer
  and git blame. Quick open and project search use ripgrep.
- **Claude Code.** Several sessions per project, each with a visible status (working, waiting for
  you, done). Endurance starts the unchanged `claude` program that you installed yourself, in a
  terminal. It manages neither your login nor any key for it.
- **Terminal.** xterm.js on node-pty, several tabs per project. Paths to HTML files in the output
  open in the browser on a click.
- **Git.** Status, diff, commit, branches, pull and push, and a window for branches and copies
  (worktrees) with their disk space.
- **Jira window.** The open tickets of a Jira Cloud project next to your code (read only).

## Where it runs

On **macOS with Apple Silicon**, and, experimentally, on **Linux** (x64; built and tested on
Ubuntu 24.04 in CI, with the E2E suite on a virtual screen, but not yet used on a real desktop)
and on **Windows** (x64; built and tested in CI: lint, types, the unit tests and most E2E specs.
The specs that Windows does not run yet, and why, are listed in `tests/e2e/windows-gaps.ts`).
The interface is in German; an English one is planned as well.

## Install

Download `Endurance_<version>_macOS-arm64.dmg` from the [Releases](https://github.com/PKuhlmay/endurance/releases)
page, open it and drag Endurance onto the Applications folder. The app is signed with a Developer
ID and notarized by Apple, so it opens without a warning. The `SHA256SUMS.txt` next to it lets you
check the download. How a release is made: [docs/release.md](docs/release.md).

On Linux, download `Endurance_<version>_Linux-x64.AppImage`, make it executable
(`chmod +x Endurance_*.AppImage`) and run it. It is not signed. It needs FUSE 2 (`libfuse2`), or
start it with `--appimage-extract-and-run`. It also needs zsh and git. It has not been started on a
real desktop yet; if it does not open on Ubuntu 24.04, the AppArmor limit on unprivileged user
namespaces for the Chromium sandbox is the first suspect. Please report what you see.

On Windows, download `Endurance_<version>_Windows-x64-setup.exe` and run it; it installs for your
user only, without administrator rights. It is not signed, so SmartScreen warns: choose "More
info", then "Run anyway". It needs [Git for Windows](https://git-scm.com/download/win); for the
Claude sessions, the native Claude Code 2.1.139 or newer; for the search,
[ripgrep](https://github.com/BurntSushi/ripgrep). Please report what you see.

## Build it yourself

You need Node 24 or newer, pnpm 12, git, [ripgrep](https://github.com/BurntSushi/ripgrep) (`rg`
in the `PATH`) and, for the Claude sessions, [Claude Code](https://claude.com/claude-code).

```sh
pnpm install       # also downloads the Electron binary
pnpm build         # builds dist/Endurance-darwin-arm64/Endurance.app
pnpm install:app   # copies it to /Applications/Endurance.app
pnpm release       # pnpm build, then the installer dist/Endurance_<version>_macOS-arm64.dmg
```

On Linux (experimental) `pnpm release` makes `dist/Endurance_<version>_Linux-<arch>.AppImage`
instead. `pnpm install` compiles node-pty there, which needs a C++ compiler and Python; the app
expects zsh or bash as the login shell. There is no `pnpm install:app` on Linux.

An installed Endurance (1.8.0 and later) looks for a new version on GitHub at the start, at most
once a day, and offers to install it ("Endurance" menu on a Mac, "Hilfe" elsewhere:
"Nach Updates suchen…" and "Automatisch nach Updates suchen"). Earlier versions update by
getting the new source, quitting Endurance (⌘Q) and running the same commands again, and so does
a copy you build yourself: it is signed for your Mac only, which an update from a release does not
replace. Projects, tabs and settings are kept.

`pnpm install:app` refuses while Endurance is running, and it only ever replaces an app with
Endurance's own bundle identifier (`de.kuhlmay.endurance`; builds from before the first release had
`local.endurance-ide.app` and are replaced too). A build you make yourself is signed ad hoc, for the
Mac it was built on, and not notarized: on another Mac, Gatekeeper asks for confirmation on the
first start. With `APPLE_SIGNING_IDENTITY` set to a "Developer ID Application" certificate, `pnpm
build` signs with it and the hardened runtime; with the App Store Connect API key as well
(`APPLE_API_KEY_PATH`, `APPLE_API_KEY`, `APPLE_API_ISSUER`) it also notarizes the app and the
installer.

## Development

```sh
pnpm dev          # run the app with hot reload (Vite dev server, port 5173 if free)
pnpm dev:own      # like pnpm dev, with its own data folder ~/.endurance-dev: use it while an
                  # installed Endurance runs, which has the real one
pnpm lint         # ESLint
pnpm typecheck    # tsc and vue-tsc, including .vue files
pnpm test         # unit tests (Vitest); starts real zsh processes
pnpm test:e2e     # build into out/ (no .app), then Playwright with unseen windows (needs a GUI
                  # session; on Linux run it as xvfb-run pnpm test:e2e)
pnpm notices      # rewrite the third-party license texts after changing dependencies
```

The app keeps its data in `~/Library/Application Support/Endurance IDE/`. The folder
`Endurance/` next to it belongs to an older, unrelated app and is never written to. That is why
`productName` in `package.json` is "Endurance IDE", while the app itself is called "Endurance".
`ENDURANCE_USER_DATA=<folder>` replaces the data folder. Every E2E test uses its own temporary
one. One instance runs per data folder: starting Endurance again on the same folder brings the
first window to the front, and an instance with a folder of its own runs next to it.

Architecture and interfaces are described in [docs/architecture.md](docs/architecture.md); the
layout this app follows ("Werkbank") is in [docs/design/](docs/design/).

| Path | Content |
|---|---|
| `src/main/` | Main process: window, IPC, user environment, one folder per domain |
| `src/preload/` | Typed bridge, `window.endurance.<domain>` |
| `src/renderer/` | The UI: Vue 3 and Pinia, no system access |
| `src/shared/` | Interface types and channel names |
| `scripts/` | Packaging and installing the app |
| `resources/` | Source of the app icon (`icon.svg`) |
| `tests/unit/` | Vitest |
| `tests/e2e/` | Playwright against the built app |

## License

Endurance is free software under the [GNU General Public License v3.0 or later](LICENSE). The
app bundles other software under its own licenses (Electron, node-pty, the language servers,
CodeMirror, xterm.js, Vue and more, and the fonts IBM Plex and Symbols Nerd Font); their texts are
in [`src/renderer/public/licenses/`](src/renderer/public/licenses/) and in the built app under
`Contents/Resources/licenses/`.
