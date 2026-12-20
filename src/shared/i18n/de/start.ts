/** German texts of the area "start". Keys start with "start.". */
export const start = {
  'start.title': 'Projekte',
  'start.open.heading': 'Projekt öffnen',
  'start.open.folder': 'Ordner öffnen …',
  'start.open.clone': 'Aus Git klonen …',
  'start.open.create': 'Neues Projekt anlegen …',
  'start.open.back': 'Zurück zu den Projekten',
  'start.restore': 'Beim Start die Projekte vom letzten Mal wieder öffnen',
  'start.search': 'Projekte durchsuchen',
  'start.recent.caption': 'Zuletzt geöffnet',
  'start.recent.hint': 'Mehrere auswählen: ⌘-Klick – jedes Projekt wird ein Tab',
  'start.recent.empty': 'Noch keine zuletzt geöffneten Projekte.',
  'start.recent.noMatches': 'Keine Treffer.',
  'start.recent.list': 'Zuletzt geöffnete Projekte',
  'start.recent.openAsTabs': 'Als Tabs öffnen',
  'start.selection.none': 'Kein Projekt ausgewählt',
  'start.selection.count': {
    one: '{count} Projekt ausgewählt',
    other: '{count} Projekte ausgewählt',
  },
  // When a project was last opened.
  'start.time.justNow': 'gerade eben',
  'start.time.minutes': { one: 'vor {count} Minute', other: 'vor {count} Minuten' },
  'start.time.today': 'heute',
  'start.time.yesterday': 'gestern',
  'start.time.days': { one: 'vor {count} Tag', other: 'vor {count} Tagen' },
  'start.time.lastWeek': 'letzte Woche',
  'start.time.weeks': { one: 'vor {count} Woche', other: 'vor {count} Wochen' },
  'start.missing.heading': 'Nicht mehr vorhanden',
  'start.missing.removeLabel': '{name} aus der Liste entfernen',
  'start.missing.remove': 'Entfernen',
  'start.chooser.show': 'Projektauswahl anzeigen',
  'start.chooser.dialog': 'Projektauswahl',
  'start.clone.title': 'Aus Git klonen',
  'start.clone.address': 'Adresse',
  'start.clone.addressPlaceholder': 'https://… oder git@server:projekt.git',
  'start.clone.destination': 'Zielordner',
  'start.clone.destinationNone': 'Noch nicht gewählt',
  'start.clone.chooseLabel': 'Zielordner auswählen',
  'start.clone.choose': 'Auswählen …',
  'start.clone.folderName': 'Ordnername',
  'start.clone.target': 'Wird angelegt: {target}',
  'start.clone.connecting': 'Verbindung wird aufgebaut …',
  'start.clone.status': '{phase} · {percent} %',
  'start.clone.done': 'Das Repository ist geklont.',
  'start.clone.cancelled': 'Das Klonen wurde abgebrochen.',
  'start.clone.progress': 'Fortschritt',
  'start.clone.abort': 'Klonen abbrechen',
  'start.clone.abortQuestion': 'Das Klonen läuft noch. Wirklich abbrechen?',
  'start.clone.abortYes': 'Ja, abbrechen',
  'start.clone.keepCloning': 'Weiter klonen',
  'start.clone.submit': 'Klonen',
  'start.error.loadRecent': 'Die zuletzt geöffneten Projekte konnten nicht geladen werden.',
  'start.error.removeEntry': 'Der Eintrag konnte nicht entfernt werden.',
  'start.error.clone': 'Das Klonen ist fehlgeschlagen.',
  'start.error.create': 'Das Projekt konnte nicht angelegt werden.',

  // --- Main process: the checks of address and folder name ----------------------------------
  'start.main.address.empty': 'Bitte gib eine Adresse ein.',
  'start.main.address.control': 'Die Adresse enthält Zeichen, die nicht erlaubt sind.',
  'start.main.address.dash': 'Die Adresse darf nicht mit „-“ beginnen.',
  'start.main.address.helper':
    'Adressen mit „::“ starten andere Programme und werden nicht unterstützt.',
  'start.main.address.serverDash':
    'Server und Benutzername in der Adresse dürfen nicht mit „-“ beginnen.',
  'start.main.address.protocol':
    'Das Protokoll „{protocol}“ wird nicht unterstützt. Möglich sind https, http, ssh, git und file.',
  'start.main.address.incomplete':
    'Bitte gib eine vollständige Adresse an: https://…, git@server:projekt.git oder einen Ordnerpfad ab „/“.',
  'start.main.address.incompleteWindows':
    'Bitte gib eine vollständige Adresse an: https://…, git@server:projekt.git oder einen Ordnerpfad wie „C:\\Projekte\\name“.',
  'start.main.folder.empty': 'Bitte gib einen Ordnernamen ein.',
  'start.main.folder.invalid':
    'Dieser Ordnername ist nicht möglich: ohne Schrägstrich, und nicht „.“ oder „..“.',
  'start.main.folder.windows':
    'Dieser Ordnername ist unter Windows nicht möglich: ohne \\ : * ? " < > |, und ohne Punkt oder Leerzeichen am Ende.',
  'start.main.folder.git': 'Der Ordnername „.git“ ist Git vorbehalten.',
  'start.main.folder.long': 'Der Ordnername ist zu lang.',

  // --- Main process: clone and new project --------------------------------------------------
  'start.main.occupied':
    'Dort gibt es schon etwas mit diesem Namen, und es ist kein leerer Ordner: {target}',
  'start.main.gitMissing': 'git wurde nicht gefunden.',
  'start.main.folderNotCreated': 'Der Ordner konnte nicht angelegt werden.',
  'start.main.initFailed': 'git init ist fehlgeschlagen.',
  'start.main.cloneFailed': 'Klonen fehlgeschlagen.',
  'start.main.cloneHostKey':
    'Klonen fehlgeschlagen: Der Server ist noch nicht als vertrauenswürdig bestätigt. Verbinde dich einmal im Terminal mit ihm.',
  'start.main.cloneLogin':
    'Klonen fehlgeschlagen: Die Anmeldung ist nicht möglich. Endurance fragt nicht nach Passwörtern. Richte den Zugang einmal im Terminal ein (Schlüsselspeicher oder SSH-Agent).',
  'start.main.cloneNothingCreated': 'Im Zielordner konnte nichts angelegt werden.',
  'start.main.cloneNotPlaced': 'Der geklonte Ordner konnte nicht angelegt werden.',
  'start.main.cloneRunning': 'Es wird gerade schon ein Projekt geklont.',
  'start.main.chooseFolderFirst': 'Bitte wähle zuerst einen Zielordner.',
  'start.main.notOpened':
    'Das Projekt wurde angelegt, konnte aber nicht geöffnet werden: {folder}',

  // The steps of `git clone --progress` that are known by name.
  'start.main.phase.counting': 'Der Server zählt Objekte',
  'start.main.phase.compressing': 'Der Server komprimiert Objekte',
  'start.main.phase.receiving': 'Objekte werden empfangen',
  'start.main.phase.resolving': 'Änderungen werden zusammengesetzt',
  'start.main.phase.updating': 'Dateien werden ausgecheckt',

  // --- Main process: native dialogs ---------------------------------------------------------
  'start.main.dialog.cloneMessage':
    'Zielordner zum Klonen wählen. Das Projekt wird darin als neuer Ordner angelegt.',
  'start.main.dialog.cloneButton': 'Auswählen',
  'start.main.dialog.newTitle': 'Neues Projekt anlegen',
  'start.main.dialog.newMessage': 'Name und Ort des neuen Projekts wählen',
  'start.main.dialog.newNameLabel': 'Projektname:',
  'start.main.dialog.newButton': 'Anlegen',
} as const
