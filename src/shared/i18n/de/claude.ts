/** German texts of the area "claude". Keys start with "claude.". */
export const claude = {
  // The column of a project's Claude sessions
  'claude.pane.title': 'Claude',
  'claude.pane.newSession': 'Neue Claude-Sitzung',
  'claude.pane.newSessionHere': 'Neue Claude-Sitzung im Projektordner',
  'claude.pane.newCopySession': 'Neue Sitzung in eigener Kopie',
  'claude.pane.newCopySessionHere': 'Neue Claude-Sitzung in eigener Kopie, auf eigenem Zweig',
  'claude.pane.newCopyShort': 'Kopie',
  'claude.pane.notInstalled':
    'Claude Code ist nicht installiert: Im Suchpfad deiner Shell gibt es kein Programm „claude“.',
  'claude.pane.retry': 'Erneut versuchen',
  'claude.pane.copyName': 'Eigene Kopie „{name}“ · {branch}',
  'claude.pane.copyHint':
    'Claudes Änderungen liegen in der Kopie. Editor und Terminal bleiben im Projektordner: Öffne die Kopie als Projekt, um sie zu sehen und zu committen.',
  'claude.pane.openCopy': 'Kopie als Projekt öffnen',
  // After the session has ended and its branch is not merged yet (IDE-194).
  'claude.pane.merge': 'Zweig {branch} in {target} mergen',
  'claude.pane.mergeElsewhere':
    'Der Zweig {branch} lässt sich in {target} mergen, sobald {target} im Projekt ausgecheckt ist.',
  'claude.pane.merged': 'Der Zweig {branch} ist in {target} gemergt.',
  'claude.pane.mergeConflict':
    'Beim Mergen von {branch} in {target} gibt es Konflikte. Löse sie in der Änderungsliste.',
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
  'claude.tab.menuLabel': 'Aktionen für {title}',
  'claude.tab.menuRename': 'Umbenennen',
  'claude.tab.menuClose': 'Schließen',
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
  'claude.indicator.done': 'Claude ist fertig',
  'claude.indicator.error': 'Claude meldet einen Fehler',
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
  'claude.resume.ended':
    '„{title}“ ist beendet. „Fortsetzen“ führt die Unterhaltung weiter, „Neu beginnen“ fängt eine neue an.',
  'claude.resume.continue': 'Fortsetzen',
  'claude.resume.retry': 'Erneut versuchen',
  'claude.resume.close': 'Sitzung schließen',

  // Failures
  'claude.error.loadSessions':
    'Die Claude-Sitzungen vom letzten Mal konnten nicht geladen werden.',
  'claude.error.createSession': 'Die Claude-Sitzung konnte nicht angelegt werden.',
  'claude.error.alreadyCreating': 'Es wird gerade schon eine Sitzung angelegt.',
  'claude.error.openCopy': 'Die Kopie konnte nicht als Projekt geöffnet werden.',
  'claude.error.mergeCopy': 'Der Zweig der Kopie ließ sich nicht mergen.',
  'claude.error.restart': 'Die Claude-Sitzung konnte nicht neu gestartet werden.',
  'claude.error.close': 'Die Claude-Sitzung konnte nicht geschlossen werden.',

  // --- Texts of the main process -------------------------------------------------------------

  // The name of a new session, until the user gives it another one
  'claude.main.sessionTitle': 'Sitzung {number}',

  // The name of a copy that cannot be used
  'claude.main.name.empty': 'Bitte gib der Kopie einen Namen.',
  'claude.main.name.tooLong': 'Der Name darf höchstens {limit} Zeichen lang sein.',
  'claude.main.name.invalid':
    'Der Name darf nur Buchstaben ohne Umlaute, Ziffern, „-“ und „_“ enthalten und muss mit einem Buchstaben oder einer Ziffer beginnen.',

  // Why a copy cannot be made. `{more}` is the words of Git on a new line, or nothing.
  'claude.main.create.failed': 'Die Kopie konnte nicht angelegt werden.{more}',
  'claude.main.create.gitMissing': 'git wurde nicht gefunden.{more}',
  'claude.main.create.notRepository':
    'Der Projektordner ist kein Git-Repository, von dem es eine Kopie geben kann.{more}',
  'claude.main.create.subfolder':
    'Der Projektordner ist nur ein Unterordner des Git-Repositorys in „{top}“. Eine eigene Kopie gibt es nur für dessen obersten Ordner: Öffne ihn als Projekt.',
  'claude.main.create.isCopy':
    'Dieser Projektordner ist selbst schon eine Kopie. Lege neue Kopien vom Hauptordner des Repositorys aus an: {folder}',
  'claude.main.create.noCommit':
    'Das Repository hat noch keinen Commit. Eine Kopie beginnt beim letzten Commit: Lege zuerst einen an.',
  'claude.main.create.branchTaken':
    'Den Zweig „{branch}“ gibt es schon. Bitte wähle einen anderen Namen.',
  'claude.main.create.worktreeTaken':
    'Git führt unter „{folder}“ schon eine Kopie (siehe „git worktree list“). Bitte wähle einen anderen Namen.',
  'claude.main.create.noWriteRight':
    'In „{parent}“ kann Endurance keinen Ordner anlegen: Dort fehlen die Schreibrechte.',
  'claude.main.create.folderFailed': 'Der Ordner „{folder}“ konnte nicht angelegt werden: {error}',
  'claude.main.create.notFolder':
    '„{parent}“ ist kein gewöhnlicher Ordner, dort legt Endurance nichts an.',
  'claude.main.create.folderTaken':
    'Unter „{folder}“ liegt schon etwas. Bitte wähle einen anderen Namen.',
  'claude.main.openCopy.gone':
    'Unter {folder} ist keine Kopie dieses Projekts (mehr), die Endurance angelegt hat.',

  // Why a copy stays: told as it is, and as the notice that follows a session's end
  'claude.main.reason.projectTab': 'Sie ist noch als Projekt-Tab offen.',
  'claude.main.reason.sessionUses': '„{title}“ arbeitet noch darin.',
  'claude.main.reason.notEnded': 'Claude hat sich noch nicht beendet.',
  'claude.main.reason.changed': 'In ihr hat sich geändert, was die Frage beschrieben hat.',
  'claude.main.reason.notListed': 'Git führt sie nicht als Kopie dieses Repositorys.',
  'claude.main.reason.locked': 'Sie ist gesperrt („git worktree lock“).',
  'claude.main.reason.nested': 'In ihr liegt eine weitere Kopie: {nested}.',
  'claude.main.reason.operation':
    'In ihr läuft noch ein Git-Vorgang (Merge, Rebase oder Ähnliches).',
  'claude.main.reason.submodules':
    'Sie hat Submodule, deren Commits mit ihr verloren gehen könnten.',
  'claude.main.reason.detached': 'Sie steht auf einem Commit, der in keinem Zweig liegt.',
  'claude.main.reason.unknown': 'Ihr Zustand ließ sich nicht prüfen.',
  'claude.main.kept.projectTab':
    'Die Kopie „{name}“ bleibt: Sie ist noch als Projekt-Tab offen.\nSie liegt unter {folder}.',
  'claude.main.kept.sessionUses':
    'Die Kopie „{name}“ bleibt: „{title}“ arbeitet noch darin.\nSie liegt unter {folder}.',
  'claude.main.kept.notEnded':
    'Die Kopie „{name}“ bleibt: Claude hat sich noch nicht beendet.\nSie liegt unter {folder}.',
  'claude.main.kept.changed':
    'Die Kopie „{name}“ bleibt: In ihr hat sich geändert, was die Frage beschrieben hat.\nSie liegt unter {folder}.',
  'claude.main.kept.notListed':
    'Die Kopie „{name}“ bleibt: Git führt sie nicht als Kopie dieses Repositorys.\nSie liegt unter {folder}.',
  'claude.main.kept.locked':
    'Die Kopie „{name}“ bleibt: Sie ist gesperrt („git worktree lock“).\nSie liegt unter {folder}.',
  'claude.main.kept.nested':
    'Die Kopie „{name}“ bleibt: In ihr liegt eine weitere Kopie: {nested}.\nSie liegt unter {folder}.',
  'claude.main.kept.operation':
    'Die Kopie „{name}“ bleibt: In ihr läuft noch ein Git-Vorgang (Merge, Rebase oder Ähnliches).\nSie liegt unter {folder}.',
  'claude.main.kept.submodules':
    'Die Kopie „{name}“ bleibt: Sie hat Submodule, deren Commits mit ihr verloren gehen könnten.\nSie liegt unter {folder}.',
  'claude.main.kept.detached':
    'Die Kopie „{name}“ bleibt: Sie steht auf einem Commit, der in keinem Zweig liegt.\nSie liegt unter {folder}.',
  'claude.main.kept.unknown':
    'Die Kopie „{name}“ bleibt: Ihr Zustand ließ sich nicht prüfen.\nSie liegt unter {folder}.',
  'claude.main.copyStays': 'Die Kopie „{name}“ bleibt.',
  'claude.main.copyAtStays': 'Die Kopie unter {folder} bleibt.',
  'claude.main.removeOnRequest.unknownCopy':
    'Zu diesem Projekt gibt es keine Kopie „{name}“, die Endurance angelegt hat.',
  'claude.main.removeOnRequest.busy': 'Zu dieser Kopie läuft schon eine Frage.',

  // What is left to know after a copy was removed. `{detail}` is the words of Git.
  'claude.main.removed.trashFailed':
    'Die Kopie „{name}“ ließ sich nicht in den Papierkorb legen. Sie bleibt unter {folder}.',
  'claude.main.removed.worktreeKept':
    'Die Kopie „{name}“ liegt im Papierkorb, aber Git führt sie noch („git worktree list“).\n{detail}',
  'claude.main.removed.branchKept':
    'Die Kopie „{name}“ liegt im Papierkorb. Der Zweig {branch} bleibt.\n{detail}',

  // The native question whether a copy goes
  'claude.main.removal.title': 'Kopie „{name}“ auch entfernen?',
  'claude.main.removal.titleOnRequest': 'Kopie „{name}“ entfernen?',
  'claude.main.removal.nothingLost': 'In ihr ist nichts, was in keinem Commit steht.',
  'claude.main.removal.somethingLost': 'Achtung, in ihr liegt, was in keinem Commit steht:',
  'claude.main.removal.loss.changed': 'Nicht committete Änderungen',
  'claude.main.removal.loss.untracked': 'Neue Dateien, die Git noch nicht kennt',
  'claude.main.removal.loss.ignored': 'Von Git ignoriert, zum Beispiel .env oder Notizen',
  'claude.main.removal.loss.unwatched':
    'Von Git nicht beobachtet, Änderungen darin sind nicht sichtbar',
  'claude.main.removal.lossLine': '{text} ({count}): {paths}',
  'claude.main.removal.lossLineMore': '{text} ({count}): {paths} und {more} weitere',
  'claude.main.removal.branchKept':
    'Der Zweig {branch} bleibt: Er hat Commits, die nicht im Zweig des Projektordners sind, oder das lässt sich nicht sicher sagen.',
  'claude.main.removal.branchDeleted':
    'Der Zweig {branch} wird gelöscht: Alle seine Commits sind in {mergedInto}.',
  'claude.main.removal.trashNote': 'Beim Entfernen kommt der Ordner in den Papierkorb.',
  'claude.main.removal.keep': 'Kopie behalten',
  'claude.main.removal.remove': 'Kopie entfernen',
  'claude.main.removal.removeWithFiles': 'Mit diesen Dateien entfernen',

  // The macOS notification for a session that waits, has finished or has failed
  'claude.main.notification.title': '{title} · {project}',
  'claude.main.notification.body': 'Claude wartet auf dich ({reason})',
  'claude.main.notification.done': 'Claude ist fertig',
  'claude.main.notification.error': 'Claude meldet einen Fehler',
} as const
