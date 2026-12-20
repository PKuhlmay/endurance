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
  'terminal.main.jobName': '„{job}“',
  'terminal.main.jobs': {
    one: 'Im Terminal läuft noch {names}. Der Prozess wird dabei beendet.',
    other: 'In {count} Terminals laufen noch Prozesse: {names}. Sie werden dabei beendet.',
  },
  'terminal.main.sessionName': '„{title}“',
  'terminal.main.sessionNameIn': '„{title}“ ({project})',
  'terminal.main.sessionRuns':
    '{names} läuft noch. Claude wird dabei beendet, die Sitzung wird nicht wiederhergestellt.',
  // Was aus den Sitzungen wird, ist verschieden: Nach Beenden, Neustart fürs Update und Neuladen
  // kommen sie wieder, nach dem Schließen des Projekts nicht (IDE-191).
  'terminal.main.sessions': {
    one: 'Die Claude-Sitzung {names} läuft noch. Sie wird dabei beendet und beim nächsten Start fortgesetzt.',
    other:
      '{count} Claude-Sitzungen laufen noch: {names}. Sie werden dabei beendet und beim nächsten Start fortgesetzt.',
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
} as const
