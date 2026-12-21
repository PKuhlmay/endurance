/** German texts of the area "jira". Keys start with "jira.". */
export const jira = {
  // The store.
  'jira.unreachable': 'Jira ist gerade nicht erreichbar.',
  'jira.invalidKey': 'Das ist kein gültiger Jira-Projekt-Key. Beispiel: IDE',

  // The kinds of ticket, and the one thing that is no ticket.
  'jira.kind.epic': 'Epic',
  'jira.kind.story': 'Story',
  'jira.kind.task': 'Task',
  'jira.kind.bug': 'Bug',
  'jira.kind.subtask': 'Unteraufgabe',
  'jira.withoutEpic': 'Ohne Epic',

  // The window: sign-in.
  'jira.window.loading': 'Wird geladen …',
  'jira.signIn.title': 'Bei Jira anmelden',
  'jira.signIn.intro': 'Mit deinem Atlassian-Konto und einem API-Token. Mehr braucht es nicht.',
  'jira.signIn.site': 'Jira-Adresse',
  'jira.signIn.sitePlaceholder': 'firma.atlassian.net',
  'jira.signIn.email': 'E-Mail',
  'jira.signIn.emailPlaceholder': 'name@firma.de',
  'jira.signIn.token': 'API-Token',
  'jira.signIn.submit': 'Anmelden',
  'jira.signIn.help': 'Wo bekomme ich einen API-Token?',
  'jira.signIn.step1': 'id.atlassian.com öffnen und anmelden.',
  'jira.signIn.step2': 'Sicherheit → API-Token → „API-Token erstellen“.',
  'jira.signIn.step3': 'Den Token hier einfügen.',
  'jira.signIn.safe':
    'Der Token wird verschlüsselt im {store} gehalten und verlässt ihn nur Richtung Jira.',

  // The window: account, project key, list.
  'jira.window.refreshing': 'Wird aktualisiert …',
  'jira.window.refresh': 'Aktualisieren',
  'jira.window.signOut': 'Abmelden',
  'jira.window.refreshingStatus': 'Tickets werden aktualisiert …',
  'jira.window.projectKey': 'Jira-Projekt dieses Projekts',
  'jira.window.apply': 'Übernehmen',
  'jira.window.loadingTickets': 'Tickets werden geladen …',
  'jira.window.retry': 'Erneut versuchen',
  // IDE-194: a refresh that fails keeps the list; signing out asks; signing in again.
  'jira.window.projectKeyPlaceholder': 'PROJ',
  'jira.window.refreshFailed': 'Aktualisieren fehlgeschlagen. Stand von {time}.',
  'jira.window.signInAgain': 'Neu anmelden',
  'jira.window.signOutAsk': 'Abmelden?',
  'jira.window.signOutWarning':
    'Der gespeicherte Token wird gelöscht. Atlassian zeigt den Token nie wieder: Für eine neue Anmeldung brauchst du einen neuen.',
  'jira.window.signOutConfirm': 'Token löschen und abmelden',
  'jira.window.signOutCancel': 'Abbrechen',
  'jira.window.legendState': 'Stand {time}',
  'jira.signIn.againTitle': 'Neu anmelden',
  'jira.signIn.againIntro':
    'Atlassian nimmt den gespeicherten Token nicht mehr an. Lege auf id.atlassian.com einen neuen an und füge ihn hier ein.',
  'jira.signIn.unusable':
    'Die gespeicherte Anmeldung gilt nicht mehr: Adresse und Token passen nicht zusammen, oder sie lassen sich auf diesem Rechner nicht lesen. Melde dich bitte neu an. Filter und Projekt-Keys bleiben erhalten.',
  'jira.signIn.cancel': 'Abbrechen',
  'jira.window.noOpenTickets': 'Keine offenen Tickets in {project}.',
  'jira.window.truncated':
    'Das Projekt hat mehr offene Tickets, als gelesen werden. Die Liste endet vor dem letzten.',
  'jira.window.noMatch': 'Kein Ticket passt zu diesem Filter.',
  'jira.window.backToAll': 'Zurück zu „{name}“',
  // The names a Jira project's filters start with; they are kept with the view.
  'jira.filter.all': 'Alles offen',
  'jira.filter.noEpics': 'Ohne Epics',
  'jira.window.legendTickets': { one: '{count} Ticket', other: '{count} Tickets' },
  'jira.window.legendKinds': 'E Epic · S Story · T Task · B Bug · U Unteraufgabe',

  // The tree of tickets.
  'jira.tree.label': 'Tickets',
  'jira.tree.collapse': 'Zuklappen',
  'jira.tree.expand': 'Aufklappen',
  'jira.tree.kindPrefix': '{kind}: ',
  'jira.tree.progress': '{done} von {total} erledigt',
  'jira.tree.noDescription': 'Keine Beschreibung.',
  'jira.tree.openInBrowser': 'Im Browser öffnen',
  'jira.tree.detail': 'Beschreibung zu {key}',
  'jira.tree.detailOpened': 'Beschreibung zu {key} geöffnet',
  'jira.tree.detailClosed': 'Beschreibung zu {key} geschlossen',

  // The row of filters.
  'jira.filterBar.label': 'Filter',
  'jira.filterBar.edit': 'Filter „{name}“ bearbeiten',
  'jira.filterBar.create': '+ Filter anlegen',
  'jira.filterBar.searchPlaceholder': 'Key oder Titel suchen',
  'jira.filterBar.searchLabel': 'Tickets suchen',
  'jira.filterBar.menuEdit': 'Bearbeiten …',
  'jira.filterBar.menuRename': 'Umbenennen …',
  'jira.filterBar.menuLeft': 'Nach links',
  'jira.filterBar.menuRight': 'Nach rechts',
  'jira.filterBar.menuRemove': 'Löschen',

  // The dialog to make or change a filter.
  'jira.dialog.titleCreate': 'Filter anlegen',
  'jira.dialog.titleEdit': 'Filter bearbeiten',
  'jira.dialog.titleRename': 'Filter umbenennen',
  'jira.dialog.name': 'Name',
  'jira.dialog.kinds': 'Typen',
  'jira.dialog.statuses': 'Status',
  'jira.dialog.epics': 'Epic',
  'jira.dialog.hint': '(keine Auswahl = alle)',
  'jira.dialog.modeLabel': '{criterion}: Auswahl einschließen oder ausschließen',
  'jira.dialog.include': 'ist eins von',
  'jira.dialog.exclude': 'ist keins von',
  'jira.dialog.nameMissing': 'Bitte gib einen Namen ein.',
  'jira.dialog.cancel': 'Abbrechen',
  'jira.dialog.save': 'Speichern',

  // --- Main process: sign-in and the list of tickets ----------------------------------------
  'jira.main.unauthorized': 'Jira hat die Anmeldung abgelehnt. E-Mail oder Token stimmen nicht.',
  'jira.main.notFound': 'Das Jira-Projekt gibt es nicht, oder dieses Konto darf es nicht sehen.',
  'jira.main.notFoundKey':
    'Das Jira-Projekt „{key}“ gibt es nicht, oder dieses Konto darf es nicht sehen.',
  'jira.main.offline': 'Keine Verbindung zu Jira. Prüfe das Netzwerk und versuche es noch einmal.',
  'jira.main.rateLimited':
    'Jira nimmt gerade keine weiteren Anfragen an (zu viele in kurzer Zeit). Warte einen Moment und versuche es noch einmal.',
  'jira.main.failed': 'Jira hat unerwartet geantwortet. Versuche es später noch einmal.',
  'jira.main.siteInvalid': 'Die Adresse ist ungültig. Beispiel: firma.atlassian.net',
  'jira.main.siteNoJira': 'Unter {site} gibt es kein Jira. Prüfe die Adresse.',
  'jira.main.emailMissing': 'Bitte gib die E-Mail-Adresse ein.',
  'jira.main.tokenMissing': 'Bitte gib den API-Token ein.',
  'jira.main.notSignedIn': 'Du bist nicht bei Jira angemeldet.',
  'jira.main.noProjectKey': 'Für dieses Projekt ist noch kein Jira-Projekt festgelegt.',

  // Why the token cannot be kept.
  'jira.main.store.noKeyring':
    'Das System hat keinen Schlüsselspeicher (GNOME-Schlüsselbund oder KWallet); der Token würde unverschlüsselt liegen und wird deshalb nicht gespeichert.',
  'jira.main.store.noKeychainMac':
    'Der Schlüsselbund ist nicht verfügbar; der Token wird nicht gespeichert.',
  'jira.main.store.noKeychain':
    'Der Schlüsselspeicher des Systems ist nicht verfügbar; der Token wird nicht gespeichert.',
} as const
