# Changelog

One section per version; the text of a version is what the release notes on GitHub show
(`scripts/changelog-section.sh`). English first, then German.

## 1.6.0 - 2026-12-09

### English

- Linux (x64) as an experimental platform: `Endurance_<version>_Linux-x64.AppImage` next to the Mac disk image. It is built and tested on Ubuntu 24.04 in CI, but not yet used on a real desktop, and it is not signed. The system title bar, `Ctrl` instead of `Cmd`, and the file manager of the system take the place of the Mac ones.
- Project tabs: reorder them by dragging, park projects on the right, and see the Claude status as a compact icon.
- Fixes: a commit no longer says "nothing to commit" after a change of the same size made in the same second as the checkout, a project folder that was renamed and comes back is watched again, and a click on a blame entry keeps the commit in sight in the history.

### Deutsch

- Linux (x64) als experimentelle Plattform: `Endurance_<Version>_Linux-x64.AppImage` neben dem Mac-Disk-Image. Es wird in der CI auf Ubuntu 24.04 gebaut und getestet, aber noch nicht auf einem echten Desktop benutzt, und es ist nicht signiert. Die Titelleiste des Systems, `Strg` statt `Cmd` und der Dateimanager des Systems treten an die Stelle der Mac-Entsprechungen.
- Projekt-Tabs: per Ziehen umsortieren, Projekte rechts parken und den Claude-Status als kleines Symbol sehen.
- Korrekturen: ein Commit meldet nicht mehr „nichts zu committen" nach einer Änderung gleicher Größe in derselben Sekunde wie der Checkout, ein umbenannter Projektordner, der zurückkommt, wird wieder beobachtet, und ein Klick auf einen Blame-Eintrag hält den Commit in der Historie im Blick.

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
