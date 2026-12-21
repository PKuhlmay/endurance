import type { Translated } from '../translation'
import type { jira as german } from '../de/jira'

/** English texts of the area "jira". The same keys as the German file. */
export const jira: Translated<typeof german> = {
  // The store.
  'jira.unreachable': 'Jira is not reachable right now.',
  'jira.invalidKey': 'That is not a valid Jira project key. Example: IDE',

  // The kinds of ticket, and the one thing that is no ticket.
  'jira.kind.epic': 'Epic',
  'jira.kind.story': 'Story',
  'jira.kind.task': 'Task',
  'jira.kind.bug': 'Bug',
  'jira.kind.subtask': 'Subtask',
  'jira.withoutEpic': 'No epic',

  // The window: sign-in.
  'jira.window.loading': 'Loading …',
  'jira.signIn.title': 'Sign in to Jira',
  'jira.signIn.intro': 'With your Atlassian account and an API token. That is all it takes.',
  'jira.signIn.site': 'Jira address',
  'jira.signIn.sitePlaceholder': 'company.atlassian.net',
  'jira.signIn.email': 'Email',
  'jira.signIn.emailPlaceholder': 'name@company.com',
  'jira.signIn.token': 'API token',
  'jira.signIn.submit': 'Sign in',
  'jira.signIn.help': 'Where do I get an API token?',
  'jira.signIn.step1': 'Open id.atlassian.com and sign in.',
  'jira.signIn.step2': 'Security → API tokens → “Create API token”.',
  'jira.signIn.step3': 'Paste the token here.',
  'jira.signIn.safe':
    'The token is kept encrypted in {store} and only leaves it on its way to Jira.',

  // The window: account, project key, list.
  'jira.window.refreshing': 'Refreshing …',
  'jira.window.refresh': 'Refresh',
  'jira.window.signOut': 'Sign out',
  'jira.window.refreshingStatus': 'Refreshing tickets …',
  'jira.window.projectKey': 'Jira project of this project',
  'jira.window.apply': 'Apply',
  'jira.window.loadingTickets': 'Loading tickets …',
  'jira.window.retry': 'Try again',
  'jira.window.projectKeyPlaceholder': 'PROJ',
  'jira.window.refreshFailed': 'Refreshing failed. State as of {time}.',
  'jira.window.signInAgain': 'Sign in again',
  'jira.window.signOutAsk': 'Sign out?',
  'jira.window.signOutWarning':
    'The saved token will be deleted. Atlassian never shows a token again: a new sign-in needs a new one.',
  'jira.window.signOutConfirm': 'Delete token and sign out',
  'jira.window.signOutCancel': 'Cancel',
  'jira.window.legendState': 'As of {time}',
  'jira.signIn.againTitle': 'Sign in again',
  'jira.signIn.againIntro':
    'Atlassian no longer accepts the saved token. Create a new one on id.atlassian.com and paste it here.',
  'jira.signIn.unusable':
    'The saved sign-in is no longer valid: the address and the token do not match, or they cannot be read on this computer. Please sign in again. Filters and project keys are kept.',
  'jira.signIn.cancel': 'Cancel',
  'jira.window.noOpenTickets': 'No open tickets in {project}.',
  'jira.window.truncated':
    'The project has more open tickets than are read. The list ends before the last one.',
  'jira.window.noMatch': 'No ticket matches this filter.',
  'jira.window.backToAll': 'Back to “{name}”',
  'jira.filter.all': 'All open',
  'jira.filter.noEpics': 'No epics',
  'jira.window.legendTickets': { one: '{count} ticket', other: '{count} tickets' },
  'jira.window.legendKinds': 'E Epic · S Story · T Task · B Bug · U Subtask',

  // The tree of tickets.
  'jira.tree.label': 'Tickets',
  'jira.tree.collapse': 'Collapse',
  'jira.tree.expand': 'Expand',
  'jira.tree.kindPrefix': '{kind}: ',
  'jira.tree.progress': '{done} of {total} done',
  'jira.tree.noDescription': 'No description.',
  'jira.tree.openInBrowser': 'Open in browser',
  'jira.tree.detail': 'Description of {key}',
  'jira.tree.detailOpened': 'Description of {key} opened',
  'jira.tree.detailClosed': 'Description of {key} closed',

  // The row of filters.
  'jira.filterBar.label': 'Filters',
  'jira.filterBar.edit': 'Edit filter “{name}”',
  'jira.filterBar.create': '+ Create filter',
  'jira.filterBar.searchPlaceholder': 'Search key or title',
  'jira.filterBar.searchLabel': 'Search tickets',
  'jira.filterBar.menuEdit': 'Edit …',
  'jira.filterBar.menuRename': 'Rename …',
  'jira.filterBar.menuLeft': 'Move left',
  'jira.filterBar.menuRight': 'Move right',
  'jira.filterBar.menuRemove': 'Delete',

  // The dialog to make or change a filter.
  'jira.dialog.titleCreate': 'Create filter',
  'jira.dialog.titleEdit': 'Edit filter',
  'jira.dialog.titleRename': 'Rename filter',
  'jira.dialog.name': 'Name',
  'jira.dialog.kinds': 'Types',
  'jira.dialog.statuses': 'Status',
  'jira.dialog.epics': 'Epic',
  'jira.dialog.hint': '(no selection = all)',
  'jira.dialog.modeLabel': '{criterion}: include or exclude the selection',
  'jira.dialog.include': 'is one of',
  'jira.dialog.exclude': 'is none of',
  'jira.dialog.nameMissing': 'Enter a name.',
  'jira.dialog.cancel': 'Cancel',
  'jira.dialog.save': 'Save',

  // --- Main process: sign-in and the list of tickets ----------------------------------------
  'jira.main.unauthorized': 'Jira rejected the sign-in. The email or token is wrong.',
  'jira.main.notFound': 'The Jira project does not exist, or this account may not see it.',
  'jira.main.notFoundKey':
    'The Jira project “{key}” does not exist, or this account may not see it.',
  'jira.main.offline': 'No connection to Jira. Check the network and try again.',
  'jira.main.rateLimited':
    'Jira is not taking more requests right now (too many in a short time). Wait a moment and try again.',
  'jira.main.failed': 'Jira responded unexpectedly. Try again later.',
  'jira.main.siteInvalid': 'The address is invalid. Example: company.atlassian.net',
  'jira.main.siteNoJira': 'There is no Jira at {site}. Check the address.',
  'jira.main.emailMissing': 'Enter the email address.',
  'jira.main.tokenMissing': 'Enter the API token.',
  'jira.main.notSignedIn': 'You are not signed in to Jira.',
  'jira.main.noProjectKey': 'No Jira project has been set for this project yet.',

  // Why the token cannot be kept.
  'jira.main.store.noKeyring':
    'The system has no key store (GNOME Keyring or KWallet); the token would be stored unencrypted and is therefore not saved.',
  'jira.main.store.noKeychainMac': 'The Keychain is not available; the token is not saved.',
  'jira.main.store.noKeychain':
    'The system’s key store is not available; the token is not saved.',
}
