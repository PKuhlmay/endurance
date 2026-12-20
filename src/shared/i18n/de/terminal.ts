/** German texts of the area "terminal". Keys start with "terminal.". */
export const terminal = {
  'terminal.pane.title': 'Terminal',
  'terminal.pane.empty': 'Noch kein Terminal.',
  'terminal.pane.new': 'Neues Terminal',
  'terminal.tabs.label': 'Offene Terminals',
  'terminal.tab.nameField': 'Name des Terminals',
  'terminal.tab.close': '{title} schließen',
  'terminal.tab.renameHint': 'Umbenennen mit Doppelklick oder F2',
  'terminal.tab.ended': 'beendet',
  'terminal.tab.notStarted': 'nicht gestartet',
  'terminal.menu.label': 'Aktionen für {title}',
  'terminal.menu.rename': 'Umbenennen',
  'terminal.menu.close': 'Schließen',
  // An ended terminal can be started again from its tab (IDE-194)
  'terminal.restart.shell': 'Neu starten',
  'terminal.restart.script': 'Erneut ausführen',
  'terminal.ended.text': '„{title}“ ist beendet.',
  'terminal.ended.notStarted': '„{title}“ wurde nicht gestartet.',
  'terminal.shell': 'Shell',
  // The input of a terminal or a Claude session, for screen readers (IDE-166, IDE-167).
  'terminal.input.label': 'Terminal-Eingabe: {title}',
  'terminal.input.description':
    'Tab gehört dem Programm. Mit F6 geht es zum nächsten Bereich, mit Umschalt+F6 zum vorigen.',
  'terminal.exit.code': 'Prozess beendet (Code {code})',
  'terminal.exit.signal': 'Prozess durch Signal {signal} beendet',
  'terminal.error.notStarted': 'Das Programm konnte nicht gestartet werden.',
  'terminal.error.closeFailed': 'Das Terminal konnte nicht geschlossen werden.',
  'terminal.link.dismiss': 'Hinweis schließen',
  'terminal.link.missing': '„{name}“ ist nicht mehr da.',
  'terminal.link.denied': '„{name}“ darf nicht gelesen werden.',
  'terminal.link.failed': '„{name}“ konnte nicht geöffnet werden.',

  // --- Native questions of the main process, before something with a running job goes ---------
  'terminal.main.question.terminal': 'Terminal schließen?',
  'terminal.main.question.session': 'Claude-Sitzung schließen?',
  'terminal.main.question.project': '„{name}“ schließen?',
  'terminal.main.question.quit': 'Endurance beenden?',
  'terminal.main.question.reload': 'Fenster neu laden?',
  'terminal.main.question.update': 'Endurance für das Update neu starten?',
  'terminal.main.proceed.quit': 'Beenden',
  'terminal.main.proceed.reload': 'Neu laden',
  'terminal.main.proceed.restart': 'Neu starten',
  // The page that a click on a path in the output would open lies outside of every project (IDE-139).
  'terminal.main.question.html': 'Seite außerhalb der Projekte öffnen?',
  'terminal.main.htmlDetail':
    'Ein Programm im Terminal nennt diese Seite:\n{path}\n\nSie öffnet im Standardbrowser. Nur öffnen, wenn die Seite vertrauenswürdig ist.',
  'terminal.main.proceed.html': 'Öffnen',
  'terminal.main.jobName': '„{job}“',
  'terminal.main.jobs': {
    one: 'Im Terminal läuft noch {names}. Der Prozess wird dabei beendet.',
    other: 'In {count} Terminals laufen noch Prozesse: {names}. Sie werden dabei beendet.',
  },
  'terminal.main.sessionName': '„{title}“',
  'terminal.main.sessionNameIn': '„{title}“ ({project})',
  'terminal.main.sessionRuns':
    '{names} läuft noch. Claude wird dabei beendet, die Sitzung wird nicht wiederhergestellt.',
  // What becomes of the sessions differs: after a quit and a restart for an update they come back
  // if the projects are reopened (below: they do not), after a reload they do, and after the
  // project is closed they do not (IDE-191, IDE-194).
  'terminal.main.sessions': {
    one: 'Die Claude-Sitzung {names} läuft noch. Sie wird dabei beendet und beim nächsten Start fortgesetzt.',
    other:
      '{count} Claude-Sitzungen laufen noch: {names}. Sie werden dabei beendet und beim nächsten Start fortgesetzt.',
  },
  'terminal.main.sessionsNotRestored': {
    one: 'Die Claude-Sitzung {names} läuft noch. Sie wird dabei beendet und beim nächsten Start nicht wiederhergestellt: Dann werden die Projekte vom letzten Mal nicht wieder geöffnet.',
    other:
      '{count} Claude-Sitzungen laufen noch: {names}. Sie werden dabei beendet und beim nächsten Start nicht wiederhergestellt: Dann werden die Projekte vom letzten Mal nicht wieder geöffnet.',
  },
  'terminal.main.sessionsReload': {
    one: 'Die Claude-Sitzung {names} läuft noch. Sie wird dabei beendet und danach fortgesetzt.',
    other:
      '{count} Claude-Sitzungen laufen noch: {names}. Sie werden dabei beendet und danach fortgesetzt.',
  },
  'terminal.main.sessionsForgotten': {
    one: 'Die Claude-Sitzung {names} läuft noch. Sie wird dabei beendet und nicht wiederhergestellt.',
    other:
      '{count} Claude-Sitzungen laufen noch: {names}. Sie werden dabei beendet und nicht wiederhergestellt.',
  },
  // One question for a project, the window and quitting (IDE-192): unsaved text and a git
  // operation are in it, too, and "Alle speichern und …" saves before it goes on.
  'terminal.main.unsaved': {
    one: 'Nicht gespeichert: {names}. Der Text geht verloren, wenn er nicht gespeichert wird.',
    other:
      '{count} Dateien sind nicht gespeichert: {names}. Der Text geht verloren, wenn er nicht gespeichert wird.',
  },
  'terminal.main.unsavedName': '{file}',
  'terminal.main.unsavedNameIn': '{file} ({project})',
  'terminal.main.unsavedMore': '{names} und {more} weitere',
  'terminal.main.projectName': '„{name}“',
  'terminal.main.git': {
    one: 'In {names} läuft ein Git-Vorgang (Push, Pull oder Commit). Er wird abgebrochen; ein unterbrochener Pull kann das Repository mitten im Rebase lassen.',
    other:
      'In {count} Projekten laufen Git-Vorgänge (Push, Pull oder Commit): {names}. Sie werden abgebrochen; ein unterbrochener Pull kann das Repository mitten im Rebase lassen.',
  },
  'terminal.main.proceed.discardClose': 'Ohne Speichern schließen',
  'terminal.main.proceed.discardQuit': 'Ohne Speichern beenden',
  'terminal.main.proceed.saveClose': 'Alle speichern und schließen',
  'terminal.main.proceed.saveQuit': 'Alle speichern und beenden',
} as const
