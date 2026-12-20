/** German texts of the area "claude". Keys start with "claude.". */
export const claude = {
  // The column of a project's Claude sessions
  'claude.pane.title': 'Claude',
  'claude.pane.newSession': 'Neue Claude-Sitzung',
  'claude.pane.newSessionHere': 'Neue Claude-Sitzung im Projektordner',
  'claude.pane.newCopySession': 'Neue Sitzung in eigener Kopie',
  'claude.pane.newCopySessionHere': 'Neue Claude-Sitzung in eigener Kopie, auf eigenem Zweig',
  'claude.pane.notInstalled':
    'Claude Code ist nicht installiert: Im Suchpfad deiner Shell gibt es kein Programm „claude“.',
  'claude.pane.retry': 'Erneut versuchen',
  'claude.pane.understood': 'Verstanden',
  'claude.pane.copyName': 'Eigene Kopie „{name}“ · {branch}',
  'claude.pane.copyHint': 'Editor und Terminal bleiben im Projektordner.',
  'claude.pane.openCopy': 'Kopie als Projekt öffnen',
  'claude.pane.empty': 'Noch keine Claude-Sitzung.',
  'claude.pane.start': 'Sitzung starten',
  'claude.pane.startInCopy': 'In eigener Kopie …',
  'claude.pane.creating': 'Sitzung wird angelegt …',

  // Where a copy is: a branch, or none
  'claude.branch.on': 'Zweig {branch}',
  'claude.branch.none': 'auf keinem Zweig',

  // The form for a session in a copy of its own
  'claude.copyForm.title': 'Neue Sitzung in eigener Kopie',
  'claude.copyForm.name': 'Name der Kopie',
  'claude.copyForm.namePlaceholder': '<Name>',
  'claude.copyForm.hint':
    'Der Ordner {folder} entsteht neben dem Projekt, auf dem neuen Zweig {branch}. Die Kopie beginnt beim letzten Commit: Nicht Committetes und ignorierte Dateien wie .env oder node_modules fehlen darin.',
  'claude.copyForm.busy': 'Kopie wird angelegt …',
  'claude.copyForm.submit': 'Kopie anlegen und starten',
  'claude.copyForm.cancel': 'Abbrechen',

  // The tabs of the sessions
  'claude.tabs.label': 'Offene Claude-Sitzungen',
  'claude.tab.nameField': 'Name der Sitzung',
  'claude.tab.close': '{title} schließen',
  'claude.tab.renameHint': 'Umbenennen mit Doppelklick oder F2',
  'claude.tab.hover': '{status}. {hint}',
  'claude.tab.notStarted': 'nicht gestartet',
  'claude.tab.ended': 'beendet',
  'claude.tab.endedWithSignal': 'beendet (Signal {signal})',
  'claude.tab.endedWithCode': 'beendet (Code {code})',

  // What claude is doing
  'claude.phase.starting': 'startet',
  'claude.phase.idle': 'bereit',
  'claude.phase.working': 'arbeitet',
  'claude.phase.waiting': 'wartet auf dich',
  'claude.phase.done': 'fertig',
  'claude.phase.error': 'Fehler',
  'claude.phase.ended': 'beendet',
  'claude.phase.withReason': '{phase} ({reason})',
  'claude.reason.permission': 'Erlaubnis',
  'claude.reason.question': 'Rückfrage',
  'claude.reason.plan': 'Plan prüfen',
  'claude.reason.auth': 'Anmeldung',

  // The one word for a project
  'claude.indicator.working': 'Claude arbeitet',
  'claude.indicator.waiting': 'wartet auf dich',
  'claude.indicator.waitingMany': {
    one: '{count} Sitzung wartet auf dich',
    other: '{count} Sitzungen warten auf dich',
  },

  // The status bar
  'claude.summary.running': {
    one: '{count} Claude-Sitzung',
    other: '{count} Claude-Sitzungen',
  },
  'claude.summary.waiting': {
    one: '{total}, {count} wartet in {projects}',
    other: '{total}, {count} warten in {projects}',
  },
  'claude.copyStatus.here': 'Kopie „{name}“ von {source} · {branch}',
  'claude.copyStatus.there': '„{title}“ läuft in Kopie „{name}“ ({branch})',
  'claude.copyStatus.projectFolder': 'Projektordner',
  'claude.copyStatus.line': 'Editor und Terminal: {parts}',

  // The list behind the status bar
  'claude.sessions.title': 'Claude-Sitzungen',
  'claude.sessions.none': 'Keine laufende Sitzung.',
  'claude.sessions.inCopy': 'Läuft in einer eigenen Kopie',
  'claude.sessions.copy': 'Kopie {name}',

  // A session from before that does not run
  'claude.resume.folderGone':
    'Der Ordner von „{title}“ ist nicht mehr da: {folder}. Es wurde nichts gestartet.',
  'claude.resume.folderGoneCopy':
    'Der Ordner von „{title}“ ist nicht mehr da: {folder}. Es wurde nichts gestartet. Das war eine eigene Kopie. Beginnst du im Projektordner neu, arbeitet Claude direkt an deinen Dateien dort.',
  'claude.resume.notResumed':
    '„{title}“ ließ sich nicht fortsetzen: Claude hat sich gleich wieder beendet, im Terminal steht, warum. Das passiert zum Beispiel, wenn die Sitzung noch keinen Prompt hatte oder ihre Unterhaltung gelöscht wurde.',
  'claude.resume.notStarted':
    '„{title}“ ließ sich nicht fortsetzen: Claude konnte nicht gestartet werden.',
  'claude.resume.startOver': 'Neu beginnen',
  'claude.resume.startOverInProject': 'Im Projektordner neu beginnen',
  'claude.resume.retry': 'Erneut versuchen',
  'claude.resume.close': 'Schließen',

  // Failures
  'claude.error.loadSessions':
    'Die Claude-Sitzungen vom letzten Mal konnten nicht geladen werden.',
  'claude.error.createSession': 'Die Claude-Sitzung konnte nicht angelegt werden.',
  'claude.error.alreadyCreating': 'Es wird gerade schon eine Sitzung angelegt.',
  'claude.error.openCopy': 'Die Kopie konnte nicht als Projekt geöffnet werden.',
  'claude.error.restart': 'Die Claude-Sitzung konnte nicht neu gestartet werden.',
} as const
