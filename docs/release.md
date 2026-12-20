# Releasing

Pushing a tag `v<version>` runs `.github/workflows/release.yml`: on a macOS runner it builds the
app, signs it with a Developer ID certificate and notarizes the app and the disk image; on an
Ubuntu runner it builds the AppImage and on a Windows runner the installer, neither of them
signed. It leaves `Endurance_<version>_macOS-arm64.dmg`, `Endurance_<version>_Linux-x64.AppImage`,
`Endurance_<version>_Windows-x64-setup.exe` and
`SHA256SUMS.txt` in a **draft** release, with the text of
the version from `CHANGELOG.md` as the release notes. Nothing is published
until someone looks at the draft and presses "Publish release". The checks of the code itself are
the job of `ci.yml`.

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
4. Open the draft under Releases, check the files and the text, and publish.

On `main` a run of CI is never cancelled by a later push; only runs of a pull request are. So every
commit on `main` ends with a result, and the release can look it up.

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
   required checks, add `Package (macos-15)`, `Package (ubuntu-22.04)` and `Package (windows-2025)`
   (see the job names in `ci.yml`), and tick "Do not allow bypassing the above settings". Recommended:
   then even an admin cannot push a red commit to `main`, and changes go through pull requests. If
   you keep pushing straight to `main`, leave the box unticked; nothing red can be released either
   way, because the gate looks at the commit.

The files are named `Endurance_<version>_<system>-<arch>[-<kind>].<extension>`, with the system
spelled `macOS`, `Linux` or `Windows` (`scripts/release-assets.mts`).

A tag with a hyphen in the version (`v1.5.0-rc.1`) makes a prerelease.

## Secrets

Set once under Settings → Secrets and variables → Actions of the repository. Only the `build`
job reads them, and a run started from a fork does not get them.

| Secret | Content |
|---|---|
| `APPLE_CERTIFICATE` | The "Developer ID Application" certificate with its private key as `.p12`, base64-encoded |
| `APPLE_CERTIFICATE_PASSWORD` | The password the `.p12` was exported with |
| `APPLE_SIGNING_IDENTITY` | The certificate's name, `Developer ID Application: <Name> (<TEAMID>)` |
| `APPLE_API_KEY` | Key ID of an App Store Connect API key (ten characters) |
| `APPLE_API_ISSUER` | Issuer ID of the same key (a UUID) |
| `APPLE_API_KEY_CONTENT` | The content of `AuthKey_<ID>.p8`, including the `BEGIN PRIVATE KEY` lines |

```sh
base64 -i Certificate.p12 | gh secret set APPLE_CERTIFICATE
gh secret set APPLE_CERTIFICATE_PASSWORD      # asks for the value
gh secret set APPLE_SIGNING_IDENTITY
gh secret set APPLE_API_KEY
gh secret set APPLE_API_ISSUER
gh secret set APPLE_API_KEY_CONTENT < AuthKey_XXXXXXXXXX.p8
```

Delete the `.p12` afterwards. The API key is made in App Store Connect under Users and Access →
Integrations, role "Developer"; its `.p8` can be downloaded only once.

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
