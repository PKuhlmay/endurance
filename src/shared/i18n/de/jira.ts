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
  'jira.window.loading': 'Lädt …',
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
  'jira.window.refreshing': 'Aktualisiert …',
  'jira.window.refresh': 'Aktualisieren',
  'jira.window.signOut': 'Abmelden',
  'jira.window.refreshingStatus': 'Tickets werden aktualisiert …',
  'jira.window.projectKey': 'Jira-Projekt dieses Projekts',
  'jira.window.apply': 'Übernehmen',
  'jira.window.loadingTickets': 'Tickets werden geladen …',
  'jira.window.retry': 'Erneut versuchen',
  'jira.window.noOpenTickets': 'Keine offenen Tickets in {project}.',
  'jira.window.noMatch': 'Kein Ticket passt zu diesem Filter.',
  'jira.window.backToAll': 'Zurück zu „Alles offen“',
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
  'jira.dialog.nameMissing': 'Bitte einen Namen eintragen.',
  'jira.dialog.cancel': 'Abbrechen',
  'jira.dialog.save': 'Speichern',
} as const
