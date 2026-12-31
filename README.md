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
- **Running processes.** The title bar shows what runs in the terminals and Claude sessions, such as
  a dev server, with its port, and stops it.
- **Git.** Status, diff, commit, branches, pull and push, and a window for branches and copies
  (worktrees) with their disk space.
- **Jira window.** The open tickets of a Jira Cloud project next to your code (read only).

## Where it runs

On **macOS with Apple Silicon**, and, experimentally, on **Linux** (x64; built and tested on
Ubuntu 24.04 in CI, with the E2E suite on a virtual screen, but not yet used on a real desktop)
and on **Windows** (x64; built and tested in CI: lint, types, the unit tests and most E2E specs.
The specs that Windows does not run yet, and why, are listed in `tests/e2e/windows-gaps.ts`).
The interface is in German and English; the language follows the system and can be chosen in the
menu.

## Install

Download `Endurance_<version>_macOS-arm64.dmg` from the [Releases](https://github.com/PKuhlmay/endurance/releases)
page, open it and drag Endurance onto the Applications folder. The app is signed with a Developer
ID and notarized by Apple, so it opens without a warning. The `SHA256SUMS.txt` next to it lets you
check the download. How a release is made: [docs/release.md](docs/release.md).

On Linux, download `Endurance_<version>_Linux-x64.AppImage`, make it executable
(`chmod +x Endurance_*.AppImage`) and run it. It is not signed. It needs FUSE 2 (`libfuse2`), or
start it with `--appimage-extract-and-run`. It also needs git; the terminals start your login
shell (`/bin/bash` if the system names none). It has not been started on a
real desktop yet; if it does not open on Ubuntu 24.04, the AppArmor limit on unprivileged user
namespaces for the Chromium sandbox is the first suspect. Please report what you see.

On Windows, download `Endurance_<version>_Windows-x64-setup.exe` and run it; it installs for your
user only, without administrator rights. It is not signed, so SmartScreen warns: choose "More
info", then "Run anyway". For the same reason an installed Endurance on Windows and Linux does not
install updates itself: it tells you about a new version and opens the download page. It needs
[Git for Windows](https://git-scm.com/download/win); for the Claude sessions, the native Claude
Code 2.1.139 or newer; for the search, [ripgrep](https://github.com/BurntSushi/ripgrep). Please
report what you see.

## Build it yourself

You need Node 24 or newer (`.nvmrc`), pnpm 12 (`packageManager` in `package.json`), git,
[ripgrep](https://github.com/BurntSushi/ripgrep) (`rg` in the `PATH`) and, for the Claude
sessions, [Claude Code](https://claude.com/claude-code). On a Mac also the Xcode command line
tools (`xcode-select --install`): the build signs the app with `/usr/bin/codesign`, and Swift
support uses the `sourcekit-lsp` of Xcode.

```sh
pnpm install       # also downloads the Electron binary
pnpm build         # builds dist/Endurance-darwin-arm64/Endurance.app
pnpm install:app   # copies it to /Applications/Endurance.app
pnpm release       # pnpm build, then the installer dist/Endurance_<version>_macOS-arm64.dmg
```

On Linux (experimental) `pnpm release` makes `dist/Endurance_<version>_Linux-<arch>.AppImage`
instead. node-pty has no prebuilt binary for Linux, so `pnpm install` compiles it there, which
needs a C++ compiler and Python 3. There is no `pnpm install:app` on Linux.

On Windows (experimental) the same two commands, `pnpm install` and `pnpm release`, make
`dist\Endurance_<version>_Windows-x64-setup.exe`; CI builds it that way on a Windows runner
(`.github/workflows/package.yml`). node-pty brings a prebuilt binary there, so no compiler is
needed. There is no `pnpm install:app` on Windows either.

An installed Endurance looks for a new version on GitHub at the start, at most once a day, and
offers it ("Endurance" menu on a Mac, "Help" ("Hilfe") elsewhere: "Check for Updates…" and "Check
for Updates Automatically"; in the German interface "Nach Updates suchen…" and "Automatisch nach
Updates suchen"). Only the Mac app installs the update itself. Versions 1.8.0 and 1.8.1 find a new
version but cannot download it: install the next one by hand. A copy you build yourself updates
by getting the new source, quitting Endurance (⌘Q) and running the same commands again: it is
signed for your Mac only, which an update from a release does not replace. Projects, tabs and
settings are kept.

`pnpm install:app` refuses while Endurance is running, and it only ever replaces an app with
Endurance's own bundle identifier (`de.kuhlmay.endurance`; builds from before the first release had
`local.endurance-ide.app` and are replaced too). A build you make yourself is signed ad hoc, for the
Mac it was built on, and not notarized: on another Mac, Gatekeeper asks for confirmation on the
first start. With `APPLE_SIGNING_IDENTITY` set to a "Developer ID Application" certificate, `pnpm
build` signs with it and the hardened runtime; with the App Store Connect API key as well
(`APPLE_API_KEY_PATH`, `APPLE_API_KEY`, `APPLE_API_ISSUER`) it also notarizes the app and the
installer.

## Privacy and network

Endurance has no account, no telemetry and no crash reporting. What it sends over the network:

- **Looking for updates** (the installed app only, never `pnpm dev`): at the start, at most once a
  day, a request to the releases of `github.com/PKuhlmay/endurance`. "Check for Updates
  Automatically" in the menu switches it off; "Check for Updates…" looks at once. A new version is
  downloaded only after you choose "Install and Restart", and only on a Mac. On Windows and Linux
  the notice opens the download page in your browser instead.
- **Git:** for the project in front, if its branch has a counterpart on a server, a quiet fetch
  from that remote at most every five minutes. Push and pull happen only when you press them.
- **Jira window:** only after you entered the address of your Jira Cloud site, your e-mail
  address and an API token. Requests go over HTTPS to that site and nowhere else; a redirect to
  another host is refused, so the token cannot follow it. The token is stored encrypted by the
  system's secret store (Keychain on a Mac); if the system has none, Endurance does not save it.
- **Claude Code:** Endurance starts the `claude` program that you installed. Its network traffic
  is its own. To show the status of a session, Endurance listens on `127.0.0.1` (this computer
  only, a free port), and the hooks of the sessions it started report there with `curl`. Each run
  has a token for this, kept in a file that only you can read, and removed when Endurance quits.
- **Links** open in your default browser, and only when you click them. From a Markdown preview
  only `http` and `https` links open.

The pages of the app are loaded from the app itself; its content security policy allows no remote
sources.

## Data and uninstalling

The data folder is `Endurance IDE` in the application-data folder of your system:

| System | Data folder |
|---|---|
| macOS | `~/Library/Application Support/Endurance IDE` |
| Windows | `%APPDATA%\Endurance IDE` |
| Linux | `~/.config/Endurance IDE` (`$XDG_CONFIG_HOME` if set) |

`ENDURANCE_USER_DATA=<folder>` replaces it. In it:

- `state.json`: the open projects with their tabs, cursor positions and the Claude sessions to
  resume
- `appearance.json`, `language.json`, `screen-reader.json`: light or dark, the language and the
  screen reader mode of the terminals, as chosen in the menu
- `trusted-folders.json`: the folders you trust to run their code
- `commit-template-folders.json`: the folders whose commits get the template `[TYPE] TICKET - Message`
- `update.json`: whether to check automatically, when it last did, the version you skipped
- `recent-projects.json`: the list on the start screen
- `jira.json`: your Jira site and e-mail address, the token (encrypted), the Jira project of each
  project folder and the folded rows and filters
- `claude-hooks/`: files of the running Claude sessions, removed when Endurance quits
- what Electron keeps there on its own, such as caches and local storage

Outside the data folder Endurance writes:

- the downloaded update, in the folder `endurance-updater` of the system's cache folder
  (`~/Library/Caches` on macOS, `%LOCALAPPDATA%` on Windows, `~/.cache` or `$XDG_CACHE_HOME` on
  Linux)
- in a Swift project that you open from an Xcode project, a file `buildServer.json` in the
  folder of the `.xcodeproj`, and a line for it in `.git/info/exclude` of the repository, so that
  it is not committed. Delete the file to rebind the project.
- when you start a Claude session in a copy of a project, a git worktree beside the project
  folder, with a small note `endurance-copy.json` in the repository's git folder. Remove a copy
  from the branch window; Endurance does not delete it when you uninstall.

Beyond that, your projects change when you save, create or delete files, or tell git or Claude
Code to. Claude Code keeps its own data, which stays when you remove Endurance.

**Uninstalling** removes the program and leaves the data, so that a reinstall finds everything as
it was:

- **macOS:** quit Endurance and move `Endurance.app` out of the Applications folder.
- **Windows:** "Apps" in the system settings, "Endurance", uninstall. The uninstaller keeps the
  data folder.
- **Linux:** delete the `.AppImage` file.

To remove everything, delete the data folder and the update folder named above as well. On a Mac,
the key for the stored Jira token is an item of Electron's "Safe Storage" in the Keychain; delete
it in Keychain Access if you want it gone.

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
pnpm test:update  # the update run: a real update against a local server (docs/release.md)
pnpm check        # pnpm lint, pnpm typecheck and pnpm test in a row
pnpm clean        # remove out/, dist/, test-results/ and playwright-report/
pnpm notices      # rewrite the third-party license texts after changing dependencies
```

`productName` in `package.json` is "Endurance IDE", so that Electron's default folders carry that
name, while the app itself is called "Endurance". `ENDURANCE_USER_DATA=<folder>` replaces the data
folder (see "Data and uninstalling"). Every E2E test uses its own temporary one. One instance runs
per data folder: starting Endurance again on the same folder brings the first window to the front,
and an instance with a folder of its own runs next to it.

Keys (⌘ on a Mac, Ctrl elsewhere): ⌘P quick open, ⇧⌘F project search, ⌘S save, ⌘B go to the
definition (also ⌘-click on a name), ⇧⌘C copy the relative path of the focused file, ⇧⌘B open the
branch list, ⌘↩ commit (in the commit form), F2 rename a Claude session tab, ⌘W close the tab,
⇧⌘W close the window, ⌘R and ⇧⌘R reload. All keys, the way around the window without a mouse and
notes for screen readers are in the menu "Hilfe" and on the page
[Tastatur und Barrierefreiheit](docs/tastatur-und-barrierefreiheit.md) (in German). The tickets named `IDE-<n>` in code comments and commit
messages are keys of the author's own issue tracker, which is not public; the comment says why a
line is as it is.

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
CodeMirror, xterm.js, Vue and more, and the fonts IBM Plex and Symbols Nerd Font); the texts of
the packages are in [`src/renderer/public/licenses/`](src/renderer/public/licenses/), which is part
of the app. In the built app, the licenses of Endurance, Electron and Chromium are also in the
`licenses` folder of its resources (`Contents/Resources/licenses/` on a Mac).
