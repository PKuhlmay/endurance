import { translate, type Locale, type LocalizedText } from './i18n'

/** Interface of the "jira" domain: sign-in to Jira Cloud and the tickets of a project. Read only. */
export const jiraChannels = {
  status: 'jira:status',
  signIn: 'jira:sign-in',
  signOut: 'jira:sign-out',
  projectKey: 'jira:project-key',
  setProjectKey: 'jira:set-project-key',
  issues: 'jira:issues',
  statuses: 'jira:statuses',
  openIssue: 'jira:open-issue',
  view: 'jira:view',
  setView: 'jira:set-view',
} as const

/**
 * Who is signed in. The token never leaves the main process. `again` is set when an account is
 * saved that cannot be used any more (IDE-142): the sign-in says so and starts from its e-mail,
 * and its site if that was a good one (empty if not).
 */
export type JiraStatus =
  | { signedIn: false; again?: { site: string; email: string } }
  | { signedIn: true; site: string; email: string }

export type JiraSignInResult = { ok: true; status: JiraStatus } | { ok: false; message: LocalizedText }

/** What a ticket is, whatever the instance calls its issue types. */
export type JiraKind = 'epic' | 'story' | 'task' | 'bug' | 'subtask'

export const jiraKinds: readonly JiraKind[] = ['epic', 'story', 'task', 'bug', 'subtask']

/** Jira's own grouping of statuses; tickets in "done" are not listed, except as parents. */
export type JiraStatusCategory = 'new' | 'indeterminate' | 'done'

export interface JiraIssue {
  key: string
  summary: string
  /** "Story", "Bug", … as the instance calls it. */
  type: string
  kind: JiraKind
  /** "Zur Entwicklung ausgewählt", … */
  status: string
  statusCategory: JiraStatusCategory
  /** The key of the epic (for a story, task or bug) or of the story (for a subtask); null if none. */
  parent: string | null
  /** Plain text; empty without a description. */
  description: string
}

/** Why the tickets could not be listed. */
export type JiraProblem =
  | 'not-signed-in'
  | 'no-project-key'
  | 'unauthorized'
  | 'not-found'
  | 'offline'
  /** Jira answered 429: too many requests. */
  | 'rate-limited'
  | 'failed'

export type JiraIssuesResult =
  | {
      ok: true
      /** Open tickets, and the done parents (epics, stories) that still have open children. */
      issues: JiraIssue[]
      /** How many done children each epic has; they are not listed, only counted. */
      doneChildren: Record<string, number>
      /** The project has more open tickets than are read; the list ends before the last one. */
      truncated: boolean
    }
  | { ok: false; problem: JiraProblem; message: LocalizedText }

/**
 * A saved way to look at the tickets. An empty list means "all", whether the criterion
 * includes or excludes.
 */
export interface JiraFilter {
  id: string
  name: string
  kinds: JiraKind[]
  /** Keep what is not of these kinds, instead of what is. */
  excludeKinds: boolean
  /** Names of statuses, as the project calls them. */
  statuses: string[]
  /** Keep what is not in these statuses, instead of what is. */
  excludeStatuses: boolean
  /** Keys of epics; their children match. */
  epics: string[]
  /** Also match what belongs to no epic. */
  withoutEpic: boolean
  /** Keep what is not in the chosen epics (or without an epic, if chosen), instead of what is. */
  excludeEpics: boolean
}

/** What the window keeps for a Jira project: folded rows, saved filters and the one in use. */
export interface JiraView {
  /** Keys of the epics and stories that are folded; everything else is open. */
  collapsed: string[]
  filters: JiraFilter[]
  activeFilter: string
}

/** The filter that cannot be deleted. */
export const allFilterId = 'all'

const noCriteria = {
  kinds: [],
  excludeKinds: false,
  statuses: [],
  excludeStatuses: false,
  epics: [],
  withoutEpic: false,
  excludeEpics: false,
}

/** The filter that holds back nothing, named in the language of the time. */
export const allFilter = (locale: Locale = 'de'): JiraFilter => ({
  id: allFilterId,
  name: translate(locale, 'jira.filter.all'),
  ...noCriteria,
})

/**
 * What a Jira project starts with: everything that is open, and everything but the epics. The
 * names are kept with the view from then on, in the language of the time (they can be renamed).
 */
export function defaultJiraView(locale: Locale = 'de'): JiraView {
  return {
    collapsed: [],
    activeFilter: allFilterId,
    filters: [
      allFilter(locale),
      {
        id: 'no-epics',
        name: translate(locale, 'jira.filter.noEpics'),
        ...noCriteria,
        kinds: ['story', 'task', 'bug', 'subtask'],
      },
    ],
  }
}

export interface JiraApi {
  status(): Promise<JiraStatus>
  /** Checks the token against Jira, and keeps it, encrypted, only if it works. */
  signIn(site: string, email: string, token: string): Promise<JiraSignInResult>
  signOut(): Promise<JiraStatus>
  /** The Jira project key of an open project; null if none is set. */
  projectKey(projectId: string): Promise<string | null>
  /**
   * Sets the key, or removes it with null or an empty text. Resolves to the key as kept: the
   * old one stays if the new one is not a valid project key.
   */
  setProjectKey(projectId: string, key: string | null): Promise<string | null>
  /** The open tickets of the Jira project of an open project. */
  issues(projectId: string): Promise<JiraIssuesResult>
  /**
   * Every status the Jira project can have, also those no open ticket has; empty if Jira cannot
   * say (not signed in, no key, offline).
   */
  statuses(projectId: string): Promise<string[]>
  /** Opens the ticket in the browser. */
  openIssue(projectId: string, key: string): Promise<void>
  /** Folded rows and filters of the Jira project of an open project; the defaults if none kept. */
  view(projectId: string): Promise<JiraView>
  /** Keeps them; resolves to what was kept, which is cleaned of anything that makes no sense. */
  setView(projectId: string, view: JiraView): Promise<JiraView>
}
