# Releasing

Pushing a tag `v<version>` runs `.github/workflows/release.yml`, in four steps:

1. **`check`**: the tag names the version of `package.json`, the changelog has its section, the
   commit is on `main`, and `ci.yml` has a green run for it. No secret.
2. **`package`**: `.github/workflows/package.yml`, the same workflow CI runs on every push. It
   builds the app and the installer on macOS, Ubuntu 22.04 and Windows, **unsigned and with no
   secret**, and starts each package for 20 s with a data folder of its own.
3. **`sign`**: on macOS, with the environment `release`. **The job waits until a reviewer of that
   environment approves it**; only then it can read the `APPLE_*` secrets. It signs the unsigned
   app with the Developer ID certificate, notarizes it, starts the signed app, and makes the disk
   image (signed and notarized as well), the zip and the update file. It runs no `pnpm install` and
   no code of the dependency tree, only Node's own modules and Apple's tools.
4. **`draft`**: collects the files of the three systems in a **draft** release, with the text of
   the version from `CHANGELOG.md` as the release notes, `SHA256SUMS.txt`, and an attestation
   of where the files come from.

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

The updater only works from a version that contains it, which is 1.8.0 and later. Whoever has
1.7.0 or older installs 1.8.0 once by hand; from then on the app finds the following versions
itself.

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
4. When the packages are built, the job `sign` waits for the approval: open the run, "Review
   deployments", check that it is the tag you set, approve. (GitHub mails the reviewers.)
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

The six signing secrets live in the **environment `release`**, not in the repository's own
secrets, so that only the job `sign` can read them, and only after a reviewer approved it. A
workflow cannot create or check the settings of an environment, so this is set up by hand, once.
**Do all four steps before the next tag.** As long as the secrets are still among the repository's
own, the job `sign` finds them there and signs **without asking anybody**: GitHub makes a missing
environment by itself, without a reviewer. Only when they are gone there and not yet in the
environment does it stop, with "Missing secrets in the environment 'release'".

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
identity but no API key it is signed but not notarized.

## If notarization fails

The log of the failed step prints Apple's reason. Later, `xcrun notarytool log <submission id>
--key … --key-id … --issuer …` shows it again. Most often a binary inside the app is not signed or
not signed with the hardened runtime; `scripts/apple-signing.mts` signs everything in the bundle.
