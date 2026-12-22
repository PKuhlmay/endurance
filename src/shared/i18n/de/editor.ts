/** German texts of the area "editor". Keys start with "editor.". */
export const editor = {
  // File tabs and their menu
  'editor.tab.list': 'Offene Dateien',
  'editor.tab.close': '{name} schließen',
  'editor.tab.unsaved': '(nicht gespeichert)',
  'editor.tab.deleted': '(gelöscht)',
  'editor.tab.attention': '(Hinweis)',
  'editor.tab.actions': 'Aktionen für {name}',
  'editor.tab.comparison': 'Vergleich',
  'editor.tab.comparisonOf': 'Vergleich von {path}',
  'editor.tab.comparisonInCommitOf': 'Vergleich im Commit {commit} von {path}',
  'editor.tab.closeComparison': '{name}: Vergleich schließen',
  'editor.tab.closeComparisonOfCommit': '{name}: Vergleich {commit} schließen',
  'editor.tabMenu.close': 'Schließen',
  'editor.tabMenu.closeOthers': 'Andere schließen',
  'editor.tabMenu.closeAll': 'Alle schließen',

  // Header and body of the editor area
  'editor.browserButton': 'Im Browser öffnen',
  'editor.pane.loading': 'Datei wird geladen …',
  'editor.pane.noFile': 'Keine Datei geöffnet.',
  'editor.viewSwitch.label': 'Ansicht',
  'editor.viewSwitch.text': 'Text',
  'editor.view.image': 'Bild',
  'editor.view.preview': 'Vorschau',
  'editor.markdown.preview': 'Vorschau von {name}',
  'editor.markdown.imageAlt': 'Bild: {alt}',
  'editor.language.plainText': 'Text',

  // Status bar
  'editor.status.serverRestarting': '{server} startet neu …',
  'editor.status.serverUnavailable': '{server} nicht verfügbar',
  'editor.status.serverUnavailableWith': '{server} nicht verfügbar: {notice}',
  'editor.status.cursor': 'Zeile {line}, Spalte {column}',

  // Why a file is not shown, and why it was not saved
  'editor.refusal.binary': 'Das ist eine Binärdatei. Endurance kann sie nicht bearbeiten.',
  'editor.refusal.notUtf8':
    'Diese Datei ist nicht in UTF-8 gespeichert. Endurance öffnet sie nicht, damit beim Speichern nichts verfälscht wird.',
  'editor.refusal.tooLarge': 'Diese Datei ist größer als {megabytes} MB und wird nicht geöffnet.',
  'editor.refusal.pictureTooLarge': 'Dieses Bild ist größer als {megabytes} MB und wird nicht geladen.',
  'editor.refusal.notAFile': 'Das ist keine normale Datei.',
  'editor.refusal.noAccess':
    'Kein Zugriff auf diese Datei: Sie ist nicht lesbar, liegt außerhalb des Projekts oder ist ein Verweis, der ins Leere führt.',
  'editor.refusal.missing': 'Diese Datei gibt es nicht (mehr).',
  'editor.saveFailure.readOnly': 'Die Datei ist schreibgeschützt.',
  'editor.saveFailure.noAccess':
    'Keine Berechtigung, oder die Datei liegt nicht (mehr) erreichbar innerhalb des Projekts.',
  'editor.saveFailure.notAFile': 'An diesem Pfad liegt keine normale Datei.',
  'editor.saveFailure.diskFull': 'Auf dem Datenträger ist kein Platz mehr.',
  'editor.saveFailure.busy': 'Ein anderes Programm hält die Datei gerade geöffnet.',
  'editor.saveFailure.tooLarge': 'Der Text ist zu groß, um ihn sicher zu speichern.',
  'editor.saveFailure.invalidText':
    'Der Text enthält ein ungültiges Zeichen (ein halbes Zeichenpaar) und lässt sich nicht als UTF-8 speichern.',
  'editor.saveFailure.unknown':
    'Unbekannter Fehler. Versuche es noch einmal; hilft das nicht, kopiere den Text und speichere ihn unter einem anderen Namen.',

  // The notice above a file whose disk state differs from the editor
  'editor.notice.changed':
    '„{name}“ wurde außerhalb von Endurance geändert, während hier ungespeicherte Änderungen waren. Welche Fassung soll gelten?',
  'editor.notice.deleted':
    '„{name}“ wurde außerhalb gelöscht oder umbenannt. Dein Text bleibt hier erhalten.',
  'editor.notice.trashed':
    '„{name}“ liegt im Papierkorb. Dein Text bleibt hier erhalten und lässt sich neu speichern.',
  'editor.notice.unreadable':
    '„{name}“ wurde außerhalb geändert und lässt sich nicht mehr anzeigen. {reason} Dein Text bleibt hier erhalten.',
  'editor.notice.recreate': 'Datei neu anlegen',
  'editor.notice.keepMine': 'Meine Fassung speichern',
  'editor.notice.keepMineHint': 'Ersetzt die Datei durch den Text im Editor',
  'editor.notice.showDiff': 'Unterschiede anzeigen',
  'editor.notice.showDiffHint':
    'Zeigt die Datei auf der Platte neben deinem Text im Editor. „Datei öffnen“ bringt dich hierher zurück.',
  'editor.notice.takeDisk': 'Fassung der Datei laden',
  'editor.notice.takeDiskHint':
    'Ersetzt den Text im Editor durch die Datei. ⌘Z holt deinen Text zurück.',
  'editor.notice.saveFailed': 'Speichern fehlgeschlagen. {reason}',
  'editor.notice.retrySave': 'Erneut versuchen',

  // The question before a tab with unsaved text closes
  'editor.prompt.saveTitle': 'Änderungen an „{name}“ speichern?',
  'editor.prompt.saveMessage': 'Ohne Speichern gehen die Änderungen verloren.',
  'editor.prompt.manyTitle': 'Änderungen an {count} Dateien speichern?',
  'editor.prompt.closeAnywayTitle': '„{name}“ trotzdem schließen?',
  'editor.prompt.closeAnywayMessage':
    'Die Datei wurde außerhalb geändert, gelöscht oder umbenannt. Willst du speichern, entscheide zuerst im Editor, welche Fassung gilt. Beim Verwerfen geht der Text des Editors verloren.',
  'editor.unsaved.discard': 'Verwerfen',
  'editor.unsaved.cancel': 'Abbrechen',
  'editor.unsaved.save': 'Speichern',

  // Image view
  'editor.image.failed': 'Das Bild lässt sich nicht anzeigen.',
  'editor.image.zoom': 'Zoom',
  'editor.image.zoomOut': 'Verkleinern',
  'editor.image.zoomIn': 'Vergrößern',
  'editor.image.fit': 'Einpassen',
  'editor.image.fitHint': 'In den Bereich einpassen',
  'editor.image.originalHint': 'Originalgröße',
  'editor.image.percent': '{percent} %',
  'editor.image.bytes': '{size} B',
  'editor.image.kilobytes': '{size} KB',
  'editor.image.megabytes': '{size} MB',
  'editor.image.pixels': '{width} × {height} px',
  'editor.image.name': 'Bild {file}',
  'editor.image.nameSized': 'Bild {file}, {width} × {height} Pixel',

  // Inside the code editor
  'editor.blame.label': 'Git Blame',
  'editor.packageScripts.run': 'Script {name} ausführen',

  // CodeMirror's own texts, keyed by what CodeMirror calls them in English (editor/german.ts)
  'editor.phrase.find': 'Suchen',
  'editor.phrase.replaceWith': 'Ersetzen durch',
  'editor.phrase.next': 'Nächste',
  'editor.phrase.previous': 'Vorherige',
  'editor.phrase.all': 'Alle',
  'editor.phrase.matchCase': 'Groß-/Kleinschreibung',
  'editor.phrase.regexp': 'Regulärer Ausdruck',
  'editor.phrase.byWord': 'Ganze Wörter',
  'editor.phrase.replace': 'Ersetzen',
  'editor.phrase.replaceAll': 'Alle ersetzen',
  'editor.phrase.close': 'Schließen',
  'editor.phrase.currentMatch': 'Aktueller Treffer',
  'editor.phrase.onLine': 'in Zeile',
  'editor.phrase.replacedMatches': '$ Treffer ersetzt',
  'editor.phrase.replacedMatchOnLine': 'Treffer in Zeile $ ersetzt',
  'editor.phrase.goToLine': 'Gehe zu Zeile',
  'editor.phrase.go': 'Los',
  'editor.phrase.controlCharacter': 'Steuerzeichen',
  'editor.phrase.selectionDeleted': 'Auswahl gelöscht',
  'editor.phrase.completions': 'Vorschläge',
  'editor.phrase.diagnostics': 'Probleme',
  'editor.phrase.noDiagnostics': 'Keine Probleme',
  'editor.phrase.newName': 'Neuer Name',
  'editor.phrase.rename': 'Umbenennen',
  'editor.phrase.referenceList': 'Liste der Verwendungen',
  'editor.phrase.foldedLines': 'Eingeklappte Zeilen',
  'editor.phrase.unfoldedLines': 'Ausgeklappte Zeilen',
  'editor.phrase.to': 'bis',
  'editor.phrase.foldedCode': 'eingeklappter Code',
  'editor.phrase.unfold': 'Ausklappen',
  'editor.phrase.foldLine': 'Zeile einklappen',
  'editor.phrase.unfoldLine': 'Zeile ausklappen',
  'editor.phrase.formatFailed': 'Formatieren fehlgeschlagen',
  'editor.phrase.renameFailed': 'Umbenennen fehlgeschlagen',
  'editor.phrase.signatureFailed': 'Parameterhilfe fehlgeschlagen',
  'editor.phrase.definitionFailed': 'Suche nach der Definition fehlgeschlagen',
  'editor.phrase.referencesFailed': 'Suche nach Verwendungen fehlgeschlagen',

  // The native question when the page would unload with unsaved text (src/main/editor/unload.ts)
  'editor.main.discardMessage': 'Ungespeicherte Änderungen verwerfen?',
  'editor.main.discardDetail':
    'Mindestens eine Datei ist nicht gespeichert. Beim Schließen, Beenden oder Neuladen geht dieser Text verloren. Willst du speichern, wähle „Abbrechen“ und speichere zuerst.',
} as const
