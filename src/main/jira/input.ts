import {
  allFilterId,
  defaultJiraView,
  jiraKinds,
  type JiraFilter,
  type JiraKind,
  type JiraView,
} from '../../shared/jira'
import { mainLocale } from '../i18n'

/** Reads what the user typed for the Jira instance: a host name, with or without `https://`. */
export function parseSite(input: string): string | null {
  const text = input.trim().toLowerCase()
  if (text === '') return null
  const withScheme = text.includes('://') ? text : `https://${text}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return null
  }
  // Jira Cloud only: https, a name below atlassian.net, no port and no login in the address. The
  // README and the architecture say so, and the e-mail and the token go to this host as Basic
  // auth: a name that is not Atlassian's, an IP address or an internal host must not get them
  // (IDE-142). A site of another kind needs OAuth or a native question, which this is not.
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') {
    return null
  }
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.atlassian\.net$/.test(url.hostname) ? url.hostname : null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const strings = (value: unknown, max: number): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((each): each is string => typeof each === 'string' && each !== ''))]
        .map((each) => each.slice(0, 200))
        .slice(0, max)
    : []

/**
 * Cleans what the window or the disk hands over as a view: only known kinds, bounded lists, a
 * name for every filter, "Alles offen" always there, and an active filter that exists.
 */
export function sanitizeView(value: unknown): JiraView {
  const fallback = defaultJiraView(mainLocale())
  if (!isRecord(value)) return fallback
  const filters: JiraFilter[] = []
  for (const each of Array.isArray(value.filters) ? value.filters.slice(0, 50) : []) {
    if (!isRecord(each) || typeof each.id !== 'string' || typeof each.name !== 'string') continue
    const id = each.id.slice(0, 60)
    const name = each.name.trim().slice(0, 60)
    if (id === '' || name === '' || filters.some((other) => other.id === id)) continue
    filters.push({
      id,
      name,
      kinds: strings(each.kinds, 5).filter((kind): kind is JiraKind =>
        (jiraKinds as readonly string[]).includes(kind),
      ),
      excludeKinds: each.excludeKinds === true,
      statuses: strings(each.statuses, 50),
      excludeStatuses: each.excludeStatuses === true,
      epics: strings(each.epics, 200),
      withoutEpic: each.withoutEpic === true,
      excludeEpics: each.excludeEpics === true,
    })
  }
  // The filter that cannot be deleted is always there, and first.
  if (!filters.some(({ id }) => id === allFilterId)) {
    filters.unshift(fallback.filters[0] as JiraFilter)
  }
  const active = typeof value.activeFilter === 'string' ? value.activeFilter : allFilterId
  return {
    collapsed: strings(value.collapsed, 2000),
    filters,
    activeFilter: filters.some(({ id }) => id === active) ? active : allFilterId,
  }
}

/** A Jira project key such as `IDE`: letters first, then letters, digits or `_`. */
export function parseProjectKey(input: string): string | null {
  const key = input.trim().toUpperCase()
  return /^[A-Z][A-Z0-9_]{1,19}$/.test(key) ? key : null
}
