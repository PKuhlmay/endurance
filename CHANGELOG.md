# Changelog

One section per version; the text of a version is what the release notes on GitHub show
(`scripts/changelog-section.sh`). English first, then German.

## 1.5.0 - 2026-12-07

### English

- First public release. Endurance is open source under the GPL-3.0 license: the code, the history of its decisions and the license texts of everything it contains are in the repository and in the app.
- The installer is signed with a Developer ID and notarized by Apple, so it opens without a warning. `SHA256SUMS.txt` next to it lets you check the download.
- New bundle identifier `de.kuhlmay.endurance`. A build from before this release is still found and replaced by `pnpm install:app`.
- Several projects as tabs in one window, a code editor that understands the code (TypeScript, Vue, Swift), Claude Code with several sessions per project, a terminal, and everyday git, as before. Today only macOS with Apple Silicon is supported; Linux and Windows are planned.

### Deutsch

- Erstes öffentliches Release. Endurance ist quelloffen unter der GPL-3.0: der Code, die Geschichte seiner Entscheidungen und die Lizenztexte von allem, was die App enthält, liegen im Repository und in der App.
- Der Installer ist mit einer Developer ID signiert und von Apple notarisiert, er öffnet sich also ohne Warnung. Mit `SHA256SUMS.txt` daneben lässt sich der Download prüfen.
- Neue Bundle-Kennung `de.kuhlmay.endurance`. Ein Build von vor diesem Release wird von `pnpm install:app` weiter gefunden und ersetzt.
- Mehrere Projekte als Tabs in einem Fenster, ein Code-Editor, der den Code versteht (TypeScript, Vue, Swift), Claude Code mit mehreren Sitzungen je Projekt, ein Terminal und Git für den Alltag, wie bisher. Unterstützt wird heute nur macOS mit Apple Silicon; Linux und Windows sind geplant.
