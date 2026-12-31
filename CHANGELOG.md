# Changelog

One section per version; the text of a version is what the release notes on GitHub show
(`scripts/changelog-section.sh`). English first, then German.

## 1.10.0 - 2026-12-31

### English

- **Running processes.** The title bar shows what is running, `pnpm dev` for example, with a button that stops it. A click on the name lists the processes of all open projects with their origin, port and run time. A port opens in the browser, and a click on a row goes to its terminal.
- **Claude's commands too.** What a Claude session has started is listed with the name of the session, after 15 seconds or as soon as it opens a port. MCP servers are left out.
- **Stop and restart.** "Stop all" asks first. If something does not react within five seconds, it can be ended at once. Scripts of a `package.json` can be restarted, and one that has crashed stays visible until you have looked at its terminal.
- On Windows the list has no ports and no commands of Claude yet.

### Deutsch

- **Laufende Prozesse.** Die Titelleiste zeigt, was gerade läuft, zum Beispiel `pnpm dev`, mit einem Knopf zum Stoppen. Ein Klick auf den Namen listet die Prozesse aller offenen Projekte mit Herkunft, Port und Laufzeit. Ein Port öffnet sich im Browser, ein Klick auf eine Zeile führt zu ihrem Terminal.
- **Auch die Befehle von Claude.** Was eine Claude-Sitzung gestartet hat, steht mit dem Namen der Sitzung in der Liste, nach 15 Sekunden oder sobald es einen Port öffnet. MCP-Server bleiben außen vor.
- **Stoppen und neu starten.** „Alle stoppen“ fragt vorher nach. Reagiert etwas fünf Sekunden lang nicht, lässt es sich sofort beenden. Skripte einer `package.json` lassen sich neu starten, und ein abgestürztes bleibt sichtbar, bis man sein Terminal angesehen hat.
- Unter Windows fehlen in der Liste noch die Ports und die Befehle von Claude.

## 1.9.1 - 2026-12-23

### English

- **Changed on disk.** When an open file changes on disk, the notice can show both versions side by side before you choose which one to keep.
- **Git.** "Discard selected …" discards all checked changes with one question; the content goes to the Trash.
- **Claude copies.** Once the session of a copy has ended, Endurance offers to merge its branch. Removing a copy says what became of the branch.
- **Screen readers and keyboard.** The rows of the worktree window and the ticket tree have names and states. The focus stays in place when a notice is dismissed or the Jira list is loaded again.
- **Faster and leaner.** The ticket tree filters once typing pauses and redraws only the rows that changed. A comparison holds its texts only while it is in front, Claude sessions keep 3,000 lines of history, and the Python settings of a project are read without blocking the app.
- A long notice of a language server is shortened in the status bar instead of pushing the usage out of the window, and the note of the file tabs also shows above a comparison.
- The JavaScript of the terminal library now stays inside the sealed app archive.

### Deutsch

- **Auf der Festplatte geändert.** Ändert sich eine geöffnete Datei auf der Festplatte, zeigt der Hinweis auf Wunsch beide Fassungen nebeneinander, bevor man wählt, welche bleibt.
- **Git.** „Ausgewählte verwerfen …“ verwirft alle angehakten Änderungen mit einer einzigen Frage; der Inhalt kommt in den Papierkorb.
- **Claude-Kopien.** Ist die Sitzung einer Kopie beendet, bietet Endurance an, ihren Branch zusammenzuführen. Beim Entfernen einer Kopie steht da, was aus dem Branch geworden ist.
- **Screenreader und Tastatur.** Die Zeilen des Worktree-Fensters und des Ticket-Baums haben Namen und Zustände. Der Fokus bleibt, wo er war, wenn ein Hinweis geschlossen oder die Jira-Liste neu geladen wird.
- **Schneller und sparsamer.** Der Ticket-Baum filtert, sobald das Tippen pausiert, und zeichnet nur die Zeilen neu, die sich geändert haben. Ein Vergleich hält seine Texte nur, solange er vorne liegt, Claude-Sitzungen behalten 3.000 Zeilen Verlauf, und die Python-Einstellungen eines Projekts werden gelesen, ohne die App zu blockieren.
- Ein langer Hinweis eines Sprachservers wird in der Statusleiste gekürzt, statt die Verbrauchsanzeige aus dem Fenster zu schieben, und der Hinweis der Datei-Tabs steht auch über einem Vergleich.
- Das JavaScript der Terminal-Bibliothek bleibt jetzt im versiegelten App-Archiv.

## 1.9.0 - 2026-12-21

### English

**Install this version by hand once.** 1.8.0 and 1.8.1 find it but cannot download it. From 1.9.0 on the Mac app installs updates itself; on Windows and Linux the notice opens the download page, because those builds are not signed.

- **English interface.** Endurance speaks German and English. It follows the system; the menu "Darstellung" > "Sprache" ("View" > "Language") sets it by hand.
- **Trust for project folders.** Endurance asks before a folder may run code of its own (language servers with project settings, Python interpreters, Swift build servers). A clone is always asked about. Until you agree you can read, edit, search and use git.
- **Security.** Programs are never started from the project folder by their bare name, the quiet git fetch hands no credentials to a redirecting repository, the Markdown preview loads nothing from outside the project, network paths on Windows are refused, and the page and the app are hardened further.
- **Nothing gets lost.** Closing a project, the window or the app asks one question that names unsaved files, running jobs, Claude sessions and git work, with a button that saves everything first. A crashed page reloads, a damaged session file is kept as a copy, and untouched deleted files no longer count as unsaved.
- **Git.** A file that is staged in part is committed as staged. Conflicts can be marked as resolved, and a merge, rebase, cherry-pick or revert can be aborted from the changes. Push and pull can be cancelled, whole folders can be discarded (the content goes to the Trash), and the commit template is a setting per project.
- **Claude and terminals.** An ended session or terminal can be continued or restarted from its tab, and finished and failed sessions are shown and announced.
- **Keyboard.** F6 moves between the areas, also out of a terminal. F1 shows type, documentation and problem at the cursor, F8 goes to the next problem, Option+Command+Left (Alt+Left) goes back to where a jump started. The menu lists every shortcut, and the Help menu has an overview. A bare Backspace no longer closes or deletes anything; use Delete or Command+Backspace.
- **Accessibility.** Terminals and Claude sessions can be read by a screen reader, results and messages are announced, comparisons no longer rely on color alone, contrasts are higher, and the settings for contrast and reduced motion are followed.
- **View.** Font size from the menu, columns that fold away, usable at 200 % zoom, a window title with file and project, unfolded folders that survive a restart, and context menus in text fields, the editor and the Claude tabs. The version moved from the status bar into the memory view.
- **Faster.** Large file trees, search results and problem lists draw only what is in sight, far fewer git processes run, background work rests while the window is hidden, and the app starts with less script.
- Many smaller fixes, among them language servers that stayed behind after a restart, git locks after a failed commit, and freezes when closing on Windows.

### Deutsch

**Diese Version einmal von Hand installieren.** 1.8.0 und 1.8.1 finden sie, können sie aber nicht herunterladen. Ab 1.9.0 installiert die Mac-App Updates selbst; unter Windows und Linux öffnet der Hinweis die Download-Seite, weil diese Fassungen nicht signiert sind.

- **Englische Oberfläche.** Endurance spricht Deutsch und Englisch. Es folgt dem System; im Menü „Darstellung“ > „Sprache“ lässt sich die Sprache festlegen.
- **Vertrauen für Projektordner.** Endurance fragt, bevor ein Ordner eigenen Code ausführen darf (Sprachserver mit Projekteinstellungen, Python-Interpreter, Swift-Build-Server). Bei einem Klon fragt es immer. Bis dahin gehen Lesen, Bearbeiten, Suchen und Git.
- **Sicherheit.** Programme werden nie über ihren bloßen Namen aus dem Projektordner gestartet, der stille Git-Abruf gibt keine Zugangsdaten an ein umleitendes Repository, die Markdown-Vorschau lädt nichts von außerhalb des Projekts, Netzwerkpfade unter Windows werden abgelehnt, und Oberfläche und App sind weiter gehärtet.
- **Nichts geht verloren.** Beim Schließen eines Projekts, des Fensters oder der App kommt eine einzige Frage. Sie nennt ungespeicherte Dateien, laufende Aufgaben, Claude-Sitzungen und Git-Vorgänge und bietet an, zuerst alles zu speichern. Eine abgestürzte Oberfläche lädt neu, eine beschädigte Sitzungsdatei bleibt als Kopie erhalten, und unveränderte gelöschte Dateien gelten nicht mehr als ungespeichert.
- **Git.** Eine nur zum Teil vorgemerkte Datei wird so committet, wie sie vorgemerkt ist. Konflikte lassen sich als gelöst markieren, und Merge, Rebase, Cherry-Pick oder Revert lassen sich im Bereich „Änderungen“ abbrechen. Push und Pull sind abbrechbar, ganze Ordner lassen sich verwerfen (der Inhalt kommt in den Papierkorb), und die Commit-Vorlage ist eine Einstellung je Projekt.
- **Claude und Terminals.** Eine beendete Sitzung oder ein beendetes Terminal lässt sich aus dem Tab fortsetzen oder neu starten; fertige und fehlgeschlagene Sitzungen werden angezeigt und gemeldet.
- **Tastatur.** F6 wechselt zwischen den Bereichen, auch aus dem Terminal heraus. F1 zeigt Typ, Dokumentation und Problem an der Schreibmarke, F8 springt zum nächsten Problem, ⌥⌘← (Alt+←) zurück zur Stelle vor dem Sprung. Das Menü nennt jedes Kürzel, und unter „Hilfe“ gibt es eine Übersicht. Die bloße Rücktaste schließt und löscht nichts mehr; dafür gibt es Entfernen und ⌘⌫.
- **Barrierefreiheit.** Terminals und Claude-Sitzungen sind für Screenreader lesbar, Ergebnisse und Meldungen werden angesagt, Vergleiche verlassen sich nicht mehr allein auf Farbe, Kontraste sind höher, und die Einstellungen für Kontrast und reduzierte Bewegung werden beachtet.
- **Ansicht.** Schriftgröße über das Menü, einklappbare Spalten, bedienbar bei 200 % Zoom, Fenstertitel mit Datei und Projekt, aufgeklappte Ordner überstehen den Neustart, Kontextmenüs in Textfeldern, im Editor und an den Claude-Tabs. Die Version steht nicht mehr in der Statusleiste, sondern in der Speicheranzeige.
- **Schneller.** Große Dateibäume, Suchergebnisse und Problemlisten zeichnen nur, was zu sehen ist, es laufen deutlich weniger Git-Prozesse, Hintergrundarbeit ruht bei verdecktem Fenster, und die App startet mit weniger Skript.
- Viele kleinere Korrekturen, darunter Sprachserver, die nach einem Neustart zurückblieben, Git-Sperren nach einem gescheiterten Commit und das Einfrieren beim Schließen unter Windows.

## 1.8.1 - 2026-12-16

### English

- Windows is now checked in CI like macOS and Linux: lint, types and the unit tests, and most of the end-to-end specs, run there on every change. The specs Windows does not run yet, with the reason for each, are listed in `tests/e2e/windows-gaps.ts`.
- Windows fixes: Python environments are found in `Scripts\python.exe` and `~\` works in the Python interpreter setting, the branch list shows the folders of worktrees with Windows paths, cloning into an existing empty folder works, and file names longer than 255 characters are refused.

### Deutsch

- Windows wird in der CI jetzt wie macOS und Linux geprüft: Lint, Typen und die Unit-Tests sowie die meisten End-to-End-Specs laufen dort bei jeder Änderung. Die Specs, die Windows noch nicht ausführt, stehen mit Begründung in `tests/e2e/windows-gaps.ts`.
- Korrekturen unter Windows: Python-Umgebungen werden in `Scripts\python.exe` gefunden und `~\` funktioniert in der Einstellung des Python-Interpreters, die Branch-Liste zeigt die Ordner von Worktrees mit Windows-Pfaden, Klonen in einen vorhandenen leeren Ordner klappt, und Dateinamen über 255 Zeichen werden abgelehnt.

## 1.8.0 - 2026-12-14

### English

- Endurance looks for new versions: at the start, at most once a day (the interface was German only then; switch it off with "Automatisch nach Updates suchen" in the Endurance menu, on Windows and Linux under "Hilfe"), or at once with "Nach Updates suchen…". A new version shows its release notes; "Installieren und neu starten" downloads it, installs it and starts Endurance again, after asking if something still runs in a terminal or a Claude session. "Diese Version überspringen" keeps automatic checks quiet about it.
- This works from 1.8.0 on: update from 1.7.0 or older once by hand. The Mac app and the Windows installer update themselves, on Linux the AppImage does; the releases carry a zip of the Mac app and the update files `latest-mac.yml`, `latest.yml` and `latest-linux.yml` for this.
- Correction, added later: 1.8.0 and 1.8.1 find a new version but cannot download it, because the app lacks a file that the updater reads first. Install the version after 1.8.1 by hand once. From then on only the Mac app installs updates itself; the Windows installer and the AppImage are not signed, so there the notice opens the download page.

### Deutsch

- Endurance sucht nach neuen Versionen: beim Start, höchstens einmal am Tag (abschaltbar mit „Automatisch nach Updates suchen“ im Endurance-Menü, unter Windows und Linux unter „Hilfe“), oder sofort mit „Nach Updates suchen…“. Eine neue Version zeigt ihre Versionshinweise; „Installieren und neu starten“ lädt sie, installiert sie und startet Endurance neu, nachdem es gefragt hat, falls in einem Terminal oder einer Claude-Sitzung noch etwas läuft. „Diese Version überspringen“ lässt die automatische Suche zu ihr schweigen.
- Das geht ab 1.8.0: von 1.7.0 oder älter einmal von Hand aktualisieren. Die Mac-App und der Windows-Installer aktualisieren sich selbst, unter Linux das AppImage; dafür liegen den Releases ein Zip der Mac-App und die Update-Dateien `latest-mac.yml`, `latest.yml` und `latest-linux.yml` bei.
- Korrektur, nachträglich: 1.8.0 und 1.8.1 finden eine neue Version, können sie aber nicht herunterladen, weil der App eine Datei fehlt, die der Updater zuerst liest. Die Version nach 1.8.1 einmal von Hand installieren. Danach installiert nur die Mac-App Updates selbst; der Windows-Installer und das AppImage sind nicht signiert, dort öffnet der Hinweis die Download-Seite.

## 1.7.0 - 2026-12-14

### English

- Windows (x64) as an experimental platform: `Endurance_<version>_Windows-x64-setup.exe`. PowerShell terminals, Claude sessions, git and the usage display run there; CI builds the installer and checks the main steps on Windows, but not the full test suite yet. It is not signed, so SmartScreen warns: choose "More info", then "Run anyway". It needs Git for Windows, ripgrep for the search and Claude Code 2.1.139 or newer (native installation).
- On Windows, `Ctrl+V` pastes in the terminals and Claude sessions, as `Ctrl+Shift+V` does.
- Fixes: "Add to .gitignore" writes to the nested repository or submodule that holds the file, and expanded folders stay expanded while the project folder is gone for a moment.

### Deutsch

- Windows (x64) als experimentelle Plattform: `Endurance_<Version>_Windows-x64-setup.exe`. PowerShell-Terminals, Claude-Sitzungen, Git und die Verbrauchsanzeige laufen dort; die CI baut den Installer und prüft die wichtigsten Schritte auf Windows, aber noch nicht die ganze Testreihe. Er ist nicht signiert, deshalb warnt SmartScreen: „Weitere Informationen“, dann „Trotzdem ausführen“. Gebraucht werden Git for Windows, ripgrep für die Suche und Claude Code ab 2.1.139 (native Installation).
- Unter Windows fügt `Strg+V` in den Terminals und Claude-Sitzungen ein, wie auch `Strg+Umschalt+V`.
- Korrekturen: „Zu .gitignore hinzufügen“ schreibt in das eingebettete Repository oder Submodul, in dem die Datei liegt, und aufgeklappte Ordner bleiben aufgeklappt, während der Projektordner kurz fehlt.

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
