# Contributing

Thank you for looking. Bug reports are welcome through the
[issue form](https://github.com/PKuhlmay/endurance/issues/new/choose); for a security problem
read [SECURITY.md](SECURITY.md) first. For a larger change, open an issue before you write it, so
that you do not build something that will not be merged.

Endurance is free software under the GNU General Public License v3.0 or later. By sending a
change you agree that it is released under the same license.

## Set up

Prerequisites and the build are in the [README](README.md#build-it-yourself). Then:

```sh
pnpm install
pnpm dev:own     # the app with hot reload and its own data folder, ~/.endurance-dev
```

Use pnpm only, not npm or yarn. `pnpm dev` uses the real data folder; `pnpm dev:own` does not.

## Before you send a change

These must be green; `pnpm check` runs the first three in a row:

```sh
pnpm lint
pnpm typecheck
pnpm test        # unit tests (Vitest)
pnpm test:e2e    # builds, then Playwright against the built app; needs a GUI session
```

A new or changed test should have failed once, on an assertion, before the change that makes it
pass. A test that is green against the old code tests nothing.

## Conventions

- **TypeScript is strict.** No `any`, no implicit `any`.
- **Code and comments are in English.** The comments say why a line is as it is.
- **Text the user sees** comes from the dictionary in `src/shared/i18n` (`t('area.key')`), in
  German and English, never from a string in a component or in the main process.
- **The system:** code in the main process that depends on the operating system goes through
  `src/main/platform`. Child processes get their environment from `getUserEnvironment()`, not from
  `process.env`.
- **No new dependency** without a reason in the description of the change.
- **Read** [docs/architecture.md](docs/architecture.md) before you add a domain, an IPC channel or
  a child process, and keep it up to date when you change what it describes.
- **The changelog** has one section per version, English first, then German
  ([CHANGELOG.md](CHANGELOG.md)). Add a line to both when a change is visible to users.

## Commits

```
[TYPE] IDE-123 - Message in English
```

`TYPE` is `[TASK]`, `[FEATURE]` or `[BUGFIX]`. The keys `IDE-<n>` belong to the maintainer's
private tracker; without one, leave it out: `[BUGFIX] Fix the crash when a file is renamed`.
Put `!!!` in front of a breaking change. One commit per change, with a message that says what it
does and why.
