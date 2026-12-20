import type {
  JiraIssue,
  JiraKind,
  JiraProblem,
  JiraStatusCategory,
} from '../../shared/jira'
import { adfToText } from './adf'

export interface JiraCredentials {
  site: string
  email: string
  token: string
}

/** What can go wrong with a request; the other problems are known before one is made. */
export type RequestProblem = Exclude<JiraProblem, 'not-signed-in' | 'no-project-key'>

/** A request that did not give the answer that was wanted. */
export class JiraError extends Error {
  constructor(readonly problem: RequestProblem) {
    super(problem)
  }
}

const pageSize = 100
/** A project with more open tickets than this shows the first ones only. */
const maxPages = 5
/** How far up from a ticket the parents are fetched: subtask, story, epic. */
const maxParentRounds = 3
/** How many keys one query names; a longer list would make the address too long. */
const keysPerQuery = 50
/** How long a request may take before the network counts as gone. */
const defaultTimeoutMs = 20_000

interface RawIssue {
  key?: unknown
  fields?: {
    summary?: unknown
    issuetype?: { name?: unknown; hierarchyLevel?: unknown }
    status?: { name?: unknown; statusCategory?: { key?: unknown } }
    parent?: { key?: unknown }
    description?: unknown
  }
}

interface SearchPage {
  issues?: RawIssue[]
  nextPageToken?: unknown
}

/** The keys in groups of what one query may name. */
function chunksOf(keys: string[]): string[][] {
  const chunks: string[][] = []
  for (let from = 0; from < keys.length; from += keysPerQuery) {
    chunks.push(keys.slice(from, from + keysPerQuery))
  }
  return chunks
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const ticketKey = /^[A-Z][A-Z0-9_]+-\d+$/

/** The hierarchy level says it for any language; the name is the fallback. */
export function kindOf(type: { name?: unknown; hierarchyLevel?: unknown } | undefined): JiraKind {
  const level = type?.hierarchyLevel
  if (typeof level === 'number') {
    if (level >= 1) return 'epic'
    if (level < 0) return 'subtask'
  }
  const name = text(type?.name).toLowerCase()
  if (name.includes('epic')) return 'epic'
  if (/sub|teil|unter/.test(name)) return 'subtask'
  if (/bug|fehler/.test(name)) return 'bug'
  if (name.includes('story')) return 'story'
  return 'task'
}

const categoryOf = (value: unknown): JiraStatusCategory =>
  value === 'new' || value === 'done' ? value : 'indeterminate'

function toIssue(raw: RawIssue): JiraIssue {
  const fields = raw.fields ?? {}
  const parent = text(fields.parent?.key)
  return {
    key: text(raw.key),
    summary: text(fields.summary),
    type: text(fields.issuetype?.name),
    kind: kindOf(fields.issuetype),
    status: text(fields.status?.name),
    statusCategory: categoryOf(fields.status?.statusCategory?.key),
    parent: parent === '' ? null : parent,
    description: adfToText(fields.description),
  }
}

/** Reads Jira Cloud's REST API. `base` turns the instance into the URL to ask. */
export function createJiraClient(
  fetchImpl: typeof fetch,
  base: (site: string) => string,
  options: { timeoutMs?: number } = {},
) {
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs

  async function get(credentials: JiraCredentials, path: string, query: URLSearchParams) {
    const url = `${base(credentials.site)}${path}?${query.toString()}`
    const basic = Buffer.from(`${credentials.email}:${credentials.token}`).toString('base64')
    // Reading the answer is part of the request: a network that stops half way ends it as well.
    const signal = AbortSignal.timeout(timeoutMs)
    let response: Response
    try {
      response = await fetchImpl(url, {
        headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' },
        // A redirect must not carry the token to another host.
        redirect: 'error',
        signal,
      })
    } catch {
      throw new JiraError('offline')
    }
    if (response.status === 401 || response.status === 403) throw new JiraError('unauthorized')
    if (response.status === 429) throw new JiraError('rate-limited')
    // Jira answers a project that does not exist, or may not be seen, with 400 for the query.
    if (response.status === 404 || response.status === 400) throw new JiraError('not-found')
    if (!response.ok) throw new JiraError('failed')
    try {
      return (await response.json()) as unknown
    } catch {
      throw new JiraError(signal.aborted ? 'offline' : 'failed')
    }
  }

  return {
    /** Throws a `JiraError` unless the token works for this account. */
    async check(credentials: JiraCredentials): Promise<void> {
      await get(credentials, '/rest/api/3/myself', new URLSearchParams())
    },

    /**
     * Every status the project's issue types can have, each once, in the order Jira lists them;
     * also those no ticket has right now. The key must be a valid project key (`parseProjectKey`).
     */
    async statuses(credentials: JiraCredentials, projectKey: string): Promise<string[]> {
      const types = await get(
        credentials,
        `/rest/api/3/project/${projectKey}/statuses`,
        new URLSearchParams(),
      )
      if (!Array.isArray(types)) return []
      const names = new Set<string>()
      for (const type of types as { statuses?: unknown }[]) {
        if (!Array.isArray(type?.statuses)) continue
        for (const each of type.statuses as { name?: unknown }[]) {
          const name = text(each?.name)
          if (name !== '') names.add(name)
        }
      }
      return [...names]
    },

    /**
     * The tickets of a project that are not done, ordered by status; the done parents that still
     * have open children (epics, stories); and how many done children each epic has.
     */
    async openIssues(
      credentials: JiraCredentials,
      projectKey: string,
    ): Promise<{
      issues: JiraIssue[]
      doneChildren: Record<string, number>
      truncated: boolean
    }> {
      const fields = 'summary,issuetype,status,description,parent'
      /** The pages of a search; `truncated` if Jira had more than `maxPages` of them. */
      const search = async (
        jql: string,
        wanted: string,
      ): Promise<{ found: RawIssue[]; truncated: boolean }> => {
        const found: RawIssue[] = []
        let token: string | undefined
        for (let page = 0; page < maxPages; page++) {
          const query = new URLSearchParams({ jql, fields: wanted, maxResults: String(pageSize) })
          if (token !== undefined) query.set('nextPageToken', token)
          const result = (await get(credentials, '/rest/api/3/search/jql', query)) as SearchPage
          found.push(...(result.issues ?? []))
          if (typeof result.nextPageToken !== 'string' || result.nextPageToken === '') {
            return { found, truncated: false }
          }
          token = result.nextPageToken
        }
        return { found, truncated: true }
      }

      /**
       * The tickets of these keys, asked for in groups. Jira answers a whole group with 400 if one
       * key in it does not exist or may not be seen by the account; such a group is split until
       * the key is alone, and that key is left out: a parent that is not there costs that parent.
       */
      const searchKeys = async (keys: string[]): Promise<RawIssue[]> => {
        const group = async (some: string[]): Promise<RawIssue[]> => {
          try {
            return (await search(`key in (${some.join(', ')}) ORDER BY key ASC`, fields)).found
          } catch (error) {
            if (!(error instanceof JiraError) || error.problem !== 'not-found') throw error
            if (some.length === 1) return []
            const middle = Math.ceil(some.length / 2)
            return [...(await group(some.slice(0, middle))), ...(await group(some.slice(middle)))]
          }
        }
        // Side by side: there are ten groups at most (`maxPages` pages of tickets), and each one
        // is a round trip to Jira. The order of the groups is kept.
        return (await Promise.all(chunksOf(keys).map(group))).flat()
      }

      const first = await search(
        `project = "${projectKey}" AND statusCategory != Done ORDER BY status ASC, key ASC`,
        fields,
      )
      const issues = first.found.map(toIssue)

      // A parent that is done itself is still the row its open children hang from.
      const asked = new Set<string>()
      for (let round = 0; round < maxParentRounds; round++) {
        const known = new Set(issues.map(({ key }) => key))
        const missing = [
          ...new Set(issues.flatMap(({ parent }) => (parent !== null ? [parent] : []))),
        ].filter((key) => !known.has(key) && !asked.has(key) && ticketKey.test(key))
        if (missing.length === 0) break
        for (const key of missing) asked.add(key)
        issues.push(...(await searchKeys(missing)).map(toIssue))
      }

      const doneChildren: Record<string, number> = {}
      const epics = issues.filter(({ kind }) => kind === 'epic').map(({ key }) => key)
      const doneOfEpics = await Promise.all(
        chunksOf(epics).map((some) =>
          search(`parent in (${some.join(', ')}) AND statusCategory = Done ORDER BY key ASC`, 'parent'),
        ),
      )
      for (const { found } of doneOfEpics) {
        for (const { fields: each } of found) {
          const parent = text(each?.parent?.key)
          if (parent !== '') doneChildren[parent] = (doneChildren[parent] ?? 0) + 1
        }
      }
      return { issues, doneChildren, truncated: first.truncated }
    },
  }
}
