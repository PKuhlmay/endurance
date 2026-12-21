# Tastatur und Barrierefreiheit

Endurance lässt sich ohne Maus bedienen. Diese Seite sagt, wie. Dieselben Tasten stehen in der
App unter **Hilfe → Tastaturübersicht**, und jede Funktion mit einer Taste steht auch im Menü,
das sie ausführt. Alle drei Stellen lesen eine einzige Liste (`src/shared/shortcuts.ts`); ein Test
prüft, dass Menü und diese Seite zu ihr passen.

Auf einem Mac heißt die Haupttaste ⌘, auf Windows und Linux Strg. Das Zeichen ⌃ ist die
Control-Taste, auch auf dem Mac.

## Wie man sich bewegt

- **F6 / Umschalt+F6** springt zum nächsten / vorigen Bereich: Projekt-Tabs, Werkzeugleiste,
  Dateien, Änderungen, Editor, Terminal, Git-Log, Claude, Statusleiste. Ein Bereich ohne Inhalt
  wird übersprungen. Die Taste geht auch aus einem Terminal heraus; das Terminal gibt sie nicht
  an sein Programm weiter.
- **Die linke und die rechte Spalte** (Dateien und Änderungen, Claude) lassen sich einklappen: mit
  den Tasten der Tabelle, mit den beiden Knöpfen am Fuß der Werkzeugleiste oder im Menü
  Darstellung. Bei großem Zoom in einem kleinen Fenster schafft das Platz für den Editor. Eine
  eingeklappte Spalte behält ihre Breite, und der Zustand bleibt nach einem Neustart. Wer etwas in
  ihr öffnet (die Suche, „Verwendungen“, eine Claude-Sitzung), klappt sie wieder aus; auch F6
  stoppt an einer eingeklappten Spalte und klappt sie aus. Der Fokus bleibt nie in einer
  eingeklappten Spalte: er geht in den Editor.
- **Die Schriftgröße** von Editor und Terminal stellt man im Menü Darstellung ein: „Schrift größer“,
  „Schrift kleiner“, „Schrift auf Standardgröße“ (ein Pixel pro Schritt, 8 bis 32 Pixel, Standard
  13). Eine Regel für alle drei: ist der Fokus in einem Terminal oder einer Claude-Sitzung,
  gilt es für alle Terminals und Claude-Sitzungen; überall sonst für den Editor. Die App sagt
  die neue Größe an. Die Größen bleiben nach einem Neustart. Den Zoom der ganzen Oberfläche
  (Darstellung → Vergrößern, Verkleinern, Originalgröße) behält Chromium von selbst.
- **Strg+Tab** und **Strg+Bild ↓ / Bild ↑** wechseln den Datei-Tab und das Projekt, auch auf dem Mac
  mit der Control-Taste.
- **Tab** geht durch die Bedienelemente eines Bereichs. In einem Terminal und in einer
  Claude-Sitzung gehört Tab dem Programm; dort führt F6 hinaus.
- **Im Editor** rückt Tab ein. Zum Verlassen **Esc, dann Tab** drücken (zurück mit Umschalt+Tab). Wer
  Tab dauerhaft zum Wechseln des Fokus haben will, schaltet das mit der Taste in der Tabelle ein.
  Das steht auch in der Beschreibung des Editors, die ein Screenreader vorliest.
- Listen (Dateibaum, Änderungen, Log, Treffer) bedient man mit den Pfeiltasten; Enter öffnet.
  Escape schließt einen Dialog oder ein Fenster.

## Was früher nur mit der Maus ging

- **Typ, Dokumentation und Text eines Problems** an der Schreibmarke: **F1**. Mit **F8 / Umschalt+F8**
  geht die Schreibmarke zum nächsten / vorigen Problem und zeigt dessen Text. Der Text wird auch
  vorgelesen; Esc schließt ihn.
- **Ein Script aus package.json starten**: die Schreibmarke in die Zeile des Scripts setzen und die
  Taste in der Tabelle drücken (das grüne Symbol am Rand ist nur für die Maus).
- **Den Commit einer Zeile aus der Blame-Spalte öffnen**: Blame im Menü Darstellung einschalten,
  die Schreibmarke in die Zeile setzen, Taste drücken. Der Commit erscheint im Git-Log, und der
  Screenreader nennt Autor, Zeit und Nachricht.
- **Eine HTML-Seite aus der Terminal-Ausgabe öffnen**: **F9** öffnet den letzten Pfad zu einer
  HTML-Datei in dem Terminal, in dem der Fokus steht, sonst im ersten sichtbaren mit einem Pfad.
- **Alle Zeilen zeigen** in der Vergleichsansicht ist ein Knopf; er ist mit Tab zu erreichen.
- **Das Menü des Projektordners** in einem leeren Dateibaum: der Baum hält dann selbst den Fokus
  (F6 führt hin), und die Menütaste oder Umschalt+F10 öffnet das Menü mit „Neue Datei“, „Neuer
  Ordner“ und den anderen Einträgen.
- **Das Menü eines Textfelds und des Editors** (Ausschneiden, Kopieren, Einfügen, Alles auswählen):
  Rechtsklick, oder mit der Tastatur die Menütaste oder Umschalt+F10, wenn der Fokus im Feld ist. Es
  öffnet sich an der Schreibmarke. Markierter Text, den man nicht ändern kann (Vorschau, Vergleich),
  bietet nur „Kopieren“. Im Terminal gibt es dieses Menü nicht.
- **Die Größe eines schwebenden Fensters** (Git-Zweige, Claude-Sitzungen, Jira): der Knopf „Größe
  ändern“ im Kopf des Fensters. Mit den Pfeiltasten bewegt man die untere rechte Ecke, mit Umschalt
  in großen Schritten; die neue Größe wird angesagt.

## Alle Tasten

Die Spalte „Wo“ sagt, wo die Taste gilt. Dieselbe Taste kann an verschiedenen Orten Verschiedenes
tun: Umschalt+F6 ist im Editor „Symbol umbenennen“ und sonst „Voriger Bereich“.

| Funktion | macOS | Windows und Linux | Wo |
|---|---|---|---|
| Speichern | ⌘S | Strg+S | Im ganzen Fenster |
| Datei in den Papierkorb legen | ⌘⌫ | Strg+Rückschritt | Im Dateibaum |
| Tab schließen | ⌘W | Strg+W | Im ganzen Fenster |
| Fenster schließen | ⇧⌘W | Strg+Umschalt+W | Im ganzen Fenster |
| Datei suchen… | ⌘P | Strg+P | Im ganzen Fenster |
| Im Projekt suchen… | ⇧⌘F | Strg+Umschalt+F | Im ganzen Fenster |
| Relativen Pfad kopieren | ⇧⌘C | Strg+Umschalt+C | Im ganzen Fenster |
| Terminal- oder Claude-Tab umbenennen | F2 | F2 | Auf einem Terminal- oder Claude-Tab |
| Projekt schließen | ⌦ | Entf | Auf einem Projekt-Tab |
| Neu laden | ⌘R | Strg+R | Im ganzen Fenster |
| Neu laden ohne Cache | ⇧⌘R | Strg+Umschalt+R | Im ganzen Fenster |
| Nächster Bereich | F6 | F6 | Im ganzen Fenster |
| Voriger Bereich | ⇧F6 | Umschalt+F6 | Im ganzen Fenster |
| Nächster Datei-Tab | ⌃Tab | Strg+Tab | Im ganzen Fenster |
| Voriger Datei-Tab | ⌃⇧Tab | Strg+Umschalt+Tab | Im ganzen Fenster |
| Nächstes Projekt | ⌃Bild ↓ | Strg+Bild ↓ | Im ganzen Fenster |
| Voriges Projekt | ⌃Bild ↑ | Strg+Bild ↑ | Im ganzen Fenster |
| Linke Spalte (Dateien) ein- und ausblenden | ⇧⌘E | Strg+Umschalt+E | Im ganzen Fenster |
| Rechte Spalte (Claude) ein- und ausblenden | ⇧⌘J | Strg+Umschalt+J | Im ganzen Fenster |
| Schrift größer | Nur im Menü Darstellung: wirkt aufs Terminal, wenn der Fokus in einem Terminal oder einer Claude-Sitzung ist, sonst auf den Editor | wie auf dem Mac | Im ganzen Fenster |
| Schrift kleiner | Nur im Menü Darstellung: wirkt aufs Terminal, wenn der Fokus in einem Terminal oder einer Claude-Sitzung ist, sonst auf den Editor | wie auf dem Mac | Im ganzen Fenster |
| Schrift auf Standardgröße | Nur im Menü Darstellung: wirkt aufs Terminal, wenn der Fokus in einem Terminal oder einer Claude-Sitzung ist, sonst auf den Editor | wie auf dem Mac | Im ganzen Fenster |
| Zur Definition springen | ⌘B | Strg+B | Im Editor |
| Zurück zur Stelle vor dem Sprung | ⌥⌘← | Alt+← | Im Editor |
| Verwendungen suchen | ⌥F7 | Alt+F7 | Im Editor |
| Symbol umbenennen | ⇧F6 | Umschalt+F6 | Im Editor |
| Info an der Schreibmarke: Typ, Dokumentation, Text des Problems | F1 | F1 | Im Editor |
| Nächstes Problem, mit seinem Text | F8 | F8 | Im Editor |
| Voriges Problem, mit seinem Text | ⇧F8 | Umschalt+F8 | Im Editor |
| Script dieser Zeile ausführen (package.json) | ⇧⌘F10 | Strg+Umschalt+F10 | Im Editor |
| Commit dieser Zeile zeigen (Blame) | ⇧⌘F9 | Strg+Umschalt+F9 | Im Editor |
| Editor verlassen, ohne die Maus | Esc, dann Tab | Esc, dann Tab | Im Editor |
| Tab wechselt den Fokus, statt einzurücken (ein- und ausschalten) | ⌥⇧M | Strg+M | Im Editor |
| Zweig wechseln… | ⇧⌘B | Strg+Umschalt+B | Im ganzen Fenster |
| Commit ausführen | ⌘↩ | Strg+Eingabe | Im Feld der Commit-Nachricht |
| Änderung verwerfen | ⌘⌫ | Strg+Rückschritt | In der Liste der Änderungen |
| Nächste Änderung im Vergleich | F7 | F7 | In der Vergleichsansicht |
| Vorige Änderung im Vergleich | ⇧F7 | Umschalt+F7 | In der Vergleichsansicht |
| Alle Zeilen zeigen | Mit Tab zum Knopf „Alle Zeilen zeigen“ in der Vergleichsleiste, dann Leertaste | wie auf dem Mac | In der Vergleichsansicht |
| Letzten HTML-Pfad im Terminal öffnen | F9 | F9 | Im ganzen Fenster |

Dazu kommen die Tasten des Systems, die im Menü stehen: Widerrufen, Kopieren, Einfügen, Zoom,
Vollbild, Beenden. Die Suche im Editor und die Cursor-Tasten sind die von CodeMirror.

## Das Menü

Die Funktionen mit einer Taste sind auf die Menüs verteilt: Ablage (unter Windows und Linux „Datei“), Bearbeiten, Darstellung,
Gehe zu, Code, Git, Fenster, Hilfe. Ein Menüeintrag macht dasselbe wie die Taste, dort, wo der
Fokus ist: „Datei in den Papierkorb legen“ wirkt auf die Datei im Dateibaum, in der der Fokus
steht. Wo eine Funktion gerade nicht passt, sagt die App es mit einer Ansage („… geht hier gerade
nicht“), statt still nichts zu tun. Auf Windows und Linux öffnet die Alt-Taste die Menüleiste.

## Screenreader

- **Terminal und Claude-Sitzungen** zeichnet xterm.js auf eine Fläche, die ein Screenreader nicht
  liest. Mit dem **Screenreader-Modus** (Menü Darstellung; er schaltet sich ein, wenn das System
  einen Screenreader meldet) führt das Terminal eine Textkopie des Bildschirms.
- Ansagen („Gespeichert“, Anzahl der Treffer, der Text eines Problems) kommen über zwei dauerhafte
  Live-Regionen.
- Die Schreibweise der Tasten in den Beschreibungen der Knöpfe (`aria-keyshortcuts`) folgt der
  Plattform: Meta auf dem Mac, Control sonst.

## Bekannte Lücken

- Das Menü des Projektordners öffnet sich nur im **leeren** Dateibaum per Tastatur. In einem Baum
  mit Einträgen gibt es dafür weiter nur den Rechtsklick auf die freie Fläche; die Menüs der
  Einträge öffnen sich mit der Menütaste oder Umschalt+F10.
- Alt+F7 (Verwendungen) kann unter GNOME vom Fenstermanager belegt sein; dann hilft das Menü Code.
- Die Menüleiste eines Mac zeigt als Programmnamen den Namen des Pakets, „Endurance IDE“; die
  Einträge darin heißen „Endurance“.
- Nicht mit einem Screenreader (VoiceOver, NVDA, Orca) geprüft; die Hinweise oben sind aus dem
  Code und den Tests abgeleitet.
