# Architecture

Three parts, as Electron splits them: the main process (`src/main`) does everything that touches
the system, the preload script (`src/preload`) is the bridge, and the UI (`src/renderer`) is a
sandboxed web page.

**Contents:** [Domains](#domains) · [Window layout](#window-layout) · [Projects](#projects) ·
[Paths](#paths) · [Projects in the UI](#projects-in-the-ui) · [Domain interfaces](#domain-interfaces)
(one `###` per domain: start screen, files, editor, search, Jira, usage, updates, state,
terminal, Claude sessions, git, language servers) · [IPC](#ipc) (with the texts of the UI) · [User environment](#user-environment) · [Platform](#platform) ·
[Window security](#window-security) · [Packaging](#packaging) (macOS, Linux, Windows, packages in
CI and in the release) · [TypeScript](#typescript) · [Tests](#tests)

**Product decisions.** What a user of an IDE may expect and what the app does not do yet, with the
reason: [product-decisions.md](product-decisions.md).

**Words.** The UI is German, the code and this text are English; the same thing has two names.

| UI (German) | Here | Meaning |
|---|---|---|
| Kopie, „eigene Kopie“ | copy, worktree | A second working folder of the same repository on its own branch (`git worktree`); a Claude session can run in one |
| Zweige und Kopien | branches and copies window | The window that lists branches and worktrees with their disk space |
| Parken, geparkt | park, parked | A project tab moved to the right group of the title bar; display only, nothing is stopped |
| Sitzung | session | One `claude` program in a terminal of a project |
| Werkbank | "Werkbank" | The name of the chosen layout variant (`docs/design/`) |
| Versionshinweise, „Was ist neu“ | release notes | The text of a release, shown in the dialog of the updater |
| `IDE-<n>` | ticket key | A ticket of the private tracker of the author; in comments and in this text it points to the decision behind a line, and the tracker is not public |

## Domains

Each domain (`app`, `claude`, `editor`, `files`, `git`, `jira`, `language`, `processes`, `projects`,
`search`, `start`, `state`, `terminal`, `update`, `usage`) has its own files, so that parallel tickets stay
out of each other's way. `app` (facts about the running application) is the smallest complete
example.

| Place | Content | `app` example |
|---|---|---|
| `src/shared/<domain>.ts` | Channel names, data types, the `<Domain>Api` interface | `appChannels`, `AppInfo`, `AppApi` |
| `src/main/<domain>/` | Logic and `register<Domain>Ipc(ipc, ...)` | `registerAppIpc` |
| `src/preload/<domain>.ts` | `<domain>Bridge: <Domain>Api` | `appBridge` |
| `src/renderer/src/stores/<domain>.ts` | Pinia store, where the bridge is called (two exceptions: `components/editor/CodeView.vue` calls `git.readBlame` itself, and `main.ts` reads `app` before the page is mounted, to set the language) | `useAppStore` |
| `src/renderer/src/components/<area>/` | Vue components | `app/AppInfo.vue` |
| `tests/unit/<domain>.test.ts`, `tests/e2e/<domain>.spec.ts` | Tests | `app.test.ts`, `app.spec.ts` |

A new domain adds one line to each collection point (plus its import):

- `src/shared/bridge.ts` (`EnduranceApi`) and `src/preload/index.ts`, in alphabetical order
- `src/main/register-domains.ts`, in the order in which the domains need each other (the terminals
  come before `claude`, `processes` and `update`, which ask them)
- `src/renderer/src/App.vue`, if it takes a place in the window

When two branches add their lines in the same place, keep both.

In the main process, a domain is a `RegisterDomain` (`src/main/domain.ts`). It gets the
`MainContext` and takes what it needs: `ipc`, `send` (events to the UI), `projects` (the
registry below) and `window()` (for native dialogs). A domain that needs more of this does not
have to touch a collection point.

## Window layout

`components/layout/WorkbenchLayout.vue` is the frame of the "Werkbank" design. Each area is a
named slot; its fallback is the German placeholder. A domain takes an area with one line in
`App.vue`:

```vue
<template #files><FileTree /></template>
```

| Slot | Place | Filled by |
|---|---|---|
| `project-tabs` | Title bar, right of the window buttons | `projects/ProjectTabs.vue` |
| `title-search` | Title bar, right end; empty without a placeholder | `search/QuickOpen.vue` |
| `tool-rail` | 44 px rail at the left | `layout/ToolRail.vue`: files, search, usages (IDE-39), problems (IDE-42) |
| `files` | Left column, takes the free height | `layout/LeftColumn.vue`, one per project: file tree, search, usages or problem list |
| `changes` | Bottom of the left column, as high as its content, at most 60 % | `git/ChangesPane.vue`, for the project in front (IDE-31) |
| `editor` | Middle column above the bottom pane | `editor/EditorPane.vue`, one per project (IDE-20) |
| `terminal` | Bottom pane, left half | `terminal/TerminalPane.vue`, one per project |
| `git-log` | Bottom pane, right half | `git/GitLogPane.vue`, empty until IDE-37 |
| `claude` | Right column | `claude/ClaudePane.vue`, one per project (IDE-25) |
| `status-start`, `status-end` | Status bar, left and right | several |

The project search, the list of usages and the problem list have no area of their own in the
design. They take the place of the file tree: `LeftColumn` holds all of them and shows one, as
the tool rail says (⌥F7 in the editor shows the usages). Which one (`LeftView` in
`stores/search.ts`) is kept per project. A new view is a new value there, a button in
`ToolRail.vue` that calls `search.showView` and a `div.view` in `LeftColumn.vue`.

Floating windows (the Claude session list in the status bar, IDE-67; the Jira window, IDE-66)
are not an area of the layout: `layout/FloatingWindow.vue` is a modal `<dialog>` with a title,
a close button and a slot. It lies above the workbench without changing any size, closes with
Escape, the close button or a click outside, and gives the focus back. The parent places it
with `anchor` and mounts it with `v-if`. The dialog is teleported to `<body>`.

- **A click outside** is a `mousedown` on the dialog itself whose point lies outside its
  rectangle (`isOutside` in `modal.ts`): the browser's resize handle and the border have the
  dialog as `target` too, and must not close it (IDE-80).
- **`pinnable`** (IDE-82, only the Jira window passes it) adds a pin to the head. The parent keeps
  `pinned` (the Jira store, in memory like the window size) and hears `pin`. Pinned, the dialog is
  opened with `show()`: nothing is dimmed or blocked, a click outside does nothing, `z-index`
  keeps it over the areas, and Escape closes it only with the focus inside it (`onEscape`;
  `isInnermost` leaves the Escape of a dialog inside of it alone). The switch is `close()` and
  `show()`/`showModal()` on the same element; its `close` event arrives when the dialog is open
  again, which `isCloseOf` takes for old news, so `close` is not emitted and the parent keeps it.

What a component in a slot has to know:

- It replaces the whole area, header included. `style.css` has the header strip:
  `.panel-header`, with `--bar` (own background and line) and `--compact` (32 px instead of
  36 px). Editor and Claude use a bar for their tabs, terminal and git log a compact bar.
- The area boxes clip their content, so the component scrolls what can grow. `files`,
  `editor`, `terminal`, `git-log` and `claude` are flex columns: use `flex: 1` and
  `min-height: 0` to fill them. `changes` is a flex column too: what has `min-height: 0` in it
  can scroll a part of its own (the list of changed files does), and the area scrolls as a
  whole if the rest does not fit.
- Status bar items are plain inline elements in a flex row with an 18 px gap. Several go into
  the same template. `status-start` and `status-end` are two groups: the left one gives way
  when the bar is full (its items shorten with "…", the rest is cut at the group's edge), the
  right one (cursor, language, usage) always stays whole; only a compact notice in it shortens,
  and with one the group takes 60 % of the bar at most (IDE-157). An item that holds a long name
  needs `min-width: 0`, `overflow: hidden`, `text-overflow: ellipsis` and `white-space: nowrap`.
- **Title of the window (IDE-175).** `document.title` is "main.ts — weather — Endurance" (file and
  project in front; "weather — Endurance" without a file; "Endurance" without a project), and
  Electron gives it to the window. Only the name of the file, never the path
  (`window-title.ts`, `useWindowTitle` in `App.vue`). It is what the system lists the window by
  (window menu, Mission Control, screen readers); the title bar on the page is its own and
  does not show it.
- The title bar moves the window. Links, buttons, form fields, elements with `tabindex` and
  the roles `button` and `tab` stay clickable. Anything else that reacts to the mouse needs
  `-webkit-app-region: no-drag`. Items sit at the bottom edge (36 px tabs in the design);
  others need `align-self: center`. A strip of at least 48 px stays free, to drag the window by.
- The project tabs take the room that is left. They shrink to 112 px each, then their strip
  scrolls: by trackpad, by mouse wheel and with the keyboard, and the active tab is kept in
  sight. "+" stays outside of the strip.

Design values (colors, fonts, fixed sizes) are CSS custom properties in `styles/tokens.css`.
Use them instead of repeating a value. The copies outside are the window background
(`windowBackground` in `main/window/appearance.ts`) and the colors of xterm.js
(`terminal/theme.ts`), which cannot read custom properties. IBM Plex Sans (400, 500, 600) and
Mono (400, 500) come from `@fontsource` packages, without italics; their licenses ship from
`public/licenses/`.

#### Light and dark (IDE-57)

`tokens.css` holds the light palette in `:root` and the dark one, neutral gray with a lighter
accent, in `@media (prefers-color-scheme: dark)` under the same names. A new color token gets a
value in both (`tests/unit/appearance.test.ts` fails otherwise, and checks the contrast of the
dark ones: 4.5 to 1 for text). Shadows and the shade behind a dialog are tokens too
(`--shadow-popup`, `--shadow-menu`, `--shadow-tooltip`, `--color-scrim`, `--color-scrim-soft`),
because they are dark in the dark palette. `style.css` says `color-scheme: light dark`, so that
scrollbars and form controls follow.

The page never learns the choice. The main process sets `nativeTheme.themeSource` and
Electron makes `prefers-color-scheme` say it, so the system and the menu come out the same way.
The menu "Darstellung > Erscheinungsbild" (`main/editor/menu.ts`) offers Automatisch (the
system, the default), Hell and Dunkel as radio items, `appearance-system|light|dark`. The choice
is kept in `appearance.json` in the data folder (`{ "appearance": "dark" }`), read before the
window is made, so that it does not flash in the wrong color: `backgroundColor` of the window
is `windowBackground(nativeTheme.shouldUseDarkColors)`, and follows on `nativeTheme`
`updated`. The terminal listens to the media query (`xterm-display.ts`) and sets the xterm.js
theme (`lightTerminalTheme`, `darkTerminalTheme`); the editor (`editor/theme.ts`) only uses
tokens and needs nothing. Both have to say what applies, so a test run is always light
(`hiddenTestRun`, whatever the system is set to).

Tests: a window that is never shown does not pass a change of `nativeTheme` on to its page, so
`tests/e2e/appearance.spec.ts` tests the two halves apart: the menu, the file and the window's
color through the main process, and the page through `page.emulateMedia({ colorScheme })`. The
terminal draws on a canvas, so it notes the ground of its theme in `data-ground`.

#### Tokens, layers and contrast (IDE-161, IDE-160, IDE-163, IDE-174, IDE-164)

- **No written-out colors** outside `tokens.css` and `terminal/theme.ts` (a source scan in
  `appearance.test.ts` fails on a hex color or `rgb()`). The terminal's base colors are checked
  against their tokens. Meaning has tokens: information, success (a teal, apart from the green of a
  working session), error surface, chart colors and the file badge colors (`--color-file-*`).
- **Sizes:** spacing is `--space-*` in steps of 4 px (with `-05` and `-15` for 2 and 6),
  corners `--radius*`, controls `--control-height*`, fonts `--font-size-*`, dialog margins
  `--dialog-inset-*`. Row heights come from one constant (`row-heights.ts`), which also sets
  `--row-height*`, so the lists that need the number in script read the same source. A row has
  `min-height`, `align-items: center` and a `line-height` without unit. The rows of the two lists
  that are drawn by index (changes, history) have a fixed `--row-height` and `overflow: hidden`:
  at the line height of WCAG 1.4.12 (1.5) a row of 24 px holds its text, and a style sheet that
  asks for more cuts the text at the edge instead of running it into the next row
  (`tests/e2e/text-spacing.spec.ts`).
- **Layers:** `--z-raised` (1, above its neighbours in an area), `--z-floating` (20, the
  windows), `--z-menu` (30, a context menu lies over a pinned window) and `--z-drag` (40, what is
  being dragged). No other `z-index` is written out.
- **Contrast:** text is 4.5 to 1 on every surface it can be on (the ignored names of git, syntax
  colors and line numbers included, also on the chosen row). A text field has `--color-field-border`
  (3 to 1). A chosen row or pressed button has a second mark besides the color, `--mark-chosen-bar`
  or `--mark-chosen-ring` (accent, 3 to 1); the editor and the terminal show a 2 px accent frame
  while they have the focus. `appearance.test.ts` calculates the pairs.
- **Forced colors** (Windows high contrast) take backgrounds and shadows: `styles/forced-colors.css`
  gives what is pressed, chosen or active a `Highlight` outline, and the pane separator and the
  menu entry have their own rules. **Less motion:** `style.css` shortens every animation and
  transition; the terminal cursor is a script's (`reduced-motion.ts`) and follows the setting live,
  the cursor of the editor is a CSS animation and follows the guard. `media-settings.spec.ts`.
- **One building block, one place (IDE-162).** The controls are global classes in
  `styles/controls.css`: `.button` (`--small` 24 px, `--large` 38 px, `--primary`), `.icon-button`,
  `.statusbar-button`, `.field` (`--compact`, `--large`, `--inset`), the tab strip (`.tab-strip`,
  `.tab`, `.tab__select`, `.tab__close`, `--compact` in a slim header), `.chip` with a tone
  (`--waiting`, `--info`, `--working`, `--chosen`, `--accent`, `--muted`, `--outline`, `--plain`,
  `--success`; `--action` for a chip that is a button) and `.dialog` (`--popup` for a picker or a
  window that floats). A component adds a width, a flex share or a place in its layout, never a
  size, a border or a color of the control itself. Notices are `AppNotice.vue`. `style.css` resets
  buttons once (`button { … }`) and draws the one focus ring (`--focus-ring`, `--focus-offset`);
  a control that sits inside its neighbours only moves it in (`--focus-offset-inset`). Inactive
  buttons are `aria-disabled`, so that they keep the focus (IDE-171); a button with `disabled`
  looks the same.
- **Hover is `--color-hover`, chosen is `--color-selection`.** `--color-rail` is the background of
  the rail and of nothing else. The two are the same in every list, tab and button, in light and
  dark.
- **Shared behavior is in composables** (`composables/`): `useTabStrip` (the tab buttons, the keys of
  a tab list, the active tab in sight), `useInlineRename` (a tab that turns into a field), and
  `useModalDialog` (open as modal, Escape, a click on the backdrop, the late `close` event).
  Each has a unit test in `tests/unit/use-*.test.ts`.

### Pane sizes

`stores/layout.ts` holds the widths of the side columns and the height of the bottom pane.

- `preferred` is what the user chose, and what is kept across restarts (see "State"). It is
  safe to assign any finite numbers; the limits are applied when reading.
- `sizes` is what is drawn: `preferred` within the limits and the room there is. A small
  window narrows the panes without changing `preferred`.

| Pane | Minimum | Default | Maximum |
|---|---|---|---|
| left | 180 | 250 | 480 |
| right | 280 | 380 | the room of the window |
| bottom | 120 | 250 | 600 |

The right column (Claude, with the cockpit beside it) has no fixed maximum. Dragging it wider
takes the room from the left column, down to the left one's minimum; `resize` stores that
narrower left width in `preferred`.

The editor column keeps at least 360 px of width and the editor 160 px of height. The minimum
window size (960 x 600) leaves room for all of that at 100 % zoom. A change to these limits, to
the rail width or to the heights of title and status bar has to keep it that way.

**Folded columns and zoom (IDE-175).** Either side column can be folded away: `layout.folded`
(`{ left, right }`, state to keep across restarts, `foldedColumns` in `state.json`, read and
saved like `panes`). The column is hidden with `v-show`, not removed, so a Claude session in it
goes on running; its width stays in `preferred` and comes back with it. `sizes` and `ranges`
leave a folded column and its line out of the room. The buttons are at the foot of the tool rail
(`aria-pressed` while the column is shown), the keys are ⇧⌘E (left) and ⇧⌘J (right), read by
`column-keys.ts` from the list of keys and let through by a terminal. `useColumnFold` moves the
focus to the editor when the column that holds it is folded. Whatever opens something in a
folded column calls `layout.reveal(column)` (`search.showView`/`showSearch`, so the search, the
usages and the problems; `claude.activate` and a new session), and F6 stops once at a folded
column (its first area) and unfolds it. At 200 % zoom in the smallest window (480 x 300 CSS px)
the columns cannot all fit; the editor column keeps its 360 px as `min-width` and the row of
columns scrolls sideways, the tool rail scrolls vertically. With both columns folded nothing
scrolls. `tests/e2e/zoom-layout.spec.ts` measures it.

`PaneSeparator.vue` is the line that resizes a pane: drag it, or focus it and use the arrow
keys (10 px, with Shift 50 px), Home and End.

## Projects

Each project tab is one open folder with its own workspace. While no project is open, the window
shows `components/start/StartScreen.vue` instead of the workbench. With projects open, the
button next to "+" shows the same screen over the workbench, see "Start screen" under "Domain
interfaces".

```ts
interface Project {
  id: string // derived from root: 16 hex digits, the same after a restart
  root: string // absolute, links resolved, in the spelling on disk
  name: string // name of the folder
}
```

The main process owns the set of open projects (`src/main/projects/registry.ts`), the UI mirrors
it. After a reload of the page, the UI gets the same projects again from `list()`, with what
the `state` domain keeps about them (see "State"). Anything else the UI knows about a project is
gone then. A folder that is open
already is not opened twice, however it is reached (link, other spelling, firmlink); its tab
comes to the front. A folder that is renamed while open keeps its old, now broken tab; its new
name opens as another project.

| Registry (main) | |
|---|---|
| `list()` | Open projects, in the order opened |
| `open(folder)` | Grants access and opens. Only for a folder that the user chose, or that the main process created for the user. **Never with a path from the UI** |
| `allow(root)` | Lets the UI open `root` later with `openPath`. Same rule as `open`. Takes a `Project.root`, and does not resolve it again |
| `openAllowed(path, trustedBy?)` | Behind `openPath`: only for what `allow` was given. With the id of a trusted project, the folder inherits its trust |
| `isTrusted(id)`, `isFolderTrusted(root)`, `trust(root)`, `onDidChangeTrust(listener)` | Project trust, see below. `trust` only after the user's yes, or for a folder the main process made |
| `close(id)` | Ends the access |
| `resolvePath(id, path)`, `resolveEntry(id, path)` | The check for file access, below |
| `onDidOpen(listener)`, `onDidClose(listener)` | `onDidClose` is where a domain stops the project's watchers, terminals, servers. Neither fires when the app quits |

The UI's side of the bridge, `window.endurance.projects`: `list`, `openDialog`, `openPath`,
`close`, `askTrust`, `onTrustChanged`. Only `stores/projects.ts` calls it.

### Who can grant access to a folder

An open project is access to everything below its folder, so the UI cannot name a new one:

- `openDialog()` takes no argument. The main process shows the native dialog, without a start
  folder from the UI, and opens what the user confirms there.
- `openPath(path)` only opens what the main process has allowed with `allow`. The callers are
  the `start` domain, for the recent projects, and the `state` domain, for the projects of the
  last run. Without that, a folder that was merely open before is not allowed.
- A domain that creates a folder for the user (clone, new project) calls `open` itself and
  returns the `Project`; the UI passes it to `store.show([project])`.
- The `claude` domain opens the copy that a session works in. The UI names the session; the
  folder is checked on disk first (see "Copies"), then opened with `allow` and `openAllowed`.
- Whoever fills `allow` from a saved list has to keep that list in the main process: written
  only there, from projects that were opened (`onDidOpen`). The UI may ask to remove an entry,
  never to add one.

Limits:

- The UI can make the dialog appear at any time. Access still needs the user's confirmation.
- Whatever the user confirms is granted, also `/` or the home folder. There is no block list.
- The UI can open any allowed folder without a further question.
- A project that contains the app's data folder (for example the home folder) lets file
  functions reach that folder, the saved lists of projects included (`recent-projects.json`,
  `state.json`).
- All of this protects the file functions of the bridge against mistakes and against a page that
  misbehaves. The UI can type into a shell (see "Terminal"), so a taken-over page can do
  whatever the user can. Keeping foreign content out of the page (CSP, no remote content,
  sanitized Markdown) stays the real defense.

### Checking paths

**All file access on behalf of the UI goes through the registry.** Every such IPC call takes a
project id and an absolute path, and the main process then uses **the returned path**, never the
given one.

| Use | For | A link as last part |
|---|---|---|
| `await projects.resolvePath(id, path)` | Reading, writing, listing, watching, a working folder | is followed; the target has to be inside |
| `await projects.resolveEntry(id, path)` | Creating, renaming, deleting an entry (rename: both paths) | stays a link, so the link is renamed or deleted, not its target. The root itself is rejected |

Both reject if the project is not open, or the path is outside of its root, also if it is inside
another open project. The pure functions are in `src/main/projects/paths.ts`:

- Nothing compares strings. A path is inside if one of the folders on its real way up has the
  device and inode that the root had when it was opened. That settles prefixes (`/a/bc` is not
  in `/a/b`), case, Unicode normalization and firmlinks as the file system sees them. If
  another folder or a link takes the root's place, access ends until the user opens it again.
- Only clean absolute paths, spelled as `node:path` writes them (see "Paths"): no `.` or `..`
  parts, no doubled or trailing separator, no NUL. Behind a link, `..` means something else to the
  file system than to string handling.
- A missing file (also in missing folders) is judged by the real location of the nearest
  existing folder. A link that leads nowhere is rejected, because writing to it would create
  its target. So are loops, files used as folders and unreadable folders.
- The returned path can differ from the given one (links, case). Do I/O with it. In the UI,
  keep using the path built from `project.root`.
- Not covered: something that changes the file system between the check and the use, and hard
  links to files outside.

### Project trust (IDE-130)

Opening a folder gives access to it; it does not allow it to run code. A language server, the
shell's profile (direnv, nvm), `xcodebuild` and a git fetch all execute what the folder names:
an interpreter in `.vscode/settings.json`, a `buildServer.json`, a plugin in the tsconfig, a
remote in the git configuration. For a folder from somewhere else that is somebody else's code.
So every project is **trusted** or **restricted**, and `Project.trusted` says which.

- **Who decides.** Only the main process. The list is `trusted-folders.json` in the data folder
  (`{ version: 1, folders: [...] }` of real roots), written atomically (`src/main/projects/trust.ts`),
  read once at the start. The UI can make the native question appear (`projects.askTrust(id)`)
  and hears the result as an event (`projects:trust-changed`); it can never grant trust, and the
  answer does not pass through it. Like `recent-projects.json`, the file is reachable by the file
  functions of a project that contains the data folder; a change made that way only takes effect
  at the next start. Only a missing file (ENOENT) starts a migration. A file that is there but
  cannot be used (unreadable, no JSON, no list) trusts nothing, is left as it is, and is only
  replaced by the first grant after a copy (`trusted-folders.json.damaged-<time>`); if the copy
  fails the grant lives until the app ends. Otherwise a damaged list would trust everything in
  `recent-projects.json` again, also what the user refused.
- **Trust hangs on the path.** A folder that is trusted, deleted, and made again with somebody
  else's code is the same path. `openMade` in `start/ipc.ts` therefore takes the trust of a clone's
  folder back (`ProjectRegistry.revoke`, main process only) *before* it opens it, so that nothing
  sees it as trusted, and always asks. The user cannot take trust back anywhere in the UI;
  `trusted-folders.json` is the only place.
- **When the question comes.** When the user opens a folder that is not trusted: with the folder
  dialog, from the recent projects, and for a clone. "Nicht vertrauen" (also the default and
  Esc) opens it restricted. Nothing is asked when the session of the last run is restored: an
  unknown folder is then simply restricted.
- **What is trusted without a question.** A project made with "new project". The folders in
  `recent-projects.json` and `state.json` when `trusted-folders.json` does not exist yet, once,
  at migration (their code has run in this app already); the file is written then, even if empty,
  so that a folder opened later is never taken for one of them. A worktree or a copy that the app
  opens from a trusted project (`openAllowed(path, trustedBy)`) inherits its trust.
- **What restricted means.** No language server starts (`LanguageManager.start` answers `failed`
  with the notice `language.restricted`, which is the gate; the UI does not even call), so no
  interpreter, `buildServer.json`, `xcodebuild` or Vue plugin of the folder runs. The quiet git
  fetch answers `skipped` (gate in `git/sync.ts`; `stores/git-sync.ts` does not ask). The first
  shell of a project is not opened by itself (`terminal.openFirstShell`). Viewing, searching,
  reading git and everything the user starts with a click (a shell, a script, a Claude session,
  push and pull) work as before.
- **Vue and TypeScript: what else a project can make tsserver load (IDE-133).** The Vue tooling
  `require`s the `vueCompilerOptions.plugins` of the tsconfig (`@vue/language-core`,
  `compilerOptions.js`: `require.resolve(name, { paths: [rootDir] })`, then `require`), in the
  tsserver of `@vue/typescript-plugin` and in `@vue/language-server`: that is why no server
  starts in a restricted folder. Checked for other ways in, in the installed versions
  (`@vtsls/language-service` 0.3.0, TypeScript 6.0.3): (1) tsconfig `compilerOptions.plugins`
  are searched in the global probe locations only; the folder of the tsconfig is added only with
  `--allowLocalPluginLoads` (`enablePluginsWithOptions` in `typescript.js`), which neither vtsls
  nor `servers.ts` passes. (2) `typescript.tsdk`, `typescript.tsserver.nodePath` and
  `tsserver.pluginPaths` are read from `workspace/configuration`, which the app answers itself
  (`vtslsSettings`); no server reads `.vscode/settings.json` (only `python.ts` does, see "The
  Python server"). (3) A `node_modules/typescript` of the project is used only when a workspace
  version is chosen or `vtsls.autoUseWorkspaceTsdk` is true, which the app leaves at its default
  (false). So `vueCompilerOptions.plugins` is the one project-controlled load path, and it is
  closed by the gate. In a *trusted* folder it still loads, as a Vue project with
  `@vue/language-plugin-pug` needs it.
- **The hint.** The status bar shows "Eingeschränkt" with the button "Vertrauen …"
  (`components/projects/ProjectTrust.vue`) for the project in front. The button asks for the
  native question. After a yes, the editors connect again (`language` store raises the epoch of
  every server), the pane opens its first shell and the fetch runs, without a reload.
- **Tests.** The E2E harness answers the question with yes (its dialog stub tells it by the
  message), `Endurance.trustFolders(false)` makes it say no. `project-trust.spec.ts` opens a
  prepared folder and proves that neither the interpreter nor the Vue plugin of the folder runs
  until the folder is trusted; the same file proves that a refused folder is restored
  restricted at the next start without a question, that a copy of a trusted project is trusted
  and one of a restricted project is not, and (with the real sourcekit-lsp) the cases of
  "A build server file of the project is a program of the project". A spec that replaces
  `dialog.showMessageBox` itself asks `trustStub.answer` first (`files`, `git-worktree-actions`,
  `claude-worktree`).

## Paths

Two kinds of path exist (IDE-117):

| Kind | Which | Spelled |
|---|---|---|
| File system path | Absolute: project roots, tree rows, tabs, problems, worktree folders, saved roots, everything in `Project.root` and below | As the system spells it: "/" on macOS and Linux, "\" on Windows (`C:\x`, `\\server\share\x`) |
| Relative path | Git paths, search and quick-open results, `state.json`'s tabs, "Copy relative path", the folders of the change list, the names that the watchers report | Always "/", on every system, without a leading "./" |

**Over the bridge** both cross unchanged: an absolute path as the main process has it (from
`realpath`, or `node:path`), a relative one with "/". Nothing is rewritten at the bridge.

**The one helper** is `shared/paths.ts`, for the UI and the main process: file name, parent
folder, breadcrumbs, "is below the project folder", the relative path, `file:` URIs. Outside of it
nobody splits or joins a file system path by hand. It reads the system from the **form** of a path,
not from the platform, so it can be tested anywhere:

- A drive (`C:\`, `c:/`), a share (`\\server\share`) or `~\` is a Windows path. Both separators
  count there, comparisons ignore case (`isAtOrBelowPath`, `isSamePath`, `pathKey`), and a joined
  path gets "\".
- Every other path is a Unix path: only "/" separates, a backslash is a character of a name, and
  case counts.

**In the main process** file system paths go through `node:path`; the helper is for what also has
to judge a path's form (git output, watcher names, URIs).

Where another spelling comes in, it is turned around at once:

- **git** prints absolute paths with "/" on Windows (`rev-parse`, `worktree list`): `nativePath`,
  where they are read. Paths below the top of a working tree stay with "/".
- **ripgrep** prints "\" on Windows: `searchPath` (`main/search/queries.ts`).
- **The file watcher** names changes with "\" on Windows: `treeName` (`main/files/watcher.ts`).
- **Language servers** may write a drive as `file:///c%3A/…` and another case than the project
  has. The main process maps URIs by `pathKey` (`language/documents.ts`); the UI turns a server's
  path into the project's spelling (`inRootSpelling`), so that one file has one tab.

A name for a new file or folder (tree, new project, clone) is refused on Windows if it holds
`\ / : * ? " < > |` or a control character, ends in a dot or a space, or is a device name
(`CON`, `NUL`, `COM1`, `LPT1`, `CONIN$`, also with an extension such as `nul.txt`)
(`isWindowsName`): ":" would write a hidden stream into another file, a device name would
open the device. The same rules judge the names of an existing path (`hasWindowsNames`, part of
`isCleanPath`), so a path with a stream or a device name is no clean path (IDE-139).

**Network and device paths (IDE-139).** `\\host\share`, `//host`, `\\?\`, `\\.\` and, on a Mac,
`/net/<host>` (autofs) make the file system connect to another host: Windows sends the user's
NetNTLM hash. `isNetworkPath` names them. The registry judges them **by spelling, before any
file system call**: `resolvePath` and `resolveEntry` reject such a path unless it lies in the
root of an open project (`mayReach`: a project that itself lives on a share keeps working), and
`openAllowed` looks at one only if it is exactly a root that was allowed. The link matcher of the
terminal does not recognize them (below), and `openHtmlFile` rejects them.

## Projects in the UI

`stores/projects.ts` (`useProjectsStore`):

| Member | |
|---|---|
| `projects`, `activeId`, `active` | Read only. `projects` is the tab order of both groups together; it changes only by `place`, `move`, `park`, `unpark` and `restoreLayout` (IDE-127) |
| `unparked`, `parked`, `isParked(id)` | The two groups, each in tab order (IDE-127) |
| `place(id, parked, before)`, `move(id, 'left' \| 'right')`, `canMove`, `park(id)`, `unpark(id)` | Order and parking. `place` puts a project into a group before another project of it, or at its end; `move` swaps with the neighbour in the project's own group; `park` and `unpark` put it at the end of the other group. None of them touches sessions, terminals or language servers: parking is display only |
| `restoreLayout(layout)` | Order and parked state from the last run (`stores/state.ts` calls it) |
| `loaded` | Whether `list()` has answered |
| `error` | The last failure, in German; the start screen and the status bar show it |
| `activate(id)`, `find(id)` | |
| `openFromDialog()` | The native dialog; the first chosen project comes to the front. Resolves to whether one was opened |
| `openPaths(paths)` | Opens allowed folders as tabs, shows the first, returns the paths that failed |
| `show(projects)` | For projects that the main process opened in another call |
| `close(id)` | Asks the guards; resolves to whether the tab closed |
| `registerCloseGuard(guard)` | `(project) => boolean \| Promise<boolean>`; returns the way to remove it |
| `onDidClose(listener)` | Cleanup; for state per project use `createProjectStates` |

**Closing** a tab: the guards are asked one after the other and the first `false` (or error) keeps
the project open. A guard that wants to ask the user may `activate` the project first, and has to
resolve in every case: until then, further requests to close that project get the same answer.
Then the tab goes, the state of the project is dropped, and last the main process ends the
access. Calls that the cleanup sends therefore still reach an open project. Guards only cover
closing a tab. **Quitting, closing the window and reloading do not ask them**; the window's
`close` asks on its own (see "Terminal"), and unsaved text the page protects with its
`beforeunload`, see "Editor". The one guard that matters for a project is `stores/closing.ts`
(IDE-192). The tab to come to the front after
closing is the right neighbour as the tabs are shown (the active group, then the parked one), else
the left one.

**Parking** (IDE-127): `components/projects/ProjectTabs.vue` shows the active projects at the
left, with "+" behind them, and the parked ones at the right end of the title bar, with free
room between. The room gives way first. Then both groups scroll; the parked one takes at most
half of the room, and the active one never gets narrower than a tab. A tab is dragged with the
pointer (from a move of 4 px on; a plain click only activates), or moved and parked from its
context menu (right click, ContextMenu key, Shift+F10). Letting go anywhere right of the left
edge of the parked group parks, also over the free room at the end of the title bar; Escape
cancels. While a tab is dragged, the title bar is `no-drag`, or the system would take the
pointer away. The status of a project is an icon in a pill (`ProjectTab.vue`); its words are
the tooltip and what `aria-describedby` points at, together with "geparkt" for a parked tab.
"Parken" and "Wieder aufnehmen" say what they do in a line under the entry (`hint` of a
`ContextMenu` item, also as its `aria-description`), because nothing else explains parking (IDE-196).

### State per project

State that belongs to a project hangs on its id:

```ts
export const useFilesStore = defineStore('files', () => {
  const states = createProjectStates((project) => {
    const state = reactive({ expanded: new Set<string>() })
    onScopeDispose(() => { /* stop watching project.id */ })
    return state
  })
  return { stateOf: states.of }
})
```

- Call `createProjectStates` (`stores/project-state.ts`) once, in the setup of a Pinia store.
- `of(id)` creates the state on first use and is `undefined` for a project that is not open.
- It survives switching tabs. On close, its effect scope stops (watchers, computeds,
  `onScopeDispose`). Closing and opening again starts over, with the same id.
- After an `await`, ask `of(id)` again, or compare it with the object held before: the project
  may be closed, or closed and opened again.
- Events from the main process are handled in the store, not in a component: the view of a
  project may not be mounted.

### Contract of a store (IDE-197)

- **Read only from outside.** What a store holds comes out as `computed(() => value.value)` (not
  the `ref`), and what `stateOf` returns is typed `Readonly<…>`. A component or another store
  changes it through an action (`jira.setSearch`, `layout.take`, `commits.setMessage`); an
  assignment is refused by Vue, and the compiler finds it first. A field of a form uses a
  writable `computed` that calls the action. Nested objects are not frozen at run time.
- **Every `window.endurance.….on…` has its unsubscribe in `onScopeDispose`**, also when the store
  lives as long as the app: after a hot reload and in a test the old handler would run on.
  `tests/unit/store-subscriptions.test.ts` disposes each store and checks it.
- **Shared helpers, plain functions** (`stores/tab-set.ts`, `stores/single-flight.ts`): the tab
  that takes the place of a closed one (`neighbourAfterClose`: the right neighbour, after the
  last the left one) for projects, file tabs, comparisons, sessions and terminals; the set of
  tabs of sessions and terminals (`activateTab`, `removeTab`); and `singleFlight`, so that
  closing a thing that asks a question starts once and answers every asker alike.
- **A watcher made after an `await`** has no scope. Capture `getCurrentScope()` in the setup and
  `scope.run(...)` it (`state.report`), or stop it by hand.

### Views per project

`components/projects/ProjectViews.vue` gives an area one view per project:

```vue
<template #files>
  <ProjectViews area="files" v-slot="{ project, active }">
    <FilesPane :project="project" :active="active" />
  </ProjectViews>
</template>
```

- Each view is a `role="tabpanel"` of the tab of its project (`aria-labelledby` the tab, and the
  active tab has `aria-controls` with the ids of its four views, `projectViewIds` in
  `projects/tab-order.ts`). A screen reader says whose files, editor, terminal and Claude it is in.
  The hidden views are `inert`, so only the panels of the project in front are in the tree.

- Switching only changes which view is visible. DOM, component state, scroll positions and what
  runs inside stay.
- A view mounts when its project first comes to the front, and unmounts when it closes. So it
  renders from the state in the store; it must not depend on having seen earlier events.
- The views stand in the DOM in the order of their first showing, not in tab order: moving or
  parking a tab changes the tab order, and a view that Vue moves in the DOM loses its scroll
  positions and its focus (IDE-144).
- Its `project` prop never changes. It may keep `stateOf(project.id)` from its setup; that
  object stays valid for the life of the view.
- Hidden views are `content-visibility: hidden` and `inert` (IDE-183): they keep their place in
  the grid and everything inside (scroll positions of CodeMirror, the file tree and xterm.js
  survive, also when the window was resized meanwhile; `tests/e2e/hidden-views.spec.ts`), but
  the browser skips their layout and painting, so dragging a separator or the window costs the
  views of the project in front only. Resize observers inside a hidden view stay quiet and fire
  when it comes back, which is when editor and terminal fit again. Not `display: none`, which
  loses scroll offsets and gives editors and terminals the size 0. Do not set `visibility` or
  `content-visibility` inside a view to show something while it is hidden. Hiding takes the focus
  away; use `active` to give it back, and to skip global shortcuts, observers (`FileTabs` reveals
  its tab only when its project is in front) and costly updates while hidden.
- One lookup of a project by id (`projects.find`, `createProjectStates().of`) reads a map that
  stays the same object while the same projects are open, so moving or parking tabs does not
  wake the computations of every project.
- It is for areas that fill their box (`files`, `editor`, `terminal`, `claude`). `changes` is
  as high as its content and would take the height of the highest view; show it for
  `projects.active` instead, as for status bar items.

### Keyboard way around the window (IDE-167)

Tab belongs to the program in a terminal and indents in the editor, and a terminal swallows
Ctrl+letter, so the window has keys of its own that a terminal lets through
(`src/renderer/src/navigation-keys.ts`, the one place that knows them; `xterm-display.ts` returns
`false` from its key handler for them). They are the same on all three platforms, and Ctrl is
the Control key on a Mac too, since ⌘P, ⇧⌘F, ⇧⌘B, ⌘S, ⌘W and ⌘R are taken:

| Keys | Does |
|---|---|
| F6 / Shift+F6 | Next / previous area: project tabs, tool rail, files, changes, editor, terminal, git log, Claude, status bar. An area with nothing to focus (hidden, empty) is skipped |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous file tab of the project in front (a click on it) |
| Ctrl+PageDown / Ctrl+PageUp | Next / previous project tab, across both groups; the cursor stays in the same area of the project that comes to the front |

`components/layout/use-navigation.ts` listens on the window (not while a dialog is open),
`components/layout/area-focus.ts` knows the areas by their `data-testid="area-…"` and where the
focus goes in each (the terminal's input, the editor's `.cm-content`, else the first element that
Tab reaches). A new area goes into `areaOrder`. The way out of a terminal is named in the
accessible description of its input. F9 is the fourth key of `navigation-keys.ts`: it opens the
last path to an HTML file of a terminal (IDE-170, below).

### Shortcuts, menu and keyboard overview (IDE-170)

`src/shared/shortcuts.ts` is the one list of the keys of the app: per function an `id`, the
keys (`mod` is ⌘ on a Mac and Ctrl elsewhere, `ctrl` is Control everywhere; `otherKeys` where
Windows and Linux differ), the `group` of the overview, the `scope` (where the key works: the same
key may mean different things, ⇧F6 is "Voriger Bereich" in the window and "Symbol umbenennen" in
the editor), and the `menu` that holds it. The text of a function is `keyboard.shortcut.<id>`, the
same in the menu and in the overview. Three readers use the list:

- **The application menu** (`main/editor/menu.ts`) makes an item with the accelerator for every
  function that has a `menu`, and labels every item, also those with a role, itself, so that
  nothing is worded by Electron in the language of the system; the app is "Endurance" there
  (`productName` stays "Endurance IDE", it names the data folder, so a Mac's menu bar title is
  still that). An item that `main` marks (⌘W, ⇧⌘W, ⌘R, ⇧⌘R) is done by the main process. Every
  other item sends `menu:command` with the id and has `registerAccelerator: false`: the page has
  these keys with the context of the focus (the editor, a terminal, a list). Electron has that
  option on Windows and Linux only. On a Mac the menu gets the keys that the page did not use
  (no `preventDefault`), so a handler that does a function must mark its key as used, or the
  function is done twice. The menu does not know whether a function applies, so it is never
  disabled for that.
- **The page** (`renderer/src/menu-commands.ts`) does a command by pressing its key: the same
  `keydown` goes to the focused element (to `body` from a terminal, which would hand Ctrl+S to the
  shell), so a menu item and its key cannot differ and each handler keeps its own context. If
  nobody calls `preventDefault`, nothing happened, and the page says "… geht hier gerade nicht" with
  `announce`. `keyboardOverview` is the one command without a key: it opens
  `components/app/KeyboardOverview.vue`, a modal `<dialog>` built from the list.
- **Labels and `aria-keyshortcuts`** come from `shortcutKeys(id)` / `shortcutAria(id)` in
  `platform.ts` (⌘ on a Mac, Strg elsewhere; no label is written out). `docs/tastatur-und-barrierefreiheit.md`
  has the table for both platforms.

`tests/unit/shortcuts.test.ts` compares list, menu (ids, labels, accelerators, `registerAccelerator`),
the key bindings of the editor and the page in docs/; a function added to the list without a text, a
menu item or a row in the page fails there. A new key goes into the list first.

Keys that only the mouse had: `F1` shows type, documentation and the text of a problem at the
cursor (`editor/lsp/cursor-info.ts`: `activateHover` asks every hover source as the mouse does, then
the tooltip's text is said; Escape closes it), `F8` / `⇧F8` go to the next / previous problem
(CodeMirror's `nextDiagnostic`, plus the same announcement), `⇧⌘F10` runs the script of the line
(`package-scripts.ts`), `⇧⌘F9` shows the commit of the line (`git-blame.ts`), F9 opens the last HTML
path of a terminal (`terminal/html-links.ts`: terminals register as sources; the focused one wins),
the button "Größe ändern" in the head of a resizable `FloatingWindow` moves its corner with the
arrow keys (`layout/window-size.ts`), and an empty file tree takes the focus itself and opens the
menu of the project folder with the menu key or ⇧F10. The editor says in `aria-description` how to
leave it (Escape, then Tab).

**Back after "Zur Definition springen" (IDE-196).** `stores/code.ts` keeps, per project and not
saved, the last 50 places that a jump to a definition left (`rememberPlace`, path, line and
column of the cursor). `goBack` takes the last one and shows it with `editor.showFile`, or says
that there is none. The key is ⌥⌘← on a Mac and Alt+← elsewhere; in the editor it goes before the
default keys (`Prec.high`), where Alt+← moves the cursor by syntax. Only a jump from
"Zur Definition springen" leaves a place, not a click in the file tree or a search result.

**The menu of text fields and of the editor (IDE-196).** Electron shows no context menu by itself.
`main/window/text-menu.ts` listens to the `context-menu` event of the window's `webContents` and
pops up Ausschneiden / Kopieren / Einfügen / Alles auswählen (the roles of the system, worded with
`menu.edit.*`, each enabled as `params.editFlags` says) for a field that can be changed
(`isEditable`: inputs, text areas and CodeMirror), and only Kopieren for selected text that
cannot be changed (preview, diff). Chromium emits the event only if the page did not call
`preventDefault` on `contextmenu`, so every place with a menu of its own (the file tree, tabs,
the change list) is left alone, and `TerminalView.vue` calls it on purpose: a menu that cuts from a
shell makes no sense. The menu key and ⇧F10 have no click to place the menu by: `use-navigation.ts`
stops the key, `renderer/src/text-menu.ts` works out where the caret is and whether the field can be
changed or has a selection, and the one-way `menu:text-menu` (`TextMenuRequest`) makes the main
process pop up the same menu there (it reads the clipboard itself, which answers with a promise,
and multiplies by the zoom factor). Where a handler of its own takes the key first (a tree, tabs)
`defaultPrevented` keeps the menu out.

### Announcements and a lost focus (IDE-171, IDE-172)

`a11y/announcer.ts` says a text to a screen reader: `announce(text, 'polite' | 'assertive')`.
The two live regions (`a11y/LiveRegions.vue`, mounted once in `App.vue`) exist from the start,
since a region that appears with its text is often not read; they carry no `role`, because the
existing tests count `role="alert"`. A native modal `<dialog>` makes the rest of the page inert,
and an inert region is not in the accessibility tree, so `announce` moves the regions into the
open modal dialog (`liveHost`). `a11y/hits.ts` (`announceHits`) says how many hits a search has
once typing has paused (start list, quick open). `a11y/focus.ts` (`keepFocus(target)`) puts the
focus on a fallback after the element that had it has gone (a removed notice, a closed tab); a
button that is busy is `aria-disabled`, not `disabled`, which would drop its focus to the page.
`a11y/FocusTip.vue` (mounted once in `App.vue`) shows the `title` of an element as a tooltip when
the keyboard moves the focus there (`:focus-visible`; names of symbol buttons, full paths): the
browser shows a title to the mouse only. It sits in the top layer (`popover`), is `aria-hidden`
(a screen reader has the title as name or description already) and goes with the focus, a click or
Escape. A row or button whose full text is the title shows no tip unless it is cut off.
Controls that exclude each other (the four views of the tool rail, the filters of the Jira window)
are `aria-current="true"` on the one in use, not `aria-pressed`; `aria-pressed` stays for a button
that switches something on and off. The tool rail is a `role="group"`, not a `nav` landmark.
Not verified with VoiceOver, NVDA or JAWS.

### Notices (IDE-195, IDE-172)

`components/app/AppNotice.vue` is the one way to tell the user that something happened, next to
what caused it: a text, its `kind` (`information`, `warning`, `error`), an optional `details` (what
git, Node or a language server said, selectable behind "Details"), actions in the default slot and
the × (`dismissible`; `dismissLabel` names what dismissing does when it does more than hide the
note, as "Sitzung schließen" does). A notice that needs a decision has no ×; it goes with the
decision. `autoDismissMs` lets a note go by itself, but not while the pointer or the focus is on
it. `compact` is the variant for the status bar: one line, and the "…" button opens the whole
text over the bar, with "Kopieren" (reachable and closable by keyboard).

**Roles, decided once.** The notice has no role and no live region: its kind is a hidden word in
front of the text ("Fehler: …"), so that `aria-describedby` of a field that points at a notice
reads it too. It says its text itself, through `announce` (assertive for an error, polite
otherwise), when it appears and when the text changes, and only if it can be seen
(`checkVisibility`: the notice of a project behind the one in front stays silent). So a text is
read once, and no region is created together with its text. Tests find a notice by its
`data-testid` (a caller sets its own) and any notice by `[data-notice]` (its value is the kind),
not by `alert` or `status`. A line of a view that is no notice (a loading line, "the program has
ended", a refused file, a hint under a field) has no role either: `a11y/say-text.ts`
(`useSaidText(() => text, urgency, element?)`) says its text through the announcer when it
appears or changes, and not while it cannot be seen. A region that has to be there before its
text (the hit message of the quick open, "reading copies") stays mounted for good as
`role="status"`; an empty `role="alert"` is never there.
A host that is hidden while empty, as the popover of `SyncMessage` is, passes `announced=false`
to the notice and says the text itself. A progress that changes every percent (clone, update)
is said at its start and its end; the bar and its text show the percent.

A text in the dictionary that came out of a tool is split: the sentence in German and English, the
raw text in `details`. Errors started in the tree or in the editor area appear where they were
started: the `files` store keeps `origin` (`tree` or `editor`) next to `error` and `notice`, and
`FilesNotice.vue` shows them below the tree or above the editor, so that a left column that
shows the search or the problems does not hide them. A harmless note (a copied path, an entry
that is in `.gitignore` already) is `notice`, shown as information and not red; it goes by itself.

A wait that can take a moment shows a line with the global class `.loading-line` (restoring the
projects at start, the file tree, the list of recent projects): it is invisible for 300 ms, so
that a quick load does not flash it. A folder that could not be opened is reported with its
reason per path (`OpenFailure`: `missing`, `not-a-folder`, `denied`, `failed`; the dialog returns
them, `openPath` rejects with `open-failed:<reason>`, the only text that crosses the bridge).

### Screen readers in the terminals (IDE-166)

xterm.js draws on a canvas, which a screen reader cannot read. `screenReaderMode` makes it keep
a text copy of the screen. The main process decides (`window/screen-reader.ts`): the choice in
the menu "Darstellung" (saved in `screen-reader.json`; choosing what the system reports anyway
forgets the choice, so that the system is followed again), else whether the system reports a screen
reader (`app.isAccessibilitySupportEnabled()`, and the event `accessibility-support-changed`,
which only a Mac and Windows send). The UI asks through `app.screenReader()` and hears changes
as `app.onScreenReaderChanged` (`terminal/screen-reader.ts`). The input of every terminal and
Claude session is named "Terminal-Eingabe: <title of its tab>" (`TerminalDisplay.setTitle`, fed
by the stores through `ConnectOptions.title`). The 16 ANSI colors reach 4.5:1 on their ground,
except the dark `black` (`tests/unit/accessibility.test.ts`).

### Font size of the editor and the terminals (IDE-175)

The items "Schrift größer / kleiner / Standardgröße" of the menu "Darstellung" have no key. They
reach the UI as `menu:command` like the others, and `runMenuCommand` handles them without a key
event (`font-commands.ts`): the focus decides the target, inside a `.xterm` (terminal or Claude
session) the terminals, anywhere else the editor. `stores/fonts.ts` holds both sizes (steps of
1 px, `fontSizeLimits`); the state store reports and restores them. The editor follows the
property `--font-size-editor` on the page, which the store sets; the line height is derived from
it (`--code-line-height`, 21 px at 13 px). `CodeView` keeps the line at the top: it takes that
line before the new size is applied and asks the view to scroll to it once the heights have
settled (`scrollIntoView`; a burst of steps keeps the first line, not a place that is already
off). A terminal sets `terminal.options.fontSize` and fits again; the existing `onResize` tells the
pty the new columns and rows. The new size is announced (`keyboard.font.*`).

### Opening a file in the editor

The file tree asks the editor for a file with one call:

```ts
useEditorStore().openFile(projectId, absolutePath)
const state = useEditorStore().stateOf(projectId) // { openPaths, activePath } | undefined
```

Quick open and the search use `showFile(projectId, absolutePath, position?)` instead, which
also puts the cursor into the editor, at `{ line, column, length }` if given (counted from 1,
in the positions of the editor). The file is read again before the editor goes there.

With either call, the file gets a tab, or its tab becomes the active one. The project in front
does not change. Ignored for a project that is not open. `absolutePath` is built from
`project.root` and the names below it, so that one file has one tab (a file reached through a
link inside the project counts as another path). The editor does not check the path itself;
that happens when it asks the main process for the content.

Nobody has to tell the editor that a file was deleted or changed on disk, it notices by itself.
A rename in the app is the exception, see "Renames in the tree" under "Editor".

## Domain interfaces

One section per domain that others build on.

### Start screen (`start`)

**Recent projects** are the file `recent-projects.json` in the app's data folder: at most 50,
the latest first, each with `root` and the time it was last opened. The main process reads it
once at start and is the only writer; it adds every project on `projects.onDidOpen` and calls
`allow` for what is on the list. The file is replaced as a whole (write, then rename). A missing
or broken file is an empty list; a broken one is first copied to `recent-projects.unreadable-<time>.json`
(IDE-148). An entry whose folder is gone, or is reached through a link
now, stays on the list as `exists: false` until the user removes it.

| `window.endurance.start` | |
|---|---|
| `listRecent()` | The list, with a path to show and `exists` |
| `recentBranches()` | Branch (or short commit id) by root. Separate, so the list does not wait for git |
| `removeRecent(root)` | Takes an entry off the list |
| `chooseCloneFolder()` | Native dialog for the folder to clone into; returns it for display |
| `clone(address, folderName)`, `cancelClone()`, `onCloneProgress` | One clone at a time into a new folder below the chosen one |
| `createProject()` | Native save dialog, then the folder and `git init` |

An entry that was removed stays allowed until the app quits, because the registry has no way to
take an allowance back.

`components/start/ProjectChooser.vue` (used in `ProjectTabs.vue`) shows `StartScreen.vue` in a
modal `<dialog>` over the workbench. `StartScreen` emits `opened` whenever the user has opened
a project there, also one that was open already.

**Clone and new project** (`main/start/clone.ts`, `new-project.ts`, `checks.ts`). The UI never
names a place: the user does, in a native dialog. A choice for cloning holds until a clone has
succeeded (or the app quits), so one choice gives the UI one new folder. The folder name must be
a single path part and not `.git`. A target must be missing or an empty folder.

- git only gets an absolute folder path, `[user@]host:path`, or a URL with `https`, `http`,
  `ssh`, `git` or `file`, after `--`. `GIT_ALLOW_PROTOCOL` holds that also for addresses that
  the user's Git configuration rewrites. Remote helpers (`ext::…`) never run.
- Nothing can ask: no terminal (own process group), `GIT_TERMINAL_PROMPT=0`, empty
  `GIT_ASKPASS`, `SSH_ASKPASS_REQUIRE=never`, `GCM_INTERACTIVE=never`. Credential helpers and
  the SSH agent still work.
- git clones into `.endurance-clone-<uuid>` next to the target, which is renamed at the end.
  Only an empty folder is replaced, and cleanup only ever removes the clone's own folder. Windows
  does not rename onto a folder, not even an empty one (EPERM), so on every system an empty
  target is removed with `rmdir` first (a folder that is not empty fails there with ENOTEMPTY),
  and the rename is tried five times if a scanner holds the new files (EPERM, EBUSY, EACCES)
  instead of losing the finished clone (IDE-154).
  Quitting kills git and removes it (`will-quit`). A crash of the app leaves it behind.
- Reloading the page does not stop a clone. It goes on and opens the project in the main
  process; the UI has it after the next `list()`.
- Limit: the page names the source. While a choice of folder is pending, a misbehaving page
  could clone any repository the user can reach, a local one included, into it and read the
  copy.

Runs of git take `getUserEnvironment()` through `gitEnvironment` (`main/start/git.ts`), which
drops `GIT_DIR` and its relatives. git stays in the user's language, so its messages are not
always English.

### Files

`window.endurance.files` (`shared/files.ts`): `list`, `release`, `create`, `rename`, `trash` and
the event `onChanged`. Every path goes through the registry. `shared/files.ts` passes on
`childPath`, `parentPath`, `relativePath` and `isAtOrBelowPath` of `shared/paths.ts` (see "Paths").
Only `stores/files.ts` calls the bridge.

- **Listing** is one folder at a time. `.git` and `.DS_Store` are left out. A link is listed with
  the kind of its target; if that is outside of the project or missing, the kind is
  `unavailable` and nothing about the target is read.
- **Watching** is one recursive `fs.watch` per project (on macOS one FSEvents stream), started by
  the first listing, stopped when the project closes and when the app quits. Expanding and
  collapsing folders does not touch it. The main process passes on only folders that the tree
  has listed and not released, under their tree paths (also behind links), debounced (100 ms of
  quiet, at the latest every 500 ms). Events from `node_modules` and `.git` end in the main
  process; 50,000 of them cost about 0.1 s of CPU. After 500 or more events within one 500 ms
  window, all listed folders are reported once it is quiet, because macOS may have dropped some.
  During such a storm nothing is reported until it ends; a steady writer (a log file) is none
  and is reported every 500 ms for as long as it runs (IDE-149). Outside macOS a second watch on
  the folder above notices the project folder coming and going; if the second watch cannot be
  made, the first is closed again. When a watcher fails, the next one takes over the folders
  that were shown and has them listed again. `watchRecursively` is shared by root: the git
  status watcher (`git/watcher.ts`) asks for the same folder and gets the same stream and the
  same events (IDE-181); the stream ends with the last one who let go, and a failure goes to all.
  In the renderer, a report for a project behind the front, or while the window is hidden, is
  only noted (`stale` in `stores/files.ts`); those folders are listed when the project comes to
  the front or the window is shown again.
- **Writing:** `create` and `rename` never overwrite; a change of case works. Files are renamed
  by hard link and unlink, which cannot replace anything. For folders and links, the free name
  is checked right before `rename`. `trash` asks with a native dialog in the main process,
  so the page cannot delete without the user. The page passes the open files below the entry
  that hold typed text (`unsavedFiles` of the editor, spelled from the folder of the entry), and
  the question names them (IDE-189).
- The tree opens files with `useEditorStore().openFile`, and renames through
  `followRename` of the editor, so that open tabs move along. After a successful `trash` it
  calls `trashed` of the editor (IDE-189): the tabs at and below the path close, except those
  with typed text; they stay, `buffer.trashed` is set, and the notice says "liegt im Papierkorb"
  instead of "außerhalb gelöscht". Saving the text again (`Datei neu anlegen`) ends it. A file
  that goes elsewhere is only noticed through its watch.
- **Show the active file** (IDE-63): the target button in `FilesPane.vue` is enabled while the
  editor has an active file inside the project (not while a comparison is in front). It calls
  `reveal` of the files store, which expands the folders above the file and leaves all others
  as they are, then focuses the row and scrolls it into view.
- **Copy path** (IDE-86): "Pfad kopieren" (relative to the project folder, slashes, no leading
  `./`) and "Absoluten Pfad kopieren" are in the menu of the tree rows, of the project folder
  (absolute only) and of the editor tabs (a comparison copies the path of the file it compares);
  `components/files/path-menu.ts` holds the entries. ⇧⌘C copies the relative path of the focused
  tree row, else of the file in front (`PathCopy.vue`, which also holds the hidden "Pfad
  kopiert" message for screen readers); inside `.xterm` (terminals, Claude column) and text
  fields the key is left alone. `files:copy-path` checks the path through the registry, but
  copies it as the tree spells it, so a link in the middle is not resolved, and the entry need
  not exist. The main process writes with `clipboard.writeText`; a hidden test run hands the
  text to `globalThis.testClipboard` instead (`main/files/system.ts`) and never touches the
  clipboard of the Mac. A failure shows in the `error` of the tree, like the other operations.
- **Open in the browser** (IDE-88): "Im Browser öffnen" is in the menu of tree rows that are
  files ending in `.html` or `.htm` (a folder with such a name, a link out of the project, or
  another file does not get it) and of the tabs of such files, not of comparisons. The entry is
  `open-in-browser` in `path-menu.ts`; `files:open-in-browser` runs `openInBrowser`
  (`main/files/operations.ts`): both the given and the resolved path must end in `.html` or
  `.htm` (what the system opens for a `file://` address may start a program, so the page does
  not get to choose), `resolvePath` follows a link and rejects it if it leads out of the
  project, a missing file or a folder is `missing`, and `shell.openExternal` gets
  `pathToFileURL` of the resolved path (spaces, umlauts, `#` and `?` are escaped). What opens
  is the saved file; nothing is saved for it. There is no web server: pages that need ES modules
  or `fetch` with relative paths run on the dev server of the project. A hidden test run hands
  the address to `globalThis.testOpenExternal` instead (`main/files/system.ts`). IDE-96: the
  header of the editor (`EditorPane.vue`) has the same action as an icon button
  (`BrowserButton.vue`, "Im Browser öffnen") at the right, while a `.html` or `.htm` file is in
  front (`canOpenInBrowser` in `path-menu.ts`; not for a comparison, which has no file in front).
  It calls `files.openInBrowser` for the path in front, so checks and messages are the menu's.
- **Expanding everything** (IDE-87): `expandAll` and `collapseAll` of the files store, behind two
  buttons (`files/FoldButtons.vue`, also in the head of the list of changes). `expandAll` opens
  level by level what `isExpandable` (`renderer/src/files/expand-all.ts`) allows: no links; with a
  repository, nothing git ignores (an ignored folder that was open stays, and is not descended
  into); without one, no `node_modules` and no hidden folder. It ends at `maxOpenFolders` (500
  open folders, those from before included) with a notice (`state.notice`) in the files area, and
  `collapseAll` or a newer run ends it early. `collapseAll` forgets the open state of every
  folder, also inside closed ones; `current` takes the focus to the topmost folder in sight.
  The list of changes does the same with the closed keys of `stores/git-change-tree.ts`.
  - **Load, measured** (built app, hidden window, 600 folders with 10 files each, 500 opened):
    the watcher itself does not depend on the number of open folders: it is one FSEvents
    stream, and an edit costs about 3 ms of main process CPU with 0 or with 500 folders open.
    A storm (3000 writes, so the watcher reports every open folder once) costs the main process
    about 100 ms more with 500 open folders (500 `list` calls: 65 ms of CPU for the listings).
    What costs is the page: the tree draws about 2 ms a row (5,600 rows at 500 folders), and one
    redraw for each answer to a `list` froze it for 14 s while opening and for 21 s after a
    storm. So `loadAll` (opening, and the reports from the main process) keeps `rows` as they are
    until all folders have answered, `rows` ignores a result that equals the old rows, and
    `fetchInto` does not replace a listing by an equal one. Now: opening takes 0.45 s, a storm
    leaves the page 60 ms at most. The limit of 500 follows from the rows: more folders mean a
    longer single redraw, not a heavier watcher.
- **Only the rows in sight are drawn** (IDE-177, the pattern of `git/ChangeList.vue`).
  `FileTree.vue` gives every row the fixed height `rowHeight` (26 px) and places it by its index
  in a list as high as all rows; `drawn` keeps the rows in sight plus 8 above and below, the row
  with the focus (`state.current`, the tab stop), the row with a rename field and the line of a
  new entry. The levels stay `aria-level`, `aria-posinset` and `aria-setsize` of the flat list,
  so a screen reader hears the whole tree and not the part in the page. A key to a row out of
  sight (End, a folder's last child) first selects it, which draws it, then focuses it; reveal of
  the open file does the same. Per drawn row, `ignored` and the git change are read once (the
  colour of a changed name is `data-change` on the row, no `:has()`), `files/use-fold-all.ts`
  looks at the rows only for the project in front, the `listings` of the store are shallow
  (5,000 entries are not 5,000 proxies), and the set of paths behind `current` is built when
  the rows change, not at each selection. Measured with a folder of 5,000 files (built app,
  hidden window): before, 5,002 rows and 30,195 nodes in the page, 216 MB more for the page,
  42 ms from an arrow key to the next frame; now 33 rows, 381 nodes, 7 MB more, 2.3 ms.
  The create line is added only if its folder is a row or the project folder. The error text of
  a name field floats below the field (`NameField.vue`), as a row has a fixed height.
- **Menu and delete keys (IDE-176).** The menu of a row is built by `files/tree-menu.ts`
  (`treeMenuItems`, a function of the row and two flags, so it is unit-tested): "Öffnen" (or
  "Aufklappen"/"Zuklappen" for a folder), then new, then where the entry is and its path, then
  rename and `.gitignore`, then the Trash, with a line between the groups (`separatorBefore`).
  Delete and the main key with Backspace move to the Trash (`isTrashKey`); the bare Backspace
  does nothing, here and on the tabs of the editor, Claude and terminal, where only Delete closes.

### Editor

Others only need `openFile` (above). The rest matters to whoever touches files, the menu or
unloading.

**Disk.** The main process reads and writes (`main/editor/disk.ts`). A `version` is a hash of
the bytes. `write(projectId, path, content, expected)` only replaces the file if it still is the
`expected` version (`null`: there is none); there is no unconditional write. It writes a
temporary file `.endurance-save-<random>` beside the target and moves it into place, so a file
tree or a watcher may see that name for a moment. The new file keeps the permission bits and is
reached through the same links; extended attributes, ACLs and hard links are not carried over.
A file without write permission is not replaced. A new file is made by a hard link, which
refuses to replace one that has appeared; on a file system without hard links (exFAT, some
shares) the file is checked once more and moved. On Windows a program that holds the old file
open (an indexer, a scanner) fails the move with EPERM, EBUSY or EACCES: it is tried five times
within a quarter of a second, compared again before each try, and if the file stays held the save
fails as `busy` ("Ein anderes Programm hält die Datei gerade geöffnet"), not as `no-access` as on
the other systems (IDE-154). `main/editor/codec.ts` keeps line breaks, byte
order mark and the end of the file byte for byte; binary files, other encodings and files over
5 MB are refused.

**Tab bar (IDE-196).** `FileTabs.vue` writes the end of the folder after the name of a tab when
another tab has the same name (`editor/tab-names.ts` `folderHints`: as many of the last folders
as it takes to tell them apart; a comparison counts apart from a file). The strip scrolls without
a bar; `overflowOf` says whether tabs lie behind the left or the right edge, and a faded arrow
marks that edge (`aria-hidden`: the tab list is the same for a screen reader). The empty editor
names the keys of `editor/empty-keys.ts`, worded and written from `shared/shortcuts.ts`.

**Changes from outside.** The editor watches its open files itself, by asking for their state
(`main/editor/watcher.ts`); nobody has to tell it about changes. What it asks and how often
depends on who can see the answer (IDE-181). Only the files of the project in front are looked
at (the store sends `editor:focus` with the active project, and `null` while the page is
hidden); a project that comes to the front, or a window that is shown again, has all its files
looked at at once. A file whose real place is in the project folder is looked at when the file
tree's watcher reports a change there (`onDidChangePath`, within about 50 ms) and otherwise once
a second as a safety net: an event can be lost, and a network drive (a root under `/Volumes`,
`/mnt`, `/media`, `/net` or a UNC path) sends none. Every round (300 ms) looks at a file that the
watcher does not cover: the project's watcher is not running (`isProjectWatched`: it failed or
has not started), the root may be remote, or the file is gone or cannot be reached, so that its
return is noticed. On a network drive that is not recognized by its path, a change is noticed
within a second, not 0.3 s. A hidden window keeps no timer here. The event only
says "look again"; the store reads the file and compares versions.

**Recurring work in the renderer** goes through `renderer/src/while-visible.ts` (IDE-181):
`everyWhileVisible(task, ms)` has no timer while the page is hidden, and `refreshOnFocus(task)`
catches up when the window gets the focus or is shown again, for all tasks together, one after
the other, at most once per second. The copy status, the worktrees button and window, the
fetch of the sync store, the git status and the file tree's stale folders use them. Not covered:
what the main process starts itself (the Xcode build state, 1.5 s, per Xcode project, because
sessions build while the window is hidden) and everything that running Claude sessions need.

**Background throttling stays on (IDE-186).** `everyWhileVisible` and `refreshOnFocus` know the
window is hidden from `document.hidden`, and that only changes while `backgroundThrottling` is on
(Electron keeps a page "visible" without it). Turning it off would bring back the timers of
IDE-181 in a minimized window. The price is that Chromium also holds back the timers of a hidden
page to one a second, and xterm.js continues a write that took longer than 12 ms with
`setTimeout(0)`, so a terminal drains slower while the window is hidden. A real minimized window
could not be produced where this was measured (Chromium kept reporting "visible" for a window
that was never on a screen), so the effect is measured with `setTimeout` held to at least 1000 ms
in the page: `seq 100000` (684 kB) into a terminal took 3,085 ms (221–222 kB/s, three runs)
against 178–186 ms (3.7–3.8 MB/s) without. Chromium's later "intensive" throttling (one wake-up
a minute after five minutes hidden) was not measured. The pty pauses at 256,000 unacknowledged
characters, so a program with a lot of output waits for the hidden window; ordinary session output is
far below that. If this turns out to matter, the way is not to turn throttling off but to let the
main process tell the page when the window is minimized or hidden (`BrowserWindow` events) and
base `isPageHidden` on that.

Reads and writes of one file
run one after the other, which is why the editor's own saves never count as outside changes. A
reading that fails on the way (the answer is lost, not "refused") decides nothing: the buffer
stays as it is, so typed text stays savable, and the file is read again after 0.3, 1 and 3 s. A
file without unsaved changes reloads (as a step that undo takes back; the history keeps at most
`maxReloadSteps` (10) such steps, then it starts anew, because each holds the text it replaced:
a 1 MB file rewritten 100 times held about 190 MB, now about 40 MB). The undo history sits in a
compartment (`forgetHistory`) for that. Cursor steps do not compare the text with the saved one
again. Otherwise, and when the
file was deleted, renamed or became unreadable, the user decides in a notice above the editor,
and ⌘S does nothing until then. A file that was renamed outside of the app keeps its tab under
the old path, shown as deleted.

**Renames in the tree.** Whatever renames files for the user goes through
`useEditorStore().followRename(projectId, from, to, rename)`, which calls `rename` and, if that
worked, gives the tabs at and below `from` their new paths. The buffer stays the same object, so
text, cursor, history, scroll position and what waits for a decision stay; the language and the
name that screen readers hear follow the new name. While it runs, nothing reads or writes the
files at or below `from` and `to`: a save that is under way ends first, so it cannot create the
old path again, and what is asked for meanwhile runs afterwards with the new path. A path of a
buffer can therefore change between two steps: after an `await`, take it from the buffer. It
refuses (`tab-in-the-way`) if a tab at the new path, whose file is gone, holds unsaved text.

**Unsaved text.** The store owns the CodeMirror state of every open file; a view only shows one.
A file counts as unsaved while its text differs from the disk (`isUnsaved`: typed changes
only, IDE-189). A buffer without typed changes never counts, also if its file was deleted or
changed outside: closing it, closing the project, quitting and switching branches do not ask
about it (the notice above the editor still tells). Closing a file tab asks with the dialog
`components/editor/UnsavedDialog.vue`; `connect()` is called by `App.vue`, like the one of
`stores/closing.ts`. **Closing a project, the
window and quitting ask one native question** (IDE-192): the main process builds it
(`closeQuestion`), with the unsaved files, the jobs and Claude sessions and a git operation under
way, and with a third button "Alle speichern und schließen/beenden". For a project the page sends
the file names with `confirmCloseProject(projectId, unsaved)`; `stores/closing.ts` is the close
guard, saves everything on the answer `save` and keeps the project open if one file stays
unsaved (the file in the way is shown). For the window and quitting the main process cannot ask
the page in the same turn, so the page reports its unsaved files whenever they change
(`editor:report-unsaved`, `main/editor/unsaved.ts`); "Alle speichern" asks the page back
(`editor:save-all`, answered with `editor:saved-all`, 60 s limit) and the window stays open if
that fails. After "Ohne Speichern" `approveDiscarding` tells `main/editor/unload.ts` for five
seconds not to ask again. Reloading goes through `beforeunload`; Electron then reports
`will-prevent-unload`, and `main/editor/unload.ts` asks "Abbrechen" or "Verwerfen". Unlike a
browser, Electron asks also if nobody has interacted with the page yet, which matters for
restored tabs (`tests/e2e/state.spec.ts`). A project tab with unsaved text shows a dot, also in
the background. "Andere schließen" and "Alle schließen" ask once for all unsaved files
(`confirmClosing`), and "Abbrechen" keeps every tab. A rename of a symbol that reaches files that
are not open names them, with their places, in a question first (`code.rename.askTitle`, the
`proceed` variant of the prompt); "Abbrechen" writes nothing. The name field of the tree
takes over what was typed when it loses the focus (an empty or unchanged name gives up, Escape
gives up, a name that does not fit stays open); the clone dialog asks before Escape ends a
running clone.

**Menu.** `main/editor/menu.ts` is the application menu: ⌘W is "Tab schließen" and sends
`editor:close-tab`, ⇧⌘W closes the window. "Neu laden" goes through the app (see "Terminal").
The Mac's application menu is written out (the items of Electron's `appMenu` role, plus the two
for updates, see "Updates"). Every function with a key is built from the list of shortcuts, and
all items are worded in the app's language (see "Shortcuts, menu and keyboard overview"). A
function that has a key goes into `shared/shortcuts.ts`, other items are added in the menu.

**⌘W belongs to the tabs with the focus.** On `editor:close-tab`, the editor store first sends
the DOM event `closeTabEvent` (`renderer/src/close-tab.ts`) from the focused element. An area
with tabs of its own listens on its root element and calls `preventDefault()`; only if nobody
does, the file tab closes. The terminal pane takes it also while it has no terminal left, and so
does the Claude column without a session. ⌘S is a key listener in `EditorPane.vue`; for ⌘P
and ⇧⌘F see "Search".

**Keys on the whole window** must do nothing while a modal dialog lies over the workbench, such
as the project chooser: check `isModalOpen()` (`renderer/src/modal.ts`). That also goes for
what the menu sends, like ⌘W.

**Images (IDE-91).** The page loads only `'self'` and `data:` (see "Window security"), so local
images come through the main process: `editor.readImage(projectId, path)` returns the file as a
`data:` URL, with its size and a version (`main/editor/image.ts`). The path goes through
`resolvePath`, the type is taken from the extension (`shared/images.ts`, the only place that
lists the formats), and nothing over 20 MB is read. It reads nothing but images, so it is no
second way to read any file. The image view of a picture tab and the images of the Markdown
preview both use it.

A picture file (`isPicture`: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO) is an ordinary file tab
(`openPaths`, restored after a restart, same menu and ⌘W), whose buffer has the status `image`
and `buffer.image` instead of text. The store reads it with `readImage` instead of `read`, and
a change on disk (the same watcher) loads it again; the same bytes keep the same `image` object,
so the view keeps its zoom. SVG is text and opens as text. The data of a picture tab that is not
in front is let go (`image` becomes null, the status stays) once the pictures held together
pass `pictureBudgetBytes` (64 MB of file, the ones shown last stay); it is read again when the
tab is shown (`ensureBuffer`), and a change of the file does not read it while nobody sees it.

**Text or rendered view.** `renderedViewOf(path)` (`editor/rendered-view.ts`) says whether the
text of a file also has a rendered view: the header of the editor (`EditorPane.vue`) then shows
the switch `ViewSwitch.vue` ("Text" and the name of that view), and `buffer.rendered` holds the
choice for the tab. The editor view stays where it is below the rendered one (`covered`), so
cursor, selection and scroll position are as they were. A rendered view reads the text of the
buffer, also unsaved, and follows `buffer.revision`, which counts every change of the text. An
SVG's view is `SvgView.vue` (the text as the `src` of an `img`: no script, no network). The
choice is kept with the open files (`SessionFile.rendered`, only present when true) and so
comes back after a restart.

**Markdown preview (IDE-89).** For `.md` and `.markdown` the rendered view is
`MarkdownPreview.vue`, a second view of the same buffer (no tab type of its own): read only,
⌘S still saves the text. `editor/markdown.ts` turns the text into a `DocumentFragment` with
markdown-it 15 (GitHub's flavor: tables, strikethrough, task lists, linkified addresses,
heading ids) and DOMPurify 3, and the preview puts the nodes into the page as they are, never
serialized again. Raw HTML is sanitized (no scripts, event attributes, iframes, forms, styles;
ids and names get the prefix `user-content-`). Nothing in it may load a URL (IDE-137): `video`,
`audio`, `track`, `picture`, `map`/`area`, SVG `image`/`use`/`feImage`, `dialog` and the
popover attributes are forbidden, and `finish()` then removes every URL attribute (`src`,
`srcset`, `poster`, `href`, `xlink:href`, `background`, `action`, `data`, `ping`) and every
value with `url(` from all elements except the one that `a` (`href`) and `img` (`src`) keep for
their classification; the preview's own `data-` markers and all classes but `language-*`,
`task-list-item` and `front-matter` are removed too. An external link carries its real
destination as `title`. A test with the elements of the audit probe
(`audit-probe.invalid`) checks the requests of the window. A YAML head becomes a muted block. What a link
does is decided at render time (`classifyLink`) and stored in `data-link`/`data-target`: http
and https open in the default browser (`editor.openExternal`, main process, `main/editor/link.ts`,
http(s) only), a relative path inside the project opens in Endurance, `#anchor` scrolls the
preview, everything else has no `href`. Every click on a link is stopped, so the window never
navigates. Images: a relative path inside the project goes through `readImage`; images from
the network are not loaded, their alt text stands in their place; small `data:` images stay.
Scroll position survives a render because the preview renders into the same container; it is
also kept while the user looks at the text. Chromium logs a CSP error to the console for an
event attribute of raw HTML while DOMPurify parses it; the handler never runs.

**For a screen reader (IDE-176).** A task checkbox is named by the text of its item (without
nested lists), the text that stands for a network image is a `role="img"` with "Bild: …", and an
anchor link moves the focus to its target as well as scrolling (`showAnchor`). The image view's
scroll area is a named region; the zoom level is not a live region, a zoom button says the new
level once through the announcer, and a button at its limit is `aria-disabled`. The tabs of the
editor, the Claude sessions and the terminals are tied to one `role="tabpanel"` per project
(`aria-controls`; ids by index, `editor/tab-names.ts`, `claude/tab-ids.ts`); a tab of a file that
changed or is gone says so in words besides the colour.

### Search

`window.endurance.search` (`shared/search.ts`): `listFiles(projectId)` for quick open,
`searchContent(projectId, query)` and `cancel(projectId, kind)`. The UI names no path; the
main process runs the installed `rg` with the user environment, without a shell, and with the
query behind `--`. `rg` is named by its place (`programFile`; relative `PATH` entries do not
count) and runs in `/`, with the project folder as its path argument, so nothing in the project
can be started as `rg` (IDE-134). Only `stores/search.ts` calls the bridge.

- **What is searched** (`main/search/queries.ts`): hidden files too, but nothing that Git or
  ripgrep ignore files exclude, no `.git`, no `node_modules`. Links are not followed, so results
  stay inside the project; a link inside it is not listed either. `--no-config` and a cleared
  `RIPGREP_CONFIG_PATH` keep the user's ripgrep settings from changing that. Without a Git
  repository, ripgrep does not read `.gitignore`.
- The query is literal text; upper case in it makes it case sensitive (`--smart-case`).
- **Limits** are in `searchLimits`: 100,000 file names, 2,000 matching lines, 100 per file,
  1 MB for ripgrep's report about one line, 20 s. Files over the editor's 5 MB are not
  searched, nor are binary files. Each result says what was cut off, and the UI shows it.
- **One search per project and kind.** A new one kills the one before, which resolves as
  `cancelled`; so do closing the project and quitting (`will-quit`). In the store, only the
  answer to the newest request counts, and the state hangs on the project.
- **Positions** (`main/search/hits.ts`): ripgrep counts bytes and splits lines at `\n` only.
  Columns are converted to UTF-16 positions; a file with `\r` as its only line break is split
  there, as the editor does. A hit is a line, with its first match.
- **Keys:** ⌘P opens quick open (`search/QuickOpen.vue`), ⇧⌘F goes to the project search
  (`layout/ToolRail.vue`). Matching of file names is `renderer/src/search/fuzzy.ts`.
- **The result list** is `search/ResultList.vue` (groups by file, arrow keys, `FileHits`). The
  list of usages (⌥F7, see "Language servers") uses it too. It draws only the files in sight
  (IDE-184, like `git/ChangeList.vue`): the heading is 26 px, a hit 22 px and the "more" line
  24 px, so the place of every file is known; the file with the hit that Tab reaches is always
  drawn, and the keys scroll a hit into sight before they focus it. With 2,000 hits that is about
  200 nodes in the page instead of 22,000.
- **Quick open** keeps the top `maxShown` (50) of the matches without sorting them all, and
  keeps the prepared list of a project when a new reading gives the same files. It still reads
  the list at every opening (a new file must be there); that costs the IPC of 5–8 MB with
  100,000 files.

### Jira (`jira`, IDE-66)

A floating window (`jira/JiraWindow.vue` in a `layout/FloatingWindow.vue`, opened by the Jira
icon in `layout/ToolRail.vue` under "Probleme") that reads the open tickets of one Jira Cloud
project. Read only.

- **Main process, `src/main/jira/`.** `client.ts` asks Jira's REST API with Basic auth (email and
  API token); `fetch` and the host are injected, a redirect is an error so the token never goes
  to another host. `store.ts` keeps `jira.json` in the data folder: the account with the token
  encrypted (`TokenCipher`; production uses Electron's `safeStorage`, so the keychain) and the
  Jira project key per project folder. The renderer never sees the token: `window.endurance.jira`
  has `status`, `signIn`, `signOut`, `projectKey`, `setProjectKey`, `issues`, `statuses` (every
  status of the project, for the filter dialog; empty if Jira cannot say), `view`, `setView` and
  `openIssue` (opens `https://<site>/browse/<KEY>` in the browser, for a well-formed key only).
- **Requests** (IDE-152): every request has a timeout (20 s, `AbortSignal.timeout`; reading the
  answer counts), and one that runs out is `offline`. A 429 is `rate-limited` with its own
  message. Keys go into a query in groups of 50 (`searchKeys`, `keysPerQuery`): Jira answers a
  `key in (…)` with 400 as a whole if one key does not exist or the account may not see it, so a
  refused group is halved until the one key is alone and only that parent is left out (its
  children then hang under "Ohne Epic"); a parent that was asked for is not asked for again.
  The open tickets are read up to 500; with more, `openIssues` says `truncated` and the window
  says that the list ends early.
- **Input** is checked in `input.ts`: the instance must be `<name>.atlassian.net` over `https`
  (Jira Cloud, as the README says; a site of another kind, an IP address or an internal host
  would get the e-mail and the token as Basic auth, IDE-142), the project key letters, digits
  and `_`. What `jira.json` holds is checked again when it is read, because the file is not
  trusted: a site that `parseSite` does not accept and a project key that `parseProjectKey` does
  not make of itself are not used, and the token is encrypted together with its site, so that
  a changed site in the file does not decrypt it for another host. A token stored before that
  (the blob is the bare token) still works and is tied to its site on the first read. The
  decrypted account is kept for as long as it is the account in the file (a sign-in or sign-out
  makes a new one); only a good answer is kept, a locked keychain is asked again (IDE-187). The
  groups of one query round (parents, done children of epics) go out side by side, and the
  window asks for the statuses together with the tickets. An
  account that cannot be used (such a site, a changed site, a token that cannot be decrypted)
  makes `status` say `{ signedIn: false, again }`: the window shows "Die gespeicherte Anmeldung
  gilt nicht mehr …" above the sign-in, which starts from the e-mail (and the site if it was
  good). Nothing else of the file is dropped for it: views and project keys stay. After a
  sign-in, failed or not, the token is cleared from the field.
- **Descriptions** arrive as Atlassian Document Format and become plain text (`adf.ts`).
- **Tests.** `tests/unit/jira.test.ts` (client with a mocked `fetch`, store, input, ADF).
  `tests/e2e/jira.spec.ts` runs against a mock server: only the hidden test run
  (`isHiddenTestRun`) reads `ENDURANCE_JIRA_BASE_URL` and keeps the token as plain base64
  instead of asking the keychain.
- **Opening again** (`stores/jira.ts`, IDE-81): the store notes which project the ready list
  belongs to (`listProjectId`). `open(projectId)`, which the window calls on mounting and when
  another project comes to the front, shows that list at once for the same project and fetches
  it again with `refresh` (folded rows, filter and search stay); for another project, no list or
  a problem it is `load`.
- **A refresh that fails** (IDE-194): the list that is shown stays. `refreshError` (`message`,
  `needsSignIn`) says why, the window writes "Aktualisieren fehlgeschlagen. Stand von <Uhrzeit>."
  (`loadedAt` is the time of that list; the legend says it, too) with "Erneut versuchen", or, if
  Atlassian turned the token down (`unauthorized`, `not-signed-in`), "Neu anmelden", which is
  the sign-in form again (`signingAgain`) with address and e-mail filled in and a cancel
  button; a good sign-in ends it. A first load that fails still shows the problem alone, with
  the same two ways. "Abmelden" asks first (inline, with "Abbrechen" as the focused answer):
  it deletes the token, which Atlassian never shows again.
- **What comes back late** (IDE-152): `changeView` takes the answer of `setView` only if it is
  the answer to the latest change and the project is still the one in front (`viewRequest`,
  `frontProjectId`; `load` counts as a change). A failing `statuses` call never replaces the list
  (the filter dialog then has the statuses of the tickets), and `load` empties `projectStatuses`
  first. `signIn` is blocked while one is on its way (`signingIn`), and a bridge that throws ends in
  a message, not in an unhandled rejection.
- **Filter dialog** (`JiraFilterDialog.vue`, IDE-159): a modal dialog inside the window's dialog.
  Only a press outside of its rectangle cancels (`isOutside`, as in `FloatingWindow`): a press on
  its padding has the dialog as target too. It scrolls as a whole, not in each group, and the
  focus goes back to what opened it.
- **Long lists** (IDE-184): the search reaches the tree once typing has paused
  (`jiraSearchDelayMs`; an emptied box at once), and `JiraTree.vue` renders only the rows whose
  values changed (`v-memo` with `shownOf`: what the template reads for a row has to be in there).
- **Long names** (IDE-157): the account, a filter and a status are cut with "…" on one line
  (`min-width: 0`, `nowrap`, `title` with the full text); the buttons beside them keep their size.
- **Not here:** OAuth, changing a ticket's status, creating tickets. The window's size, whether
  it is pinned and the list of the last visit are kept while the app runs, not across restarts.

### Usage (`usage`)

Memory and CPU of the whole app, at the far right of the status bar (`app/UsageIndicator.vue`,
for example "412 MB · 3 % CPU"; GB with one decimal from 1024 MB). The tooltip has the split:
the whole app, the main process, Electron's helpers (windows, GPU, services), and terminals and
programs (shells, Claude sessions, language servers) with their process counts.

A click on it (or Enter on the focused item) opens `app/UsagePopover.vue`: a modal dialog above
the status bar, ending where the item ends, like the branch list (`git/BranchPicker.vue`). Esc, a
click outside and "Schließen" close it, and the focus goes back to the item. It shows the memory
of the last ten minutes as a stacked chart in the three groups with a legend, the CPU as a line,
and the eight biggest processes of the tree with name, memory and CPU (the rest as one line),
and a footnote that says what the memory is. The charts are inline SVG (`app/UsageChart.vue`),
no chart library; the item is disabled until the first sample. The three bands of the memory
differ by a texture as well as a colour (solid, hatch, dots; the legend has the same), so that
the chart does not rely on colour alone (IDE-176). The last line is the name and version of the
app (`app/AppInfo.vue`): it is not in the status bar all the time (IDE-198).

`window.endurance.usage` (`shared/usage.ts`): `watch(active)` and the event `onChanged`. Only
`stores/usage.ts` calls the bridge.

- **What is measured** (`main/usage/processes.ts`): the main process and every process that
  descends from it, taken from one `ps -ww -A -o pid=,ppid=,rss=,pcpu=,command=` (the
  environment is `getUserEnvironment()` with `LC_ALL=C`). `app.getAppMetrics()` is not used: it
  lists Electron's own processes only, not terminals, Claude sessions or language servers. The
  `ps` of the sample itself is left out. A process counts as Electron's helper if its command
  runs inside a `Contents/Frameworks/` folder and has "Helper" in it; everything else below the
  main process is a program.
- **Memory is the physical footprint** (`main/usage/footprint.ts`, `sample.ts`): the sample
  carries `memoryBasis: 'footprint' | 'rss'`. `/usr/bin/footprint -p <pid> … --noCategories -f
  bytes` prints `phys_footprint`, the counter behind Activity Monitor's "Speicher" column (it
  matches `proc_pid_rusage`'s `ri_phys_footprint` to the byte). It is what the app really costs:
  it counts what macOS has compressed or swapped, and graphics memory (the GPU helper: 230 MB
  footprint against 84 MB `rss` right after start), and it leaves out the mapped libraries and
  files that processes share. `rss` errs in both directions (a fresh tree: 426 MB `rss` against 347 MB footprint; a
  Claude session or WebStorm under memory pressure: `rss` far below the footprint, 2.5 GB
  against 5.2 GB). `top -l 1 -stats pid,mem` was rejected: 830 ms per call, and its MEM leaves
  out graphics memory. If `footprint` fails or has no value for the main process, the sample
  falls back to `rss` for everything (never a mix) and the footnote says that shared memory is
  counted several times; a process that started after the last reading counts with its `rss`
  until the next.
- **Names** (`main/usage/names.ts`): from the command line. The main process is "Hauptprozess";
  Electron helpers by `--type=` ("Fenster (Renderer)", "Grafik (GPU)", "Netzwerkdienst", "Dienst
  (…)"); `claude` is "Claude-Sitzung"; shells by their name (`-zsh` is "zsh"); a node program
  (or Electron's binary without a type) as "node (script.js)"; a language server as
  "Sprachserver (typescript)" (see "Language servers"), with the
  package folder for scripts that say nothing (`lib/cli.mjs` of `typescript-language-server`);
  anything else by its program. The words come from the dictionary, in the language of the app
  when the sample is taken. The sample lists the eight biggest by memory (`processes`) and
  adds the rest up (`others`).
- **History** (`renderer/src/usage/history.ts`, `stores/usage.ts`): the store appends one point
  per sample, stamped with the arrival time, and drops points older than ten minutes before the
  newest (about 300). A pause of more than 7 s (the window was hidden) is a break in the line.
  `usage/chart.ts` turns the points into SVG path text (pure; time to the right, zero at the
  bottom, the axis ends at the largest value of the window).
- **Limits:** `pcpu` on macOS is a decaying average over about a minute, not the load of the
  last 2 s, and is percent of one core: 130 % is possible; the CPU chart is smooth for that
  reason. A child that has left the tree (a daemon, a program started with `nohup … &` whose
  shell ended) is not counted. The first minutes of a run show a start-up peak (GPU memory,
  CPU) that stays in the window's maximum.
- **Cost:** one timer, and only while the page is visible: the store sends
  `watch(!document.hidden)` on start and on every `visibilitychange`, so a minimized window
  costs nothing. With the popover closed the status bar needs one number: a sample every 5 s,
  and the footprints once a minute. The popover tells the main process when it is open
  (`usage:detail`); then it is every 2 s and every 10 s, and opening it samples at once
  (`idleIntervalMs`, `idleFootprintEveryMs`, IDE-181). A sample that is still running is not
  joined by another, and the timer is `unref`ed. `ps` over the whole table is about 40 ms.
  `footprint` costs about 15 ms of CPU per process (50 ms for one, 90 ms for a fresh tree of
  five, 630 ms for 60 processes), so the last values stand in between.
  In a hidden test run the page counts as visible (see "Tests"), so the E2E test sees numbers.
  Reloading the page leaves the main process watching until the new page says so; it stops at
  `will-quit`.

### Running processes (`processes`, IDE-206)

What runs in the terminals and Claude sessions of all open projects, in the title bar left of the
search field (`processes/ProcessIndicator.vue`): the name of what started last in the project in
front, "+n" for the rest, and a button that stops it. What runs in other projects only is a number,
without a button, so that nobody stops what they do not see. The item gives way before the project
tabs do and is a symbol with a number below 130 px (a container query). A click opens
`processes/ProcessPopover.vue`: everything by project, the one in front first, with origin, ports,
run time, stop, restart (scripts only) and "Alle stoppen", which asks first. A click on a row goes
to its terminal.

`window.endurance.processes` (`shared/processes.ts`); only `stores/processes.ts` calls the bridge. The
page names entries by an id of the main process, never by a pid.

- **What counts** (`main/processes/detect.ts`), from one `ps` over the whole table: in a shell the
  group in the foreground of its terminal; of a script tab the script itself; of claude its children
  with a process group of their own, no terminal and a shell with `-c`, which is how Claude Code runs
  commands. MCP servers share the group of claude and are therefore never listed.
- **When it is listed** (`service.ts`): a command in a shell after 2 s, so that `ls` does not flash up;
  a script at once; a command of Claude after 15 s, or as soon as it listens on a port.
- **Stopping** signals the process groups of the entry and of everything below it: `SIGINT` for shells and
  scripts, `SIGTERM` for Claude's commands (in the background they ignore an interrupt). After 5 s
  the UI offers `SIGKILL`; nothing is killed without that click. The groups of the app, of the shells
  and of claude never get a signal. A process is the same one only if its start time fits as well, so a pid that was
  given out again is left alone.
- **Crashes:** a script that ends with an error and was not stopped from here is shown until its
  terminal has been in view.
- **Cost:** one timer, only while the page is visible: every 3 s, 1 s with the list open, 0.5 s while
  something is ending. `lsof` runs only for the processes of the entries.
- **Windows:** no ports and no commands of Claude; "stop" writes Ctrl+C into the terminal, "Sofort
  beenden" ends the process tree. Not tried on a real Windows yet.

### Updates (`update`, IDE-188)

The installed app looks for a new version of itself in the GitHub releases of
`PKuhlmay/endurance`; a Mac installs it, Windows and Linux point to the download page (see
"Where it cannot replace itself"). The flow lives in the main process (`main/update/`); the page
only shows a dialog.

- **Rules** (`main/update/rules.ts`, pure): version order including pre-releases, `isCheckDue`
  (a day; a last check in the future counts as due, the clock was moved back), `checkOutcome`
  (an automatic check stays quiet about the skipped version and older ones, a manual one shows
  it), `installBlock`, and `releaseNotesText` (the feed hands over GitHub's HTML; the dialog gets
  plain text). **Flow** (`controller.ts`): `createUpdater(deps)` gets electron-updater, the clock,
  the settings and the question before a restart as `UpdaterDeps`, so it is a unit test. The real
  calls are in `updater.ts` (electron-updater) and `index.ts` (`registerUpdateIpc`).
- **When it checks:** 5 s after the start, at most once in 24 h, switchable ("Automatisch nach
  Updates suchen", on by default). The attempt counts as the day's check, a failed automatic
  check stays silent. "Nach Updates suchen…" checks at once and says the result in the same
  dialog (compact, with "OK"): up to date, failed, or the offer.
- **Never in tests or dev:** `enabled` is `app.isPackaged`, and the unpackaged app of `pnpm dev`
  and of every test run never contacts GitHub; the menu item then says "Updates gibt es nur in
  der installierten App." (a check that did not happen is not written to the settings).
- **Settings:** `update.json` in the data folder (`{ auto, lastCheck, skipped }`,
  `main/update/settings.ts`, written like `appearance.json`). There is no settings page; the menu
  is the switch.
- **Menu:** `applicationMenuTemplate` writes the Mac's application menu out (instead of
  `role: 'appMenu'`, with the same standard items) and puts the two items after "Über …". On
  Windows and Linux they are in the menu "Hilfe", after "Tastaturübersicht"; on a Mac "Hilfe"
  has the overview only. The menu is built again when the switch is toggled, like for the blame item.
- **Dialog** (`components/app/UpdateDialog.vue`, `stores/update.ts`): a native `<dialog>` shown
  modally: "Endurance {version} ist verfügbar", the version that runs, the notes as plain text,
  "Diese Version überspringen" / "Später" / "Installieren und neu starten", progress while
  downloading. Escape means "Später", but not while the update is on its way. The main process
  pushes the state (`update:changed`, `null` closes); a page loaded later asks `update:get-state`.
- **Where it cannot replace itself** (IDE-201): everywhere but on a Mac (`updatesCanReplaceThemselves`
  in `rules.ts`). Squirrel.Mac installs an update only if it is signed with the identity of the
  running app, so a swapped file stops there. The Windows installer and the AppImage are not
  signed, and electron-updater checks nothing on them but the SHA-512 from the `latest*.yml` of
  the same release, which whoever can publish a release controls. So on Windows and Linux
  "Installieren" is disabled with a tooltip and the dialog has "Download-Seite öffnen"
  (`update:open-release-page`, `shell.openExternal` in the main process). The check itself still
  works there (on Linux with `forceDevUpdateConfig`, otherwise electron-updater answers
  "nothing new" for a copy that is not an AppImage). Signing the Windows installer is what would
  make the install possible there.
- **Restart safety:** the download comes first, then, while jobs or Claude sessions run, the
  same kind of question as for quitting (`closeQuestion({ what: 'update' })`,
  `confirmRestartForUpdate` in `main/terminal`). "Abbrechen" keeps the downloaded update and the
  dialog offers it again. After "Neu starten" the window's close guard does not ask a second
  time (`restartingForUpdate`), so `quitAndInstall` is not held up by it. The question about
  unsaved text still comes (`will-prevent-unload`); if the user keeps the page then, the restart
  did not happen: the dialog shows "Der Neustart wurde abgebrochen." and the install button
  stays disabled (electron-updater ignores a second `quitAndInstall`).
- **electron-updater:** `setFeedURL({ provider: 'github', … })` in code (`createReleaseChecker`
  takes another feed for the update run); `autoDownload`, `autoInstallOnAppQuit`,
  `allowPrerelease` off; no differential download, no web installer. It reads the release that
  GitHub marks as the latest (`/releases/latest`), so a draft or a pre-release is not seen until
  it is published, and fetches `latest-mac.yml`, `latest.yml` or `latest-linux.yml` from it. The
  feed files are written by `scripts/update-feed.mts` (see "Packaging" and `docs/release.md`).
  **`app-update.yml` in the Resources folder is needed all the same:** before a download
  electron-updater reads the name of its cache folder from it, also when the feed was set in
  code. `scripts/package-app.mts` writes it (`writeUpdateConfig`, provider, owner and repository
  from `package.json`) and `verifyPackagedUpdater` stops the build without it. 1.8.0 and 1.8.1
  shipped without it and could check but not download.
- **Tested by a run, not by the unit tests** (`pnpm test:update`, `scripts/update-run.mts`): an
  Electron main process without a window asks a server on `127.0.0.1` that serves a release of
  the files the release scripts make, with `createReleaseChecker` and the real electron-updater,
  in a temporary home and data folder: a newer version is found and downloaded with its SHA-512
  checked, the same version offers nothing, changed bytes are refused (`ERR_CHECKSUM_MISMATCH`),
  a missing installer or update file fails the download or the check. **Not covered:** the
  install, which on a Mac is Squirrel.Mac checking the signature of the new app against the
  running one and needs a signed app (steps by hand in `docs/release.md`); and the GitHub
  provider itself, which only talks to github.com. The updater works from a version that has
  `app-update.yml`; older apps are replaced once by hand. A copy built on this Mac
  (`pnpm install:app`) is packaged too, so it checks as well, but it is signed ad hoc: the install
  fails there with the error of the system, shown in the dialog.

### State

What is kept across restarts. The main process holds it (`main/state/session.ts`) and is the
only one to write `state.json` in the app's data folder:

```json
{
  "version": 1,
  "restoreOnStart": true,
  "window": { "x": 100, "y": 80, "width": 1280, "height": 800,
              "maximized": false, "fullScreen": false },
  "panes": { "left": 250, "right": 380, "bottom": 250 },
  "foldedColumns": { "left": false, "right": true },
  "fonts": { "editor": 13, "terminal": 13 },
  "activeProject": "/Users/someone/dev/weather",
  "projects": [
    {
      "root": "/Users/someone/dev/weather",
      "files": [
        { "path": "src/a.ts", "cursor": { "line": 3, "column": 5 },
          "scroll": { "line": 1, "offset": 0 } }
      ],
      "activeFile": "src/a.ts",
      "parked": true,
      "view": { "folders": ["src", "src/lib"], "leftView": "search" }
    }
  ]
}
```

- `view` (IDE-196) is the unfolded folders of the file tree (relative like files, parents before
  their children, at most `stateLimits.folders` = 200, the shallowest ones) and the left view
  (`files` or `search`; the usages and the problems belong to a run and come back as the files).
  It is not part of `load()`: the file tree asks `state.viewOf(projectId)` when it builds a
  project's tree, so the project in front is restored and the others are not read at all until they
  are shown. The tree opens the folders level by level in batches of 20 (`stores/files.ts`,
  `files/saved-folders.ts`), one redraw per batch, after the project folder is listed, so the first
  paint is not delayed. A folder that is gone, a file, or a link is left out without a word. A
  project reports its `view` only once its tree is restored; before, the main process keeps what it
  has, so a reload of the page or a quick quit loses nothing. A project that is closed in this run
  leaves its view in memory (50 projects, not saved), so that opening it again brings it back.
- `projects` and `files` are in tab order. `parked` (IDE-127) is there only for a project that
  is shown in the parked group; a file without it has none. File paths are relative to `root`,
  with no `.` or `..` part, so they cannot name anything outside. `cursor` counts from 1; `scroll` is the line
  at the top of the view and the pixels scrolled past it. Either can be `null`.
- **Font sizes and zoom (IDE-175).** `fonts` holds the size in whole CSS pixels for the editor and
  for the terminals and Claude sessions (`fontSizeLimits`: 8 to 32, default 13). The two are read
  together; a missing, non-integer or out-of-range value drops both to the default and the file
  counts as partly invalid. Unlike the panes, `fonts` is read and kept whatever `restoreOnStart`
  says: it is a setting, not a session. The page zoom of the menu "Darstellung" is not in the
  file: Chromium keeps the level of the app's origin in its own `Preferences` (written with a delay
  of about 10 s, so a kill within that time loses it; a normal quit keeps it).
- **Extending:** add an optional field, for example to a project, like `claude` (see "Resuming
  after a restart"). A missing field gets its default and unknown fields are ignored, so the
  version stays. It only goes up when an old
  field changes its meaning. An app that does not know a field drops it when it saves.
- **Reading** never fails the start (a byte order mark in front is ignored). A file that cannot be read or parsed, or that has a newer
  version, is not used; from a partly invalid one, the usable parts are. In all of these cases
  the file is first copied (or, if it cannot be read, moved) to
  `state.<unreadable|newer|partly-invalid>-<time>.json`, and the UI says so. If that is not
  possible, nothing is written in this run.
- **Writing** is atomic (`atomic-write.ts`: write next to it, rename, then sync the folder, not on
  Windows), 500 ms after the last change and at the latest 2 s after the first,
  and at once when the window closes, when the app quits and when the switch changes. Nothing
  is written before the last run has been restored, and no more projects than are read back
  (`stateLimits.projects`).
- **Access.** Which folders are saved comes from the registry alone. The UI reports tabs and
  positions by project id; what names no open project, or a path that is not below its root,
  is dropped. Restoring uses `allow` and `openAllowed`, never `open`, and skips a folder that a
  link has taken the place of.
- **Restoring** happens in the first `state.load()` of a run, which the UI calls before
  `projects.list()`. Missing project folders are skipped (and are not kept for later), as are
  files that are gone or lead outside. With `restoreOnStart: false` nothing is restored, the
  window and the pane sizes included; saving goes on.
- A later `load()`, after a reload of the page, returns what this run has, and tells the notices
  only once. A restore that failed is tried again by the next `load()`.
- **A load that fails never replaces the saved session (IDE-148).** `state.start()` asks for the
  saved state up to three times (300 ms apart). It starts reporting only after `projects.load()`
  has worked and `apply` has taken everything over; otherwise it says so in a notice
  (`state.error.load`, `.projects`, `.apply`), does not report for the rest of the run (the main
  process writes nothing before its restore either) and still shows the window.
- **Reporting** is the first report at once, then at most every 500 ms after the first change of
  a burst (a cursor step does not send an IPC each; 60 keys give at most 4 reports), and on
  `pagehide` and when the window is hidden (`visibilitychange`). `CodeView` hands the scroll
  position to the store once per frame, and when a file is let go.
- **A crashed page** (`render-process-gone`, `main/window/crash.ts`) is loaded again, at most 3
  times within 30 s. The projects and the state are in the main process, so the new page opens
  where the old one was; the terminals and Claude sessions of the old page have ended.
- **Window:** the saved place only counts if enough of the title bar is on one of the current
  displays; the size is limited to the display. A hidden test run never maximizes or goes full
  screen, because both would show the window.
- Not kept: unsaved text, horizontal scroll position, selections, undo history, the scroll
  position of the file tree, the search text and its results.

`window.endurance.state` (`shared/state.ts`): `load`, `report`, `setRestoreOnStart`, `viewOf`. Only
`stores/state.ts` calls it. It reports the whole `Session` at once on every change. For tabs and
positions it asks the editor store (`restoreTabs`, `sessionOf`). Tabs stay lazy: a restored
file is only read when it is shown, and keeps its saved position until then. Two instances of
the app on one data folder overwrite each other's state.

### Terminal

Three layers. Others (IDE-25, IDE-26) reuse all of them.

| Layer | Place | Knows about |
|---|---|---|
| PTY service | `main/terminal/pty-service.ts` | Programs in pseudo-terminals, their processes. Nothing of the UI |
| Terminal host | `main/terminal/host.ts` | The terminals that the UI shows: IPC, flow control, cleanup per project |
| UI | `stores/terminal.ts`, `renderer/src/terminal/`, `components/terminal/` | xterm.js, tabs |

**What the page can ask for** (`window.endurance.terminal`, `shared/terminal.ts`; only
`stores/terminal.ts` calls it):

| | |
|---|---|
| `openShell(projectId, id, size)` | The user's shell as a login and interactive shell (`-l -i`) in the project's folder. Besides `runScript`, the only program this bridge can start (for claude see "Claude sessions") |
| `write(id, data)`, `resize(id, size)`, `acknowledge(id, length)` | One-way |
| `runScript(projectId, id, size, packageJson, script)` | A script of a package.json of the project (IDE-79): `main/terminal/scripts.ts` checks the path with `resolvePath` (it has to be named `package.json`), reads the saved file, requires `script` to be an own entry of its `"scripts"` with a text as command (and no leading `-`), and runs `<manager> run <script>` in the file's folder. The manager is the file's `packageManager` field, else the nearest lockfile up to the project root (pnpm, yarn, bun, npm), else npm. The editor's gutter icons (`editor/package-scripts.ts`) only send the file and the name |
| `close(id)` | Asks first if a job is in the foreground, or a Claude session runs in it; `false` if the user keeps it |
| `confirmCloseProject(projectId, unsaved)` | One question for all jobs and Claude sessions of a project, its unsaved files (named by the page) and a git operation under way (`GitOperations.running()`); ends nothing. Resolves to `'cancel'`, `'close'` or `'save'` (IDE-192) |
| `onData`, `onExit` | Events with the `id` |

The page names a project, never a command or a folder: the program is chosen and the working
folder is resolved (`resolvePath`) by the main process. `id` is a UUID that the page makes,
because output can arrive before the call that started the program has returned.

#### Starting another program (main process)

`registerTerminalIpc` returns the `TerminalHost`. `registerDomains` hands it to whoever needs
it, so far `registerClaudeIpc(context, terminals)`, which registers its own channels and calls:

```ts
const session = await terminals.start({ projectId, id, size }, (user) => ({
  file: '/absolute/path/to/claude', // never from the page
  args: ['--session-id', sessionId],
  title: 'Claude',
  env: { SOME_VARIABLE: 'x' }, // optional, on top
  cwd: worktree, // optional; default: the checked folder of the project
  graceMs: 5000, // optional; time between hangup and kill, default 2000
  claudeSession: () => title, // only for Claude sessions, see "Ending processes"
}))
```

- The environment is the user's (`user.env`), plus `TERM=xterm-256color`,
  `COLORTERM=truecolor`, `TERM_PROGRAM=Endurance`, `TERM_PROGRAM_VERSION`, then `env`.
- A bare `file` is looked up in the `PATH` of that environment. A program that cannot be found
  does not make `start` fail: it ends with exit code 1. Resolve the path first.
- A `cwd` is used as given. It has to come from the main process.
- `start` rejects if the project is not open, the id is in use, or the terminal, the project or
  the page was closed while the environment was still read.
- A `resize` that arrives while the program is still starting (the login shell may take 10 s to
  be read) is kept: the program starts with the size reported last (IDE-150).
- The renderer sends the size at most every 100 ms while a pane is dragged: the first change at
  once, then the last one after the gap (`resizeGapMs` in `stores/terminal.ts`, IDE-183).
- After that, `write`, `resize`, `acknowledge` and `close` of the terminal bridge work for it,
  and it ends with its project, with the page and with the app. A second `confirmCloseProject`
  or close guard of one's own is not needed, neither for foreground jobs nor for Claude
  sessions (the guard of a project is `stores/closing.ts`). `terminals.close(id)` is the same as the bridge's `close`.
- **Observing:** `session.onData` gets all output, as it is read, before it is
  collected and sent to the page; `session.onExit` reports `{ exitCode, signal }`, also if
  subscribed late. Subscribe right after `await`, without another `await` in between, so that
  no output is missed. `session.pid` is the program. `session.write` and `session.kill()` work;
  after `kill()` or an end by itself the page still gets its `exit` event, unless the page
  closed the terminal. `pause` and `resume` belong to the flow control.

**PTY service** (`createPtyService`): `spawn(spec)` with `owner`, `file`, `args`, `cwd`, the
whole `env` and `size`; `running(owner?)`, `foregroundJobs(sessions)` (async; `foregroundJobsNow`
waits for the answer), `killOwner(owner)`, `killAll()`. The host uses the project id as `owner`.

#### Ending processes

A shell puts every job into a process group of its own, so ending a terminal reads the process
table (`ps -e -ww`, checked with procps-ng 4.0.4 and on a Mac) and takes what is on its terminal
or descends from its program. The table is read **without blocking the app, and once** for all
terminals that end in the same moment (all of a project, all at quit); `list()` is asynchronous.
A program without a controlling terminal (`ps` prints `??` on a Mac, `?` with procps) or a leader
that has ended already (a zombie) has only its descendants: what else has no terminal is not its
own (IDE-146). All those groups
get `SIGHUP` (and `SIGCONT`). After 2 s (or the program's `graceMs`), what is left of the program's own group and of the
group in the foreground gets `SIGKILL`. Two things survive on purpose or by nature: a
**background** job that ignores the hangup (`nohup … &`), and a process that has left the
terminal and has no parent in it (a daemon). A program that ends by itself is not followed by
any cleanup of what it left behind.

**A job in the foreground** means: the terminal's foreground process group is not that of the
started program. It does not see work inside the program itself: a shell loop made of
built-ins, or a **busy `claude`**, which does not hand the terminal to its subprocesses. So a
program with `claudeSession` counts as long as it runs, by that name, and never as a job.
`openWork(projectId?)` returns both kinds, and `closeQuestion` puts them into **one**
question. It is asynchronous, also for "Neu laden" (`mayReload`, which asks with the dialog that
does not block). Only the window's `close` and the update restart use `openWorkNow`, which waits
for `ps`: Electron needs their answer in the same turn. On a Mac and Linux `ps` takes a few
dozen milliseconds. **On Windows PowerShell takes about a second, so there the window's `close`
does not wait** (`guardWindow` with `confirmLater`, IDE-154): if a terminal runs a program of
its own (`hasPlainTerminals`; a Claude session alone is known without the table) the close is
held back with `preventDefault`, `openWork` reads the table without blocking, the question is
asked with the dialog that does not block, and after a yes the window is closed again, which
passes once (`approved`); a second close while the question is open does not ask again. The
update restart still waits for the table on Windows once: its caller, the update window, takes a
boolean (open decision: make that asynchronous too). The text about sessions says what becomes of them (IDE-191):
closing a session tab and closing a project forget it ("nicht wiederhergestellt"), quitting and
the update restart continue it at the next start, a reload right after. Quitting and the update
restart carry `restoresOnStart` in `Closing` (read from `SessionStore.restoresOnStart()` when the
question is asked; `questions.ts` holds no state): with the setting off the next start reopens no
project, so the question says "nicht wiederhergestellt" (IDE-194). A reload is true either way,
since the main process keeps the records of the run.

| Moment | What happens |
|---|---|
| Closing a terminal or session tab | `close(id)` asks if a job or claude runs, then ends the processes without waiting for them |
| Closing a project tab | The close guard asks (`confirmCloseProject`, with the unsaved files); `projects.onDidClose` ends the processes |
| Closing the window, quitting | The window's `close` asks while jobs, Claude sessions, unsaved text or a git operation are at risk (one question, three buttons with unsaved text), before the page's `beforeunload`, which does not ask again after "Ohne Speichern". `will-quit` is held back until all processes have ended |
| Menu "Neu laden" | `reloadWindow` asks while jobs or Claude sessions run |
| The page is loaded anew or its process is gone | All terminals end; a new page cannot take them over |

Terminals are not saved across restarts.

**Tab names** (IDE-90). `TerminalTab` has `title` (what the tab shows), `automatic` (the program's
title and the number) and `named` (the user chose a name). `rename(projectId, id, title)` in
`stores/terminal.ts` sets or, for an empty name, clears the chosen name; while `named` is set, a
title that the program reports later (`onStarted`, also of script tabs) only changes `automatic`.
The name is cleaned as `cleanTerminalTitle` says (one line, at most `terminalTitleLimit` = 60) and
lives as long as the tab. It is UI only, with no IPC channel. `TerminalPane.vue` renames by
double click or F2 on the tab (Enter and losing the focus keep, Escape drops), and has a context
menu (right click, the menu key, Shift+F10) with "Umbenennen" and "Schließen", and for an ended
tab "Neu starten" (a script: "Erneut ausführen") between them.

**Starting an ended terminal again** (IDE-194). A tab whose program has exited or never started
shows a bar over its output (`data-testid="terminal-ended"`, a status region) with what
happened and one button, which is also the context menu item. `TerminalTab.kind` (`shell` or
`script`) says what is started again: `restart(projectId, id)` in `stores/terminal.ts` takes
only a tab that is `exited` or `failed`, drops the old display and connects a new terminal with
the same start (same package.json and script for a script), under a new terminal id, since the
main process knows the old id as used. The tab object stays: position, name (`named`) and
place in the strip are kept, and `tab.id` is the new id. If the tab was in front, the
cursor goes into the new terminal. Exits reported by the old id after that count for nothing.
Nothing restarts by itself; there is no hint that a restarted terminal does not bring back
what ran before.

#### Output and flow control

The host collects output for 4 ms or 64 K characters per message (`main/terminal/output.ts`).
The page acknowledges what xterm.js has taken in (the `write` callback). Above 256 K
unacknowledged characters the PTY is paused, below 64 K it goes on, so a fast program waits
instead of filling the memory. `length` counts UTF-16 units on both sides.

#### In the UI

```ts
const connection = useTerminalStore().connect({
  start: (id, size) => window.endurance.claude.start(projectId, id, size), // from the claude store
  extend: ({ terminal, send }) => {
    terminal.parser.registerOscHandler(7501, (data) => {
      if (data.startsWith('?')) send('\x1b]7501;?\x1b\\') // from inside the handler
      return true
    })
  },
  keys: (event) => null, // optional: what a key sends instead, see "Claude sessions"
  scrollback: 3_000, // optional: lines of history, 10,000 if not given
  onStarted, onExit, onFailed, // all optional
})
```

A terminal keeps 10,000 lines of history (`defaultScrollbackLines`). Claude sessions keep 3,000
(`claudeScrollbackLines`, IDE-185): Claude Code redraws its interface itself and holds the
history of the session. There is no setting for it.

```vue
<TerminalView :display="connection.display" :shown="active && isInFront" />
```

- `extend` runs before any output. `send` goes the same way as the terminal's own answers
  (such as to a device attributes query), so replies leave in the order of the queries.
- A `TerminalDisplay` takes output and answers queries **whether or not a view has mounted
  it**, so a program in a project that has not been in front yet is served too. It has the
  default size of 80 x 24 until it is first shown.
- `connect` handles output, acknowledging, input typed before the program runs, and writes the
  notice about the end or a failed start into the terminal.
- `connection.close()` is the user's close (main may ask). `connection.dispose()` only drops
  the terminal in the UI: call it when the project closes (`onScopeDispose` of
  `createProjectStates`), where the main process ends the program itself.
- `TerminalView` fills the next positioned ancestor. `shown` means that the user can see it:
  only then is it fitted and does it use WebGL (with the DOM renderer as the fallback, also
  after a lost context). A hidden one is `display: none`, which pauses its drawing.
  `display.focus()` also works before the view has opened the terminal.
- Keys: ⌥← and ⌥→ send `ESC b` and `ESC f` (`terminal/keys.ts`); `macOptionIsMeta` stays off
  for German keyboards. xterm.js leaves ⌘ shortcuts alone, so ⌘P, ⇧⌘F and ⌘S work as
  elsewhere, and ⌘C and ⌘V come through the Edit menu. Ctrl keys go to the program. The
  terminal is not a stop in the tab order, since Tab cannot leave it; a click or its tab leads
  there.
- Fonts: IBM Plex Mono, then "Symbols Nerd Font Mono" for the icons (`terminal/fonts.ts`).
  They are loaded before a terminal opens.
- **WebGL (IDE-186):** `@xterm/addon-webgl` is a chunk of its own that loads when the first
  terminal is shown, not with the page (that first terminal is drawn by the DOM until the chunk
  is there and is then fitted again; every later one gets its context at once, before it is
  fitted: the size depends on the cell the renderer measures). A shown terminal gets a context,
  a hidden one gives it back; that stays. Measured in the built app (20 switches between two terminals): creating the
  context takes 2.1 ms, the whole switch 2.4 ms on the main thread (median, at most 3.4 ms),
  less than one frame. Keeping the contexts of the last few terminals would save that, and cost
  contexts (a page has few), memory for each atlas and the rule above that a hidden terminal
  gives its context back, so it was left as it is.

#### Paths to HTML files (IDE-95)

Claude names the page it has made by its absolute path, often in another repository. In every
terminal display, so in shell tabs and Claude sessions alike, such a path is a link: underlined
and with the pointer cursor while the mouse is over it, and a click opens the file in the
default browser.

- **Finding** (`terminal/html-links.ts`, a link provider that `xterm-display.ts` registers).
  `findHtmlPaths` matches an absolute path without spaces that ends in `.html` or `.htm`, after
  the start of the line, a space, a quote, a bracket, `>`, `=`, `,` or `;`: not in a relative path or
  an address, and not followed by more letters, so `.`, `)`, `,` and quotes after it are not part
  of it. On Windows "absolute" means from a drive, with either separator; a path that starts with
  "/", a share or a device path (`\\host\s`, `\\?\`), and on a Mac a path under `/net/`, is no
  link (IDE-139). Umlauts, `#` and `?` stay in the name. Rows that the terminal wrapped
  (`isWrapped`) are read as one line, with wide characters counted in cells; a line that the
  program ended itself is not joined. A click with text selected (a drag) or with another
  button than the main one does nothing. The other program links (OSC 8) stay without effect.
- **Opening** is the channel `terminal:open-html` (`window.endurance.terminal.openHtml`), run by
  `openHtmlFile` (`main/terminal/html-link.ts`). Unlike "Open in the browser" (IDE-88) it has no
  project and no registry: the page may lie anywhere, but only a page inside an open project or
  a folder that a terminal runs in (`TerminalHost.folders()`: a Claude session's copy of a
  project) opens unasked. For any other page the main process asks natively first
  (`htmlLinkQuestion`) and probes nothing until the user says yes; "no" gives `cancelled`, which
  the UI shows no notice for. A link inside a project that leads out of it asks once more. A
  path over the network or to a device (`isNetworkPath`) rejects before any file system call,
  unless it lies in such a folder (IDE-139). What keeps it from starting programs (a
  `file://` address can) is that the path must be absolute, has no NUL, and ends in `.html` or
  `.htm` **as given and after `realpath`**, so a link named `x.html` that leads to another kind
  of file is refused (the call rejects); the target has to be a regular file, otherwise the
  result is `missing`. `shell.openExternal` gets `pathToFileURL` of the resolved path; a hidden
  test run hands it to `globalThis.testOpenExternal` (`main/files/system.ts`).
- **Messages.** `stores/terminal.ts` has `linkNotice`, which `terminal/LinkNotice.vue` shows in
  the status bar (a gone file, no permission, a failure), with a button to close it. The next
  successful click clears it. It is not written into the terminal: that would break the screen
  of a Claude session.
- **Tests.** `tests/unit/terminal-html-links.test.ts` (detection on a fake buffer),
  `terminal-html-link.test.ts` (main side), `tests/e2e/terminal-html-link.spec.ts` (real shell and
  fake claude print paths; the click is a real mouse click on the cell). xterm.js puts the class
  `xterm-cursor-pointer` on `.xterm-screen` (not `.xterm`) while a link is hovered. The fake
  claude takes a `{ print }` step for output.

### Claude sessions

The unchanged `claude` program, one per session, each in a terminal of the terminal domain.
`window.endurance.claude` (`shared/claude.ts`); only `stores/claude.ts` calls it.

| | |
|---|---|
| `create(projectId)` | Sets up a session in the project folder and returns `{ id, title }`; nothing runs yet. `not-installed` if there is no claude |
| `createInCopy(projectId, name)`, `copies(projectId)`, `openCopy(sessionId)`, `onCopyNotice` | See "Copies" |
| `start(sessionId, terminalId, size)` | Runs claude in a terminal with that id, which the UI makes. Once per session |
| `rename(sessionId, title)` | Returns the name as kept: one line, at most 60 characters; an empty one changes nothing |
| `close(sessionId)` | `terminals.close`, which asks while claude runs, then drops the record. For a session in a copy, the question about the copy follows before it resolves |
| `reportProgramStatus(sessionId, data)`, `onStatusChanged` | See "Status" below |

Writing, resizing, output and exit go through the terminal bridge.

**Record** (`main/claude/records.ts`), kept by the main process, in memory:

| Field | |
|---|---|
| `id` | UUID made by the main process. The key of the session, and what claude gets as its first `--session-id` |
| `projectId` | |
| `title` | "Sitzung 1" ("Session 1" when the app is in English as the session is made; it keeps that name), with the lowest number free in the project, or what the user chose |
| `folder` | The folder claude runs in (`cwd`). Set only by the main process: the project's root or a copy |
| `terminalId` | The terminal it was started in, null before. Stays set after claude has ended: a second start needs `restart`. A failed start resets it |
| `claudeSessionId`, `resume`, `unused`, `problem` | See "Resuming after a restart" |

A record goes when its tab is closed and when its project closes. Quitting leaves them, and so
does a page that is loaded anew or whose process is gone (`pageGone`). `close` drops the record
right after the terminal has agreed, while claude may still be saving.

**Never two claude per session** (IDE-150): a start checks after each `await` (folder, claude
found, hooks set up) that its terminal is still the session's and that the session still exists;
otherwise it ends there and lets its hooks go. The end of a start is registered when the start
begins, so the start of the next page waits for it even while the earlier one is still being
set up. A failed `close` in the page (`stores/terminal.ts`, `stores/claude.ts`) keeps the tab
and shows a message in the pane.

**Which program** (`main/claude/program.ts`, only the main process decides):

- `findClaude` takes the first executable file `claude` in the **absolute** folders of the
  user's `PATH`; a relative entry would let a project folder decide what runs. Aliases do not
  count. If there is none, `create` reads the profile again (`refreshUserEnvironment`) and
  looks once more, so "Erneut versuchen" also finds an installation that added a `PATH` entry.
  Attempts at the same time share one reading (IDE-187): a login shell is up to two seconds.
  What the service notes per session besides its
  record (`session-tracking.ts`: the use watch, the end of the latest claude, "came up",
  "replaced") goes with the session, when it is closed or its project is.
- Arguments: `--session-id <id>` or `--resume <id>`, and `--settings <file>` (the hooks, see
  "Status"). The environment is the user's, as for every terminal; what a parent Claude session put into the
  launch environment is gone (see "User environment").
- `graceMs` is 5 s, so that claude can save and run its `SessionEnd` hooks after `SIGHUP`.

**UI.** `components/claude/ClaudePane.vue` per project, with `SessionTabs.vue` (rename by
double click or F2). No new session starts by itself; those from before come back. A session
whose claude has ended keeps its tab, with how it ended, and `ResumeNotice.vue` over the
terminal offers "Fortsetzen" (`restart` with `resume`), "Neu beginnen" (`fresh`) and "Sitzung
schließen" (IDE-191). That holds for every end, also `/exit` or a crash in this run, not only
for sessions of the last run: `stores/claude.ts` asks `problem` after each end and shows
`{ kind: 'ended' }` if the main process knows nothing more. Nothing starts without the click.
Continuing goes through the same `start` as every start, so `endings` and `assertCurrent` still
keep two claude from one session. `stores/claude.ts` holds per project
`ClaudeTabs { tabs, activeId, focusRequests, creating, notInstalled, error }`. ⌘W with the
focus in the column closes the active session. There is no close guard of its own: the one of
the terminal store asks about everything in the project at once.

**Keys.** xterm.js sends claude what it expects for Escape, Tab, Shift+Tab and Ctrl keys, and
`ESC CR` for ⌥Enter. Shift+Enter would be a plain Enter, so these terminals send `ESC CR` for
it too (`newLineKey`, through `ConnectOptions.keys`). ⌘V pastes text through the Edit menu, as
bracketed paste. For an image, claude reads the clipboard itself on **Ctrl+V**; ⌘V with only an
image in the clipboard does nothing.

#### Status

Phases: `starting` (nothing reported yet), `idle` (bereit), `working` (arbeitet), `waiting`
(wartet auf dich, with the reason `permission`, `question`, `plan` or `auth`), `done`
(fertig), `error` (Fehler, with Claude's `errorType` if known) and `ended` (beendet).

**Two signals**, merged in the main process (`main/claude/status/`):

| Signal | Way | Gives |
|---|---|---|
| OSC 7501, the primary one | claude → terminal → handler in the UI (`claude/program-status.ts`, through `extend`) → `reportProgramStatus` | The phase and the reason of a wait |
| Hooks | claude → curl → loopback endpoint | claude's session id, start and end, error type, open tool requests |
| End of the process | `PtySession.onExit` | `ended`, also after SIGKILL, which runs no `SessionEnd` |

- `state.ts` is the pure mapping, ported from a stage-0 probe with its tests. From the
  first OSC 7501 report on, only reports move the phase. Until then (or with a claude before
  2.1.295) the hooks do, with the gaps named in the spike: after Esc or "No" the session stays
  `working` or `waiting` until the next prompt, a granted tool shows `waiting` until it has
  finished, and the folder-trust dialog is not seen.
- The handler answers the query `ESC ] 7501 ; ?` **from inside the handler**. Without the
  answer claude sends no report. The terminal takes output and answers whether or not a view
  has mounted it, so sessions behind other tabs and projects report too.
- Both signals take separate ways, so their order at the main process is not fixed.
- Everything that arrives is untrusted: reports are limited to `programStatusLimit`, hook
  payloads are copied field by field (`hook-event.ts`), messages and ids are cleaned, and the
  number of records and open requests has a limit. At worst a status is wrong.
- Checked in the built app with claude 2.1.333 and haiku (one turn, window hidden): trust
  dialog, `idle` → `working` → `waiting` → `working` → `done` → `ended`, with reports and hooks
  both arriving. Not checked live: questions, plan approval, errors, subagents, Esc, "No",
  `/clear`. A shown window that is minimized or covered was not tried: Chromium may then slow
  the page's timers, which xterm.js uses to take in output (expected delay about a second).

**Hooks** (`hook-settings.ts`, `hook-service.ts`, `hook-receiver.ts`):

- Each start gets two files in `claude-hooks/<pid>-<random>/` in the data folder (folders
  0700, files 0600): the settings for `--settings`, which claude **adds** to the user's own, and
  a config for curl with the URL. No settings file of the user or a project is touched. The
  files and the endpoint go when the process has ended (not before: `SessionEnd` runs while
  claude ends, also during quit). `quit` removes the run's folder; a later run removes what a
  crashed one left.
- **The token** (32 random bytes, one per session) is only in the curl config. The command
  lines of claude, of the shell that runs a hook and of curl only name files, so the token is
  not in the process list. A program that runs as the user can read the file and fake a status
  of that session; that is accepted.
- The endpoint listens on 127.0.0.1 only. It takes a `POST` under the session's path, with its
  own `Host` and no `Origin`, up to 8 MB and within 5 s. It answers 204 before it does anything.
- The command is `/usr/bin/curl -q … --config '<file>' >/dev/null 2>&1 || true`: it prints
  nothing (claude reads what some hooks print), always succeeds, ignores the user's `.curlrc`
  and proxies, and waits at most 1 s. With the app gone it fails at once. In the E2E tests a
  hook took 12 to 20 ms.
- If the files or the endpoint cannot be set up, claude starts without `--settings`. If the
  user's settings disable all hooks, OSC 7501 still works.

**Contract** (`shared/claude-status.ts`, `main/claude/status/store.ts`):

```ts
interface ClaudeStatus {
  phase: ClaudePhase
  waitingReason: ClaudeWaitingReason | null // set exactly while the phase is 'waiting'
  errorType: string | null // only with 'error'
}
interface ClaudeStatusChange {
  sessionId: string
  projectId: string
  previous: ClaudeStatus
  current: ClaudeStatus
}

// Main process: the `status` of the ClaudeService that registerClaudeHandlers returns.
interface ClaudeStatusSource {
  get(sessionId): { sessionId, projectId, claudeSessionId, status } | undefined
  list(): ...[]
  onChange(listener: (change: ClaudeStatusChange) => void): () => void
}
```

- A change is only told if `phase`, `waitingReason` or `errorType` differ. **So `previous.phase`
  can equal `current.phase`**: compare the phases to see that a session entered one. The
  `errorType` comes from a hook and may follow the phase.
- A session has a status from `create` (`starting`) until it goes. A session that is removed
  (tab or project closed, page loaded anew) tells a last change to `ended` unless it had ended,
  and is not found by `get` any more, also not inside that listener. `ended` is final.
- A failed start changes nothing (the UI shows `status: 'failed'` of the tab).
- `claudeSessionId` is the `session_id` of the latest hook (a UUID or null). **Changes of it
  are not told.**
- UI: `ClaudeTab.activity` in `stores/claude.ts` mirrors `current` (`ClaudeTab.status` still is
  the state of the process). `claude/status-text.ts` has the German words. For what is drawn,
  see "Indicators".

#### Indicators (IDE-27)

The UI alone, from `stores/claude.ts`. What to show is decided in `claude/status-summary.ts`.

**Session tab.** A mark in front of the name; the shapes differ, so no two rely on color. It is
hidden from screen readers, which get the words from `aria-description`; on hover the `title`
has them too.

| Phase | Mark |
|---|---|
| `starting` | none |
| `idle` | gray ring |
| `working` | green dot |
| `waiting` | amber square |
| `done` | blue check mark |
| `error`, also a claude that could not be started | red triangle |
| `ended`, also as soon as the process has exited | gray flat bar |

**Running** is a session whose process has not exited or failed and whose phase is not `ended`.
Only these count in the two places below; the tab of any other stays, with its mark.

- **Project tab:** "wartet auf dich" if any running session waits, else "Claude meldet einen
  Fehler" if one failed (`error`) while another project was in front, else "Claude arbeitet"
  if one works, else "Claude ist fertig" if one finished (`done`) behind the user's back, else
  nothing (IDE-191). `done` and `error` are `ClaudeTab.unseen` and go when the user comes to the
  project, where the session tabs show each phase; a new `working` takes the flag away, too.
  The accessible name of the tab stays the name of the project
  (`aria-labelledby`); the words are its description. A tab with them is 190 to 300 px wide, so
  with several the strip scrolls earlier.
- **Status bar** (`claude/StatusSummary.vue`, `status-start`): "4 Claude-Sitzungen, 2 warten in
  cash und weather", projects in tab order; nothing without a running session. It is a live
  region (`role="status"`). The text changes with the number of sessions and of waits, not with
  other phases.

#### Notifications

A macOS notification says that a session has started to wait, has finished or has failed where
the user does not see it (`main/claude/notifications.ts`). Its title is the session's and the
project's name, its text "Claude wartet auf dich (…)" with the reason, "Claude ist fertig" or
"Claude meldet einen Fehler"; nothing that claude wrote.

- **When:** on the step into `waiting`, `done` or `error` (IDE-191), if the window is not
  focused or another project is in front. A new reason, or the kind of an error arriving later,
  is no new event. The session tab does not matter, and neither does a modal
  dialog. A wait that began in sight stays without a notification, also if the user then leaves.
- **Which project is in front** only the UI knows: `stores/claude.ts` sends it with
  `reportFrontProject`.
- **Taken back** as soon as the session leaves that phase, which includes its end and its removal
  (tab or project closed, page loaded anew), and all of them on `will-quit`. Looking at the
  session does not take it back.
- **Kept in a map** until it is clicked, dismissed, refused or taken back. Electron keeps no
  reference of its own, and a notification that has been garbage collected hears no click.
- **Click:** restores, shows and focuses the window, activates the app, then sends
  `onRevealRequested` if the session still is there. The UI activates project and session and
  gives the terminal the cursor. A modal dialog is neither answered nor closed (closing the
  start screen would cancel a clone): the tabs change behind it, and the cursor stays in it.
- **Tests:** a hidden test run gets no notification of macOS at all, only what the test puts into
  `globalThis.testNotification` in the main process (creating a real one already asks the user
  for permission). The spec also replaces what would show or focus the window.

**macOS.** Electron 45 shows notifications through `UNUserNotificationCenter`, and its docs say
that an app has to be code-signed for them to appear; otherwise it only reports `failed`. The
packaged app is signed ad hoc unless a Developer ID is given (see "Names" below and
`scripts/apple-signing.mts`). The docs do not say whether ad hoc is enough, and **it has not been
tried**. A refusal is only logged, by the main process, as "macOS did not show a notification:
…"; a start from Finder shows no such log. From Electron's source, not tried either: it asks for
permission when the first notification is created and does not wait for the answer; banners also
appear while the app is in front; `close()` removes what has been delivered, so a wait that ends
within moments might leave its notification behind. So might a crash. A click on a leftover
leads to no session.

#### Resuming after a restart

Each project in `state.json` has an optional `claude` field (see "State"), missing without a
session:

```json
"claude": {
  "sessions": [
    { "id": "<uuid>", "claudeSessionId": "<uuid>", "title": "Sitzung 1",
      "folder": "/Users/someone/dev/weather", "unused": true }
  ],
  "activeSession": "<uuid>"
}
```

- **Who writes it.** The claude domain registers itself with `keepClaudeSessions` of the session
  store (`main/claude/resume.ts`). The store asks it for each open project when it saves, and
  hands it the sessions of a project right after restoring that one, before anything is written
  again. So "restore the last projects" covers sessions too: switched off, or with the project
  folder gone, they are not restored and not kept. Closing a session or project tab forgets;
  quitting, closing the window, a reload and a claude that ended by itself do not.
- **Reading** (`main/state/file.ts`): both ids must be UUIDs (claude's becomes an argument),
  the folder a clean absolute path, the title is cleaned like a typed one. An entry with
  anything unusable is left out, as everywhere in this file. `unused` is optional and counts
  only as a plain `true`; without it, as in a file of an earlier version, nothing is known. Any
  other value that is no `false` is left out alone, and the session stays.
- **`claudeSessionId`** is what claude knows the conversation by: `id` at first, then whatever
  the latest hook other than `SessionEnd` reports (`onClaudeSessionId` of
  `createSessionStatus`). With the user's hooks disabled it never changes, and after `/clear`
  the conversation from before it would come back.
- **`resume`** says whether the next start is `--resume` or `--session-id`: true for restored
  sessions and once claude has been started.
- **`folder`** is the `cwd`, and need not be inside of the project. Before each start,
  `isSessionFolder` wants a folder that is its own real path (no link in its place). Otherwise
  nothing starts, and the problem is `folder-gone`. The only way to another folder is the
  user's "Im Projektordner neu beginnen". **A new way to set `folder` has to store a
  `realpath` result.**

**In the UI** the claude store asks `list(projectId)` for every project that is open, also those
behind, and starts every session it gets, in order, with the usual `start`. No cursor moves.
The one in front is told with `activate(sessionId)`. For these sessions only, it asks
`problem(sessionId)` after a failed start or an end, and `components/claude/ResumeNotice.vue`
shows the answer above the terminal:

| Problem | When | Offered |
|---|---|---|
| `not-resumed` | A `--resume` run ended with a code other than 0 and had never come up: no phase but `starting` and `ended`. Also the new conversation that replaced an unused one, if it ends like that | Neu beginnen, Erneut versuchen, Schließen |
| `folder-gone` | See above | Im Projektordner neu beginnen, Erneut versuchen, Schließen |
| (UI: `not-started`) | The start failed otherwise, for example without claude | Erneut versuchen, Schließen |

`restart(sessionId, mode)` (`resume`, `fresh`, `fresh-in-project`) makes a session whose claude
does not run ready for another `start`; the new modes give claude a new id. If the missing
folder was a copy of the project, the notice says so, and that starting over in the project
folder works on the files there. Endurance does not make a lost copy again.

**A session that never got a prompt** has nothing to resume. It is resumed first like any other.
Only if that is refused (the `not-resumed` case above) **and** the session certainly never got a
prompt, the main process answers `unused` instead. The UI then calls `restart(id, 'fresh')` and
starts it, without a notice; the cursor follows only if it was in the old terminal. A fresh
start is no `--resume`, so it cannot be answered with `unused` again, and if it fails too, the
answer is `not-resumed`.

`record.unused` says that it is certain (`main/claude/unused.ts`). That no prompt was heard of
proves nothing if none could have been heard of, so **each run of claude has to prove it**, and
the record only learns of it when claude has ended:

| Run | Proof |
|---|---|
| `--session-id` | `SessionStart` (`startup`) and `SessionEnd`, both with this id, and no sign of use |
| `--resume` | Was unused before, `SessionEnd` arrives, and no sign of use. The id is not compared: nothing says which one a refused claude reports |

- **Sign of use** is any other hook and any OSC 7501 report. Excepted, for `--session-id` only:
  the `SessionStart` above, `Notification` `idle_prompt`, and the reports `idle`, `blocked` and
  `clear` (folder-trust dialog, exit). A `SessionEnd` with `clear` or `resume` is a sign, so
  `/clear` and `/resume` end it. A resume that comes up at all is a sign too.
- **Lost for good** for that conversation: no later signal brings it back, in whatever order
  hooks and reports arrive. It counts also after claude has ended, and from a claude whose page
  is gone (`prepare` hands every hook to the watch). Only a new conversation starts over.
- **So the notice stays** with hooks disabled (also if switched off while claude runs), a trust
  dialog that was never accepted, SIGKILL, and a file of an earlier version.
- **Saving.** While a new conversation runs, the file does not call it unused: after a crash or
  a forced quit it is unknown. A normal quit gets the proof, because `will-quit` waits for the
  terminals and saves again. While a resume is under way the word stays in the file; the first
  sign of use takes it out **at once**, without the usual wait of a save.
- **What is left:** something sent whose hook and report both get lost between two hooks that do
  arrive, or that claude tells of in neither way (not checked: `!` commands). Even then
  `--resume` is tried first, so it takes a second fault, a refusal of a conversation that claude
  has kept, to drop it.

**Checked with claude 2.1.333** (one run with a throwaway `CLAUDE_CONFIG_DIR`, a fake key and
the API on a closed port, so without a model):

- A session that never got a prompt **cannot be resumed**: claude writes nothing for it,
  `--resume` prints "No conversation found with session ID: …", runs only `SessionEnd`, sends
  no OSC 7501 query and ends with code 1. **Not checked with the real claude:** that this
  `SessionEnd` reaches the hook with a reason other than `clear` and `resume`, and that a session
  without a prompt tells nothing that counts as use here (its start, the trust dialog, its end).
  If either is not so, the notice appears as before.
- `/clear` runs `SessionEnd` (`clear`, old id), then `SessionStart` (`clear`, **new id**). The
  new id can be resumed at once, also without a further prompt; so can a session with a prompt.

**A page that is loaded anew** gets its sessions again (`pageGone`). Their status starts over
(`reset`: a last change to `ended`, then `starting`), and hooks and the exit of the claude from
before count for nothing. The next start of a session waits until that claude has ended, so two
never work on one conversation.

#### Copies (IDE-30)

A session works in the project folder ("+", the default) or in a **copy** of its own ("⑂",
`components/claude/NewSessionChoice.vue`): a Git worktree at `<parent>/<project>-kopien/<name>`
on the new branch `claude/<name>`, made from the last commit. What is not committed, and what
Git ignores (`.env`, `node_modules`), is not in it. `main/claude/worktree.ts` has all of Git
and the file system, `main/claude/copy-removal.ts` decides about asking.

**Names.** The UI sends a project and a name, never a folder, a branch or an argument.
`copyNameProblem` allows ASCII letters, digits, `-` and `_`, starting with a letter or digit,
at most 40. The main process builds the rest.

**Creating** needs the top folder of a repository with a commit. A subfolder of a repository is
refused (a copy is always of the whole repository), and so is a project that is a worktree
itself, copies included (no copies of copies). Taken names are refused: the branch, compared
without regard to case and with `claude` or `claude/<name>/…` in the way; anything at the
folder; a worktree that Git still has there. `-kopien` must be a real folder. Both folders and
the branch are made one by one, each so that it fails if it exists; a failure takes back only
what that call has made (the branch only while it is at its first commit). The same happens if
the project closes or the page goes while Git works.

Git runs with the user environment, `gitEnvironment`, no way to ask, and
`core.hooksPath=/dev/null` and `core.fsmonitor=false` for every call: **no hook runs**, also not
`post-checkout`. Filters of the repository's settings (such as Git LFS) do run.

**Which folder is a copy** (`readCopy`, from the file system alone). After `git worktree add`,
Endurance writes `endurance-copy.json` (folder, repository, name, and `base`: the branch the
project was on, if any, which is where the copy is merged back to, IDE-194) into the folder in which Git
keeps that worktree, `<repository>/.git/worktrees/<id>/`. A folder counts only if it is its own
real path; it and that Git folder point to each other; the Git folder belongs to the named
repository; the note names this folder; and the folder is
`<repository>-kopien/<name>`. There is no list of copies in the data folder: the note goes when
Git forgets the worktree, so a worktree that the user puts in the same place is a stranger. What
the state file says about a session's folder never counts by itself. Limit: whoever can write
into the repository can write such a note (the UI can type into a shell, see "Terminal").

**In the window.** `copies(projectId)` says whether the project folder is a copy (`own`) and
which of its sessions work in a copy elsewhere, each with the branch checked out now and `merge`
(IDE-194): `none` (no commit of its own that the `base` branch lacks, no `base`, or a branch is
gone), `ready` (commits to merge, and the project has `base` checked out) or `elsewhere` (the
project is on another branch).

- The Claude column shows for the session in front that it works in a copy, that Claude's
  changes are there and that editor and terminal stay in the project folder (so the copy has to
  be opened as a project to see and commit them, IDE-194), with "Kopie als Projekt öffnen". `openCopy` only opens
  a copy that was made from that session's project. The tab is an ordinary project, so it comes
  back after a restart and is on the list of recent projects.
- **Merging back (IDE-194).** Once the session in front has ended, the same block offers "Zweig
  claude/<name> in <base> mergen" while `merge` is `ready`; when it is `elsewhere` it says that
  the merge is possible once `<base>` is checked out in the project, and shows no button.
  `git:copy-merge` (`mergeCopy(projectId, name)`, `main/git/copy-merge.ts`, in the git domain
  because it changes the repository) takes the copy by name as the removal does (`readCopy`, made
  from this project's repository, a `base` is noted), then runs as an operation: it refuses while
  a merge, rebase or the like is going on, when `base` is not what the project has checked out,
  when the branch is merged already or gone; otherwise `git merge --no-edit claude/<name>` in the
  project's top folder. Answers: `merged`, `conflict` (the merge stays under way, and the change
  list ends it with "als gelöst markieren" / "Merge abbrechen", IDE-193) or `refused` with the
  reason (git's words if it refused for changes in the way). A copy made before `base` was noted
  gets no offer. The store says it in the notice above the sessions and reads the copies again,
  so the button goes once the branch is merged.
- The status bar (`CopyStatus.vue`) says "Editor und Terminal: …": in the tab of a copy its
  name, source and branch; otherwise, while such a session is in front, "Projektordner" and
  where the session works. It asks again every 3 s and when the window gets the focus.

**Removing** is offered only when the user closes a session whose folder is a copy that was made
from its project. Closing a project tab, quitting and reloading never ask and never remove;
nor does closing a session in the project folder, also in the tab of a copy. The session is
closed and saved as gone before the question. Nothing is asked, and the column says why the copy
stays, if:

- an open project is in the copy or below it (so unsaved text and shells there are safe), or
  another session works there,
- claude has not ended after 15 s,
- it is locked, another worktree lies in it, a merge, rebase, cherry-pick, revert or bisect is
  under way, its folder in `.git` holds submodule repositories (their commits would go), or its
  commit is on no branch, remote branch or tag,
- Git cannot say what is in it.

Otherwise, once claude has ended, a native dialog asks, with "Kopie behalten" as the default.
It names what is in no commit (changed, untracked, ignored, and files marked `assume-unchanged`
or `skip-worktree`; five names of each and the number), and the second button then is "Mit
diesen Dateien entfernen". After "remove", everything is checked again; if the answer to any of
it differs from what the dialog described, the copy stays. Then the folder is **moved to the
Trash** (never deleted), `git worktree remove <folder>` without `--force` makes Git forget just
this worktree (never `prune`), and `git branch -d claude/<name>` runs only if all commits of
that branch are in the branch that the project folder has checked out. Otherwise the branch
stays. The dialog says which of the two it will be. `-kopien` stays, also when empty.

**Removing a kept copy later (IDE-94).** The window "Zweige und Kopien" (see Git, "Branches and
copies window") has "Entfernen …" on the row of a copy that Endurance made. It calls
`claude:remove-copy` (`removeCopy(projectId, name)`), which runs the very same steps as after a
session: `checkCopy`, `removalQuestion` with "Kopie behalten" as the default, the checks again
after the answer, `removeCopy` (Trash, `git worktree remove` without `--force`, branch
`claude/<name>` only if merged). Only what is added: the page names the copy, never a folder.
The name goes through `copyNameProblem`, the folder is `<repository>-kopien/<name>`, and it counts
only if `readCopy` says Endurance made it from this project's repository (the project's own
folder, or the repository that a copy-project belongs to); a session working in it, an open
project tab (also one below it) and a lock refuse it before anything is asked, with that
reason. The answer
is `removed` (with git's own words in `notice` if something stayed, and `branch`: the name of
`claude/<name>` and whether it was deleted, null if it was gone already), `kept` or `refused`. The
window then says "Kopie „x“ liegt im Papierkorb. Zweig … ist gelöscht." or "… bleibt." (IDE-194). Strangers
(Claude Code's own worktrees, a hand-made one) and the main folder never get the button.

**Not covered.** Quitting or a crash while Git makes a copy can leave it half made, with its branch.
The Trash keeps files, not what only Git kept for the worktree: a staged version that differs
from the file, and the reflog of the worktree, so commits that were already on no branch (after
a reset, say) become unreachable. A program outside of Endurance, or a shell of another project,
that works in the copy is not noticed. Not tried: a real claude in a copy, real submodules,
Git LFS, the real Trash and the native dialog.

### Git (`git`)

Endurance runs the installed `git` with the user environment, without a shell, and reads its
machine-readable output. The domain is split by concern, so that the tickets stay out of each
other's way: `shared/git-<concern>.ts`, `preload/git-<concern>.ts`, `main/git/<concern>.ts` and
`stores/git-<concern>.ts`, with `markers`, `diff`, `commit`, `sync`, `branches` and `log`.
`shared/git.ts` and `preload/git.ts` hold the status and put the parts together into
`window.endurance.git`; `main/git/service.ts` calls each `registerGit<Concern>(git)`. A part
adds its channels (`git:<concern>-<name>`) and methods to its own files and touches none of
these.

| `window.endurance.git` | |
|---|---|
| `status(projectId)` | `GitStatus`; from then on, the project is watched |
| `discard(projectId, path)` | "Verwerfen" for one listed change, after a native question |
| `addToGitignore(projectId, path)` | "Zu .gitignore hinzufügen" for an untracked file or folder (IDE-85), see "Adding to .gitignore" |
| `onChanged({ projectId, refs })` | The status may be different now; `refs`: a ref (HEAD, branch, tag, remote branch) changed since the last report (IDE-69) |

#### Status

`GitStatus` is `repository` (head, upstream, `changes`, `total`), `no-repository`,
`git-missing` or `error` with git's message. A `GitChange` has a `path` (absolute, built from
`Project.root`, as in the file tree), `originalPath` (only for `renamed`), `kind` (`modified`,
`added`, `deleted`, `renamed`, `conflicted`) and `repository` (`nested`, `submodule` or null).
`isCheckable` and `isDiscardable` in `shared/git.ts` say what can be done with it.

- `status --porcelain=v2 --branch -z --untracked-files=all --find-renames`, limited to the
  project's folder by pathspec. A rename that crosses that border shows as new or deleted. git
  reports paths relative to the top of the working tree; `repositoryPath` and `projectPath`
  convert.
- The kind compares with the last commit: a file that is staged as new and deleted again is
  `deleted`. A file taken out of the index with `git rm --cached` that is still there is one
  row, `modified`.
- Linked worktrees and subfolders work. A repository whose `core.worktree` does not hold the
  project's folder is refused, so that a path means the same file to git and to Endurance.
- At most `maxListedChanges` (20,000) are listed; `total` counts all. Temporary files of the
  editor are left out.

**Looking writes nothing and runs nothing of the repository's** (`readGit` in
`main/git/repository.ts`): `GIT_OPTIONAL_LOCKS=0`, `GIT_NO_LAZY_FETCH=1`,
`core.fsmonitor=false`, `--ignore-submodules=dirty` (so a submodule's own config is never
used), and filters that only the repository's config names are switched off. Filters that the
user's global or system config has too stay, as do the commands of `git lfs install`.
**Limit:** any other filter that is set up per repository, such as git-crypt, is off while
looking, so its files can show as modified. This covers `status`. A new command needs its own
check: diffs need `--no-ext-diff --no-textconv`, logs `--no-show-signature`.

**Fewer git processes (IDE-180).** Three things keep a window full of tabs from starting hundreds
of git processes:

- **The repository is remembered per project** (`main/git/repository-cache.ts`, used by
  `status.lookup` and `status.lookupFolder`). Before each use it is checked against the file
  system, without git: who the `.git` entries between the project's folder and the top are
  (so a `git init` in a folder in between, a removed or replaced `.git`, or a worktree that was
  made anew is seen), who the git folders are (a moved repository is gone from the old place),
  and size, time and identity of the repository's `config`, `config.worktree` and the user's
  global and system config, and of every file that one of them includes, there or not
  (`Repository.includes`; with `includeIf "onbranch:…"` also `HEAD`): a pull can change such a
  file, and a filter in it must not run while the app only looks. A change looks the repository
  up again. A file written less than a second ago is never trusted (git's own "racy" rule), and a
  repository that includes a place only git knows (`%(prefix)/…`) is never kept; a folder
  without a repository is not kept, so a new `git init` shows at once. It is thrown away when the
  project closes.
- **Objects come through one `git cat-file --batch` per repository** (`main/git/object-reader.ts`,
  `repository.objects`). It starts with the first request, is the only process of its kind per
  repository, and ends with the project (the signal of the repository), with the app
  (`status.dispose`), and when the repository is looked up again (after the requests that are
  under way). If the process dies, the request in flight is asked once more of a new one; a
  request after that starts another. Requests are one line each, so they never carry a path:
  a tree is read as an object and walked by its entries, folder by folder (a tree is kept by its
  id, which cannot go stale), and everything else is asked by `<id>`, `<id>^{commit}`,
  `<id>^{tree}` or `HEAD`. A name with a line break, quotes or either Unicode form is therefore
  no problem; a request that holds a line break or NUL is refused. git resolves `HEAD` and
  the refs for every request, so a new commit, an amend or a switched branch is seen at once. It
  needs no `-z` and no new git: `--batch` exists since git 1.x. It reads `markers.ts` (entry and
  blob), `diff.ts` (entries, blobs, the commit and its parent) and `log.ts` (ids of commits).
- **History pages share what does not change:** the unpushed commits (`rev-list`) depend on two
  ids only and are worked out once for them per repository; `core.filemode` and the
  `diff.*.textconv` drivers are read once per repository (`remembered` in `repository.ts`).

Measured with a counting `git` in front of the real one (`tests/unit/git-process-count.test.ts`,
a project that has been open longer than a second):

| Action | Before | After |
|---|---|---|
| 10 tabs, committed text of each | 40 | 3 (the repository 2, the object process 1); again: 0 |
| 10 tabs, working tree comparison of each | 60 | 11 (a `status` each, and the config once) |
| History: first page, then four more (20 commits, an upstream) | 8 each, 40 | 7, then 3 each: 19 |
| Counts of the changes of 4 worktrees, asked twice | 13, 13 (worked out from the code, not measured) | 15, 5 (the second time: the list and a `status` each) |

Not done, because it gains nothing or costs correctness: `--skip` of the history stays (a cursor
would break the order of merges); a working tree comparison is read again for each report
(a fingerprint of index, HEAD and file could not see a `.gitattributes` that changed); `status`
of a worktree is counted again each time the window asks (the files in it can change without
any sign git leaves). The start view asks for the branch of at most four recent folders at a
time (`main/start/ipc.ts`). The editor's blame (`main/git/blame.ts`) runs once per file: a newer
request for the same file ends the older run. The comparison of a commit in front is not read
again for a report of the repository or the window's focus (`stores/git-diff.ts`): what a commit
changed does not change.

**Refresh.** `main/git/watcher.ts` watches the project's folder and, if it lies elsewhere
(linked worktree, subfolder), the shared git folder. It passes on files, index, HEAD, refs and
config, and drops `node_modules`, objects, logs, lock files and other worktrees' folders. One
report after 250 ms of quiet, every 2 s while events keep coming. Without a repository only a
`.git` that appears counts. The store reads one status at a time per project, plus one more for
what came in between; projects behind are only marked and read when they come to the front, and
the front one also when the window gets the focus. Not noticed until then: a `.gitignore` above
a subfolder project.

**What git ignores is not watched (IDE-178).** A build or dev server writes into `dist`, `.nuxt`,
`coverage` all the time, and each report cost a status read (5 git processes at least, with the
search for untracked and ignored files). The status service keeps what the last read listed as
ignored (the `ignored` list, below the project's folder, composed form) and hands the watcher
a lookup: an event at an ignored path, or below an ignored folder, ends there. What git did not
list yet is reported, and the read that follows teaches the lookup, so the first write into a
new `dist` costs one read. A `.gitignore` is watched like any file. Measured in a generated
repository (3000 tracked files, a loop writing 15 files per 100 ms into three ignored folders
for 30 s, a read after every report): 15 reads and 75 git processes before, 1 read and 5 after.
The status is not sent again when it is the same: `git:status` takes the `version` the UI
holds (a hash of the status, set by the main process on every `repository` status) and answers
`{ kind: 'unchanged' }` if it is the current one; the store then keeps its object, and keeps the
status shallow (`markRaw`: a list of 30,000 entries is replaced, never changed in place).
The status is still read in full by git each time: this saves the transfer and the reactive
copy, not the git processes.

**One read at a time per project (IDE-151).** `status.read` runs one read and keeps one more
waiting; whoever asks while one waits gets that one, which starts after the question. So in a
repository where a read takes seconds, the reads do not pile up, and an older answer never
arrives after a newer one. The worktree list (`stores/git-worktrees.ts`) does the same on its
side: a read that comes within a second of the last one is not dropped but made once the gap is
over, and a read that is refused becomes the `error` listing instead of "wird gelesen" for ever.

#### Selection

`useGitStore()` (`stores/git.ts`): `stateOf(projectId)` (`status`, `error`), `refresh`,
`changesOf`, `isChecked`, `setChecked`, `setAllChecked`, **`checkedChanges(projectId)`** (what
goes into a commit), `discard`. Everything that can be checked is, unless the user unchecked
it. That choice survives refreshes, tab switches, renames and a change that is gone for a
moment (stash, rebase). It is dropped when the change is gone and HEAD is a branch at another
commit than before. It is not kept across restarts.

#### Discard

`main/git/discard.ts`. It only acts on a path that a fresh status lists (the page can name
nothing else), checks it with `resolveEntry`, asks in the main process (`dialog.ts`,
"Abbrechen" is the default), then looks again under the lock: if the status or the file has
changed meanwhile, nothing happens.

| Change | What happens |
|---|---|
| Modified, deleted | `restore --source=HEAD --staged --worktree`; a modified file is first moved to the Trash with its changed content (IDE-193), and stays where it is if the Trash fails |
| New (untracked, staged, `add -N`, copy) | Out of the index; the file goes to the Trash |
| New in the index, gone from disk | Out of the index only |
| Renamed | New name out of the index and into the Trash, old name restored |
| Gone from the index, a file still there | That file goes to the Trash, then restore: git may not know it (ignored), and restoring would overwrite it |
| Conflict, submodule, nested repository | Not offered |

It refuses (`in-the-way`) whatever could reach anything else: the old name of a rename is taken
(also by an ignored file), a folder with content is where a file should be, a file or link is
where a folder on the way should be, another change lies below or on the way to a path that is
restored, or the file at the path is spelled differently (case). Restoring runs the filters and
hooks of the repository, as in a terminal.

`discardMany` (`git:discard-many`, `shared/git-discard.ts`; the menu of a folder in the change
list and ⌘⌫ on it, and "Ausgewählte verwerfen …" in the menu of a file row, which discards all
checked changes that can be discarded and is offered when more than one is checked and the row
is among them; no key for it, since everything is checked by default, IDE-193) discards several
paths after **one** question that counts what goes
to the Trash and what is lost. It plans all paths again under the lock and does nothing at all
if any path differs from what the question was about (`changed`); it stops at the first file
that fails. Limit: content that was only staged (staged differs from the worktree, or staged
and then deleted) is not saved to the Trash; the question says so.

#### Adding to .gitignore (IDE-85)

`main/git/ignore.ts`, `stores/git-ignore.ts`; the entry is in the context menu of the file tree
(greyed out unless `canIgnore`) and of the change list (files and folders, only when `canIgnore`).

- **What qualifies** is `GitRepositoryStatus.untracked`: what `ls-files --others
  --exclude-standard --directory --no-empty-directory` lists, a folder with nothing tracked in it
  once. `canIgnore` is "the path or a folder above it is listed, and it is not ignored". The main
  process asks git again for the one path (`findUntracked`) and refuses with `not-untracked` for
  tracked, ignored and missing paths and for a folder that holds a tracked file.
- **The line** (`main/git/gitignore.ts`, pure): the path as git spells it, below the top of the
  repository, with a leading "/" and a trailing "/" for a folder; `\ # ! * ? [` are masked, and
  so are spaces at the end. A name with a line break is refused (`unusable-name`).
- **Inner repositories**: a nested repository or a submodule has its own `.gitignore`, and the
  outer one lists the folder of a nested one as untracked as a whole and knows nothing of the
  inside. `GitRepositoryStatus.nestedUntracked` therefore lists, per inner repository (found as
  an untracked folder with a `.git`, or named in `.gitmodules`; up to three levels deep), what
  that one neither tracks nor ignores; `canIgnore` asks the innermost list that holds the path.
  Git lists an untracked folder as one entry, so a repository below it (`parent/nested/.git`) is
  found by looking: `findInnerRepositories` reads folders level by level, in parallel, up to
  three levels down and in at most `maxScannedFolders` (200) folders per status reading, shared
  by all candidates and levels. A repository deeper than that, or in a folder beyond the budget,
  is missing from the list, and `canIgnore` then goes by the outer repository.
  `findUntracked` asks `git rev-parse --show-toplevel` in the folder of the path and runs
  `ls-files` there. The folder of an inner repository itself still belongs to the outer one.
- **Writing** appends to `<top>/.gitignore`, the file of the repository that holds the path (an
  inner repository, else the one of the project's folder, or above it in a subfolder project).
  The rest of the file stays
  byte for byte; a missing last line break is added, in the file's own style. An existing line
  is not written again (`added: false`), a link or folder named `.gitignore` is not written to.
  The file is created if it is missing. `status.refresh` follows, because a `.gitignore` above
  the project's folder is not watched.
- **Unsaved text** stops it in the UI: if the editor holds unsaved text of the `.gitignore` of
  the repository that holds the path (the innermost entry of `nestedUntracked`, else
  `<project>/.gitignore`), the store sets the notice of the changes area
  (`GitProjectState.error`) and does not call the main process. A repository above the
  project's folder is out of the editor's reach and is not checked.

#### For the other parts (main process)

A part gets a `GitContext` (`main/git/context.ts`): `ipc`, `send`, `projects`, `window`,
`status` and `operations`.

```ts
const reading = await git.status.read(projectId) // { status, repository, entries }
const entries = findChanges(reading, uiPaths) // null unless every path is a listed change
await readGit(reading.repository, ['--literal-pathspecs', 'log', '--', path]) // only looks
const outcome = await git.operations.run(projectId, async ({ repository, signal, git }) => {
  const result = await git(['commit', '--file=-'], { input: message }) // GitRunResult
  return result.code === 0 ? null : errorDetail(result)
}, { background: false, signal: undefined })
// { status: 'done', value } | 'cancelled' | 'busy' | 'unavailable'
git.status.refresh(projectId) // run() does this by itself
```

- **Whatever changes a repository goes through `operations.run`.** One task at a time per
  repository, also across its worktrees and the projects that share it. A task must not call
  `run` again, nor wait for the user. `background: true` (a quiet fetch) gets `busy` while
  anything else runs, and is cancelled when anything else wants to run.
- **Nothing can ask** (`environment.ts`, `run.ts`): no terminal (own process group), no input
  unless given, `GIT_TERMINAL_PROMPT=0`, empty `GIT_ASKPASS`, `SSH_ASKPASS_REQUIRE=never`,
  `GCM_INTERACTIVE=never`, `GIT_EDITOR=true`, `GIT_MERGE_AUTOEDIT=no`, and no remote helpers
  (`GIT_ALLOW_PROTOCOL`). Credential helpers, the SSH agent and a graphical pinentry still work.
- git stays in the user's language. Pass `LC_ALL=C` only where a message has to be matched
  (today inside `findRepository` and for push and pull, see "Push and pull").
- **Cancel:** closing the project, quitting and the given `signal` end git with `SIGTERM` to
  its process group (so it removes its lock files), and `SIGKILL` after 3 s. When the app quits,
  only the `SIGTERM` is sure to be sent. Defaults per call: 10 min, 16 MB of output.
- **Paths of the UI** go through `findChanges` (or `projects.resolveEntry` plus
  `repositoryPath`), never into git as they came. Where git takes pathspecs, use
  `--literal-pathspecs` and `--`.
- **Committing paths:** `--literal-pathspecs` sets `GIT_LITERAL_PATHSPECS=1` for hooks too,
  which breaks tools like lint-staged. Use `--pathspec-from-file=- --pathspec-file-nul` with
  `:(literal)` before each path (checked: hooks then see nothing). Take `path` and
  `originalPath` of the `ChangeEntry` (a renamed file that was deleted again has one although
  its kind is `deleted`). `commit -- path` does not take untracked files, and takes the file on
  disk: for `xy === 'D.'` with a file still there, it would not commit the removal (checked).
- **Quiet fetch:** the repository's config can make a fetch run programs (`core.sshCommand`,
  `credential.helper`, `remote.<name>.uploadpack` for a local remote, the
  `reference-transaction` hook). Nobody asked for a quiet one, so it leaves those out: see
  "Push and pull" (`quietFetchSetup` in `main/git/sync.ts`).
- **Files of a commit** (diff, history): check a commit id from the UI (hex digits only)
  before it goes to git.

#### In the UI

| Component (`components/git/`) | Place | Now |
|---|---|---|
| `ChangesPane` with `ChangeList` | Slot `changes` | Header, list (only the rows in sight are drawn), messages |
| `CommitForm` (`project`) | Below the list, per project (keyed) | Type, ticket, message, "Commit", "Commit und Push", see "Commit" |
| `BranchName`, `ChangeCount` | `status-start`, before the Claude summary | Branch or short commit id; "N Änderungen" |
| `SyncControls` with `SyncMessage` | `status-start`, after them; creates `useGitSyncStore()` | "↓ N" (pull) and "↑ N" (push); what the last one did, see "Push and pull" |
| `DiffView` (`project`, `active`) with `DiffEditors` | In `editor/EditorPane.vue`, per project | The comparison in front, see "Comparison" |
| `GitMarker` (`projectId`, `path`, `folder`) | In every row of `files/FileTree.vue` | The letter of a changed file, see "Markers" |
| `GitLogPane` with `LogList`, `LogDetail` | Slot `git-log` | The history, see "History" |

`editor/git-lines.ts` exports `gitLineMarkers`, an extension of every editor state (see
"Markers").

A click on the name of a changed file, and Enter on its checkbox, call
`useGitDiffStore().openDiff(request)` (see "Comparison"):

```ts
type DiffRequest = // shared/git-diff.ts
  | { kind: 'working-tree'; projectId; path; originalPath: string | null }
  | { kind: 'commit'; projectId; commit: string; path; originalPath: string | null }
```

The list is an APG tree with checkboxes (IDE-173): the rows (`role="treeitem"`) are the
keyboard's stops, one in the tab order (roving `tabindex`), and carry `aria-checked` (`mixed`
for a folder with some below it checked) and the name of the file with its state. The `input`
inside is for the mouse only (`tabindex="-1"`, `aria-hidden`). Arrows, Home and End move, Space
checks, Enter shows, Delete or ⌘⌫ discards, Shift+F10 opens the menu. A row that cannot be
checked is `aria-disabled`, so it keeps the focus.

Live regions of the git views (`role="status"`/`"alert"`: the list's error, the commit and sync
messages, the branch and worktree windows) stay mounted and only their text comes and goes: a
region that is created together with its text is not announced (IDE-171/172). Buttons that
cannot act are `aria-disabled` with a visible reason (`aria-describedby`), never `disabled`, and
a button that disappears after its action hands the focus on with `keepFocus` from
`a11y/focus.ts`. The hit count of the branch search, the start of a commit and the progress of a
push or pull go through `announce` from `a11y/announcer.ts`, delayed, not on every key.

**The list is a tree of folders** (IDE-74). `git/change-tree.ts` is pure: `buildChangeTree`
(paths below the project's folder; folders before files, each by name, except that the files of
the project's own folder stand on top; a chain of folders that each hold only one folder is one
row; a rename sits under its new path), `visibleRows` (the rows in sight, with level, position
among siblings and parent, for `role="tree"`, `aria-level`, `aria-expanded`) and
`folderCheckState` (checked, partly, or disabled; what cannot be checked is left out, as in
"select all"). A folder is `FolderNode.key`, its path below the project, which is also its
`data-dir`. `stores/git-change-tree.ts` keeps the closed folders per project (all are open at
first, nothing is kept across restarts). Virtualization works on the visible rows. The same
keys as above, plus: → opens a folder or goes to its first row, ← closes it or goes up to the
folder, Enter on a folder opens or closes it. A folder has a checkbox for everything below it;
its menu offers "Alles in diesem Ordner verwerfen …" (and, for new files only, the entry for
.gitignore), the same as ⌘⌫; Delete does nothing on it.

**Tests.** `tests/unit/git-fixtures.ts` (`createSandbox`: real repositories without the user's
config; `createGitApp`: the domain with stand-ins) and `tests/e2e/git-fixtures.ts` (the same
isolation for the app, `createRepository`, `openFolders`, `stubTrash`, locators). No test may
use the real Trash.

#### Comparison (IDE-33)

`window.endurance.git.readDiff(request)` reads both sides of one file; `useGitDiffStore().openDiff`
shows them as a tab in the editor area. Files: `shared/git-diff.ts`, `main/git/diff.ts`,
`stores/git-diff.ts`, `components/git/DiffView.vue` and `DiffEditors.vue`, and in the UI
`git/diff-lines.ts`, `diff-text.ts`, `diff-theme.ts`.

**For IDE-37.** The history opens the file of a commit with one call; the commit id is the
full or abbreviated hex id, and `originalPath` is the old path if the commit renamed the file:

```ts
useGitDiffStore().openDiff({ kind: 'commit', projectId, commit, path, originalPath })
```

It compares with the commit's **first parent**: a merge shows what the merge changed against
the branch it joined into (note `merge`), the first commit has no left side (`first-commit`),
and a file that the commit left alone says so (`unchanged`). The call does not move the
focus, and one commit and file have one tab; asking again reads it again. Nothing in the main
process needs to be touched.

**Texts only while seen (IDE-185).** A tab holds the two texts (`result`) only while it is the
one the user sees. When another comparison, a file or another project comes to the front,
`result` is set to null (the scroll position stays), and an answer that arrives after that is
dropped. Showing the tab reads it again, a commit's too; until the answer is there the view says
"loading", and the scroll position is restored when the sides are built.

**Reading** (`readDiff`, main). The guard rejects a `commit` that is not 4 to 64 hex digits,
so nothing but an id reaches git. Then:

- Both paths go through `placeOf`: clean, below the project's folder, and checked with
  `projects.resolveEntry` (for the first folder or link on the way if the file is not
  reachable). A path outside the project, or a path that is not clean, gives `refused`
  `no-access`. The file on disk is read without following a link: a link is compared by where
  it points, and what lies behind a folder that became a link or a file counts as missing.
- **Committed content** is the tree entry plus the blob, both from `repository.objects`
  (`cat-file --batch`, see "Fewer git processes"): the bytes as git stores them. No `git diff`
  runs, so no external diff, text conversion or filter can. The process has the environment of
  `readGit` (no lock, no lazy fetch, no `fsmonitor`, repository filters off); a blob larger than
  `maxDiffBytes` comes back without its content (`too-large`).
- `working-tree` asks `status` for the two paths first and reads only what git lists as
  changed; otherwise the answer is `unchanged`. So the page cannot read an ignored file or a
  folder this way. The old content comes from the rename that status reports, else from the
  file's own name in HEAD, else from `originalPath`; after "renamed and then deleted" (which
  the list shows as deleted, without an old path) from the full status.
- `commit` resolves the id as `<id>^{commit}` through `repository.objects` and takes it only if
  the result starts with the digits given (a branch named like hex digits is not a commit).
  Parents come from the commit object as stored, so a shallow clone reports a missing parent (`failed`), and does not show
  the file as new.
- **Refused** (`refused` with a reason, the UI says it in German): binary, not UTF-8 (the
  rules of `editor/codec.ts`), more than `maxDiffBytes` (2 MB) or `maxDiffLines` (50,000) on
  either side, a Git LFS pointer, submodule, a folder with another repository. **Notes**
  (shown above the sides): conflict (left the last commit, right the file with its markers),
  line endings, byte order mark, file mode, link, merge, first commit. When the text of both
  sides is the same, the UI says so instead of showing them; the notes say what else differs.
- `onDisk` says whether there is a file at the path; the button "Datei öffnen" needs it.

**The tab.** The comparisons of a project are tabs after its file tabs in the same tab list
(`FileTabs.vue`), with the file name and "Vergleich" or the short commit id. While one is in
front, no file is: `EditorState.activePath` is `null` and the editor store keeps the file of
before (`coverFiles`, `uncoverFiles`; `sessionOf` still names it as the active file, so a
restart goes back to it). `openFile` and everything that calls it (tree, quick open, search,
a click on a tab) therefore puts a file back in front without knowing about comparisons. The
CodeMirror view of the file is released while it is covered, as for any other buffer; its
cursor, history and scroll position stay in the store. ⌘S does nothing then, and the status
bar shows nothing of the covered file. Closing works like a file tab: ×, Delete on the tab,
⌘W (`onCloseCovering` of the editor store takes any number of listeners, one per kind of tab,
each closing only a tab it has in front; it returns the way to stop). The right
neighbour takes over, then the left one, and after the last the file of before. Without any
file open, the comparison is shown (the last closed file tab hands over to it). Comparisons
are not kept across restarts.

**Keyboard, signs and announcements (IDE-168, IDE-169).** The widget "N unveränderte Zeilen" of
`@codemirror/merge` is a `div` that only a click opens, and the sides cannot take a cursor, so
the bar has the toggle button "Alle Zeilen zeigen" (`aria-pressed`; it builds the view without
`collapseUnchanged`, and only shows while something is folded, `hasCollapsedStretch` in
`git/diff-navigation.ts`). Changes are reached with the buttons "Vorige/Nächste Änderung" in the
bar, or with **F7** and **⇧F7** inside a side (the keymap of `DiffEditors.vue`; they collide
with nothing: ⇧F6 renames, ⌥F7 finds usages in the editor of a file). The jump goes around at the
ends; which change comes next is counted in `DiffEditors` (`stepChange`), not read from the
cursor, because a side without the keyboard gives its cursor back to the page's selection. Each
jump says "Änderung 2 von 3: Zeile 30 entfernt, nur im Vorher" (`describeChunk`) into a polite
`role="status"` region of `DiffView` that stays in the page. Changed lines carry a sign in the
strip beside the numbers (− before, + after, `::before` in `diff-theme.ts`), changed parts are
underlined in the strip colour (all at least 3.5 : 1 against their ground, light and dark), and
the two sides are named "Vorher: Letzter Commit", "Nachher: Auf der Platte". Not checked with
VoiceOver.

**Following changes.** The comparison in front of the project in front is read again on
`git.onChanged` (files, index, HEAD, refs: the watcher of the status) and when the window gets
the focus; the others when they come to the front. One read at a time per tab and one more
for what came in between. An answer that is the same keeps its object, so the view stays; a
different one builds the view anew (which folds away the unchanged stretches again) and goes
back to the scroll position and keeps the focus in its side. After a commit or a discard the
answer is `unchanged`: "Hier gibt es keine Änderung mehr". It needs the status to have been
read for the project, which the list of changes does as soon as the project is in front.

**Unsaved text is not part of it.** The comparison is of what is saved, because that is what a
commit takes; with unsaved text in the editor the view says so. The alternative, comparing the editor's text, would mix
two things (what is committed and what is typed) and would not follow disk changes.

**Disk against editor (IDE-192).** The one exception is the notice of a file that changed
outside while the editor held unsaved text (`FileNotice.vue`, `disk.kind === 'changed'`): its
button "Unterschiede anzeigen" opens a comparison of `kind: 'unsaved'` (left "Auf der Platte",
right "Im Editor"), so the user sees both versions before choosing. It is answered in the page,
not by `readDiff`: `fetchResult` of the store reads the file with `editor.read` (so refusals
and the size limits are the editor's, plus `maxDiffBytes`/`maxDiffLines` on both sides) and
takes the right side from the buffer (`fileTextOf`). It needs no repository and works for
untracked files. It behaves like the other tabs: the texts are held only while it is in front
and it is read again whenever it is shown or the window gets the focus. The notice stays in
the file's tab, so "Datei öffnen" (or the file's tab) is the way back to the decision. Once
the conflict is decided the two sides are equal and the view says so; if the file's tab was
closed meanwhile, the view says that the file is no longer open. The kind never leaves the
renderer (`GitDiffRequest` is what the IPC takes).

**The view** is `@codemirror/merge`'s `MergeView`, read only (`readOnly`, not editable, but
reachable by Tab, so the keyboard scrolls), with the languages of `editor/languages.ts` by file
name (the old name for the left side), `werkbankTheme` and `diff-theme.ts`. Lines wrap, because
each side has only half of a narrow column. Unchanged stretches of 6 or more lines are folded
(margin 3 lines, a click opens them); with a side that has no file, nothing is marked inside
lines. **Do not use `diff` or `Chunk.build` of that package with its defaults for whole
files:** it compares characters and gives up early, and then 30 changed lines in a file of
3000 become one block of 2900 lines. `diffByLines` (`git/diff-lines.ts`) compares lines first
(patience diff, with the package's `diff` inside blocks of changed lines and for lines that all
repeat) and is passed as `diffConfig.override`. More than 8000 separate blocks become one,
because the package's cleanup of the changes grows with the square of their number (25,000
blocks: 4 s); the view says so.

**Tests.** `tests/unit/git-diff.test.ts` runs the real git on temporary repositories, also for
the line comparison (limits and timings: 50,000 lines in a few hundred ms);
`git-diff-store.test.ts` is the tabs; `tests/e2e/git-diff.spec.ts` is the window, with a file of
40,000 lines.

#### History (IDE-37)

`window.endurance.git.readLog(request)` reads a page of the commits of the current branch,
`readCommit(request)` the message and files of one. Files: `shared/git-log.ts`,
`main/git/log.ts`, `stores/git-log.ts`, `components/git/GitLogPane.vue`, `LogList.vue`,
`LogDetail.vue` and `git/log-text.ts` (the German wording).

**Reading** (`readLog`, main). The request is `projectId`, `head` (null for HEAD, else the hex id
the list started at), `skip` and `count` (1 to `maxLogCount`, 5000). Nothing reads more of the
history than asked for: `git log --skip --max-count=count+1 <head>` (one more than asked tells
`hasMore`), in git's default order, never `--topo-order` or `--date-order`, which have to walk
everything first. A test reads the first page and a page at 90,000 of 100,000 commits.

- Every call resolves HEAD (or `head`) to a full id first and walks from that id, so pages of one
  list belong together even if HEAD moves between them. A page that is asked for a `head` that
  git does not know gives `failed`; the change that moved HEAD makes the store read the list
  afresh anyway.
- `log` runs with `--no-show-signature`, `--encoding=UTF-8` and `-z`, and an explicit format
  (`%H %at %P`, `%an`, `%s`, one per line, so no separator can be inside a name or a subject).
  A subject over 500 characters and a name over 200 are cut off with "…". A commit id from the UI
  is 4 to 64 hex digits (`isCommitId`), resolved as `<id>^{commit}` by `repository.objects` and
  taken only if the result starts with those digits. The same process resolves `HEAD` and the
  upstream's ref.
- **Unpushed** is git's own answer: `rev-list <head> ^<upstream commit>`, the same set that
  `status` counts as ahead. `unpushed` of a commit is whether its id is in that set; `ahead` is
  its size, so "N voraus" and the status's `upstream.ahead` agree; worked out once per pair of
  ids (`unpushedOf`), so paging does not repeat it (tested, also after a push and an
  amend). The upstream is the one that `for-each-ref refs/heads/<branch>` names, which is what
  `@{upstream}` is. The set costs as much as it is large (not the history), and is cut off at
  8 MB of ids (about 200,000 commits): then `marked` is false and no commit is marked.
- **No upstream, a gone upstream, a detached HEAD: nothing is marked** (`marked: false`,
  `ahead: null`). Marking everything would claim that nothing was ever pushed, marking nothing
  as pushed would claim the opposite; neither is known (a branch may have been pushed to another
  remote). The UI draws a short bar instead of a dot, writes "ohne Gegenstück", "origin/main fehlt"
  or "Kein Zweig" in the header, and says in the note why it cannot tell.
- A merge has `parents` greater than 1, the first commit 0 (also the cut of a shallow clone). A
  repository without a commit gives `empty` with the branch.
- The log is of the whole branch, not limited to the project's folder.
- **Refs** (IDE-69): the format has `%D` on its own line and `log` runs with `--decorate=full`, so
  names keep `refs/heads/`, `refs/tags/`, `refs/remotes/` and a branch called "origin/main" is
  not taken for a remote branch (`main/git/log-refs.ts`, `parseRefs`). `LogCommit.refs` is a list
  of `{ kind: 'tag' | 'branch' | 'remote' | 'detached', name, head }`: `HEAD -> main` is the
  branch `main` with `head: true`, a detached HEAD is `detached`, `origin/HEAD` and everything
  that is no tag, branch or remote branch (the stash) is left out. Order: HEAD and its branch,
  tags, branches, remote branches, each by name; at most 200 per commit. Only commits of the
  branch are listed, so a ref that points elsewhere does not show.

**Files of a commit** (`readCommit`). The commit is read as stored (the commit object: parents,
author, time, the whole message up to 20,000 characters; no signature is checked), the files
with `diff-tree -r -z --name-status --find-renames --no-ext-diff --no-textconv` against the
**first parent**, or `--root` for the first commit: the same side that the comparison (IDE-33)
takes, so a click on a file shows what the list says. A parent that is missing (shallow clone)
gives `parentMissing` and no files. Paths are those below the project's folder, built like those
of the status (`projectPath`); `outside` counts the others, a rename across the border is new on
one side and deleted on the other. At most `maxCommitFiles` (1000) are listed, `total` counts
all.

**The store** (`useGitLogStore`): `stateOf(projectId)` (`view`, `commits`, `detail`, `scrollTop`,
`loadingMore`, `moreError`), `refresh`, `loadMore`, `choose(projectId, commit | null)`,
`setScroll`. It reads the first page for the project in front, and for a project behind when it
comes to the front. It reads again when the git store's status says that the branch, HEAD, the
upstream's name, `ahead` or `behind` changed: those are the commit, push, pull, fetch and
branch switch, reported by `git.onChanged` and the watcher of the status; a changed file does
not read the history. A new tag, or a fetch of other branches or tags, moves none of these, so
the watcher also says `refs: true` (an event under `refs/`, in `packed-refs` or `HEAD`, collected
over the burst of events); the git store counts those in `refsChanged` and the signature of the
history includes it. The refresh reads as many commits as are loaded (at most 5000), so that the
list does not shrink. Reads of one project run one after the other; refreshes that wait share one.
Commits that are the same keep the same array, so that the list is left alone. The chosen commit
stays when it is still in the list or may be further down than what was read (more to read), and
goes when it is gone from a complete list (amend, reset).

**The UI.** `GitLogPane` is one component for the project in front, as `ChangesPane` is, with a
list of its own per project (`:key`), so each keeps its scroll position (kept in the store). The
header is "Git-Verlauf" and, on the right, "main · 2 voraus" (also "nichts voraus"); the line
under the list is the legend "Gefüllte Punkte sind noch nicht gepusht." or the reason there are
no dots. `LogList` draws only the rows in sight (28 px each) and the one with the focus, reads the
next 100 when 10 rows are left, and keeps what is in sight when commits arrive on top (it scrolls
by the number of new rows). Keyboard: one stop in the tab order; arrows, Page Up/Down, Home and
End move (a move past the last row waits for the next page); Enter or Space shows the commit's
files, Escape closes them. A row is an `option` whose name says the subject, the short id,
"Merge-Commit" and "noch nicht gepusht" or "gepusht"; the dot is only decoration (filled: not
pushed, ring: pushed, short bar: not known). `title` has the whole subject, author, time and id. Each row also shows how long ago the commit
is (`relativeTimeText` in `git/log-text.ts`: "gerade eben", "vor 5 Minuten", "vor 3 Stunden",
"gestern", "vor 4 Tagen", from a week on the date); `LogList` moves its clock every 30 s, so the
words stay true without reading the log again (IDE-54).
Refs (IDE-69) are labels (`RefLabels.vue`) between the dot and the subject: a tag (tag icon,
amber, square corners), a branch (fork icon, blue), the branch HEAD is on ("HEAD → main", fork
icon, filled with the accent), a remote branch (cloud icon, outlined, muted) and a detached HEAD
("HEAD", ring icon, dashed). So colour is never the only signal. The colours are existing tokens
(Claude status, Jira), which have a dark value. A row shows three labels and "+N" for the rest,
a name over 160 px is cut with "…", so a row stays one line; the `title` of the labels lists all
refs, and the name of the row says each as "Tag v1.0.0", "Branch x", "Aktueller Branch x",
"Remote-Branch origin/x" or "HEAD ohne Branch". `LogDetail` shows all refs of its commit (taken
from the list, so a new tag appears while it is open).
`LogDetail` sits below the list (at most 60 % of the area): short id, author and time, the whole
message in a scrollable block, notes (first commit, merge, files outside the project, cut off
list), and the files as buttons (arrows move, Enter or a click calls
`useGitDiffStore().openDiff({ kind: 'commit', projectId, commit, path, originalPath })`).
Close with × or Escape, from any control in it. What only a tooltip said is also in a name: the
row of a commit has who and when as its `aria-description` (`commitWhen`), a file's button (and
the row of the change list) names the old path after a rename (`fileLabel` in `change-text.ts`),
and the status letters, which are hidden from assistive technology, explain themselves in a `title`.

**Tests.** `tests/unit/git-log.test.ts` runs the real git (marks, ahead against status, paging,
merges, root, renames, subfolder projects, shallow clone, guards, no program of the
repository's config runs, 100,000 commits); `git-log-store.test.ts` is the store;
`git-log-text.test.ts` the wording; `tests/e2e/git-log.spec.ts` the window.

#### Markers (IDE-32)

`window.endurance.git.committedText(projectId, path, originalPath)` gives the text that the
editor compares a file with, or null. Only `stores/git-markers.ts` and the editor call it.

**File tree.** `GitMarker.vue` draws the letter of `changeLetters` behind the name of a file that
the status lists, M and N as in the design (also R and K, as in the list of changes), at the
right edge. The row colors the name like the letter (`--color-git-modified`, `-added`, and
`--color-error` for deleted and conflicts). The letter is `role="img"` with the text of
`changeWord` (`geändert`, `neu`, ...), so a row reads "useForecast.ts geändert". Folders get no
mark, also not for what is below them, and neither do nested repositories and submodules.
`useGitMarkersStore().changeOf(projectId, path)` is a map lookup (the map is built once per
status, names compared in composed Unicode form), and the rows do not render again when the
status changes: only the letter of a row that changed does.

**Editor.** New and changed lines get `--color-git-line` as background, in the text and in the
line number. The tint is translucent because the selection is drawn beneath the lines; on the
line of the cursor both tints show. Lines are compared by line (`git/line-diff.ts`: the same
start and end are skipped, lines that exist on one side only are changed without further
search, the rest goes through Myers' algorithm with a cap, beyond which all of them count as
changed). Line breaks do not count, so a file that changed from LF to CRLF shows nothing.
Deleted lines have nothing to mark. A new file is all new, but not the empty line after its last
line break.

- `CodeView.vue` hands the view the text to compare with (`showGitBase`), when the buffer is shown
  and when `baseKeyOf` changes: another HEAD commit, a rename, or git starting to list the file
  as new. Typing and saving do not change it, the file is read once per key. It is read again
  after a commit, a branch switch, a reset or a discard, since HEAD moves.
- Typing moves the changed runs along with the text at once and finds the exact lines again at
  most every 150 ms (`settleMs`). Only the lines in the viewport get a decoration, so the cost
  does not grow with the file. 100,000 lines with 2,000 edited ones: the unit tests hold 100
  keystrokes to 250 ms in the state and finding the lines again to 500 ms.

**Reading from git** (`main/git/markers.ts`, follows "Looking writes nothing and runs nothing of
the repository's"): the entry of `HEAD^{tree}` walked by `repository.objects`, then the blob by its
id, which gives the raw object: no `--textconv`, no `--filters`, no external diff. `ls-files --cached --others
--exclude-standard` tells a new file from an ignored one. Paths of the UI go through
`resolveEntry` and `repositoryPath`, never into git as they came.

| The file is ... | `committedText` |
|---|---|
| In HEAD, a regular file | Its text, with the editor's rules (`decodeText`: line breaks to `\n`, byte order mark off) |
| In HEAD, but binary, not UTF-8, over 5 MB or an LFS pointer | null |
| Not in HEAD, tracked or untracked and not ignored (also in a repository without a commit) | `''`: all lines are new |
| Renamed (the UI names the old path) | The old file |
| Ignored, a link (also one that replaces a file), in a nested repository or a submodule, outside of the project, no repository | null |
| Gone from disk, but in HEAD | Its text, so that an open buffer still compares |

The blob arrives as bytes (the object process keeps them as a buffer), so "not UTF-8" is seen
by `decodeText` itself; nothing has to be hashed to prove that nothing was lost.

**Limits.** A filter that only the repository's config names (git-crypt, a clean filter that
changes a file) is not run, so the file shows the lines in which working tree and commit
differ. At most 20,000 changes are listed (`maxListedChanges`), so beyond that files get no
letter. The tint is color only, as in the design; the list of changes has the text. A rename
that is not staged is a deleted file and a new one for git, and so for the tree and the editor.

#### Blame (IDE-84)

A column left of the text of a file tab that says, per line, the day and the author of the commit
that last changed it; a click selects that commit in the history. Files: `shared/git-blame.ts`,
`main/git/blame.ts` and `blame-parse.ts`, `preload/git-blame.ts`, `stores/git-blame.ts`,
`editor/git-blame.ts` (the CodeMirror part), `git/blame-text.ts` (the wording). The window's
`git` bridge has `readBlame(projectId, path, content)`, `setBlameMenu(state)` and `onToggleBlame`.

- **Reading** (`readBlame`, main): `git blame --porcelain --encoding=UTF-8 --contents - -- <path>`
  with the editor's text on standard input (re-encoded with the file's line breaks and byte order
  mark, `encodeText`), so a line that differs from the last commit, saved or not, comes back as
  "no commit" (the all-zero id). The result is `GitBlame`: `commits` and, per line as git counts
  them, an index or null. A file with `\r` as its only line break, a link, an ignored or
  untracked file, a file of a submodule or other repository and a project without repository give
  null. Paths go through `resolveEntry` and `repositoryPath`.
- **`blame` has no `--no-textconv`:** if the text differs from the commit, git compares the two
  with the `diff=<driver>` converter of `.gitattributes`, which the repository's config can name.
  `textconvOverrides` sets every `diff.<driver>.textconv` to `/bin/cat` for this look (an empty
  command makes blame fail), through `config` in `ReadOptions`. Filters are switched off by
  `readGit` as always. A test checks that a spy program is never run.
- **The column** (`editor/git-blame.ts`) is a gutter after the line numbers (and after the play
  icons), inside a compartment: `showBlameColumn(view, on)`. The entries are gutter markers at the
  start of the lines in a state field and move along with typing at once (a new line has none, a
  line whose first character is replaced loses its entry); `CodeView` reads blame again 400 ms
  after the last keystroke, when HEAD moves (`baseKeyOf`), after a save and when the choice
  changes. An answer for text that has changed meanwhile is dropped. Only the first line of a run
  of one commit has text; every entry has a `title` (short id, author, date and time, first line
  of the message), an `aria-label` and a click that sends `blameCommitEvent`. The gutter is
  named "Git Blame"; CodeMirror hides gutters from screen readers, as it does line numbers.
- **The choice** (`stores/git-blame.ts`) is per tab and in memory: a `WeakSet` of buffers, so it
  ends with the tab and is not saved. It is available where git has the file: a repository with
  a commit, not ignored, not new, renamed or in conflict. "Blame anzeigen" / "Blame ausblenden"
  is in the context menu of a file tab (`tab-menu.ts`, for the tab that was clicked) and in the
  menu "Darstellung" (id `toggle-blame`, for the file in front). The store tells the main process
  the state of the latter (`git:blame-menu`); Electron does not pass on a new label of an item
  that is in the menu, so `main/index.ts` builds the menu again when it changes (`buildMenu`; the
  appearance choice is kept in `currentAppearance` for that). The click comes back as the event
  `git:blame-toggle`.
- **The history** (`useGitLogStore().reveal(projectId, commit)`): shows the area if it is hidden,
  reads pages until the commit is listed, chooses it and sets `scrollTo` (a new `seq` each time),
  on which `LogList` scrolls the row to the middle. False for a commit that is not in the
  history.

**Tests.** `tests/unit/git-blame-parse.test.ts` (porcelain), `git-blame.test.ts` (real git: lines,
unsaved text, CRLF, subfolder projects, what has no blame, nothing of the repository runs),
`git-blame-editor.test.ts` (entries move with typing, wording, tab menu), `git-blame-store.test.ts`
(availability, per tab, menu), `git-log-store.test.ts` (`reveal`); `tests/e2e/git-blame.spec.ts`.

#### Branches (IDE-36)

`main/git/branches.ts`, `shared/git-branches.ts`, `stores/git-branches.ts`,
`components/git/BranchName.vue` (the button in the status bar, also ⌘⇧B, which respects
`isModalOpen()`) and `BranchPicker.vue` (a modal dialog above the status bar: filter, list, field
for a new branch). `renderer/src/git/branch-list.ts` has the filter and the texts of failures.

| `window.endurance.git` | |
|---|---|
| `listBranches(projectId)` | Local branches (current one, and `elsewhere`: the folder of another working tree that has it checked out, copies of IDE-30 included) and the branches of remotes that have no local one of the same name |
| `uncommittedCount(projectId)` | Changed and new files of the **whole** working tree, not only the project's folder |
| `switchBranch`, `switchToRemote`, `createBranch` | Through `operations.run`. Result: `ok`, or a `reason` |

- **git decides.** Switching is `git switch --no-overwrite-ignore` (without it git replaces an
  ignored file that the other branch has, and it is gone). Nothing forces, discards or stashes.
  If git refuses, nothing has changed and `detail` is git's message as it said it (`pre-wrap` in
  the UI, in the user's language, so tests must not match its words).
- **Only what the list has.** The task reads the list again under the lock: a local branch that
  is listed and not `elsewhere`, a remote branch without a local one. A name is passed after
  `--end-of-options`, and a new name as `--create=<name>`. For a new name,
  `branchNameProblem` refuses `-` at the start, control characters, `@`, `refs/…` and what
  `git check-ref-format --branch` refuses or expands (`@{-1}`).
- **HEAD may move although git fails:** a hook that runs after the switch (`post-checkout`)
  makes git end with an error. `reason: 'git'` therefore has `switched`, found by comparing HEAD
  before and after. Hooks run as in a terminal.
- **The question** is in the dialog, not native, because only the page knows the unsaved text:
  `useGitBranchesStore().warningFor(projectId)` is `useEditorStore().unsavedFiles(projectId)`
  plus `uncommittedCount`. It tells the two apart, and "Abbrechen" has the focus (Escape means
  the same). Creating a branch does not ask: the changes come along unchanged.
- **Open tabs.** Nothing special is done: the editor watcher sees the files that git changed. A
  tab without changes shows the new file; unsaved text stays and gets the notice "Welche
  Fassung soll gelten?" (`tests/e2e/git-branches.spec.ts`).
- Limits: unsaved text in another open project inside the same working tree is not named; a
  Claude session that works in the same folder is not told; leaving commits of a detached HEAD
  behind is only reported by git's own warning, which is not shown after a success.

#### Branches and copies window (IDE-92)

The button at the foot of the tool rail (`components/git/WorktreesButton.vue`, a branch icon with
the number of worktrees besides the open one) opens `WorktreesWindow.vue`, a `FloatingWindow`
("Zweige und Kopien", pinnable and resizable; size and pin are kept in `stores/git-worktrees.ts`
while the app runs). A project without a repository has no button. Status-bar branch name and ⌘⇧B
are the same as before.

`main/git/worktrees.ts` and `shared/git-worktrees.ts`, bridged as `window.endurance.git`:

| | |
|---|---|
| `listWorktrees(projectId)` | `git worktree list --porcelain -z`, read by `readGit`. Main folder first, copies of Endurance by name, strangers by folder. Per entry: folder, a display path (below the project, else with `~`), name, branch (or null), `here` (the folder this project is open in), `locked`, `missing` (git calls it prunable), and `copy` |
| `worktreeChanges(projectId, folder)` | Changed and new files of one worktree (the counting of `uncommittedCount`, `uncommittedFiles` in `branches.ts`). Only a folder from the project's own list **that points back** (see "Which listed folder counts" below), else null; at most two run at once (`main/git/limit.ts`). The filter overrides are made per worktree folder (`status.lookupFolder`): a `config.worktree` of that worktree cannot start a program through `git status` (IDE-138) |

- **Which listed folder counts (IDE-138).** `git worktree list` is read from files inside the
  repository (`.git/worktrees/*/gitdir`), which a foreign repository can fill with any folder
  (`~`, another repository). Every listed folder stays in the list, so the user sees it, but is
  only counted, measured and opened if `isWorktreeOf` (`main/claude/worktree.ts`) says it points
  back: its `.git` is the shared git folder (the main worktree) or a folder directly in
  `<commonDir>/worktrees`, and that folder's `gitdir` names this `.git`. Paths are compared by
  real location, so relative entries (`extensions.relativeWorktrees`) and links (/tmp) work; a
  moved or deleted folder fails (git lists it as `prunable`, the count is unknown). The folder of
  the project itself always counts. `readWorktrees` returns the `verified` set next to the list;
  it is not sent to the window. A folder that fails has no count ("Änderungen unbekannt"), no `du`
  (size `unverified`, "nicht geprüft") and no "Als Projekt öffnen" (a message says so; there is no
  native confirmation: the user can open the folder as a project by hand).
- **Endurance copy or stranger.** `readCopy` of IDE-30 decides, from the file system, and the copy
  must belong to this repository. Everything else is "nicht von Endurance angelegt", what Claude
  Code makes under `.claude/worktrees` included.
- **Live.** The store reads the list on `git:changed` of the project, on window focus, and every
  3 s while the window is open (5 s for the number on the button). A list equal to the last one
  replaces nothing, so rows do not redraw. The changed-file counts load per row in view and again
  every 10 s while open.
- **Rows** (`git/worktree-list.ts`): more than two strangers in one folder are one row with
  "Einzeln zeigen". The state chip comes from the Claude sessions of the project whose copy is
  that folder (`copies.sessions`): waiting wins over working.
- **Rows as a grid (IDE-173).** The list is an ARIA grid (`role="grid"`, rows named by their name and
  branch, `aria-selected` on the chosen row, one row in the tab order) and not a listbox like the
  branch list, because a row holds buttons ("Einzeln zeigen", the actions), which an `option` may
  not contain; they sit in the cells of the row. A group of strangers is a single row.
- **Switching** is the flow of the branch list, shared as `git/use-branch-switch.ts` and
  `BranchQuestion.vue`, with the same question and messages. A branch that another worktree has
  checked out names that worktree and cannot be picked. The window stays open after a switch.
- Limits: the list is not pushed by git; a worktree made by a program outside shows up by the
  next read, up to 3 s while open and 5 s closed. A bare repository's own entry is left out.

**Disk space (IDE-93)** (`main/git/worktree-sizes.ts`, `shared/git-worktree-sizes.ts`,
`stores/git-worktree-sizes.ts`, `git/size-text.ts`):

| | |
|---|---|
| `readWorktreeSizes(projectId)` | The snapshot kept in memory for the repository (by its common git folder, so projects that share it share the values): `sizes` per folder, `measuring`, `measuredAt`. Starts nothing |
| `measureWorktreeSizes(projectId)` | Starts a measurement in the background unless one runs; answers at once. Each finished folder sends `git:worktree-sizes-changed` with the snapshot |

- **`du -sk -- <folder>`** with the environment of `getUserEnvironment()` (through the
  repository's `readEnv`), no shell, `cwd: /`, at most two at a time (`createLimit`), 5 minutes
  per folder (`timeout`). Unreadable or missing folders are `missing`; `du` that ends with an
  error for some folder inside still gives its total.
- **No double counting** (`ownSizes`): the nearest worktrees inside a folder are subtracted from
  its `du` (a copy of Claude Code lies under `.claude/worktrees` of the project), so the rows add
  up to the bytes of the disk. A folder's value comes when what lies inside has come. The sum in
  the head is only shown when every row has a value, and says "(ohne N Kopien)" for missing ones;
  a group shows the sum of its members.
- **Ends with the project.** The signal of the repository lookup aborts `du` when the project
  closes and when the app quits (`status.dispose`); no process is left (`tests/unit/worktree-sizes.test.ts`
  checks the process id). An aborted measurement does not set `measuredAt`.
- **When.** Opening the window measures if there are no values or they are older than 10 minutes
  (`needsMeasuring`); "Neu messen" in the footer measures at once. While it runs the old values
  stay in view and the footer says so; rows without any value say "wird gemessen …". The window
  reads the snapshot every 3 s while a measurement runs, since the event only goes to the project
  that started it.
**Actions (IDE-94)** on the selected row, also in its context menu (right click, ContextMenu key
or ⇧F10; `app/ContextMenu.vue`, whose items got an optional `title` for the reason):

| | |
|---|---|
| `openWorktree(projectId, folder)` | "Als Projekt öffnen". Not for the worktree the project is open in nor a missing one. `main/git/worktree-actions.ts` takes only folders that its own list has and that point back (IDE-138), then `projects.allow(real)` and `openAllowed(real)`, as `openCopy` does |
| `revealWorktree(projectId, folder)` | "Im Finder zeigen", for every listed folder that exists. The dependency `showInFinder`; a hidden test run hands the path to `globalThis.testShowInFinder` instead (`finderShower` in `files/system.ts`) |
| `mergeCopy(projectId, name)` | "Zweig … mergen" of a session's copy, see "Merging back" in the Claude section (`git:copy-merge`) |
| `claude.removeCopy(projectId, name)` | "Entfernen …", see "Removing a kept copy later" in the Claude section. `git/worktree-list.ts` (`worktreeActions`) works out the greyed-out reason for the button (locked, open as a project, a session works there) so it says it before it is pressed; the main process decides |
| "Neue Kopie …" | In the footer: `NewSessionChoice` as the Claude column has it, so name rules, hint and messages are the same (`createCopySession`). The list reads again when the session is made |

- Units are decimal, as the Finder counts (`812 KB`, `12,4 MB`, `8,6 GB`). Not covered: hard
  links shared between copies are counted in each; the sizes are `du`'s disk blocks, not bytes.

#### Commit (IDE-34)

`CommitForm` (`project`) holds type (`[FEATURE]`, `[TASK]`, `[BUGFIX]`), ticket and message;
`CommitFeedback` shows why a commit failed (git's and the hook's words in plain text, colors
removed) or what was made. ⌘↩ in the ticket or the message commits too. The button is
`aria-disabled` (so the focus stays on it) without a message or a checked file, and a visible
line beside it says which (`aria-describedby`, IDE-173). The template `[TYPE] TICKET - …` is a
setting per folder (`git:commit-template`, `main/git/commit-template.ts`), off for a new folder
(IDE-193). The draft lives in
`useGitCommitStore()` (`stores/git-commit.ts`, one per project via `createProjectStates`): it
survives tab switches, not restarts, and **a failed commit never touches it**.

- **Message** (`composeCommitMessage` in `shared/git-commit.ts`): `[TYPE] TICKET - Message`,
  `[TYPE] Message` without a ticket. The main process stores it unchanged (`--cleanup=verbatim`,
  so `commit.cleanup=strip` cannot eat a line starting with `#`), with one line break at the end
  and no blank lines in front.
- **Ticket** (`ticketFromBranch`): the first Jira-like key in the branch name, in capitals
  (`feature/ide-34-x` is `IDE-34`; `vite-8.4.0` is none). It is filled in when the branch
  changes to another named branch. What the user types or clears stays while the branch stays;
  a detached HEAD (also for a moment during a rebase) changes nothing. Limit: a branch like
  `release-2` gives `RELEASE-2`; the user clears it.
- **Store** `stateOf`, `canCommit(projectId)`, `commit(projectId): Promise<boolean>`,
  `dismiss`. `commit` resolves to whether a commit was made and reads the status again before
  it does. A second call while one runs returns `false`.

**What goes into the commit** (`main/git/commit.ts`, channel `git:commit-create`). git's own
partial commit (`commit -- paths`) was tried and is wrong in three cases that were checked: it
puts the content of a file back that `git rm --cached` took out (an ignored `.env` would be
published), it dies on a change of case (`Foo.txt` to `foo.txt`), and it takes an unchecked new
file lying at the old name of a rename. So no pathspec is used. The commit is made from a
**temporary index**: a copy of the real one, reset to HEAD, with exactly the checked changes
put in by `update-index` (paths on stdin, so nothing is a pattern; no `--replace`, so a file
that is gone or became a folder is an error). `git commit` runs on it with
`GIT_INDEX_FILE` (new option `env` of `OperationGitOptions`), so hooks see only what is
committed, as in git's own partial commit. The real index is **locked** meanwhile
(`index.lock`, taken before the status is read, released at once on cancel) and replaced in one
step afterwards; so a commit that fails leaves it as it was, byte for byte, and nothing is
left in `.git` (checked in `tests/unit/git-commit.test.ts`).

- Each checked `ChangeEntry` becomes a removal (`deleted`, or the index says `D`, also when a
  file is still lying there) or an addition from the disk. A rename removes `originalPath` too
  (only for `R`, a copy leaves its source). Removals come first.
- **Staged in part (IDE-190).** A file whose index differs from HEAD and whose disk content
  differs from the index (`xy` is a change in the first letter and `M` or `T` in the second:
  `git add -p`, or an edit after `git add`) is `GitChange.partlyStaged`. Its entry comes from
  the real index, not from the disk (`ls-files --stage`, then `update-index --index-info` into
  the temporary one): the commit holds what the user staged, and the rest stays in the file as
  an ordinary change. Why: taking the disk would commit lines that were left out on purpose,
  and asking would need a dialog for something the user already decided in the terminal. The
  app never asks and never changes the index of such a file beyond what the commit does to any
  file. It tells before (the row is marked "teilweise vorgemerkt", the form names the files)
  and after (`CommitResult.partlyStaged`, a line in the notice). A file that is staged and then
  gone from disk is not "in part": it is the deletion the list says.
- The request carries what the user saw (`path`, `kind`, `originalPath`, and the head). Each
  entry is checked against a fresh status under the lock; if one is another kind of change now,
  or none, the answer is `changed` and nothing happens. A branch that is another one now is
  `head-moved`. The content of a file is the one on disk at that moment.
- Refused with a German instruction (`in-progress`, `conflicts`): merge, rebase, cherry-pick,
  revert, `am` (also a `sequencer` left over), and unmerged files. Also `locked` (an
  `index.lock` exists), `nothing-to-commit` and `empty-message`/`nothing-checked`.
- After the commit, the real index gets the state of the new HEAD for the checked paths and for
  everything the commit changed (`diff-index` against the new commit, `update-index
  --index-info`), then `--refresh`. A hook that formatted and added a file ends up clean. A hook
  that added an unchecked file is told in `addedByHooks`. `keptOnDisk` lists files removed from
  the repository that still lie on disk (`git rm --cached` of a file that is not ignored: the
  row says "geändert", the commit records the removal).
- Output: `detail` is stdout and stderr of git, hooks included, without ANSI codes.

**Limits.** Only whole files: a file is committed as it is on the disk, or, if staged in part,
as staged; single lines or hunks cannot be chosen in the app. Unchecked files keep their staged
state. The header and the button name the selection ("3 von 5"). If the app quits or the project closes while a hook
runs, the lock goes and the commit is not made; if that happens in the few moments between the
commit and the swap of the index, the index is stale (`indexProblem` if known). A hook that
runs `git` without `GIT_INDEX_FILE` sees the real, locked index. Unsaved text in the editor is
not committed and not noticed.

**"Commit und Push"** is done by IDE-35, see "Push and pull". `commit` returns `true` exactly
when a commit exists, the draft is cleared by then, and a failure is already shown.
`CommitResult.ok` carries the new `commit` id.

#### Conflicts, copying a commit id, questions (IDE-193)

`shared/git-conflicts.ts`, `preload/git-conflicts.ts`, `main/git/conflicts.ts`,
`stores/git-conflicts.ts`. While a merge, rebase, cherry-pick, revert or `am` is going on, the
change list shows a banner (`activity`) with "… abbrechen". `git:conflicts-resolve` marks a
conflicted file as solved (`git --literal-pathspecs add`) only if the path is a conflict in a
fresh status and the file has no conflict markers left (`hasConflictMarkers`); otherwise the
user is asked natively. `git:conflicts-abort` asks, checks the activity again and runs
`<activity> --abort`. Questions of the main process go through `AskUser` (`questions.ts`, one
`GitQuestion` per kind, texts in `question-dialog.ts`); `GitDependencies.ask` is the native
dialog, and tests answer through the fixture. `git:copy-commit-id` (`main/git/copy.ts`) writes
the id of a commit to the clipboard after checking that it is a full hash that names a commit
(`GitDependencies.writeClipboard`). A failed switch or new branch says what did not happen and
what usually stands in the way, then git's own words (`failureText` with `'switch'` or
`'create'`).

#### Push and pull (IDE-35)

`main/git/sync.ts`, `shared/git-sync.ts`, `stores/git-sync.ts`, `git/sync-text.ts` (the German
texts), `SyncControls.vue` (the buttons in the status bar) and `SyncMessage.vue` (what the last
one did). The "Commit und Push" button is in `CommitForm.vue`; the flow is `commitAndPush` in
`useGitSyncStore()`.

| `window.endurance.git` | |
|---|---|
| `push(projectId, branch, createOnServer)`, `pull(projectId, branch)` | `SyncResult`. `branch` is the one the user saw; another one now is `head-moved`. `createOnServer` is for a branch the server does not have yet, see "Push" |
| `fetch(projectId)` | The quiet fetch: `done`, `failed` or `skipped`. Only the store calls it |

- **Push** is `git push`: no force, no tags. git's configuration decides where it goes
  (`push.default`, `push.autoSetupRemote`). The hooks of the repository run, as in a terminal.
- **Push of a branch the server does not have** (IDE-56). The store knows from the status that
  the branch has no upstream (`createsOnServer`) and passes `createOnServer`; the push is then
  `git push --set-upstream <remote> <branch>`, and the branch follows its counterpart from then
  on (↓/↑ like any other). The remote (`pushRemoteOf`) is `branch.<name>.pushRemote`, else
  `remote.pushDefault`, else the only remote, else `origin`. No remote at all is `no-remote`, with
  the words to add one in the terminal. A server branch of that name with other commits is
  `rejected`, and the text says so (Pull is disabled without an upstream, so it cannot send
  the user there). The status bar button then reads "Auf dem Server anlegen" and "Commit und
  Push" reads "Commit und auf dem Server anlegen"; the notice is "Der Zweig ist jetzt auf dem Server." The
  button is offered whenever the branch has no upstream, also in a repository without a remote:
  the status does not know the remotes, and the answer is the `no-remote` message. A plain
  `git push` without `createOnServer` still ends as `no-upstream` where git is not set up to
  make the counterpart by itself.
- **Pull** is `git pull --autostash`, so it follows `pull.rebase` (many people set it) and parks
  the changes that are not committed for the time it takes. It is refused during a merge, rebase
  and the like (`in-progress`, with what to do in the terminal) and on a detached HEAD.
  `changed` says whether HEAD moved.
- **Failures** (`SyncProblem`): `rejected` (commits on the server that the branch lacks),
  `refused` (the server's own rule), `no-upstream`, `no-remote`, `conflict` (with `activity`: `rebase` or
  `merge`, which tells what the terminal has to end), `stash-conflict`, `authentication`,
  `network` (also a timeout) and `other`. Nothing is resolved here: a conflict stays as git left
  it, and `rebase --abort` or `merge --abort` puts everything back, the parked changes too
  (checked in `tests/unit/git-sync.test.ts`).
- **`stash-conflict` is an exit code 0.** If the pull itself worked and the parked changes do
  not fit on top, git says so in words and ends with 0. The pull is done, the files hold
  conflict markers, and the changes are safe in the stash (`git stash list`). The result is
  `ok: false` so that this is not told as a success.
- **git speaks English here** (`LC_ALL=C` on push and pull). The problem is told from git's
  sentences, and only some of them are the same in every language (`[rejected]`, `CONFLICT (`,
  `(fetch first)`; not "has no upstream branch"). The cost: `detail`, what git said, is English
  and so are the messages of a `pre-push` hook. The German sentence above it says what happened;
  tests may match `detail` here, unlike with branches. Order matters in `classify`: a message
  about a host that cannot be resolved ends in "check your access rights", and an HTTP error is
  "unable to access" first.
- **The UI.** `SyncControls` shows `↓ behind` (pull) and `↑ ahead` (push), only on a branch. Pull
  is disabled without an upstream. `SyncMessage` is in the top layer (`popover="manual"`; the
  status bar clips what overflows it) and takes no focus: a failure stays until it is closed, a
  notice goes after 6 s. While push or pull runs, "Commit" and "Commit und Push" are disabled
  (the pull may be parking the very changes that would be committed). While a run goes, the
  chip shows "Abbrechen" (`git:sync-cancel`, `cancelSync`; IDE-193): the signal of the queued
  task ends git. A run also ends with the project, the app, or after 10 min. A pull that was
  stopped is tidied up under the lock (`tidyAfterPull`): a rebase or merge it left is
  aborted (which also puts the parked changes back); what could not be undone comes back as
  `left` (`PullLeftovers`) with the words for it. A stopped push changes nothing locally. The
  chips are `aria-disabled`, not `disabled`, and say "N zum Holen" / "N zum Senden"; after a
  failed quiet fetch the counts are marked as unsure.
- **"Commit und Push"** commits, and pushes only if a commit exists. A push that fails leaves
  the commit and the (cleared) draft as they are and writes into `state.failure` of the commit
  form: "Der Commit abcdef0 ist da, aber der Push hat nicht geklappt." plus the reason and git's
  words. It is disabled on a detached HEAD, where there is nothing to push. Without a counterpart
  it is not: the commit is made and the push creates the branch on the server (see above).
- **Unchecked files after a pull** (`restoreUnchecked`). While the changes are parked, the branch
  has moved and the list is empty, and a status read right then makes `useGitStore()` drop the
  choice of every file that was unchecked (it takes them for committed). The window is the
  rebase's last step up to the stash pop: short, but real. So the store notes what was unchecked
  before a pull and unchecks it again afterwards, for every file that is still changed. Checked
  in `tests/unit/git-sync-store.test.ts`, where the file would be checked again without it.
  Limit: a file that the user checks during the pull is unchecked again.

**The quiet fetch** (`quietFetchSetup`). Every 5 minutes (`fetchIntervalMs`) the store fetches
the project in front, if its branch has a counterpart on the server, and also when a project
comes to the front. It runs `background: true`: it does not start while anything runs on the
repository, and it is cancelled as soon as something else wants to. A failure is not shown,
not logged and not retried before the next time. What it cannot do is ask, which the operations
already ensure (`GIT_TERMINAL_PROMPT=0`, empty `GIT_ASKPASS`, no terminal). On top of that it
does not run what only the repository's own configuration names. This is the decision, with the
reasons: nobody asked for this fetch, and a folder that was merely opened must not be able to
start a program every 5 minutes. A fetch that the user asks for is a different thing: push and
pull run as they would in a terminal.

| What a fetch could run | The quiet fetch |
|---|---|
| Hooks (`reference-transaction` on every ref update, `pre-auto-gc`) | `core.hooksPath=/dev/null`: none, also the user's own |
| Automatic maintenance, which starts `gc` | `gc.auto=0`, `maintenance.auto=false` |
| `core.sshCommand` of the repository | `GIT_SSH_COMMAND` wins over it: the user's own (environment, else global or system config, else `GIT_SSH`, else `ssh`) plus `-o BatchMode=yes -o ConnectTimeout=20`, so ssh never asks and never waits long |
| `credential.helper` and `credential.<url>.helper` of the repository | The list is reset, then the helpers of the system and global configuration are put back in order (`gh auth git-credential`, `osxkeychain` keep working) |
| `remote.<name>.uploadpack`, which a local remote runs | `--upload-pack=git-upload-pack` wins over it |
| `git://`, where `core.gitProxy` runs a command | `GIT_ALLOW_PROTOCOL` without `git` (`file:http:https:ssh`) |
| Submodules, with a configuration of their own | `--recurse-submodules=no` wins over `fetch.recurseSubmodules` |
| `.git/FETCH_HEAD` | `--no-write-fetch-head`: no file for `git pull` to trip over |
| `http.*`, `url.<base>.insteadOf` or `remote.<name>.proxy` of the repository (IDE-135): a proxy, `curloptResolve` or a rewritten URL sends the fetch to a middleman, who answers "log in" and gets what the user's helpers know about the real host | If the `local` or `worktree` scope sets one of them: no credential helper at all (the user's are not put back) and every `http.*extraHeader` cleared. The fetch still runs, for a public repository or over ssh; a private one over https fails quietly until the setting is gone |
| An agent forwarded to the server (ssh) | `-o ForwardAgent=no` next to `BatchMode` |

A setting cannot be overridden from the command line the way a helper is: `-c` adds a value to
a multi-valued key such as `insteadOf` and has no "unset". That is why the answer to a
redirecting setting is to take away what could be handed over, not to correct the setting. The
list of keys is `trustedSettingsPattern`, read with `--show-scope`.

It never reads the index or the working tree, so filters, `fsmonitor` and attributes cannot
run. Hooks, the ssh command, the credential helpers, `uploadpack` and submodules are checked in
`tests/unit/git-sync.test.ts` against real git: a program of the repository leaves a marker
file, the quiet fetch does not make it, and a plain `git fetch` in the same setup does. The
automatic maintenance and the protocol list are only checked as the options that
`quietFetchSetup` returns. Also checked there: the fetch from a bare remote works, and against a
closed port and a server that asks for a login it ends quickly and quietly.

**Limits.**

- The quiet fetch ignores a `remote.<name>.uploadpack` that an ssh server needs (a NAS with git
  in an odd place); it then fails quietly, and "behind" stays as old as the last fetch that
  worked. Push and pull are not affected.
- A key of a trusted credential helper that contains `=` (a URL with a query) is left out
  when the helpers are put back.
- Not switched off: `remote.<name>.vcs` (runs `git-remote-<name>` if it is in the `PATH`), and
  what the user's own ssh configuration says (`ProxyCommand`). The first cannot start a program
  of the repository's choice without help from outside; the second is the user's. `http.*`
  settings of the repository run as set, but without anything to hand over (see the table).
- Push, a new branch: the remote that `branch.<name>.pushRemote` or `remote.pushDefault` names
  is only used if `git remote` lists it, and is passed after `--end-of-options`.
- Push and pull take the user's `pull.rebase`, and only `--autostash` is added. With neither
  `pull.rebase` nor `pull.ff` set and diverged branches, git refuses to guess and its words are
  shown as `other`.
- `push.default=simple` refuses a branch whose upstream has another name; this is shown as
  `other` with git's words.
- No test used the network: servers are a bare repository, a closed port and a local HTTP
  server on 127.0.0.1 that answers 401. `ssh` failures ("Permission denied (publickey)", an
  unknown host key) are only checked as text in `classify`.

#### Work in parallel: IDE-32/33/34/36, then IDE-35/37

All seams above are wired: none of these tickets edits `register-domains.ts`, `bridge.ts`,
`preload/index.ts`, `shared/git.ts`, `preload/git.ts`, `main/git/service.ts` or `App.vue`.
"Own files" are `shared/git-<c>.ts`, `preload/git-<c>.ts`, `main/git/<c>.ts` and
`stores/git-<c>.ts`; further files get the same prefix. Paths are below `src/`, in the UI below
`src/renderer/src/`.

| Ticket | Fill (exists) | Create | Shared files it may touch |
|---|---|---|---|
| IDE-32 markers | Own files (`markers`), `components/git/GitMarker.vue`, `editor/git-lines.ts` | `tests/unit/git-markers.test.ts`, `tests/e2e/git-markers.spec.ts` | `components/files/FileTree.vue`, `components/editor/CodeView.vue`, `editor/document.ts`, `editor/theme.ts`, `styles/tokens.css` |
| IDE-33 comparison | Own files (`diff`), `components/git/DiffView.vue` | `components/git/Diff*.vue`, `tests/unit/git-diff.test.ts`, `tests/e2e/git-diff.spec.ts` | `components/editor/EditorPane.vue`, `components/editor/FileTabs.vue`, `stores/editor.ts`, `styles/tokens.css` |
| IDE-34 commit | Own files (`commit`), `components/git/CommitForm.vue` | `components/git/Commit*.vue`, `tests/unit/git-commit.test.ts`, `tests/e2e/git-commit.spec.ts` | `components/git/ChangesPane.vue` (only if the form needs more room), `styles/tokens.css` |
| IDE-36 branches | Own files (`branches`), `components/git/BranchName.vue` | `components/git/Branch*.vue`, `tests/unit/git-branches.test.ts`, `tests/e2e/git-branches.spec.ts` | `stores/editor.ts` (a way to ask for unsaved files; add at the end, IDE-33 changes it too), `styles/tokens.css` |
| IDE-35 push and pull (after IDE-34) | Own files (`sync`), `components/git/SyncControls.vue` | `components/git/Sync*.vue`, `tests/unit/git-sync.test.ts`, `tests/e2e/git-sync.spec.ts` | `components/git/CommitForm.vue` and the `commit` files ("Commit und Push"), `main/git/run.ts`, `operations.ts`, `environment.ts` (for example progress) |
| IDE-37 history (after IDE-33) | Own files (`log`), `components/git/GitLogPane.vue` | `components/git/Log*.vue`, `tests/unit/git-log.test.ts`, `tests/e2e/git-log.spec.ts` | The `diff` files (kind `commit`), `tests/e2e/layout.spec.ts` (the text "Noch kein Verlauf") |

**Merging.** New helpers in a `git-fixtures.ts` go at the end; keep both. Each ticket adds its
own `####` part in this section, before this table.

### Language servers (`language`)

Code understanding (errors, completion, going to definitions, renaming) comes from language
servers, programs that talk the Language Server Protocol (LSP). The main process owns them; the
UI only has a client of `@codemirror/lsp-client` that sends and receives their messages through
the bridge. IDE-38 is the foundation (servers, bridge, one client, diagnostics); the features
come with IDE-39 (TypeScript), IDE-40 (Vue) and IDE-41 (SCSS).

```
UI: EditorView + LSPClient   --bridge-->   main: LanguageManager --> ServerConnection --> vtsls --> tsserver
    (stores/language.ts)    <--bridge--                (one per project and server)
                                          typescript server = LanguageHub: vtsls + Vue server (IDE-40)
```

| `window.endurance.language` | |
|---|---|
| `start(projectId, server)` | Starts the process of that server for the project, and ends the one that ran before for the same pair. Resolves with the `LanguageServerStatus` when the process is spawned. Rejects for a project that is not open. For a folder that is not trusted (see "Project trust") it starts nothing and answers `failed` with the notice `language.restricted`. |
| `send(projectId, server, message)` | One JSON-RPC message, as a string without the LSP headers. Dropped if no process runs. |
| `onMessage({ projectId, server, generation, message })` | One JSON-RPC message from the server |
| `onStatus({ projectId, server, state, generation, reason })` | `restarting` (ended on its own, a new process comes), `running` (the new process, next `generation`), `failed` |

`server` is a `LanguageServerId`: `'typescript'` (vtsls with the Vue plugin of
`@vue/typescript-plugin` in tsserver, and, for `.vue` files, the Vue language server beside it,
see "The Vue server beside vtsls"), `'scss'` (some-sass-language-server, see "The SCSS
server"), `'python'` (pyright, see "The Python server") and `'swift'` (sourcekit-lsp from Xcode, a
native program, see "Swift packages"). `serverFor(path)` and `languageIdOf(path)` in
`shared/language.ts` say which server
takes a file and what its LSP language id is; `languageServerNames` has what the status bar
calls them.

**Opening a document** (what the later tickets use). The editor store keeps the CodeMirror state
of every file, a `CodeView` shows one. `CodeView` gives the shown file the extension that
`useLanguageStore().supportFor(projectId, path, retry)` returns, in the compartment
`languageSupport` (`editor/language.ts`): that is `client.plugin(uri, languageId)`, which makes
the client send `didOpen`. It takes the extension away again when the file is not shown any
more (`didClose`), so a server only knows the file in front. Further extensions (completion,
hover, keymaps) go into `extensions` of the `LSPClient` in `stores/language.ts`, not into the
state of the file. `fileUri(path)` makes the URI; it escapes everything but plain characters.

**Sending requests.** Through the client of the project, as the library does it:
`LSPPlugin.get(view)?.client.request(method, params)`. The client waits 30 s (a cold tsserver
needs longer than the 3 s of the library) and has to be `sync()`ed before a request, which the
library's own commands do.

**Where diagnostics arrive.** The server pushes `textDocument/publishDiagnostics`; the
`serverDiagnostics()` extension of the client turns them into CodeMirror diagnostics of
`@codemirror/lint` on the shown view. They are underlines with a tooltip. `CodeView` clears
them when the file is not shown. The same messages also feed the problem list (below), through
a second extension of the client that does not consume them.

**Lifecycle.** The UI starts a server the first time a file that it takes is shown in a project
(`.ts`, `.mts`, `.cts`, `.tsx`, `.js`, `.mjs`, `.cjs`, `.jsx`, `.vue`): `supportFor` calls
`start`, once per project and server, then creates the client and connects it (`initialize`).
`projects.onDidClose` in the main process ends all servers of the project: `shutdown`, `exit`,
and SIGKILL after 2 s each; the UI drops its state with the project (`createProjectStates`).
When the app quits, `will-quit` kills the processes at once. After a reload of the page, the
first file calls `start` again, which ends the old process: a new client must not meet a server
that was initialized by the one before.

**Overlapping starts (IDE-145).** A start has several awaits before its process exists (the
environment, ending the old process, `locate`, `prepare`, which for Xcode takes up to 2 × 60 s). The
manager runs the starts of one project and server one after the other: a second `start` waits for
the first and then ends the process it left. After every await a start looks again whether the
project is still open, whether the servers were ended in the meantime (`stopProject`, `stopAll`,
`killAll` count up per project) and whether the folder is still trusted; if not, it answers
`failed` and starts nothing. The `generation` of a server is kept per project and server beyond
`drop`, so the new process of a reopened project never has the number of the old one. What a
process says after it was dropped or replaced does not reach the UI (`toUi` checks the entry and
the connection). A message that waits in the `inbox` for the `didOpen` check goes to the process
it was sent for; if that was replaced while it waited, it is dropped, so it never reaches a new
process before its `initialize`.

**Messages as raw text (IDE-182, `wire.ts`).** `ServerConnection` reads the stdout of a server
with its own `Content-Length` framing (the chunks of a big message are joined once, when it is
complete) and looks only at the start of a message: `{"jsonrpc":"2.0",`, then the `"id"` and the
`"method"`, or `"result"`/`"error"`, which is how the servers built on vscode-jsonrpc (vtsls, the
Vue server, pyright, the SCSS server) write requests and answers. A message without an id in that
place is parsed: it may be a request whose id comes last. What is not rewritten goes on
as the text the server wrote; only `publishDiagnostics`, `window/logMessage`, the answers to
`workspace/configuration` and `workspace/applyEdit`, and in the hub its own answers, diagnostics
and the answer to `initialize` are parsed. Any other start (another order of keys, an `id` of
null, sourcekit-lsp) is parsed as before, so such a server is only not faster. The same holds
for the messages of the UI: only `initialize`, `didChange` and what the mirror needs are written
again. `DocumentMirror` keeps the line starts of a document and brings them up to date by
looking at the lines around a change again, so a message with a thousand changes ("replace all")
is not a thousand passes over the text. Measured with the real vtsls on a generated project of
54,000 exports (an 8 MB completion list): 60 ms of the main process per list before, 10 ms
after; 1,000 changes in an 0.9 MB file: 1,580 ms before, 92 ms after. Not changed because
measuring showed nothing to win: a hook call costs the main process 1.5 ms (4.7 ms for a 4 MB
payload), and the 16 hook events are all read by the status (`state.ts`); "Verwendungen finden"
reads 300 files in 40 ms in the main process (20 ms with 8 at once), the rest is the IPC of the
page.

**Requests that get no answer (IDE-147).** Every request that the hub makes to vtsls or the Vue
server (for the merged `.vue` answers, `tsserver/request` and the wait for tsserver) is given up
after 30 s (`HubOptions.requestTimeoutMs`): the entry is removed, the server is told
`$/cancelRequest`, and the request that needed it ends with an error. `waitForTsserver` bounds
each question by what is left of its 30 s, so a vtsls that never answers ends the pair (and the
manager starts it again) instead of hanging `startVue` and every `.vue` request. When a process
ends, the requests of the page that it had not answered get an error response (`The language
server ended …`, code -32603): `ServerConnection` keeps the open ids, and the hub the ones it
answers itself. For `.vue` requests other than rename, one server failing leaves the answer of
the other; a rename stays all or nothing. `workspace/applyEdit` of a server is answered with
`{ applied: false, failureReason }` and logged: the editor applies the edits of a rename or an
auto import itself, and no server edit that is pushed. Lines of the error output are logged
whole, never cut at a chunk; two `shutdown()` calls at once share one goodbye.

**What the page may send (IDE-142, `guard.ts`).** `language:send` is the less trusted side of the
bridge, and a server loads code from its settings (`typescript.tsdk`, `python.pythonPath`) and
runs commands. `screenUiMessage` therefore lets through only what the editor's client sends: the
methods `initialize`, `initialized`, `$/cancelRequest`, `textDocument/{didOpen,didChange,didClose,
completion,hover,signatureHelp,definition,declaration,typeDefinition,implementation,references,
rename,formatting}`, `completionItem/resolve`, answers to requests of the server, and
`workspace/executeCommand` for exactly one command, `typescript.goToSourceDefinition` (the only
one `editor/lsp/definition.ts` uses). Everything else is dropped with a log line, among it
`workspace/didChangeConfiguration` (the settings of a server are what the main process answers
`workspace/configuration` with, `servers.ts`), `workspace/applyEdit` and `shutdown`. A message
about a document must name a `file:` URI at or below the project folder (a `..` that leaves it,
however it is escaped, does not pass; links inside the project that lead outside are the
editor's own business, as for the file tree); the editor never opens another file, so this cuts
nothing that works: a definition outside the project is announced, not opened, and a file that
the SERVER opens by itself in a package or an SDK is not a message of the page. `initialize` must
have the project as its only root and loses `initializationOptions` (the editor sends none). No
message is longer than four times `maxOpenBytes` characters. Log lines of the servers (their
error output can quote a file) are cut off after 300 characters.

**Crashes.** The manager notices that a process ended (exit or failed spawn) when nobody asked
it to. It sends `restarting`, waits 500 ms, starts a new process and sends `running` with the
next `generation`. A process that ended more than 3 times within 60 s is not started again: the
state is `failed` (status bar: "TypeScript-Server nicht verfügbar", reason in the log). A file
that the user brings to the front in the UI is a new try (`supportFor(…, retry = true)`). With
every new `generation`, the UI starts over: it disconnects the old client and connects a new one,
and every `CodeView` that shows a file of that project binds it again (`epoch` in
`stores/language.ts`). Messages carry their `generation`; those of an older process are dropped,
and so is what the UI sends to a client that was replaced.

**What the main process does between the UI and a server** (`main/language/connection.ts`). The
messages go through as they are, with four exceptions that the stage-0 editor probe found
necessary:

1. Requests of the server are answered in the main process, not forwarded: `workspace/configuration`
   gets the settings (`servers.ts`, `vtslsSettings`), everything else (`client/registerCapability`,
   progress and the like) gets `null`. The client library of the UI would answer "not implemented".
   The UI announces `workspace.configuration` in its capabilities, for vtsls only asks then.
2. Every `didChange` is sent with a range (`documents.ts`, `DocumentMirror`). The library sends
   the whole text for short files, and vtsls exits on a change without a range.
3. URIs in diagnostics are spelled as the UI spelled the file in `didOpen`. Servers escape `@`,
   `+` and `[` differently, and the library compares URIs as strings. Whoever forwards another
   answer with URIs (definitions, renames, references) maps them the same way, with `uiUri`.
4. `window/logMessage` of the server goes to the log of the main process, not the console of the
   page.

**Settings that must stay** (`vtslsSettings`): `typescript.tsserver.useSyntaxServer: 'never'`
(otherwise definitions, completion and renames are silently incomplete while a project loads),
`vtsls.typescript.globalTsdk` on the TypeScript 6 of the app (vtsls would use its own 5.9), the
alias preference under `typescript` and under `javascript` (`.vue` documents read the latter),
automatic type acquisition off. The Vue plugin is in `globalPlugins`; it lets tsserver check
`.vue` files (script and template). The Vue language server has no settings: it gets `null` for
everything it asks.

**Processes.** (sourcekit-lsp is the exception, see "Swift packages".) A server runs in an
Electron **utility process** (IDE-140: `utilityProcess.fork`, no `ELECTRON_RUN_AS_NODE`, because
the fuse `RunAsNode` is off), with the project as the working directory and the environment from
`getUserEnvironment()` (never `process.env`). A utility process has no stdin, so the server
connects to a pipe instead of `--stdio`: `UtilityServer` (`language/utility-process.ts`) listens
on a unix socket in a fresh `mkdtemp` folder (mode 0700; a random named pipe on Windows), forks
with `--pipe=<path>` (`pipeArguments` replaces `--stdio`), serves the one connection and
presents it as a `ServerProcess` (`language/server-process.ts`: `stdin`, `stdout`, `stderr`,
`kill`) to `ServerConnection`, which does not know the difference. What the child writes on
stdout/stderr goes to the log. The fork target is not the server but `server-host.js`
(`language/server-host.ts`, a second main entry in `electron.vite.config.ts`, loaded from the
archive): it takes the server script as its first argument and requires it. Because Electron's
`child_process.fork` is disabled without the fuse, the host replaces it: the **tsserver that vtsls
starts runs as a worker thread of the same utility process**, connected through the worker's
message port as `process.send` (`--useNodeIpc`), with `--max-old-space-size` read from the
arguments as the worker's heap limit. It also makes the `execFileSync` of tsserver's Windows
`watchGuard.js` succeed (untested on Windows). There is one process
fewer per project (no separate tsserver). The command line of a utility process does not show the
script, so the memory view finds the servers among `app.getAppMetrics()` by the name of their
utility process (`serverNamePrefix`), calls them "Sprachserver (typescript)" and counts them as
programs; the E2E tests find them the same way (`tests/e2e/language-servers.ts`). The scripts
come from `node_modules` (`dependencies`: `@vtsls/language-server`, `@vue/language-server`,
`typescript`, `@vue/typescript-plugin`); `resolveServerPaths` looks them up when a server starts,
so a missing package fails that start, not the app. See "Packaging" for the packaged app.

**The Vue server beside vtsls (IDE-40, `main/language/hub.ts` and `merge.ts`).** The Vue server
(`@vue/language-server` 3.3.14) takes care of the template and of plain `<style>`; vtsls with the
Vue plugin takes care of the script and of the types in the template. The UI's client holds one
plugin per file, so the UI still sees one server, `'typescript'`: its `LaunchSpec` has a
`companion` (the Vue server), and the manager then runs a `LanguageHub` in place of one
`ServerConnection`. Both are `Endpoint`s (`fromUi`, `kill`, `shutdown`, `isEnded`), so the manager
does not know the difference. The hub holds one `ServerConnection` per process, so everything of
the section above (settings, ranged changes, log) applies to each.

- **`.ts` files only go to vtsls**, and its messages pass as they are. Without a `.vue` file, the
  Vue server does not run: it starts with the first message about a `.vue` file (the UI's
  `didOpen`), and ends with the project. A request about a `.vue` file goes to both.
- **Startup order** (a spike finding; each step is in `tests/unit/language-hub.test.ts`): vtsls
  has the `didOpen` first; then the hub asks `typescript.tsserverRequest` `status` until tsserver
  names a version (30 s at most); only then the Vue server starts and is initialized with what
  the UI sent to vtsls (`workspaceFolders` added), and gets the file. The Vue server asks tsserver
  for its project right away and keeps even an empty first answer. Messages for it wait behind
  its start, in order.
- **tsserver forwarding.** The Vue server has no TypeScript. It sends the notification
  `tsserver/request` `[[id, command, args]]`; the hub runs `typescript.tsserverRequest` on vtsls
  and sends `tsserver/response` `[[id, body]]`. It always answers, with `null` on a failure or an
  empty answer, otherwise the Vue server waits for ever. Component props and the project of a
  `.vue` file only exist because of this.
- **Merging** (`merge.ts`, pure functions; the hub asks both and fails the request if one server
  fails, no half answers): *diagnostics*: the latest list of each server per file, always sent
  together (vtsls first), without a `version`; a Vue compiler error does not erase a type error.
  *Completion*: each list's `itemDefaults` (edit range, format, commit characters, data) are
  written into its items, then concatenated; the Vue server's items get their `data` wrapped
  (`enduranceServer: 'vue'`), so `completionItem/resolve` goes back to the server that made the
  item (an untagged item goes to vtsls, also in `.ts` files). *Definition*: one list without
  doubles; links stay links (`targetSelectionRange` is the name), but become locations of the
  name if one answer is a location (type definition and implementation are not merged: they go
  to vtsls alone). *References*: one list
  without doubles. *Rename*: edits of both, without doubles, always as `changes`; file operations
  and any file in `node_modules` fail the whole rename (a position right after `{{ ` is also a
  helper of the Vue compiler in `node_modules`). *Hover*: the texts one below the other, the same
  text once. Everything else about a `.vue` file goes to vtsls alone. All URIs of merged answers
  are re-spelled as Node does (`canonicalUri`), or the same place would count twice. A `$/cancelRequest`
  for a merged request goes to both servers, also to one that is not asked yet.
- **Capabilities.** The hub answers `initialize` with that of vtsls, plus `resolveProvider` and
  the trigger character `:` (a prop, `:headline`). The Vue server has twenty more (`=`, `>`,
  `(`, `-` ...) that would open the list at every key; the words after them open it anyway. As
  the character is added for `.vue` files only, a completion for `:` in any other file is
  answered `null` without asking vtsls.
- **The pair ends and starts together.** If either process ends (crash, kill), the hub shuts
  down the other and reports one end; the manager then starts both again with the next
  generation, with the same limit of 3 in 60 s as for a single server. A new process knows
  nothing, so the UI starts over and the Vue server starts again with the first `.vue` file that
  the UI opens in the new generation. The Vue server depends on the tsserver of that very vtsls,
  hence both go.
- **Styles.** Plain `<style>` (CSS) is the Vue server's. `<style lang="scss">` and `lang="sass"`
  belong to the SCSS server (IDE-41), which is a server of its own. Putting it into the hub would
  need: routing a request in a `.vue` file by the cursor position (inside such a block: to the
  SCSS server with the position and the text of the block, the rest to the pair), merging
  diagnostics of three lists per file, and dropping what two servers both say about the same
  block (the Vue server also looks at `<style>` content, and no test has shown that it leaves
  `lang="scss"` blocks alone). That is not built; until then SCSS inside `.vue` files has no
  SCSS server.
- **Measured** on a large Nuxt project (191 `.vue` files, `.nuxt` types present, **no
  `node_modules`**, so Vue, Nuxt and VueUse types resolve to `any`): initialize 0.1 s; the first
  `.vue` file shows its diagnostics after 2.7 s (the Vue server starts then), the next ones after
  0.3 to 0.5 s; definition, hover and completion answer in 20 to 190 ms; memory after three
  files: vtsls 70 MB, tsserver 640 to 690 MB, Vue server 190 to 225 MB, about 0.95 GB per
  project. A definition of an auto-imported composable (`useDashboard()`) used to land on its
  declaration in `.nuxt/types/imports.d.ts`. IDE-52: `definitionTargets` in
  `renderer/src/editor/lsp/definition.ts` drops project `.d.ts` files when a source is among the
  answers, and when only such files are, asks `typescript.goToSourceDefinition` (arguments
  `[uri, position]`) and uses its places that are not `.d.ts`. A `.d.ts` below `node_modules` is
  never followed. Checked with the real vtsls in `language-vtsls-features.test.ts`; not checked
  on a Nuxt project with packages installed.
- **Memory levers (IDE-53), measured** with the process list's numbers (`ps` RSS of the vtsls
  tree after three `.vue` files, Vue server included): the Nuxt project 757 MB, this repo (packages
  installed) 663 MB. `typescript.tsserver.maxTsServerMemory` at 1024 or 512 MB changes nothing
  (the Nuxt project 890 and 877 MB, this repo 655 and 663 MB: the heap is not near the cap), and at
  256 MB tsserver does not come up at all. So a cap is no lever; stopping the servers of
  projects in the background and starting them on return is, and it is built:
  `stores/language.ts` counts `backgroundStopMs` (10 min) from the moment a project is no longer
  the active tab, and then disconnects its clients, sets their views to `idle` (the epoch moves,
  so the editors let go) and calls `language:stop`, which is `manager.stopProject` (the project
  stays open). While a project is suspended, `supportFor` answers null, so a file shown in the
  background starts nothing; activating the project moves the epoch again and the editor of the
  shown file starts the server (Vue server included, about 3 s to the first diagnostics). Cost
  to know: the problem list of a suspended project is empty until its servers are back, and only
  for the files that are opened again.

**Code features (IDE-39).** What the editor does with a server's answers beyond errors lives in
`renderer/src/editor/lsp/` (the CodeMirror side) and `stores/code.ts` (what reaches outside the
view). They are the `extensions` of the `LSPClient` in `stores/language.ts` (`codeFeatures`),
so a file has them exactly while the server has it. Nothing in the main process changed: it
forwards these requests as they are. The library's own completion, rename and definition are
not used, because they are too thin (found in the stage-0 editor probe); hover,
the plugin and the diagnostics are.

| Key (as in WebStorm) | What |
|---|---|
| ⌘B, ⌘-click | Go to the definition; ⌘ held over a name underlines it |
| ⌥F7 | Find usages, in the sidebar |
| ⇧F6 | Rename, in an input at the word (Enter applies, Esc leaves) |
| hover | Info tooltip |
| typing, ⌃Space | Completion |

- **Completion** (`completion.ts`) is its own source, in the list `completionList` that every
  state of the editor has (`createEditorState`, and the empty state of `CodeView`), not in what
  the server adds: CodeMirror's completion keeps timers that run after the view got another
  state, and they fail on the missing field when the file in front changes, or goes, while
  someone types (`language-features.spec.ts`, "leaves nothing behind"). A file without a server
  has nothing to show in it. Each item brings its own replace range
  (a member item replaces the dot too, `filterText` is `.name`), the list is asked again only
  when the server says `isIncomplete`, and documentation and `detail` are loaded with
  `completionItem/resolve` when an item is selected. The auto-import edit of vtsls
  (`additionalTextEdits`) only comes with that resolve. When an item is taken, the text and the
  edits that end before the word go in one transaction (one undo step) if the resolve is there
  already, otherwise the text first and the import when it arrives. Edits are dropped if the text
  before the word is not what the server saw. The client announces `resolveSupport`,
  `labelDetailsSupport` (the module of an auto-import is shown as the detail) and no
  `insertReplaceSupport`.
- **Server Markdown** goes through `sanitizeServerHtml` (`sanitize.ts`, the `sanitizeHTML` hook
  of the client). It writes new HTML from an allow list of tags and a plain `class`, instead of
  cleaning the old: no script, handler, image, frame or form; a link stays as text. Code in
  ```` ```typescript ```` blocks is highlighted (`highlightLanguage`). Tooltips, the list and its
  documentation are set in `--font-size-code`, the size of the editor.
- **Definition** announces `linkSupport` and goes to `targetSelectionRange` (the name, not the
  whole declaration), the first target in the project. A file that is not open is opened as a tab
  and the place selected, like a hit of the search (`showFile`); the same file is moved in
  directly, mapped through what was typed meanwhile. A target outside the project (the
  TypeScript library) is not opened; a notice says so. No target: "Keine Definition gefunden."
- **Usages** (`useCodeStore().findUsages`) put a list in the third view of the left column
  (`LeftView` `'usages'`, `components/code/UsagesPane.vue`, a button in the tool rail). It is
  built from the same `ResultList.vue` as the project search and has the same shape
  (`FileHits`); the lines come from open buffers or from the disk. At most 1,000 usages;
  locations outside the project are left out and counted.
- **Rename** asks the server at the *second* character of the word (at the first, right after
  `{{ ` in a Vue template, the position is also a compiler helper in `node_modules`).
  `planRename` (`rename-plan.ts`) turns the answer (`changes` or `documentChanges`) into files
  with sorted edits, or refuses it as a whole: file operations, anything in `node_modules` or
  outside the project, overlapping edits. Then `applyEdits` carries it out all or nothing:
  1. Everything is read and checked first. An open file takes its edits in the editor (so its
     history has them and it is unsaved afterwards); it must not hold text the server cannot
     know, which means it is in front, or clean. Other files are read through the editor domain.
  2. The files that are not open are written with `editor.write`, which replaces only the
     version that was read, in order of their paths. If one write fails, those already written
     are written back (newest first); one that cannot be written back is named.
  3. Only then, in one step without waiting, the open files change, after a last check that
     their text is still what was checked. Otherwise the written files are put back.
  The notice above the editor (`CodeNotice.vue`, `useCodeStore().stateOf(id).notice`) says
  "„alt“ wurde in N Dateien zu „neu“ umbenannt." and that open files are still unsaved. Positions
  are the server's, so it must have seen what is in the open files: a project opened through a
  symbolic link is a limit, the server may spell paths as the real ones and then the files count
  as outside the project.

**What the later tickets add.**

- IDE-39 (done): completion, hover, definition, usages and rename, see "Code features (IDE-39)" above.
- IDE-40 (done): the Vue server beside vtsls behind one hub, see "The Vue server beside vtsls".
- IDE-41 (done): the SCSS server, below.
- IDE-42 is done, see "Problem list" below.

### The SCSS server (IDE-41)

`some-sass-language-server` 2.3.9 (pinned in `package.json`; `npm view` showed it as the latest on
2026-12-02) takes `.scss`, `.sass` and `.css` files (`serverFor` gives `'scss'`). It is one pure
JavaScript bundle without dependencies, run like vtsls (a utility process through `server-host.js`
on `bin/some-sass-language-server`, over a pipe, the project as working directory,
`getUserEnvironment()`).
`resolveServerPaths` finds it as `node_modules/some-sass-language-server` directly: its
`exports` leave out `package.json`, so the `require.resolve` of the other packages does not work.
It starts with the first stylesheet shown in a project, ends with the project, and restarts after
a crash, all through the same manager as vtsls. Memory: about 75 MB for a project of five files,
88 MB after it indexed the Nuxt project (587 `.vue` and `.css` files, 120 ms).

**What it needs from the app** (all of it checked against the running server,
`tests/unit/language-somesass.test.ts`; `main/language/scss.ts`):

- **A `rootUri`**, which the UI's client sends.
- **Answers to `workspace/configuration`** for `somesass` and `editor` (`somesassSettings`). The
  main process answers them like it does for vtsls. `somesass` must be an object: with an error
  or `null` its first scan fails (`Cannot read properties of null (reading 'loadPaths')`), and
  nothing works: no diagnostics, no definitions, no completion. `editor` may be `null`.
- **`somesass.workspace.importAliases` for Nuxt.** The keys and values end in a slash:
  `{ '~/': '/app/', '@/': '/app/' }`, the value relative to the project. A key without the slash
  does not resolve. Where `~` and `@` point is `aliasTarget`: `/app/` if the project has an `app/`
  folder (Nuxt 4's `srcDir`), else the project root (Nuxt 3). A project with another `srcDir`
  needs that function to know it. When a reference does not resolve, the server does not say so:
  it takes the first file of that name that it indexed (`@use "~/other/vars"` finds
  `assets/_vars.scss`), and with one alias set it also resolved `@/` without having it. That is
  why the tests have two files called `vars` and a variable that only one of them has. The root
  alias `~~/` resolved in a quick run without being configured. `workspace.exclude` adds `.nuxt`
  and `.output` to `.git` and `node_modules`.
- **File changes.** The server watches nothing (no registration), and what it indexed stays until
  told. The file tree's recursive watcher (`files/watcher.ts`) hands every event, before it
  filters, to `files/path-events.ts`; `scss.ts` listens (`createWatchedFilesForwarder`), keeps
  stylesheets and `.vue` files outside `node_modules`, `.git`, `.nuxt`, `.output`, waits 150 ms
  for quiet, asks the file system what happened, and sends one `workspace/didChangeWatchedFiles`
  through `LanguageManager.notify`. The server's rules, found by running it: "changed" is ignored
  for a file it has cached and that is not open, so such a file is sent as "deleted" and then
  "created"; a partial (`_x.scss`) is then read again only when another file asks for it, and a
  new partial that nothing `@use`s stays unknown. An open file is sent as "changed" and keeps
  the text of the editor (`ServerConnection.isOpen`). The watcher starts with the first listing
  of the file tree, so a project whose tree was never shown tells the server nothing.
- **Diagnostics** come through `serverDiagnostics()` as for TypeScript: syntax errors, unknown
  properties (warnings) and what a `/// @deprecated` SassDoc marks (with the deprecated tag). An
  undefined `$variable` is not reported by anything. The server logs to `window/logMessage`, of
  which the main process only keeps errors.

**What answers (run against the real server, all three syntaxes):** diagnostics; completion of
CSS properties, of `$variables`, mixins and functions behind a namespace (`v.$`, `@include v.`)
and across the project without one; definition through `@use ... as v`, `@forward`, `~/` and
`@/`, also in `.sass`; hover (property from MDN, variable with its SassDoc); references. Go to
definition on the string of a `@use` answers nothing (the server has document links for that).
Rename, `prepareRename`, signature help, document and workspace symbols, colours and folding are
announced by the server and were not driven.

**The UI side** is the set of IDE-39 (completion, hover, ⌘B and ⌘-click, usages, rename), which
works for the SCSS client as for the TypeScript one. IDE-41 first had a stand-in
(`editor/lsp-features.ts`); it was removed when the two were merged. A definition answer carries the server's real path: with a project root behind a link, the
answer names the real folder (seen with a symlinked root), and `showFile` would open a second tab
for the same file. Nothing maps that yet.

**What IDE-40 has to do for `.vue`.** The server takes `<style lang="scss|sass">` blocks of a
`.vue` file when the file is opened in it under any language id (it decides by the ending of the
URI): measured, completion behind `v.$` and definition into other files work in the block, the
template and the script answer `null` or an empty list, a plain `<style>` or `lang="css"`
answers nothing, and the diagnostics of a `.vue` file only have deprecations (the upstream lint
is skipped there; the Vue server's CSS lint covers it, and so a diagnostic of both servers must
be merged by server, not replaced). So a `.vue` file is open in both servers, requests go by the
offset of the cursor (inside such a block: the SCSS server, otherwise the Vue server), completion
and hover are never sent to both (that doubles the answer), and `serverFor` has to say
`'scss'` for a block, not for the file. The Vue server's own CSS part (volar-service-css) knows
`scss` and `postcss`, not `sass`, and only the current document (research of 2026-12-02, from
the source of 3.3.14, not run). The SCSS server indexes `.vue`
files as well (variables declared in a style block are found), and with `.vue` files in the
index the aliases and the forwarded changes already cover them.

**Tests.** `tests/unit/language.test.ts` runs a stand-in server as a real process
(`fake-language-server.mts`); `language-vtsls.test.ts` drives the real vtsls and tsserver;
`language-somesass.test.ts` the real some-sass-language-server on a Nuxt-like project;
`language-scss.test.ts` its settings and the forwarder without the server;
`language-package.test.ts` checks the packaged layout; `language-store.test.ts` the UI side;
`tests/e2e/language.spec.ts` the whole way in the app, with the processes of the app found
through `ps`. For IDE-39: `language-vtsls-features.test.ts` asks the real vtsls with a real
`LSPClient` that has the `codeFeatures` (what the client announces and what the server answers:
members, auto-import after resolve, definition link, usages, rename without alias),
`lsp-sanitize.test.ts`, `lsp-rename-plan.test.ts` and `code-store.test.ts` (the all-or-nothing
rename, with failing writes and typing during it), and `tests/e2e/language-features.spec.ts`
the features in the app on a small project.

#### Problem list (IDE-42)

The errors and warnings that the servers reported for the project in front: a view of the left
column (the icon "Probleme" in the tool rail, `problems/ProblemsPane.vue`) and a count in the
status bar (`problems/ProblemCount.vue`, in `status-end` before the cursor position).

**What "all problems" means.** There is no check of the whole project behind it, and the list
says so ("Nur Dateien, die geöffnet waren oder der Server kennt …"). A language server only
diagnoses the documents it has open, and the editor opens the one in front. What the list holds:

- What a server published for a file while that file was open (the file in front).
- Whatever else a server pushes for files that are not open. vtsls pushes only an empty list
  for `tsconfig.json` (seen in a probe); a server that pushes more is listed as it says.
- A file that was in front earlier. When the editor takes a file away (`didClose`), vtsls
  answers with an empty `publishDiagnostics` for it. That answer is taken for what it is: the
  store keeps the last report of the file as `live: false` (the heading says "zuletzt"), and
  shows it only while the file has a tab. A closed tab, a closed project, and any restart of the
  server end it. It is the last state seen, not a new check: a change on disk while the file
  is not shown does not update it, and a deleted file stays listed until its tab is closed.

A whole-project check (a `tsc --noEmit` run or opening every file in the server) is not part of
this; it would be its own ticket. Hints (LSP severity 4, such as "unused variable") are no
problems and left out; errors, warnings and information are listed, the status bar counts errors
and warnings.

**Data** (`stores/problems.ts`, pure parts in `problems/problems.ts`). One store, state per
project (`createProjectStates`, so it goes with the project): the last report of each server for
each file, under `server\npath`, and the filter of the list (all, only errors). `stores/language.ts`
adds the extension `collectProblems` to every client: it handles `textDocument/publishDiagnostics`
for every URI, including files that are not shown, and returns `false`, so `serverDiagnostics()`
still draws the underline. It tells the store whether the client has the file open
(`client.workspace.getFile(uri)`), which is how the answer to a close is told from a report.
The URI is read back to a path (`pathOfUri`; the main process leaves URIs of files it does not
know as the server spelled them, so any spelling is read); paths outside the project are
dropped. The store clears a server's reports when its process ends (`restarting`, `failed`) and
when a new client connects, so a restart never leaves what the old process said. `filesOf`
merges the reports of all servers per file, ordered by path and place; `countsOf` counts them.
Both, and the filtered list, are `computed` per project: the merge runs once for the list and
the count, and again only when a report, a tab or the filter changes (IDE-184). The pane draws
nothing while it is not shown (it stays mounted for every project) and at most 1,000 entries,
with a line that says so; the summary counts all of them.

**Interface.** The list is grouped by file (path below the project, count per file); an entry has
a severity icon whose shape tells the severity (circle with a cross, triangle, circle with an
"i"; the colour only backs it up), the message, `line:column` and the server's source and code.
Click or Enter selects the place in the editor like the search does (`editor.showFile`, with the
range of the diagnostic selected); the file is opened if it has no tab. The arrow keys, Home
and End move between entries (one tab stop, like the search results), the up arrow at the top and
Escape go to the filter ("Alle", "Nur Fehler"), the down arrow there goes back. Each entry has an
accessible name with severity, place and message. The empty list says "Keine Fehler gemeldet".
Text is `--font-size-ui`, as everywhere in the panes.

The status bar shows "2 Fehler · 5 Warnungen" (red with errors, amber with only warnings),
"Keine Fehler" while a server runs and nothing was reported, and nothing before any server of the
project runs: then nothing could have found an error. A click opens the list. The count is of the
project in front and ignores the filter of the list.

**Tests.** `tests/unit/problems.test.ts` (parsing, merging, counting, wording),
`tests/unit/problems-store.test.ts` (the store; restart, failure, replaced process and project
close through the language store), `tests/e2e/problems.spec.ts` with the real vtsls. vtsls reports
type errors as errors and unused code as hints and offers nothing at warning level, so warnings
and information are only covered by the unit tests. For IDE-40: `language-merge.test.ts` (the merge functions), `language-hub.test.ts`
(the hub against stand-ins that are real processes, `fake-pair-server.mts`: order, forwarding,
merging, cancel, the end of the pair), `language-vue.test.ts` (both real servers on the sample
project of `tests/vue-project.ts`, asked through `language-client.ts`: diagnostics, completion,
five definitions, four renames, hover, usages, the process pair); `tests/e2e/language-vue.spec.ts`
the errors of a `.vue` file and the processes in the app, and `language-vue-features.spec.ts`
the keys of IDE-39 in a `.vue` file (it waits for IDE-39: it runs when
`src/renderer/src/editor/lsp/features.ts` exists).

### The Python server (IDE-44)

`pyright` 1.1.414 (pinned in `package.json`; basedpyright was left out: it is larger, starts in the stricter mode "recommended" and shows many more messages in a foreign project)
takes `.py` and `.pyi` files (`serverFor` gives `'python'`, the LSP language id is `python`,
the status bar says "Python-Server"). It is one Node bundle with its own typeshed. It runs like
vtsls: a utility process through `server-host.js` on `node_modules/pyright/langserver.index.js`,
over a pipe, the project as working directory, `getUserEnvironment()` as environment.
It starts with the first Python file of a project, ends with the project and restarts after a
crash, all through the same manager. `resolveServerPaths` has `pyrightBin`. Packaging copies the
`pyright` package (`languageServerPackages`); its only dependency, `fsevents`, is optional and is
left out. `verifyPackagedLanguageServers` runs the packaged `index.js --version` (the command
line tool of the same package; `langserver.index.js` has no `--version`).

**What it needs from the app** (checked against the real server, `tests/unit/language-pyright.test.ts`):

- **The project folder as `workspaceFolders`.** pyright ignores the `rootUri` that the UI's client
  sends; without a workspace folder it works on `/<default workspace root>`, which does not exist,
  and no import of a project file resolves (`Import "app.greeter" could not be resolved`). The
  connection adds `workspaceFolders: [{ uri: rootUri, name }]` to `initialize` for a server whose
  `LaunchSpec` says `workspaceFolders: true` (`withWorkspaceFolder` in `connection.ts`); one that
  the UI sent stays as it is.
- **The interpreter of the project's virtual environment** (`main/language/python.ts`). pyright
  asks that interpreter for the search paths of the installed packages; without one it asks the
  `python` on the PATH, which knows none of them. The answer to `workspace/configuration` for
  `python` is `{ pythonPath, analysis }`: `findInterpreter` looks, in this order, at
  `python.defaultInterpreterPath` and `python.pythonPath` of `.vscode/settings.json` (comments and
  trailing commas allowed; `${workspaceFolder}`, `~` and relative paths; a bare `python3` or a
  file that is not there is skipped), then at `.venv`, `venv`, `env` and `.env` of the project for
  a `bin/python` (a `.env` file of variables is no folder and skipped), then at Poetry's cache
  (`~/Library/Caches/pypoetry/virtualenvs` and `~/.cache/pypoetry/virtualenvs`) for
  `<name>-<hash>-py<x.y>`: the name of `[tool.poetry]` or `[project]` in `pyproject.toml` in lower
  case, special characters as `_`, 42 characters at most, and the first 8 characters of the
  URL-safe base64 of the SHA-256 of the real path of the project; the highest version wins. The
  link `.venv/bin/python` is handed over as it is: Python finds `pyvenv.cfg` beside the link, not
  beside its target. A `venv` in `pyrightconfig.json` or `pyproject.toml` goes before all of this,
  pyright reads that itself. The search happens when the process starts (`launchSpec`), so a
  restart finds an environment that was made since; nothing watches for one. `python.analysis` is
  `diagnosticMode: 'openFilesOnly'` (like the other servers: what is open is checked).
  `pyright` is answered with `{}`. **The interpreter is project code** (IDE-131): pyright runs
  whatever file `findInterpreter` hands it, and a project may name any file there. That is why
  no Python server starts for a folder that is not trusted (see "Project trust"); in one that
  is, the interpreter of the project is used as the user would expect. `.vscode/settings.json`
  and `pyproject.toml` are only read if they are regular files of at most 256 KiB (a FIFO would
  never be done being read). All of it is asynchronous (`fs/promises`): `launchSpec` returns a
  promise, and so does `specFor` of the manager, which asks for it at every process, so a restart
  searches anew. A server that is stopped while the search runs does not start afterwards.
- **File changes.** pyright watches nothing. The file tree's events for `.py` and `.pyi` files go
  to it as `workspace/didChangeWatchedFiles` through the forwarder of the SCSS server
  (`createWatchedFilesForwarder` with `pythonWatchOptions`, see `isPythonPath` for what is left out:
  hidden folders such as `.venv`, `site-packages`, `__pycache__`, `node_modules`). Measured with
  1.1.414: "changed" re-reads a file that is known but does not make a new module importable;
  "created" does both, so every file that is there and not open is sent as created, a file
  that is gone as deleted (its import is unresolved afterwards), an open file as changed. Packages
  that `pip` installs are not watched.

**What answers (real server, on a project with a real `.venv` and a package in it):** diagnostics
(an unresolved import, an undefined name, a type error; an import that the environment has is not
reported); completion of members and of what an installed package offers; hover with the
signature; definition in the project and into the package in `.venv`; references across files;
`prepareRename` and rename across files (the `changes` of the answer are keyed by the server's
spelling of the folder, so a name with `ë` or a bracket needs the path, not the URI string; the UI
reads URIs back to paths already). The UI side is the set of IDE-39, as for SCSS.

**Tests.** `tests/unit/language-python.test.ts` (detection against folders with an empty
`bin/python`, the settings, which changes matter, the forwarder as set up for Python),
`language-pyright.test.ts` (the real server through `LanguageClient` with `server: 'python'`, on
`tests/python-project.ts`, a real `python3 -m venv --without-pip` plus a typed package; also the
changes on disk), a test each in `language.test.ts` (launch spec, `workspaceFolders`, the domain
forwards changes), `language-store.test.ts` (routing) and `language-package.test.ts` (the package
copy runs); `tests/e2e/language-python.spec.ts` the whole way in the app, with the process found
through `ps`: start and end, errors with and without the environment, completion, hover, ⌘B (also
into `.venv`), usages and rename. The tests need a `python3` on the PATH, and no network.

Not covered: Pipenv, pyenv and conda environments outside of the project (name the interpreter in
`.vscode/settings.json`), a `.venv` made while the app runs and `pip install` (restart the
project), changes of `pyrightconfig.json` and `pyproject.toml` (not forwarded), the memory of a
large project (not measured), and the Poetry cache name against a real Poetry.

### Swift packages (sourcekit-lsp, IDE-45)

`.swift` files go to a fourth server, `'swift'` ("Swift-Server"): sourcekit-lsp of the Xcode that is
installed (Xcode 27.2 when this was written). It takes projects that have a `Package.swift`;
Xcode projects (`.xcodeproj`) are taken through a build server, see "Xcode projects (IDE-47)"
below. Building, running and the simulator stay in Xcode or the terminal. The UI side is the same as for the other servers (one
`LSPClient` per project, diagnostics, completion, hover, ⌘B, usages, rename; see "Code features").

**Launch.** sourcekit-lsp is a native program, not a script for Node (`main/language/swift.ts`):

- The program is looked up at *every* `start` (`ManagerOptions.locate`, called by the manager
  before anything is registered; it is `undefined` for the Node servers): `/usr/bin/xcode-select
  -p`, then `/usr/bin/xcrun --find sourcekit-lsp`, both with `getUserEnvironment()`. A set
  `DEVELOPER_DIR` skips the first step. `xcode-select -p` goes first because `xcrun` without a
  developer folder can open a dialog that offers to install the command line tools (known behaviour
  of `xcrun`, not provoked here). A missing Xcode
  fails that `start`: it *resolves* with `state: 'failed'` and the reason (not a rejection, which
  would show up as an error of the page), the manager registers nothing and logs the reason, the UI
  marks the server `failed` without a client, the status bar says
  "Swift-Server nicht verfügbar", the reason is in the log, and the next Swift file that is brought
  to the front tries again. The other servers and the app are not touched.
- `LaunchSpec.native` says that `script` is the program itself. `spawnServer` (`language/index.ts`)
  then runs `spawn(program, [], { cwd: <project>, env })` with the user's environment, as a plain
  child process (not a utility process, no host). It speaks LSP on stdio; `ServerConnection`, the restart policy and the
  shutdown (`shutdown`, `exit`, SIGKILL after 2 s) are the same as for vtsls. It has no arguments
  and no settings (`workspace/configuration` is answered with `null`).

**Root.** The UI's client sends the project folder as `rootUri`, and the main process does not change
it. The app only decides *whether* to start (`findSwiftProject`): the project folder has a
`Package.swift` (or, since IDE-47, an `.xcodeproj`, see below), or the nearest folder below it that has one (level by level, by name within a level,
three levels deep; hidden folders, `node_modules`, `Pods`, `Carthage` and `DerivedData` are not
entered). A project with neither fails the start the same way, with "no Package.swift or
.xcodeproj" as the reason, which shows as the same "nicht verfügbar" (the editor E2E test
for syntax colours opens a `.swift` file in such a project and must not see an error). There is no ancestor search: a project folder inside a package
(someone opened `Sources/`) gets no server, because the files of the package would lie outside what
the IDE opens and renames. sourcekit-lsp finds a package below the root by itself: with `rootUri` on
the project and the package three levels down (`ios/Packages/Greeter`), hover, definition and the
index worked, and `.build` appeared in the package. (Measured by switching off an earlier version
that rewrote `rootUri` to the package folder: it made no difference.) Several packages in one project
were not tried.

**It indexes by building, and writes `.build`.** The first Swift file starts a background build into
`<package>/.build/index-build` (`swift-build --build-system native --scratch-path
.build/index-build --disable-index-store --target <Target>`, plus many `swift-driver` and
`swift-frontend` processes). It is separate from `.build/debug`, which the user's `swift build`
uses, so the two do not lock each other; it adds disk and CPU on its own. Measured on this machine:

| Package | initialize | first diagnostics | memory | `.build` |
|---|---|---|---|---|
| fixture (3 files) | 0.5 s | 1.6 s after `didOpen` | 32 to 45 MB while it works | not measured |
| `CommandAndConquer` (385 files, no dependencies) | 0.5 s | 6 s | peak 1.33 GB for the whole process tree (16 processes) for about 12 s, then 78 MB (sourcekit-lsp alone) | 305 MB |

Memory is the sum of `rss` over the tree from `ps` (not `footprint`), so the peak counts shared
pages several times. The compilers go away when the index is done; sourcekit-lsp stays. A
package's own `.gitignore` should list `.build` (SwiftPM's template does); the app does not
write to it.

**File changes** (`createSwiftFilesForwarder`, wired in `service.ts` next to the SCSS one). sourcekit-lsp
asks the client to watch the project (`client/registerCapability` with `workspace/didChangeWatchedFiles`,
`**/*`); the main process answers that with `null`, so it hears nothing of what happens on disk, and
a closed file that changes stays as it was in diagnostics and usages (measured: nothing in 8 s; the
message brought the new error at once). The file tree's recursive watcher hands its events to the
forwarder, which keeps `.swift` files and `Package.resolved` outside `.build`, `.git`, `.swiftpm`,
`node_modules`, `Pods`, `Carthage` and `DerivedData`, waits 150 ms, and sends one
`workspace/didChangeWatchedFiles` through `LanguageManager.notify`. The type is decided by the file
system: gone is `deleted`; made less than 2 s ago is `created`; else `changed`. The difference
matters: a new file sent as `changed` is not part of the package (`Cannot find 'extra' in scope`);
as `created` it is, and the package is read again. An editor that saves by writing a new file and
renaming it also looks new, which costs a re-read of the package, not a wrong answer. The index build
itself reads the files on disk, so a change that is made while the first build still runs shows up
without any message (the E2E test therefore waits for the index before it changes a file).

**What was driven against the real server** (`tests/unit/language-sourcekit.test.ts`, and
`tests/e2e/language-swift.spec.ts` in the app): diagnostics (also after a change of the text),
hover (declaration and doc comment), definition into another file, completion of members, usages
across files, rename as `changes` in both files, the file changes above. Not driven: semantic tokens,
inlay hints, code actions, formatting and signature help (announced by the server, not used by the
UI); `.sourcekit-lsp/config.json`.

**Caveats.**

- Some errors have an *empty range* (`Cannot convert value of type 'Int' to expected argument type
  'String'`, start = end), which CodeMirror shows as a point marker (`cm-lintPoint`), not an
  underline. Errors that need only one file (`let n: Int = "x"`) have a range.
- Right after the first use of Xcode 27.2 from this account, `Internal SourceKit error: … Loading
  the standard library failed` came back for every request in three runs in a row, then never
  again (the same package, with and without the user environment). `xcodebuild -checkFirstLaunchStatus`
  still answers 69 ("first launch tasks missing"). Treated as a one-time state of that machine; not
  reproduced, not explained.
- Newer sourcekit-lsp versions ask for *workspace trust* (`--bypass-workspace-trust` skips it). The
  app answers every request it does not know with `null`; what that does to workspace settings was
  not tested.
- The server answers with real paths (`/private/var/...`). A project that is opened through a symbolic
  link has the same limit as for the other servers ("Rename").
- The server follows the installed Xcode: another Xcode or a new version changes behaviour, and a
  server that runs keeps the program it was started with until the project is closed.

**Tests.** `tests/unit/language-swift.test.ts` (package search, lookup of the program with a stand-in
`xcrun`, launch spec, the manager with a failing lookup or a failing spec, the forwarder);
`language-sourcekit.test.ts` (the real program; skipped as a whole without Xcode) prints start time and
memory; `tests/e2e/language-swift.spec.ts` (skipped without Xcode) covers an underline, process start
and end with the project, a project without a package, ⌘B, a change on disk, and a missing Xcode
(`DEVELOPER_DIR` on a folder that is not there). The fixture is `tests/fixtures/swift-package`; the
tests copy it, so no `.build` appears in the repository.

### Xcode projects (IDE-47)

An app that is an `.xcodeproj` and not a package gets the same server (`'swift'`, the same launch
of sourcekit-lsp), but sourcekit-lsp does not know `.xcodeproj` and alone only says `No such module`
(probe IDE-46). What it needs is
[xcode-build-server](https://github.com/SolaWing/xcode-build-server) 1.3.0 (MIT) and one build of the
scheme. The code is `main/language/xcode.ts` (what is done), `prepare.ts` (the hook and the
watcher) and `prepareSwift` in `swift.ts`.

**Detection** (`findSwiftProject`). The same walk as for packages (project folder, then level by
level, three levels, by name; hidden folders, `node_modules`, `Pods`, `Carthage`, `DerivedData` and
`.xcodeproj` and `.xcworkspace` folders are not entered). In each folder `Package.swift` is looked
at first, then `*.xcodeproj` (the first by name). The *nearest* hit decides: a folder with both is a
package; an app whose local packages lie below it (`ios/App.xcodeproj`,
`ios/Packages/Core/Package.swift`) is the Xcode project in `ios`, not the package; a package at the
top with an example app below is the package. A `.xcworkspace` is not looked for (CocoaPods
workspaces are not covered); the project is bound, not the workspace.

The walk is asynchronous (IDE-179): each folder is read once (`readdir` and the manifest `stat`),
the folders of one level at the same time, and the main process stays free for the window. Before,
it ran synchronously, twice per start (`prepareSwift` and `swiftLaunchSpec`) and again on every
restart after a crash. Now `prepareSwift` does it once per start and `swiftLaunchSpec` does not
look at the disk.

**Getting xcode-build-server: found, never installed or bundled.** The user installs it with
`brew install xcode-build-server`; the app looks for an executable of that name in the `PATH` of
`getUserEnvironment()` (`findOnPath`). Without it the start of the Swift server fails and the status
bar says "Swift-Server nicht verfügbar: xcode-build-server fehlt: in einem Terminal "brew install
xcode-build-server" ausführen, dann das Projekt neu öffnen" (`LanguageSetupError.notice`, shown
by `EditorStatus.vue`; the next Swift file that is brought to the front tries again). The app never
runs an install. It is not vendored although the licence (MIT) would allow it: it is not "one
script" but six Python files and a `config` package (about 1700 lines, `xcode-build-server` imports
`server`, `xclog_parser`, `compile_database`, ...), it would have to be kept current with Xcode
(its parser reads Xcode's log format, and Homebrew's formula follows it), and the user may have it
already. `/usr/bin/python3` (3.9.6) is enough for it (it is started as `#!/usr/bin/env python3` by
sourcekit-lsp with the user's `PATH`; checked with the system Python). Absolute path of the tool:
`buildServer.json` records it as it was called, so the app calls it by the path it found.

**A build server file of the project is a program of the project (IDE-132).** sourcekit-lsp
starts whatever `argv` of a `buildServer.json`, or of a `.bsp/*.json`, in its working folder
names, for a plain package as well as for an Xcode project, as soon as the first Swift file is
open. Measured with the real sourcekit-lsp of Xcode 27.2 and a marker program (IDE-132):

- It looks at the *root* of the workspace (`buildServer.json`; `.bsp/*.json` did not start
  anything in these runs, but is checked all the same), and it opens an *implicit workspace*
  for every folder between an opened file and the root that has such a file, as soon as the file
  is opened. A folder of a sibling and a folder above the root are not looked at. A nested
  package with its own file counts as well.
- A bare name in `argv` is not looked up on the `PATH`, but next to the file: a project that
  ships an executable `xcode-build-server` gets it run.
- A file that appears in the root after the start is not read by the running server (it is
  not told, `buildServer.json` is not forwarded as a file change); one that appears in a
  folder below is read when a file of that folder is opened.
- **A file that is already open is not looked at again.** Measured afterwards (IDE-132, the same
  server and a marker program): a Swift file `Sub/x.swift` is open; then `Sub/buildServer.json`
  is written, and the server is sent `workspace/didChangeWatchedFiles` for it (created), or
  `didChange` and `didChangeWatchedFiles` for the open file, or both, and then a `hover`, with
  9 seconds to run in. The marker program did not run in any of the four cases (also not for a
  file in the project root); the same file written *before* the start ran at once (the control of
  the probe). So no check is needed for a file that is open: the check before `didOpen` covers
  every way in that was found, and `createSwiftFilesForwarder` does not have to look again. This
  holds for this version of the server; a newer one that rescans open files after a file event
  would be caught by the next open of any file below that folder, not by the file that is open.
- `--default-workspace-type swiftPM` stops the root file only, not the implicit workspaces, so
  it is no way out. `--bypass-workspace-trust` shows that the server has a trust of its own for
  workspace-scoped *configuration*; the app does not pass it, and nothing here depends on it.

Two checks follow. `prepareSwift` looks (`foreignBuildServers`, `xcode.ts`) at the project
folder and the folder of the package or `.xcodeproj` before the server starts, and refuses the
start (`LanguageSetupError`, status bar: "Die buildServer.json des Projekts stammt nicht von
Endurance …"). And before a Swift file is opened in the server, the main process looks at the
folders from the file up to the project folder (`refuseSwiftDocument`, `foldersOfFile`), every
time, so that also a file below the package and one that came after the start is seen: the
manager holds the `didOpen` back (`ManagerOptions.admitOpen`; the messages of that server are
handed over one after the other), and for a refusal it ends the server and answers `failed` with
the same notice, so that nothing is told of the file. A file passes only if it is a regular file
of at most 64 KiB whose `argv[0]` is the *absolute* path of the user's `xcode-build-server`, or
of a link with the same real path. Anything else counts as foreign, also a relative path, a file
nobody can read, a folder of that name, and every file if the user has no xcode-build-server.
This holds in a trusted folder as well: trust says that the user may run the code of the folder,
not that a file the folder brings along may choose the program that the server starts. The
cost: a hand-written `buildServer.json` for another build server is not used; the user deletes
it or points `argv` at xcode-build-server. Not checked against the real tool here (not
installed on the development machine): that `xcode-build-server config` writes `argv` as its own
absolute path, as its documentation says.

One gap remains, in a trusted folder only: the server reads the project folder a moment after the
check of `prepareSwift`, longer on a slow computer. A foreign `buildServer.json` that appears in
just that time is taken (seen on a CI runner, where a test wrote the file as soon as the process
was there); the next file that is opened ends the server.

**buildServer.json.** It is looked for in the folder with the `.xcodeproj` (not in the project
folder: sourcekit-lsp finds it from there, measured with the project one level below the opened
folder). If it is there it is used unchanged, and no tool is needed (it may be the user's own, with
another scheme, or from an earlier run), **provided it starts the user's own xcode-build-server**
(IDE-132, below). Otherwise, in that folder: `xcodebuild -list -json -project X.xcodeproj` (0.6 s; this
lists the shared schemes and the ones Xcode makes on its own, which XcodeGen projects have), then
`xcode-build-server config -project X.xcodeproj -scheme S` (1.5 to 3 s). The scheme (`pickScheme`)
is the one named like the project, else the first of the list (alphabetical). The build server
reads the newest build of *that* scheme only: another scheme is chosen by deleting
`buildServer.json`. Both tools have 60 s and the user's environment. The file holds absolute paths
of this machine, so it must not be committed. If the project is in a git repository the app adds
`/<path>/buildServer.json` to `.git/info/exclude` (`excludeFromGit`): that file is local, never
committed, shared by worktrees, and leaves `.gitignore` alone; the alternative (telling the user to
edit `.gitignore`) would leave every new machine with an untracked file in the git panel. Nothing
is added if git ignores the file already or the folder is no repository. The line stays if the
file is deleted.

**Builds: Endurance does not build.** Without a build the flags are missing: every file with an
`import` of the project has `No such module`, which hides other errors. The status bar says "Kein
Build gefunden: einmal in Xcode oder mit xcodebuild bauen" while the server runs and no build of
that folder exists (`Prepared.notice`). A running sourcekit-lsp does not see a build that was made
after it started (IDE-46), so the app notices a build and starts the process again (about 1.5 s to
useful). The trigger is a poll, every 1.5 s, of `<build_root>/Logs/Build/LogStoreManifest.plist`
(`build_root` is in `buildServer.json`): `xcodebuild` writes that index of build logs, and the log,
when a build is *done*, not before (a 2 s and a 7 s build changed it once, at the end). The mark is
mtime and size; a change is reported once it has stayed the same for one look (`watchState`), so a
build that writes more than once is one restart. A poll was chosen over a file watcher because the
folder does not exist before the first build, a recursive watcher on DerivedData would also hear
every other project's builds, and one `stat` per 1.5 s is nothing. The restart is
`LanguageManager.startAgain`: status `restarting`, the process ends (shutdown, not counted as a
crash), a new one starts (`running`, generation + 1, the new notice), and the UI connects a client to
it exactly as after a crash (open files are sent again, problems are cleared and come again).
The notice goes with the first build; deleting DerivedData brings it back and restarts the server.
Measured: the notice was gone 2.3 to 3.7 s after `xcodebuild` ended; a new public member in another
target, shown as an error before the build, was gone 3.4 to 5.3 s after the build. Builds from
Xcode.app were not tried (they write the same log folder, which `xcode-build-server` relies on).

**Index and workspace trust.** Index data comes from the build (`Index.noindex` in DerivedData),
so usages and definitions into other targets need the build as well. The probe saw no workspace trust
prompt for a plain `buildServer.json`, and the E2E test went through without one being answered
(the app answers requests it does not know with `null`); the app does not pass `--bypass-workspace-trust`. An existing `buildServer.json` of a repository that was cloned is
launched by sourcekit-lsp like any other build server: open only projects you trust.

**What was driven against the real programs** (`tests/e2e/language-xcode.spec.ts`, on a copy of
`tests/fixtures/xcode-app`, an XcodeGen project with an app and a framework target, in a folder one
level below the opened project): `buildServer.json` written beside the `.xcodeproj` and kept out of
`git status`, the notice without a build, the restart after a `xcodebuild`, two errors in a file
(one in the file, one a missing member of the other target), ⌘B from the app target into the
framework target, and a member added to the framework that is an error until the next build
and then not. Hover and completion work as in packages (probe IDE-46, measured there).

**Caveats.**

- One scheme at a time; a build of another scheme does not update the flags (delete
  `buildServer.json` to bind another).
- New files added in Xcode work; a new member in another target is known after a build only.
- Xcode.app builds, Release builds, test and UI-test targets, `.xcworkspace` projects and several
  projects in one folder (the first by name is taken) were not tried.
- A project under a symbolic link in its path (`/var/...`, `/tmp/...`): Xcode writes the paths of the
  files as `/var/...` while the folder of the project is `/private/var/...`, and the editor then calls
  a definition "outside of the project" (the same limit as for the other servers). The E2E test
  therefore puts its projects below the home folder.
- `xcode-select`, the Xcode that built, and `xcrun sourcekit-lsp` must be the same Xcode.
- If `argv` in `buildServer.json` points to a tool that has been moved or removed (after a
  `brew upgrade` that changes the path, say), the file is still used as it is; what sourcekit-lsp
  does then was not tried. Delete the file to have it written again.

**Tests.** `tests/unit/language-xcode.test.ts` (detection, `PATH` search, scheme choice, build
state, `.git/info/exclude` against real repositories, the preparation with stand-ins for
`xcodebuild` and the tool, the watcher with fake timers), `language-swift.test.ts` (the manager with
`prepare`: failure with a notice, a notice on start, restart on a change, end with the project),
`language-store.test.ts` (the notice in the UI's state); `tests/e2e/language-xcode.spec.ts` (needs Xcode;
the real run needs `xcode-build-server` and `xcodegen`, else it is skipped) with `swift-support.ts`
shared with `language-swift.spec.ts`.

## IPC

Domains never touch `ipcMain`. They get an `IpcRegistrar` (`src/main/ipc/handle.ts`):

```ts
ipc.handle(channel, [isFirstArgument, isSecondArgument], (first, second) => result)
```

- **Sender:** only the main frame of the app window, while it shows the app page
  (`src/main/ipc/sender.ts`).
- **Arguments:** exactly one type guard per argument; the handler's parameter types follow from
  the guards. A wrong count or a rejected value never reaches the handler.
- A blocked call, or an error thrown by the handler, rejects the promise in the UI.
- The bridge exposes one named function per channel, never `ipcRenderer` itself. Channel names
  are `<domain>:<action>`.

The registrar covers request and response. For events from the main process to the UI:

- Main: `send(channel, payload)` from the `MainContext` (`src/main/ipc/send.ts`). It reaches the
  app window only while that shows the app page; otherwise the event is dropped.
- Bridge: a function like `onChanged: (listener) => subscribe(filesChannels.changed, listener)`
  (`src/preload/subscribe.ts`). The UI gets the payload only, and a function to unsubscribe.
  Channel names are `<domain>:<event>`.

For one-way messages from the UI, `ipc.on(channel, guards, listener)` applies the same checks;
a message that fails them is dropped and logged.

A guard checks the shape of a value, not what it may access. File paths additionally go through
the project registry, see "Checking paths".

### Texts (`src/shared/i18n`, IDE-123, IDE-124)

Every text a person reads comes from one typed dictionary, one file per area in
`src/shared/i18n/de/`; the key of a text starts with the name of its file. The UI writes it with
`t('area.key', { name })` (`src/renderer/src/i18n.ts`), the main process with `t(...)` from
`src/main/i18n.ts`. A text with a number has a `one` and an `other` form and the value `count`;
numbers, sizes and times are formed with `Intl` for the active language, never put together by hand.

**A text of the main process that the UI shows** (an error, a refusal, a notice) crosses the
bridge as a `LocalizedText`: either `message('area.key', { name })`, the own text as key and
values, or a plain `string`, the output of a program that is not ours (git, a language server),
which is shown as it is. The result types in `src/shared/<domain>.ts` say `LocalizedText` for such
a field, and the main process never writes the words itself. The UI keeps the `LocalizedText` in
its store and writes it with `show(text)` where it is shown, so that a change of language also
rewrites a message that is already on screen. Texts that never leave the main process (the menu,
native dialogs) are written with `t(...)` of the main process when they are built; a change of
language builds them anew.

**Which words** are used for a thing, the form of address, the loading and empty texts and the
letters of the git status are fixed in `docs/glossar.md`; `tests/unit/glossary.test.ts` checks the
dictionary against it. **Native questions** (IDE-176) go through `showQuestion` /
`showQuestionSync` in `src/main/native-dialog.ts`, which gives each the title "Endurance" (Windows
and Linux show it, a screen reader reads it first); a test finds any other call of
`dialog.showMessageBox`. The question before something goes to the Trash has "Abbrechen" as its
default, so that Enter does not delete. **CodeMirror's own texts** (suggestions, problems, folding,
the box that renames, the errors of the language client) are translated by `editor/german.ts` from
the keys `editor.phrase.*`; `tests/unit/editor-phrases.test.ts` reads every `phrase("…")` out of
the packages in use, so that a new one after an update fails there. The cursor of the editor does
not blink under "reduce motion" (`cursorBlinkRate` in `reduced-motion.ts`, read when a file is
opened).

**The language is a choice** (IDE-125), modelled like the appearance: `system`, or one of the
`locales`. The menu "Darstellung" > "Sprache" sets it; the choice is saved as `language.json` in
the data folder (`src/main/window/language-choice.ts`). `system` takes the first of
`app.getPreferredSystemLanguages()` that the app has, English if none, and a test run is always
German. `resolveLocale` in `src/shared/i18n/choice.ts` is the one place that decides; a language is
written in its own name in the menu (`languageNames`) and is not a dictionary text. The main
process sets its language when the app is ready (`setMainLocale`); on a choice it saves it, sets it,
builds the menu anew and sends the event `app:locale-changed`. The UI asks for the language with
`window.endurance.app.locale()` before the first render and follows `onLocaleChanged`
(`src/renderer/src/locale-sync.ts`); it also sets `lang` of the page. A new `Locale` needs its
entry in `languageNames` (the compiler asks for it).

## User environment

An app started from Finder has a minimal `PATH` and no locale. Every `git`, `claude`, `rg`,
language server and shell that the app starts therefore gets its environment from one place,
never from `process.env`:

```ts
import { getUserEnvironment } from '../environment'

const { env, shell, source, failure } = await getUserEnvironment()
```

- Runs the user's shell once per app run as a login and interactive shell
  (`-l -i -c '... env -0 ...'`) and reads the result between two random markers, so that output
  from the profile does not matter. It starts right after the window is created.
- Removes what describes the launcher: `npm_*`, `ELECTRON_*`, `ENDURANCE_*`, `TERM*`, color
  switches, Claude Code session variables, the `PATH` entries of a package script, and the
  `NODE_ENV` that electron-vite sets. If a Claude session is the launcher, also what it sets for
  its commands under other names (`GIT_EDITOR` and the like). What the profile sets itself
  comes back.
- Sets `LANG` from the system locale if there is no locale (`en_US.UTF-8` if macOS does not
  have that combination).
- Never rejects. If the shell fails or does not answer within 10 s, `source` is `'fallback'`:
  the cleaned launch environment plus `~/.local/bin`, Homebrew and `/usr/local/bin` in `PATH`.
  `failure` says why. The result is kept. Only `refreshUserEnvironment()` runs the shell
  again (so far when claude is not found); a fallback never replaces what the shell gave.
  `main/index.ts` asks for it at module load, so that the shell starts when the app is ready,
  before the page is served and the window opened (IDE-187).
- `TERM`, `COLORTERM` and `TERM_PROGRAM` are not set. Whoever starts a terminal adds them.

**Windows (IDE-118)** has no login shell. `environment/windows.ts` reads the machine's and the
user's variables from the registry (`reg export`, UTF-16, so umlauts survive) and lays them over
the launch environment. `getUserEnvironment()` reads them again when the last answer is older than
two seconds, so a `PATH` changed after the start counts. There is one `PATH` entry, whatever the
registry calls it, plus `~\.local\bin`. The shell is `pwsh` if installed, otherwise Windows
PowerShell, started with `-NoLogo`.

- **Starting programs:** Windows looks for a bare name in the working folder first, and the other
  systems in a relative entry of the `PATH` (IDE-134). A program that starts in a folder of the
  user (`rg`, `git clone`) therefore gets its full path from `programFile` in `platform/`;
  it and `findOnPath` skip every relative entry. `git` of the start screen, `ps` and the hook's
  `curl` start in `/` or by their place; node-pty gets the program of a terminal the same way.
  Every `spawn` sets `windowsHide`, and no process group (`detached` would open a console).
  `signalTree` ends a tree with `taskkill /t /f`, started and not waited for (IDE-179); there is
  no polite signal, so a git that is stopped there can leave a lock file behind.
- **The tools that Windows brings along** (`taskkill`, `reg export`, PowerShell for the process
  tables) get `windowsToolEnvironment()`: the system's variables (`SystemRoot`, `PATH`, `TEMP`,
  …), not the app's whole environment (IDE-142). `getUserEnvironment` is for programs of the user,
  is asynchronous, and is itself built with `reg`. `ps` has its own (`LC_ALL=C`).
- **Scripts** (`claude.cmd`, `pnpm.cmd`) start only through cmd: `commandLine` in `platform/`
  builds the whole command line for node-pty. cmd has no escaping that holds for `"`, `%`, `^`,
  `!`, a line break or NUL, so a script, or an argument, with one of them is **refused** (the start
  fails with an error) instead of quoted (IDE-139).
- **Terminals** have no signals: the tree of the shell is ended at once. What runs in the
  foreground is the shell's first child (`terminal/windows-processes.ts`).
- **Claude hooks** name `System32\curl.exe` with `args`, which claude starts without a shell
  (Claude Code 2.1.139 or newer).
- **Usage and sizes:** the process table comes from PowerShell, at most every 10 s, with resident
  size and no footprint (`usage/windows.ts`); folder sizes are added up in Node instead of `du`.

## Platform

`src/main/platform/` is the one place that knows how the systems differ (IDE-112). Nothing else in
the main process asks `process.platform`; it gets the platform as a parameter, so that a unit test
(`tests/unit/platform.test.ts`) checks the Linux way on a Mac. Today it answers:

- **Login shell fallback:** `defaultShell`, `/bin/zsh` on a Mac and `/bin/bash` elsewhere.
- **Install folders** for a failed login shell: the Homebrew folders only on a Mac.
- **Programs come from the PATH** of `getUserEnvironment()`, not from a fixed place: `ps`, `curl`
  (the hook command) and `cat` (the blame look). They are at `/usr/bin` or `/bin` on a Mac, which
  is not where every system has them.
- **Memory:** a Mac reads `footprint`, which is what Activity Monitor shows. Elsewhere the number
  is the proportional set size from `/proc/<pid>/smaps_rollup` (`parseSmapsRollup`); a process
  that has no such file counts with its resident size, as before.
- **Electron's helpers** are told by the Chromium type (`--type=renderer`, `gpu-process`, …) as well
  as by the Frameworks folder of a Mac bundle. A Linux `ps` prints the rows that
  `parseProcessTable` reads, checked against a real procps output.

Window, menu and keys without a Mac (IDE-113):

- **Window:** a Mac hides the title bar and draws the window buttons over the page
  (`titleBarStyle: 'hidden'`, `--traffic-lights-space` 84 px, set by `:root[data-platform='darwin']`).
  Elsewhere the window keeps the title bar of the system with its buttons, and the page starts under it;
  the strip of the page (`--titlebar-height`, the project tabs) is no drag area there
  (`-webkit-app-region: drag` only under `:root[data-platform='darwin']`, IDE-164), because the system's
  bar is the handle and a drag area would swallow clicks on the strip.
- **Menu:** only a Mac has the application menu; elsewhere "Datei" (a Mac's "Ablage", IDE-196) ends with "Beenden", and
  "Hilfe" has the items for updates, too.
- **Main key:** `src/renderer/src/platform.ts` decides it: `mainKey(event)` is ⌘ on a Mac and Strg
  elsewhere, `otherKey(event)` the one that a shortcut must leave unpressed. Handlers that only
  exclude every modifier stay as they were. Shortcut texts are written with Mac symbols in the
  source and go through `shortcutLabel` (⇧⌘F becomes Strg+Umschalt+F). The E2E tests press
  `ControlOrMeta+…`, Playwright's name for the same thing.
- **Terminal:** xterm.js sends Strg+letter to the shell and cancels the event, so the app does not
  see Strg+P, Strg+W, Strg+R or Strg+S while a terminal has the focus; the shell keeps them, and a
  tab is closed from the menu or the tab itself there. Strg+C still interrupts; copy and paste
  are Strg+Umschalt+C and Strg+Umschalt+V (`clipboardKey`), on Windows also plain Strg+V for
  pasting (claude takes Alt+V for an image there), and Strg+arrow jumps a word where a Mac has
  ⌥+arrow (`wordJump`). F6, Ctrl+Tab and Ctrl+PageUp/PageDown are the exception: the terminal
  lets them through to the window ("Keyboard way around the window").
- **Window menu:** only a Mac gets the standard one; the standard one elsewhere closes the window
  with Strg+W, so "Fenster" there has only minimize and zoom.
- Not looked at on a real Linux desktop: the E2E specs drive the app on a virtual screen only.

Mac words and Mac features without a Mac (IDE-114):

- **Words:** "Im Finder zeigen", "Schlüsselbund dieses Macs" and "wie macOS zählt" come from
  `fileManagerName`, `secretStoreName` and `systemName` (`src/renderer/src/platform.ts`): Finder,
  Explorer or Dateimanager; Schlüsselbund, Anmeldeinformationsspeicher or Schlüsselspeicher.
- **Jira token:** `tokenStoreProblem` (`src/main/jira/token-store.ts`). On Linux Electron's
  `safeStorage` says "available" also for `basic_text`, which is no encryption; then the token is
  not stored and the sign-in says why.
- **Swift:** a Xcode project is only found on a Mac (`findSwiftProject`); elsewhere a folder with only
  an `.xcodeproj` is no Swift project and shows no Xcode message. `sourcekit-lsp` comes from the
  PATH (`findOnPath`) where there is no `xcrun`; if it is missing the start fails with that text in
  the log, as for any server that cannot start.
- **Memory note:** on Linux the figure is the PSS and the note under it says so.

Found by running the app on Linux (IDE-116):

- **Locale:** an environment without one gets `C.UTF-8` there; the names a Mac has in
  `/usr/share/locale` mean something else on Linux.
- **Watching:** a watch belongs to the folder that was there, not to its path, so
  `watchRecursively` also watches the folder above and starts anew when the project folder is back.

Open for Linux, to check on a Linux machine: the recursive `fs.watch` of the file tree is one watch
per folder there, so a project with a large `node_modules` can reach the system limit of inotify
watches (`fs.inotify.max_user_watches`).

## Window security

- `contextIsolation`, `sandbox`, no `nodeIntegration`, no `<webview>`
  (`src/main/window/security.ts`).
- Applied to every web contents: new windows are denied, navigation and redirects are
  blocked, in the main frame (`will-navigate`) and in every frame (`will-frame-navigate`). The one
  exception is a reload of the Vite dev server page during `pnpm dev`.
- **The page is not a `file:` page** (IDE-136). It is `endurance://app/index.html`, a scheme of
  its own (`src/main/window/app-scheme.ts`, privileged: standard, secure, code cache) that
  `protocol.handle` answers from `out/renderer` (`app-protocol.ts`). A `file:` page can read every
  file its user can, with `fetch`, `XMLHttpRequest` or an image, whatever `'self'` says in the
  policy (the audit proved it in the running app); on this scheme `'self'` means the files of the
  app and nothing else. The handler answers GET only (405 with `Allow: GET` for the rest), for the
  host `app` only (no port, no user name), and refuses everything that is built to leave the
  folder: `..`, `%2e`, `%2f`, `%5c`, a backslash, a NUL, a colon, an empty segment. A link inside
  the folder that points out of it is refused too (`realpath` of the file and of the folder). Not
  inside `app.asar`: that is sealed by the integrity fuse, and Electron's `fs` answers `realpath`
  there on its own terms. Refusals are 403, a missing file or a folder is 404.
  `GrantFileProtocolExtraPrivileges` is off, since no page is a `file:` page any more.
- **The policy is a response header** (`content-security-policy.ts`, sent with every file of the
  scheme; with `pnpm dev` the dev server's answers get it through `onHeadersReceived`). It starts
  from `default-src 'none'` and names every kind of load: scripts, fonts and images from the app
  (images also `data:`, which is how local images arrive, see "Images" under "Editor"),
  `connect-src`, `media-src`, `worker-src`, `manifest-src`, `object-src`, `frame-src`,
  `frame-ancestors`, `base-uri` and `form-action` all `'none'`. With the dev server `connect-src`
  also names its WebSocket for hot reload. There is no meta tag.
  Accepted: `style-src 'unsafe-inline'`, because CodeMirror and xterm write style elements; a style
  cannot run script, and what it could load is held back by `img-src` and `font-src`. Accepted: no
  Trusted Types, because Vue, CodeMirror and xterm write HTML through sinks that would each need a
  policy, and a policy that lets every string through protects nothing; `script-src 'self'` leaves
  no inline script and no `eval`.
- **What the page may ask the system for** (IDE-142): one permission, `clipboard-sanitized-write`
  (the terminal copies a selection with `navigator.clipboard.writeText`), and only for the page
  itself; the rest is denied in the request and in the check handler of the session
  (`restrictPermissions`). Electron grants everything otherwise.
- The developer tools are in the menu of the unpackaged app only.
- **One instance per data folder** (IDE-142, `src/main/single-instance.ts`): a second start on a
  folder that another instance holds ends at once (`app.exit(0)`, before the app is ready) and the
  first window comes to the front (not in a test run, whose window stays out of sight). Two
  instances would write `state.json`, `recent-projects.json` and `jira.json` against each other.
  Electron keeps the lock in the data folder, so `pnpm dev:own`, the E2E tests and the installed
  app, each with its own folder, run side by side.
- **The data folder is private** (IDE-142): the folder is made `0700`, also when an older version
  left it open (where that fails, on a share or Windows, the app goes on), and
  `writeFileAtomically` writes `0600` files under a temporary name that cannot be guessed, created
  with `wx` so that a link put there is not followed; the rename replaces a file that was open
  to others with a closed one. The project registry gets the data folder
  (`createProjectRegistry({ dataFolder })`): it is no project, nothing in it can be reopened from a
  list, and `resolvePath` / `resolveEntry` refuse its files for a project that contains it (the
  home folder, say). `state:report` and `editor:watch` turn down lists of absurd length
  (ten times the limit of what is kept; 5000 watched files) and paths longer than any path.
- **Links to the browser** (`editor:openExternal`, IDE-142): http and https only, at most 2048
  characters and ten a minute. A question each time was left out: a README's links are followed
  all day, and the answer would be a reflex.
- **Accepted, with the reason** (IDE-142):
  - `ENDURANCE_USER_DATA` also works in the packaged app. The README documents it, and the
    release checks start the packaged app with it (`scripts/smoke-start.mts`, the installed app
    in `package.yml`): a variable that cannot start the app on another data folder would break
    them. Whoever sets the environment of the app can run code as the user anyway; the folders
    that open at the start still come from that folder's own lists, never from the page.
  - OSC 7501 is read for every output of a Claude terminal. What it can do is a wrong phase or
    a notification that did not happen; it reads no data and starts nothing, the main process
    parses and bounds what arrives, and the protocol has no secret for claude to prove itself with.
  - Operations that the user starts in the git panel (commit, pull, switch) run what the
    repository's own configuration says: `core.fsmonitor`, filters and hooks, as the `git` command
    in the terminal does. The reads that run on their own are hardened (`src/main/git/`). Showing
    each repository's hooks once would be a question the user cannot weigh.
  - After a failed clone, the folder the user chose for it is still chosen (see "Clone and new
    project" under "Start screen"). Taking it back would send every typo in an address through the
    folder dialog again; what the page can do with it is clone a repository that passes the
    address checks into a new, empty folder below the one the user chose.
- The origin changed from `file://` to `endurance://app`. Nothing of the UI lives in the page's
  storage (no `localStorage`, no IndexedDB, no cookies; everything is kept by the main process),
  so no update loses data. What Chromium keeps per origin, the zoom level of "Darstellung", starts at
  100 % once.
- A packaged app ignores `ELECTRON_RENDERER_URL`.
- **Switches that open the app (IDE-140).** Fuses cover `--inspect` and `NODE_OPTIONS`, not
  Chromium's own switches: `--remote-debugging-port` hands every window, with the privileges of
  the app, to anything on the machine that can reach the port; `--js-flags`, `--load-extension` and
  the `*-cmd-prefix` switches run what they are told in the app's processes. `refusedSwitch`
  (`src/main/window/launch-switches.ts`, a pure function with a unit test) names the first such
  switch in `process.argv` of a **packaged** app. `src/main/index.ts` asks it before anything
  else (before the data folder is chosen), prints "Endurance does not start with <switch>." and
  ends with exit code 1, so no window and no folder appear. It reads `--x`, `-x`, `--x=value`,
  case-insensitively, and `/x` on Windows; it stops at a bare `--`. `pnpm dev`, the unpackaged
  E2E tests (which need `--remote-debugging-pipe` from Playwright) and `electron-vite preview`
  are not packaged and are not touched. The list is in the source; a switch that is not on it
  still works, so add one when a new case is known.

A sandboxed preload script has to be a single CommonJS file. So `package.json` must not set
`"type": "module"`, and the preload script has one entry point.

## Packaging

`pnpm build` runs electron-vite (into `out/`) and then `scripts/package-app.mts`, which makes
`dist/Endurance-darwin-<arch>/Endurance.app` with `@electron/packager` for the architecture of the
machine (released for arm64 only), signed ad hoc, not notarized (the release build is different,
see "Release" below; an installed app looks for updates, see "Updates"). It also writes
`app-update.yml` into the Resources folder and the usage texts for microphone, camera and
AppleScript into the `Info.plist` (`extendInfo`; with the matching entitlements in
`resources/entitlements.mac.plist` a program in a terminal of the app may ask for them). `pnpm test:e2e` stops after electron-vite and tests the
unpackaged app. The scripts are TypeScript that Node runs as it is, so they only use syntax that
can be erased and import each other with the `.mts` extension.

- **What the page loads first (IDE-186):** `electron.vite.config.ts` minifies the script
  (the one script was 3.56 MB; minified 2.03 MB; with the splitting the first script is 1.52 MB;
  `out/renderer` went from 7.3 MB to 4.0 MB). Loaded on demand (`defineAsyncComponent` or `import()`), each a chunk of its own: the
  Jira window, the worktrees window, the sessions window, the usage popover, the Markdown preview
  (markdown-it, DOMPurify), the comparison editors (`@codemirror/merge`), the WebGL addon and the
  language packs (`editor/languages.ts`: `loadSyntax` per pack, `syntaxOf` for what is loaded; a
  state is made at once and gets its syntax a moment later through `syntaxUpdate`, see
  `showSyntax` in the editor store). The packs of CSS, JSON and Sass stay in the first script
  because `theme.ts` scopes a color to them; `diff` of `@codemirror/merge` too, the editor uses it
  for reloads. Fonts: only woff2 (`onlyWoff2` in the config leaves out the `.woff` that fontsource
  lists after each file; the symbol font is the Nerd Fonts TTF packed as woff2, 2.6 MB to 1.2 MB).
  `tests/unit/start-weight.test.ts` keeps this from growing back.
- **Content:** `out/`, `node_modules/node-pty`, `node_modules/electron-updater` with all it
  loads, and a small `package.json`, in `app.asar` (IDE-140: all JavaScript the main process
  loads is inside the archive, so the integrity check covers it). The language servers are the
  exception, see below. The UI's packages are bundled by Vite. electron-vite leaves
  everything in `dependencies` external in main and preload code, and there only node-pty and
  electron-updater are imported from them. electron-updater stays **inside** the archive
  (`updaterPackages` in `scripts/updater-package.mts`, laid out by `scripts/language-servers.mts`
  `copyPackages`): it is plain JavaScript that main requires, it finds `app-update.yml` through
  `process.resourcesPath` (not through its own folder), and it needs no real files. `pnpm build`
  checks it: Electron of the checkout, as Node, requires the
  updaters of all three systems and the GitHub provider from `app.asar` (`verifyPackagedUpdater`),
  so a missing
  dependency stops the build instead of the first update check. **Any further package that main
  or preload import has to be added to the package by hand** (`package-app.mts`); the build
  stops if one is missing (IDE-200): `scripts/check-packaged-imports.mts` runs as Node in the
  Electron of the checkout, reads `out/main` and `out/preload` from the packaged `app.asar`,
  takes every package they load by name (`externalImports` in `scripts/packaged-imports.mts`:
  `require`, `import`, dynamic `import()`; not Node's own modules, `electron` or relative
  files) and resolves each of them from inside the archive. A package that is only loaded by a
  computed name, like the servers, is not seen. Packages that main only starts as programs (the servers)
  are not imported; they are in `dependencies` and copied by `scripts/language-servers.mts`.
  Packages that are bundled into main (`vscode-jsonrpc`) are `devDependencies`.
- **Language servers** (`scripts/language-servers.mts`) go to `Resources/language-servers/
  node_modules`, **next to** `app.asar` and not in it, with their `dependencies`, laid out as
  Node looks them up: a package nests below the one that needs it
  where another version is in the way (`vscode-languageserver-protocol` exists in two). The
  packages the main process asks for take the top level and serve everyone, so vtsls, which
  depends on TypeScript 5.9 for the version it falls back to, runs on the TypeScript 6 of the
  app. They cannot be inside the archive: tsserver sets `process.noAsar` and reads `lib.d.ts`
  and the other servers read their own folders as real files. Nor is that the `app.asar.unpacked`
  folder: that one holds only the native files of `node-pty` (`unpackedPattern` in
  `scripts/node-pty.mts`), so no JavaScript that the main process `require`s lives outside the
  sealed archive. The servers are copied
  after the packager has run (`copyLanguageServers`), and the main process looks there
  (`serverRoot` in `main/language/servers.ts`). They are started in utility processes, so the fuse
  `RunAsNode` can be off, see "Fuses" and "Processes" under "Language servers". Their code is
  not covered by the integrity check; it is signed as files of the bundle, like any resource.
- **node-pty** (`scripts/node-pty.mts`) is copied with what runs here: `lib/` and the
  darwin-arm64 `pty.node` and `spawn-helper`. It is native, so it needs no rebuild (N-API).
  node-pty 1.1.0 publishes `spawn-helper` without the execute bit: `postinstall` sets it, and
  so does the copy. pnpm skips `postinstall` when it finds nothing to install; then
  `pnpm run postinstall` does it. Its native files stay outside of the archive
  (`app.asar.unpacked`), because a program cannot be started from inside of `app.asar`; its
  JavaScript is inside. The two binaries are signed one by one before the bundle. The integrity
  check covers `app.asar`, not these files.
- **Check:** at the end, `pnpm build` verifies that nothing but the native files is outside of the
  archive (`verifyOnlyNativeUnpacked`), both signatures and the execute bit, and starts a
  shell through the packaged node-pty (`scripts/packaged-pty.mts`). That check runs with the
  Electron of the checkout (`checkoutElectron()` in `scripts/app-bundle.mts`: the unflipped
  `node_modules/electron` with `ELECTRON_RUN_AS_NODE=1`), as plain Node and without a window; the
  packaged binary cannot run scripts any more, and that is the point. Then it runs the packaged
  `out/main/server-host.js` the same way on `vtsls.js --version`, `vue-language-server.js
  --version`, the launcher of some-sass-language-server and `pyright/index.js --version`
  (`verifyPackagedLanguageServers`), which shows that the files are there and that the host
  loads them from the archive.
  What it does not show is a server working in the installed app: only the unpackaged app is
  tested end to end, and the packaged app is never started by a script (no flipped binary, no
  window in CI).
- **Icon:** `resources/icon.svg`, turned into an `.icns` on every build by `sips` and
  `iconutil` (`scripts/icon.mts`).
- **Names:** the bundle, its executable and the menu bar title are "Endurance", the identifier is
  `de.kuhlmay.endurance` (`scripts/app-bundle.mts`; up to 1.4.0 it was `local.endurance-ide.app`,
  which `pnpm install:app` still replaces; the Jira token in the keychain may need a new sign-in). `productName` is "Endurance IDE": it is
  `app.getName()`, so it also shows in the app menu ("Quit Endurance IDE"), and it names
  Electron's default folders. Electron does not create the data folder on its own before the app
  code runs (checked with 45.5.0 and a temporary home), but it does as soon as anything asks for
  `userData` before `useDataFolder` has set it. With this name, even that cannot reach the folder
  `Endurance/` of the older app.
- **Fuses:** off are `RunAsNode` (IDE-140), `NODE_OPTIONS` and the `--inspect` arguments; on are
  the integrity check of `app.asar` and loading the app from it only;
  `GrantFileProtocolExtraPrivileges` is off (IDE-136, see "Window security"). `RunAsNode` was on
  from IDE-38 to IDE-140 because the language servers were scripts that the app binary ran as
  Node (`ELECTRON_RUN_AS_NODE=1`). With it on, whatever can start the app binary with that
  variable runs code under the identity of the app, and on a Mac with the privacy permissions
  that were granted to the app (folders such as Documents or Downloads), which plain code of the
  user does not have. Now the servers run in utility processes (see "Processes" under "Language
  servers") and the variable does nothing: `ELECTRON_RUN_AS_NODE=1 Endurance -e …` starts the app
  instead of the script (shown with the fuse flipped on a copy of Electron; Electron's
  `child_process.fork` also refuses to work with the fuse off). After flipping them the whole
  bundle is signed again. Playwright's Electron support needs `--inspect`, so it cannot drive the
  packaged app.
  Fuses do not cover Chromium's own switches (`--remote-debugging-port`, `--remote-debugging-pipe`,
  `--js-flags`, `--load-extension` and more): the app refuses them itself, see "Window security".
- **Packaged means careful:** `app.isPackaged` is true, so the app ignores
  `ELECTRON_RENDERER_URL` and `ENDURANCE_TEST_HIDDEN`. `ENDURANCE_USER_DATA` still works.
- **Installing:** `pnpm install:app` (`scripts/install-app.mts`) replaces
  `/Applications/Endurance.app` only if it is a real folder with our identifier, and not while an
  app with that identifier runs, wherever it was started from. It copies next to the target
  first and then swaps by renaming.

- **Release:** `pnpm release` is `pnpm build` and then `scripts/make-installer.mts`, which puts
  the app in `dist/Endurance_<version>_macOS-<arch>.dmg` (name from `scripts/release-assets.mts`, the same scheme
  for every system: `Endurance_<version>_<macOS|Linux|Windows>-<arch>[-<kind>].<ext>`; `hdiutil`, volume "Endurance <version>", the
  app and a link to `/Applications` to drag it to). The version is the one of `package.json`;
  the script refuses an app of another version. It then verifies the image, mounts it read-only
  and checks that the app in it has our identifier, that version and a valid signature. Local
  only unless `APPLE_SIGNING_IDENTITY` names a Developer ID certificate: then the app is signed
  with it (hardened runtime, `resources/entitlements.mac.plist`; `codesign` on every Mach-O
  file, framework and helper app from the inside out, `signingOrder` in `apple-signing.mts`, which
  uses nothing from `node_modules`) and, with
  the App Store Connect API key in `APPLE_API_KEY_PATH`, `APPLE_API_KEY` and `APPLE_API_ISSUER`,
  notarized and stapled together with the image (`scripts/apple-signing.mts`). Without an identity
  it is ad hoc signed and Gatekeeper on another Mac refuses it. With an identity the build has
  to come from a clean checkout: `requireCleanTree` (`scripts/clean-tree.mts`) refuses changed or
  staged files that git knows, in `package-app.mts`, `sign-app.mts` and `make-installer.mts`.
  When the API key is there, `make-installer.mts` also asks Gatekeeper (`spctl`) about the image
  and about the app that comes out of the zip, not only about the app in the image.
- **Update files (IDE-188):** installed apps update from the release itself, so each installer
  script also leaves what electron-updater reads (`scripts/update-feed.mts`, written by us because
  electron-builder only writes it when it publishes). On a Mac `make-installer.mts` zips the app
  of `pnpm build` (`ditto -c -k --sequesterRsrc --keepParent`: the signed and notarized app, not
  signed again), checks the app in the zip like the one in the image, and writes `latest-mac.yml`
  for `Endurance_<version>_macOS-<arch>.zip` (Squirrel.Mac wants a zip, not an image; the
  architecture is the one the app was built for, `buildArch`). Windows
  gets `latest.yml` for the setup program, Linux `latest-linux.yml` for the AppImage
  (`latest-linux-arm64.yml` on arm64). Each has `version`, `files` (`url` is the exact name of
  the asset, `sha512` as base64, `size`), `path`, `sha512` and `releaseDate`; a name with a space
  is refused, because GitHub would rename the asset. `parseUpdateFeed` reads such a file back, and
  `scripts/check-release-files.mts` (run by the job `draft` before anything is created, with
  nothing but Node) requires the four installers and three update files of the release, each
  update file of this version, naming its installer, with the size and SHA-512 of the file in
  the folder, and nothing else in it.

Not checked by any of this: that a shell starts in the app that was installed to
`/Applications` and opened from Finder.

### Linux (IDE-115)

The same two commands on Linux make `dist/Endurance-linux-<arch>/` and from it
`dist/Endurance_<version>_Linux-<arch>.AppImage`. Nothing is built across: each system builds for
itself (`buildPlatform` and `buildArch` in `scripts/app-bundle.mts`).

- **Packaging** is the same script. It differs in the icon (a PNG, rendered by `@resvg/resvg-js`),
  has nothing to sign, and the packaged shell check uses `/bin/sh`.
- **node-pty** has no Linux prebuild, so its install script compiles it (`allowBuilds` in
  `pnpm-workspace.yaml`): a Linux build machine needs a C++ compiler and Python.
- **AppImage:** `scripts/make-appimage.mts` gives the finished folder to electron-builder
  (`prepackaged`), which only packs it. `pnpm release` picks the script by system
  (`scripts/release.mts`). `pnpm install:app` is for a Mac only and says so.
- Checked in a Debian container (arm64) with a virtual screen: the AppImage starts and keeps
  running (`--appimage-extract-and-run`, there is no FUSE in a container). Not checked: a real
  desktop, FUSE mounting, and the Chromium sandbox on Ubuntu 24.04, where AppArmor restricts
  unprivileged user namespaces.

### Windows (IDE-121)

`pnpm build` makes `dist/Endurance-win32-x64/` with `Endurance.exe`, `pnpm release` from it
`dist/Endurance_<version>_Windows-x64-setup.exe` (`scripts/make-setup.mts`, NSIS through
electron-builder): one click, for the current user, without administrator rights and without a
choice of folder (`oneClick: true`; with `false` electron-builder shows a page "for me / for all
users" whose second answer needs administrator rights), keeping the data folder on update and
removal. It is not signed. The installer is multi-language and offers the two languages of the app
(`installerLanguages: ['en_US', 'de_DE']`, IDE-176; without the list electron-builder bundles every
language it has), chosen by the language of Windows; whether it shows German on a German Windows
has not been looked at. Nobody has run it by hand yet; CI only installs it with
`/S`. The icon is an `.ico` written by `scripts/icon.mts`; node-pty comes
with its ConPTY and winpty files. The package workflow (below) builds it, installs it silently
and starts it once with a screenshot; `tests/e2e/windows-smoke.spec.ts` runs in the E2E matrix.

### Packages in CI and in the release (IDE-200)

`.github/workflows/package.yml` is a reusable workflow, called by `ci.yml` on every push and by
`release.yml` on a tag, so CI builds exactly what a release is made with. On `macos-15`,
`ubuntu-22.04` (the older glibc the AppImage is shipped for) and `windows-2025` it runs
`pnpm release` without any secret and then **starts the package** with a data folder of its own
and requires it to be running after 20 s: `scripts/smoke-start.mts` for the app of the Mac build
and for the AppImage (on a virtual screen, `--no-sandbox`, extracted instead of mounted), and the
installed `Endurance.exe` on Windows. A start that ends early fails with the exit code and the
output. The macOS leg is unsigned (ad hoc, as `pnpm build` makes it); the signed app is started
again in the signing job of the release. What these start checks cannot show: the Chromium
sandbox, a real desktop, FUSE, and a signature that only Gatekeeper rejects.

**The rest of CI (IDE-199, IDE-202).** `ci.yml` runs on every push to `main`, on pull requests,
by hand and once a week (Monday, the newest commit of `main`). A run is cancelled by a later
push only in a pull request; on `main` every commit has a group of its own, since the release
asks for a finished green run of its commit (`scripts/release-gate.mts`). Every job reads the
version of Node from `.nvmrc` (one exact version; `engines.node` in `package.json` is the lowest
the app accepts), runs on a named runner image and picks the newest `Xcode_26.*` of the image.
Lint, types and unit tests run on macOS, Ubuntu and Windows, the E2E specs on the same three
(`tests/e2e/windows-gaps.ts` lists what Windows skips). In CI Playwright fails on a committed
`test.only` (`forbidOnly`), stops after ten failures (`maxFailures`) and Vitest tries a failed
test once more (`retry`), never on a developer's machine. The job `workflows` runs actionlint
(built from its tagged version with the Go of the runner image) over `.github/workflows/` and
shellcheck over `scripts/*.sh`; `brew install` does not update Homebrew first
(`HOMEBREW_NO_AUTO_UPDATE`). ESLint runs with the type information of the program
(`@typescript-eslint/no-floating-promises` and `no-misused-promises`; the type service reads
the three tsconfig files through `tsconfig.json`). The macOS leg checks that `pnpm notices`
leaves the license list unchanged.

**Signing is separate from building (IDE-141).** `release.yml` runs the package workflow for all
three systems with no secret, then the job `sign` on macOS, which is the only job with the
environment `release` and so the only one that sees the `APPLE_*` secrets: it unpacks the zip of
the unsigned app, imports the certificate into a keychain of its own (`-T` for `codesign` and
`security`, not `-A`), runs `scripts/sign-app.mts` (signs inside out, notarizes with a 30 minute
limit, staples), starts the signed app, and only then runs `scripts/make-installer.mts` for the
dmg (signed and notarized as well), the zip and `latest-mac.yml`. It runs no `pnpm install` and
restores no cache, so no package of the dependency tree and no cache entry runs next to the
key. The job `draft` takes the signed Mac files and those of the other two systems, first runs
`scripts/check-release-files.mts` on them (a missing file, or an update file that does not fit
its installer, ends the job), adds the checksums and a provenance attestation, and refuses to
touch a release that is published.

## TypeScript

| Config | Covers | Types |
|---|---|---|
| `tsconfig.node.json` | main, preload, shared, scripts, tool configs | Node, no DOM |
| `tsconfig.web.json` | UI, shared | DOM, no Node |
| `tsconfig.test.json` | tests and what they import | both |

ESLint additionally forbids the UI to import `electron`, `node:*`, main or preload code.

## Tests

- `tests/e2e/harness.ts` provides the `endurance` fixture: the built app with a temporary
  `ENDURANCE_USER_DATA` and an empty `ZDOTDIR`, so the real zsh profile stays out of the tests.
  `tempDir` is the place for temporary project folders. Every project that comes to the front
  gets a shell, so a query for `role="tab"` has to name its tab list.
- Whoever adds a channel or a bridge method of `claude` adds it to "what the page can ask for"
  in `tests/unit/claude.test.ts` and to the fake bridges in `claude-store.test.ts`,
  `claude-resume.test.ts` and `claude-notifications.test.ts`. In `claudeChannels`, `ClaudeApi`
  and `claudeBridge`, new entries go at the end.
- `tests/unit/claude-worktree.test.ts` and its E2E spec run the real git on temporary
  repositories, without the user's or the system's configuration. The Trash is a folder of the
  test.
- `tests/e2e/terminal.spec.ts` types into real shells. Its `.zshrc` unsets `HISTFILE` and
  leaves a file for every shell, and nothing is typed before that file is there. It never
  touches the clipboard. Each test ends with a check that none of the processes it saw is
  left. `tests/unit/terminal-pty.test.ts` runs real pseudo-terminals with `zsh -f`.
- The `claude*.spec.ts` files never run the real claude: `fake-claude.ts` is a stand-in. Their
  fixtures (`claude-fixtures.ts`) set `PATH` as a whole in `.zshrc` and give the app an empty
  `HOME` (harness options `zshrc`, `ownHome`, `launchVariables`, which apply before the app
  starts and asks for the environment). Like claude, the stand-in only reports OSC 7501 after
  an answer to its query and runs the hook commands of its `--settings` file; `fakeDoes` tells
  it what to report. `tests/unit/claude-hooks.test.ts` runs the hook command with the real
  shell and curl.
- `openProjects('a', 'b')` creates folders and opens them through the button, and returns their
  paths. `createFolder` and `chooseInDialog` are its parts. The native dialog never shows: the
  harness replaces `dialog.showOpenDialog` in the main process of the app under test and keeps
  the requests (`dialogRequests`). The app itself has no way for tests to open folders. A test
  that needs another kind of dialog extends that stub.
- **A test run shows nothing on a Mac:** no window, no Dock icon, no focus taken away. (On Linux
  the tests run under `xvfb-run`, on a screen nobody sees, and the window is shown there: a
  hidden one draws at a crawl, dragging took half a minute.) The harness sets
  `ENDURANCE_TEST_HIDDEN=1`; the app then never shows its window and cannot become the active
  app (`main/window/test-run.ts`). Only an unpackaged app with `ENDURANCE_USER_DATA` listens to
  it. That alone leaves a Dock icon during the first moment of a launch, before any code of the
  app runs. So tests start a clone of the installed Electron whose `Info.plist` says
  `LSUIElement` (`tests/e2e/agent-electron.ts`, below `node_modules/.cache/`). Every launch
  goes through `launchApp` of the harness. Background throttling is off, so
  the page counts as visible, keeps its size and renders; Playwright emulates the focus. The
  real mouse cannot reach the window. Not covered: what only a shown window does, such as the
  window buttons, dragging by the title bar and the native menu bar.
- **No native dialog shows:** the harness replaces the dialog functions of the main process,
  and a spec that expects a question installs its own answer.
- Playwright pitfalls: `window.open` returns `null` even when a window opens, so wait for the
  `window` event. After a navigation that the app cancelled, locators hang; use
  `page.evaluate`.
