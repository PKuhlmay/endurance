# Security

## Reporting a vulnerability

Please report a vulnerability **privately**, not as a public issue: open the
[Security tab](https://github.com/PKuhlmay/endurance/security) of the repository and choose
"Report a vulnerability". Only you and the maintainer can see the report there.

Please include the version of Endurance, the system, and the steps that show the problem. A fix
is released as a new version; the release notes in [CHANGELOG.md](CHANGELOG.md) then say what was
fixed. There is no fixed response time.

## Which versions get fixes

Only the latest release. Older versions are not patched.

## What is in scope

Problems in the code of this repository, for example:

- a way for content of a project (a file, a link, terminal output, a Markdown preview) to run
  code or open files outside what the user chose
- the Jira token or the token of the local status server leaving the computer, or being readable
  by other users
- an update that installs something other than the signed release

Not in scope: weaknesses in Electron, Chromium, Claude Code, git or the language servers
themselves (report them there), and the fact that the Windows installer and the AppImage are not
signed yet. Their `SHA256SUMS.txt` is next to the download.

## How the release is protected

How a release is built, signed and published, and what an update checks, is written down in
[docs/release.md](docs/release.md); what the app does on the network and where it keeps data is
in the README under "Privacy and network" and "Data and uninstalling".
