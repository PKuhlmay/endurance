# Releasing

Pushing a tag `v<version>` runs `.github/workflows/release.yml`, in four steps:

1. **`check`**: the tag names the version of `package.json`, the changelog has its section, the
   commit is on `main`, and `ci.yml` has a green run for it. No secret.
2. **`package`**: `.github/workflows/package.yml`, the same workflow CI runs on every push. It
   builds the app and the installer on macOS, Ubuntu 22.04 and Windows, **unsigned and with no
   secret**, and starts each package for 20 s with a data folder of its own.
3. **`sign`**: on macOS, with the `APPLE_*` secrets. It names the environment `release`; if that has
   a reviewer, the job waits for the approval, otherwise it signs at once (that is how it is set up
   today, see "The environment `release` and the secrets"). It signs the unsigned
   app with the Developer ID certificate, notarizes it, starts the signed app, and makes the disk
   image (signed and notarized as well), the zip and the update file. It runs no `pnpm install` and
   no code of the dependency tree, only Node's own modules and Apple's tools.
4. **`draft`**: collects the files of the three systems in a **draft** release, with the text of
   the version from `CHANGELOG.md` as the release notes, `SHA256SUMS.txt`, and an attestation
   of where the files come from. Before anything else it runs `scripts/check-release-files.mts`:
   all four installers and the three update files have to be there, each update file has to be of
   this version and name the right installer (the zip on a Mac), and the size and SHA-512 it gives
   have to be those of the file. A file that is missing, of another architecture or changed after
   its update file was written stops the job; nothing is created.

It leaves `Endurance_<version>_macOS-arm64.dmg`, `Endurance_<version>_Linux-x64.AppImage`,
`Endurance_<version>_Windows-x64-setup.exe` and `SHA256SUMS.txt`. The AppImage and the Windows
installer are not signed. Nothing is published until someone looks at the draft and presses
"Publish release". The checks of the code itself are the job of `ci.yml`. The workflow never
changes a release that is published; a second run for a published tag stops.

Where a file comes from can be checked later: `gh attestation verify <file> --repo
PKuhlmay/endurance` (the checksums in `SHA256SUMS.txt` sit in the same release and prove nothing
about that).

For the updater of installed apps (IDE-188) the draft has four more files: the zip of the Mac app
(`Endurance_<version>_macOS-arm64.zip`, the signed and notarized app, which is what Squirrel.Mac
installs) and the three feed files `latest-mac.yml`, `latest.yml` and `latest-linux.yml`. Each
names its installer by the exact asset name, with checksum and size, and is made by the same build
step as the installer (`scripts/update-feed.mts`). **Publishing the draft is what makes the update
visible:** installed apps read the release that GitHub marks as the latest (`/releases/latest`),
which a draft and a pre-release are not. They show the text of the release as "Was ist neu".
Do not publish a release without the feed files, and do not rename or replace a file after the
fact: the checksum in the feed has to fit it.

**Who installs what by itself.** Only the Mac app. Squirrel.Mac installs an update only if it is
signed with the same identity as the running app, so a swapped file stops there. The Windows
installer and the AppImage are not signed, and electron-updater checks nothing on them but the
SHA-512 from the `latest*.yml` of the same release: whoever can publish a release would reach
every installed app. So on Windows and Linux the app tells that a version is out and opens the
download page; the button "Installieren und neu starten" stays off (`updatesCanReplaceThemselves`
in `src/main/update/rules.ts`). Signing the Windows installer (Authenticode, which needs a
certificate) is what would turn the installation back on there.

**The first versions that can update.** The updater is in 1.8.0, but 1.8.0 and 1.8.1 cannot
download an update: electron-updater reads `app-update.yml` from the Resources folder before it
downloads, and the packaging did not write that file. The check worked, the download failed with
`ENOENT … app-update.yml` (found by `pnpm test:update`, see below). `scripts/package-app.mts` writes
the file now and `verifyPackagedUpdater` fails the build without it. Whoever has 1.8.1 or older
installs the first version with the file once by hand; from then on the app finds the following
versions itself. Say so in the changelog of that version.

## The update run

`pnpm test:update` (`scripts/update-run.mts`) is the nearest thing to a real update that runs
without a signed app. It builds a release in a temporary folder with the scripts that build the
real one (names from `release-assets.mts`, update files from `update-feed.mts`, checked by
`check-release-files.mts`), serves it on `127.0.0.1`, and starts an Electron main process without a
window that asks it with the code of the app (`src/main/update/updater.ts`) and the real
electron-updater. The home folder, the data folder and the download cache of the run are
temporary; it sends nothing to GitHub and never starts or changes an installed Endurance. Five
steps: a newer version is found and downloaded with a checked SHA-512; the same version offers
nothing; an installer whose bytes differ from the update file is refused (`ERR_CHECKSUM_MISMATCH`);
an update file that names a file the release lacks fails the download; a release without the
update file fails the check. Run it after changing anything in `src/main/update/`, the packaging
or the update files; on Linux under `xvfb-run`.

What it cannot reach, and what to do by hand:

- **The install on a Mac.** After the download, Squirrel.Mac checks the signature of the new app
  against the running one, and the run has neither a signed app nor a signed update. Do this once
  per release with the real files: install the previous version from the disk image on a Mac,
  publish the new release, choose "Nach Updates suchen…", then "Installieren und neu starten".
  Expected: the notes of the new version, a progress bar, Endurance restarts as the new version
  (Endurance menu, "Über Endurance"), the tabs are back. A draft or a pre-release is never
  offered (`allowPrerelease` is off), so the real feed can only be tried by publishing. Do it with
  a release you would publish anyway, on your own Mac first, and keep "Broken release" below at
  hand.
- **Windows and Linux** do not install by themselves (see above). Check that "Nach Updates
  suchen…" shows the new version, that the install button is off and that "Download-Seite öffnen"
  opens the releases page.
- **The Windows installer.** It is made for the current user in one step (`oneClick: true` in
  `scripts/make-setup.mts`); nobody has run it by hand yet. On a Windows machine run it, check
  that no question for administrator rights comes and that the app starts afterwards. On a German
  Windows the installer should speak German, on any other one English (`installerLanguages`).
- **Permissions of programs in the terminal on a Mac** (microphone, camera, AppleScript): the
  entitlements and texts are set (`resources/entitlements.mac.plist`, `extendInfo` in
  `scripts/package-app.mts`) but were not tried in a signed app. In the signed app,
  `codesign -d --entitlements - /Applications/Endurance.app` lists them; in an Endurance terminal
  `osascript -e 'tell application "Finder" to get name of startup disk'` has to show the question
  "Endurance wants to control Finder" (reset with `tccutil reset AppleEvents de.kuhlmay.endurance`).
- **The hardened runtime with fewer entitlements (IDE-140).** `resources/entitlements.mac.plist`
  has `allow-jit` but no longer `allow-unsigned-executable-memory`, and only the app and its helper
  apps (`Endurance.app`, `Endurance Helper*.app`) get the file; frameworks, libraries, `.node`
  files, `spawn-helper` and ShipIt are signed with the hardened runtime and no entitlements. That
  was tried on an ad hoc signed copy of Electron with `--options runtime` (`allow-jit` alone: page
  JIT, WebAssembly, the main process and the language servers in utility processes ran; no
  entitlements: crash on start), but not with a Developer ID signature, library validation and
  notarization. With the first signed build check: the app starts; open a TypeScript, a Vue
  and a Python file and see that completions come (the servers run as utility processes with
  WebAssembly and JIT); a terminal opens a shell (node-pty and `spawn-helper` with no
  entitlements). If one of them crashes at once (`EXC_BAD_ACCESS`, "Code Signature Invalid" in
  Console), put `com.apple.security.cs.allow-unsigned-executable-memory` back in the plist (the
  comment in the file says how) and tell IDE-140.
- **The fuses and the switches of a packaged app.** `npx @electron/fuses read --app
  /Applications/Endurance.app` has to show `RunAsNode` as Disabled. `Endurance.app/Contents/MacOS/
  Endurance --remote-debugging-port=9222` has to print "Endurance does not start with
  --remote-debugging-port." and end without a window; `ELECTRON_RUN_AS_NODE=1 …/Endurance -e
  "console.log(1)"` has to open the app (not print `1`); give that one an empty
  `ENDURANCE_USER_DATA=<folder>`, so it does not touch the real data.

## Broken release

Installed apps look once a day at most (`checkIntervalMs` in `src/main/update/rules.ts`), and a
published release is on every Mac that checks within 24 hours. There is no downgrade: the app only
offers a version that is *newer* than the one that runs. So a broken release is not taken back,
it is replaced:

1. **Stop the spreading, at once.** Mark the release as a pre-release (`gh release edit v<version>
   --prerelease`, or "Set as a pre-release" in the release on GitHub). GitHub's "latest" is then
   the release before it again, which Macs that have not updated yet already have, so they are
   offered nothing. Do not delete the release: it holds the files that tell what went wrong. Do
   not change its files either; a published release is never replaced (the workflow refuses).
2. **Tell people who already have it.** Those apps stay on the broken version; they are only
   offered a newer one. If it starts, say what to do in the next release's notes. If it does not
   start, the app cannot update itself: the fix has to be installed by hand from the disk image,
   the AppImage or the setup file (the start check of `package.yml` exists to make this case
   rare).
3. **Make the fix a new, higher version.** Raise `version` (a patch), add the changelog section,
   merge, wait for CI, tag, approve, publish. Do not reuse the number of the broken one: the tag
   exists, the release exists, and an app that has the broken version would not see an equal one.
4. **Check it** on a Mac that has the broken version: "Nach Updates suchen…" offers the new one.
5. Write down what happened and which check would have caught it (a test, or a step in
   `package.yml`).

If a release goes out with a wrong update file (the draft job should have stopped it), the same
steps apply: pre-release, then a new version. Do not edit the `latest*.yml` of a published release
by hand.

## Making a release

1. Set `version` in `package.json` and add a section `## <version> - <date>` to `CHANGELOG.md`,
   with `### English` and `### Deutsch` underneath. Merge it into `main` and **wait until the
   run of `ci.yml` for that commit is green**: the release asks for it.
2. Tag that commit and push the tag: `git tag v1.5.0 && git push origin v1.5.0`.
3. The workflow stops at once if the tag and `package.json` disagree, the changelog has no section
   for the version, the commit is not on `main`, or `ci.yml` has no green run for the commit
   (`scripts/release-gate.mts`: the newest run of the commit counts; one that is still going
   counts as not green; a manual run with a spec filter is ignored). If you tagged too early,
   open the failed run and press "Re-run all jobs" once CI is green; the tag stays.
4. When the packages are built, the job `sign` runs. Only with a reviewer on the environment
   `release` does it wait: open the run, "Review deployments", check that it is the tag you set,
   approve. (GitHub mails the reviewers.)
5. Open the draft under Releases, check the files and the text, and publish.

The files are named `Endurance_<version>_<system>-<arch>[-<kind>].<extension>`, with the system
spelled `macOS`, `Linux` or `Windows` (`scripts/release-assets.mts`).

A tag with a hyphen in the version (`v1.5.0-rc.1`) makes a prerelease.

On `main` a run of CI is never cancelled by a later push; only runs of a pull request are. So every
commit on `main` ends with a result, and the release can look it up.

A **trial release** before the first real one: set a tag `v<version>-rc.1` on a commit of `main`
(after raising `version` in `package.json` and adding the changelog section on `main`), approve,
look at the draft, then delete the draft and the tag. It is the only way to see the signing job
run, which no test here can.

## Protecting `main` and the tags

Settings on GitHub, made by hand (a workflow cannot change them). The release does not depend on
them for CI (the gate above checks the commit itself), but they keep a tag from being set by
anyone else:

1. **Tag ruleset.** Settings → Rules → Rulesets → New ruleset → New tag ruleset. Name
   `release-tags`, enforcement "Active", target "Include by pattern" `v*`. Tick "Restrict
   creations", "Restrict updates" and "Restrict deletions". Under "Bypass list" add the role
   "Repository admin" (so that you can still tag), nobody else. Without it, anyone with write
   access, or a leaked token with `contents: write`, can tag any commit with `v*` and start the
   signing workflow.
2. **Branch protection of `main`.** Settings → Branches → the rule for `main`: keep the four
   required checks, add the three package checks (see 3.), and tick "Do not allow bypassing the above settings". Recommended:
   then even an admin cannot push a red commit to `main`, and changes go through pull requests. If
   you keep pushing straight to `main`, leave the box unticked; nothing red can be released either
   way, because the gate looks at the commit.
3. Required checks carry the name that GitHub shows for a job of a called workflow: look it up
   in the first run (it reads like `package / Package (macos-15)`), then add the three.

## The environment `release` and the secrets

**Today the six signing secrets are among the repository's own**, and a tag signs without asking
anybody: GitHub makes the missing environment `release` by itself, without a reviewer.

An own environment is **optional** and stricter: only the job `sign` can then read the secrets, and
only after a reviewer approved it. A workflow cannot create or check the settings of an
environment, so it is set up by hand, once, with all four steps. If the secrets are gone from the
repository and not yet in the environment, the job stops with "Missing secrets in the environment
'release'".

1. Settings → Environments → New environment, name `release` (exactly).
2. "Required reviewers": tick it and add yourself. Tick "Prevent self-review" only if somebody
   else is a reviewer too; with one person it would make the environment unusable.
3. "Deployment branches and tags": select "Selected branches and tags", add a tag rule `v*`. A
   run for a branch then cannot use the environment.
4. Put the six secrets into the environment (Environment secrets), then **delete the same ones
   under Settings → Secrets and variables → Actions**. A secret of the repository itself is
   readable by every job, with or without the approval.

| Secret | Content |
|---|---|
| `APPLE_CERTIFICATE` | The "Developer ID Application" certificate with its private key as `.p12`, base64-encoded |
| `APPLE_CERTIFICATE_PASSWORD` | The password the `.p12` was exported with |
| `APPLE_SIGNING_IDENTITY` | The certificate's name, `Developer ID Application: <Name> (<TEAMID>)` |
| `APPLE_API_KEY` | Key ID of an App Store Connect API key (ten characters) |
| `APPLE_API_ISSUER` | Issuer ID of the same key (a UUID) |
| `APPLE_API_KEY_CONTENT` | The content of `AuthKey_<ID>.p8`, including the `BEGIN PRIVATE KEY` lines |

```sh
base64 -i Certificate.p12 | gh secret set APPLE_CERTIFICATE --env release
gh secret set APPLE_CERTIFICATE_PASSWORD --env release      # asks for the value
gh secret set APPLE_SIGNING_IDENTITY --env release
gh secret set APPLE_API_KEY --env release
gh secret set APPLE_API_ISSUER --env release
gh secret set APPLE_API_KEY_CONTENT --env release < AuthKey_XXXXXXXXXX.p8
```

Delete the `.p12` afterwards, and never `git add` it: `.gitignore` leaves out `*.p12`, `*.p8`,
`*.pem`, `*.key`, `*.cer` and `.env*`, but only a folder outside the repository is safe. The API
key is made in App Store Connect under Users and Access → Integrations, role "Developer"; its
`.p8` can be downloaded only once.

**What the approval does and does not protect.** The signing job runs the scripts of the tagged
commit, so a reviewer who approves a run lets that commit's `scripts/` handle the key. Look at
what the run is for before approving: the tag, the commit, and that it is on `main` (the job
`check` has verified that already). The tag ruleset above keeps others from starting a run at all.
The workflow cannot see whether the environment has its reviewer set; step 2 above is the one
thing it takes on trust.

## Keeping the build current

- **Node:** `.nvmrc` holds one exact version, which every workflow sets up. Raise it on purpose,
  in a commit of its own, when a new LTS patch comes out; `engines.node` in `package.json` stays
  the lowest version the app accepts.
- **Electron:** take a new patch of the major version within a week of its release; patches carry
  the Chromium security fixes, and an installed app only gets them with a new release of Endurance.
  Dependabot opens the pull request on Mondays, CI and the package workflow try it, then release.
- **Packages and actions:** `.github/dependabot.yml` opens a pull request weekly for each. A
  version has to be a day old before pnpm takes it (`minimumReleaseAge`). Every action is pinned
  by its full commit SHA, read from the repository of the action itself; Dependabot keeps the
  comment with the version in step.
- **License list:** `pnpm notices` after a change of a dependency, and commit the result. CI on
  macOS fails if the committed list differs.

## The same build on your own Mac

```sh
export APPLE_SIGNING_IDENTITY="Developer ID Application: <Name> (<TEAMID>)"
export APPLE_API_KEY_PATH=~/keys/AuthKey_XXXXXXXXXX.p8 APPLE_API_KEY=XXXXXXXXXX APPLE_API_ISSUER=<uuid>
pnpm release
```

Without `APPLE_SIGNING_IDENTITY` the build is signed ad hoc and runs on that Mac only. With the
identity but no API key it is signed but not notarized. With the identity, `pnpm build` and `pnpm
release` refuse a checkout with changed or staged files (untracked ones do not count): what is
signed and sent to Apple has to be a commit.

## Checking the workflow files

CI runs actionlint and shellcheck (job `workflows` in `ci.yml`). Locally: `brew install actionlint
shellcheck`, then `actionlint` in the repository and `shellcheck scripts/*.sh`. Run `actionlint`
after every change of a workflow; it also checks the scripts inside `run:` with shellcheck.

## If notarization fails

The log of the failed step prints Apple's reason. Later, `xcrun notarytool log <submission id>
--key … --key-id … --issuer …` shows it again. Most often a binary inside the app is not signed or
not signed with the hardened runtime; `scripts/apple-signing.mts` signs everything in the bundle.
