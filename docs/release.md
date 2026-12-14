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

## Making a release

1. Set `version` in `package.json` and add a section `## <version> - <date>` to `CHANGELOG.md`,
   with `### English` and `### Deutsch` underneath. Merge it into `main` once CI is green.
2. Tag that commit and push the tag: `git tag v1.5.0 && git push origin v1.5.0`.
3. The workflow stops at once if the tag and `package.json` disagree, the changelog has no section
   for the version, or a secret is missing.
4. Open the draft under Releases, check the files and the text, and publish.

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
