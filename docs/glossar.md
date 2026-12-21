# Glossar und Schreibweisen

Welche Wörter Endurance für eine Sache benutzt, wie es die Person anspricht und wie Lade-,
Leer- und Statustexte lauten (IDE-198). Die Quelle ist das Wörterbuch `src/shared/i18n/{de,en}`;
`tests/unit/glossary.test.ts` prüft die wichtigsten Regeln gegen dieses Wörterbuch. Ein neuer Text
folgt dieser Seite. Gilt eine Regel nicht mehr, ändert man sie hier und im Test zugleich.

## Begriffe

| Sache | Deutsch | Englisch | Nicht |
|---|---|---|---|
| Ein Git-Zweig | **Zweig** | branch | „Branch" in einem deutschen Text |
| Zweig auf dem Server | „Zweig origin/main auf dem Server" | remote branch `origin/main` | „Remote-Branch" |
| Zweig ohne Gegenstück auf dem Server | „hat noch kein Gegenstück auf dem Server" | has no counterpart on the server yet | den Namen des Knopfs wiederholen |
| Ein weiteres Arbeitsverzeichnis desselben Repos (`git worktree`) | **Kopie**, Plural **Kopien** | copy, copies | „Arbeitskopie" (das heißt in anderen Werkzeugen etwas anderes) |
| … in der Überschrift des Bereichs | „Kopien (Worktrees)" | Copies (worktrees) | |
| … in einem Git-Befehl in Anführungszeichen | `git worktree …` | `git worktree …` | |
| Eine Zeile der Änderungsliste | **Änderung**, Plural **Änderungen** | change, changes | „Datei" für die Zeile |
| Eine Datei als Datei (Verwerfen, Suche, Papierkorb) | **Datei**, Plural **Dateien** | file, files | |
| Ein Fehler oder eine Warnung des Sprachservers | **Problem** (Bereich „Probleme") | problem | „Diagnose" |
| Alle Stellen, die ein Symbol benutzen | **Verwendungen** | usages | „Referenzen" |
| Ein Git-Stand | **Commit** (Nomen und Verb) | commit | |
| Die laufende Claude-Sitzung | **Sitzung** | session | |

Für die Zeilen der Änderungsliste zählt Endurance also immer „Änderungen": „3 Änderungen",
„2 von 5 Änderungen". Eine Änderung kann ein Ordner voller Dateien sein, eine umbenannte Datei ist
eine Änderung; mit „Dateien" wäre die Zahl in beiden Fällen falsch.

## Anrede

- **Du**, nie „Sie".
- Eine Anweisung ist ein Imperativ im Du: „Bitte gib die E-Mail-Adresse ein.", „Speichere die
  Datei zuerst oder schließe sie.", „Verwirf zuerst diese Änderung." Nicht: „Bitte die E-Mail-Adresse
  eintragen." und nicht „Erst speichern."
- Beschriftungen von Knöpfen, Menüeinträgen und Feldern sind Nomen oder Infinitive („Als gelöst
  markieren", „Zweig anlegen"), kein Du.
- Ein Hinweis, der nur sagt, was los ist, bleibt im Passiv oder Präsens: „Der Stand wird geladen …".
- Eine Taste steht nicht im Text, sondern kommt aus `shortcuts.ts` als `{shortcut}`
  (`shortcutKeys('findUsages')`). So stimmt sie auf Windows und Linux auch.

## Ladetexte

Form: **„<Gegenstand> wird/werden geladen …"**, mit einem Leerzeichen vor den drei Punkten
(das Zeichen „…", nicht drei Punkte).

| Fall | Text |
|---|---|
| Etwas wird geholt | „Wird geladen …", „Der Stand wird geladen …", „Zweige werden geladen …", „Kopien werden geladen …" |
| Eine Suche läuft | „Suche läuft …" |
| Eine Aktion läuft | „Commit läuft …", „Push läuft …", „Wird angelegt …", „Wird installiert …" |
| Mit Fortschritt | „Wird geladen … 40 %" (Leerzeichen vor `%`) |

Nicht: „Lädt …", „Sucht …", „wird gelesen" (Dateien werden geladen, nicht gelesen).
**Ausnahme ohne Leerzeichen:** Menüeinträge und Namen in der Tastaturübersicht, die einen Dialog
öffnen („Öffnen…", „Nach Updates suchen…"). Das ist die Konvention des Systems.

## Leere Zustände

- In einem Bereich ist ein leerer Zustand ein **vollständiger Satz mit Punkt**: „Keine Fehler
  gemeldet.", „Keine Treffer.", „Keine Datei geöffnet."
- Eine kurze Beschriftung (Statusleiste, Ansage für den Screenreader, Chip) hat **keinen** Punkt.
- Wo der leere Zustand etwas bedeuten kann, was die Person tun kann, sagt der Text es:
  „Es läuft kein Sprachserver, …" statt nur „Keine Fehler gemeldet." (siehe unten, offen).

## Statusbuchstaben der Änderungsliste

| Zustand | Buchstabe de | Buchstabe en | Wort (Tooltip, Name für den Screenreader) |
|---|---|---|---|
| geändert | M | M | geändert / modified |
| neu | N | N | neu / new |
| gelöscht | D | D | gelöscht / deleted |
| umbenannt | R | R | umbenannt / renamed |
| Konflikt | K | C | Konflikt / conflict |

M, D und R sind die Buchstaben von Git selbst. N (neu) und K (Konflikt) sind deutsch; die
englische Oberfläche hat C. **Entscheidung:** Es gibt keine sichtbare Legende. Der Buchstabe ist
nur ein Kürzel, die Bedeutung steht als Wort im Tooltip und im zugänglichen Namen der Zeile.
Wer die Buchstaben von Git kennt, liest sie richtig; wer sie nicht kennt, hält den Mauszeiger auf
die Zeile. Eine Legende käme nur dazu, wenn Nutzer danach fragen.

## Was das Wörterbuch nicht regelt

- Das Aussehen und die Reihenfolge von Menüs: `docs/tastatur-und-barrierefreiheit.md`.
- Wie ein Text in den Code kommt (Schlüssel, Plural, Platzhalter): `docs/architecture.md`,
  Abschnitt „Texts".

## Offen für die Komponenten

Diese Texte hängen an Komponenten, die andere Helfer umbauen, und sind hier nur festgehalten:

- „Keine Fehler gemeldet." sagt nicht, dass noch kein Sprachserver läuft (`ProblemsPane.vue`).
- Der Hinweis „Rückschritt- oder Entfernen-Taste schließt das Projekt." (`projects.tabs.keys`)
  und die Tasten in `FileTree.vue`, `ChangeList.vue`, `DiffView.vue` und `path-menu.ts`, die als
  Zeichen (`⌘⌫`, `⇧F7`, `⇧⌘C`) im Code stehen, sollen über `shortcutKeys(...)` laufen.
