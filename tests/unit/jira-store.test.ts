import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useJiraStore } from '../../src/renderer/src/stores/jira'
import {
  defaultJiraView,
  type JiraIssue,
  type JiraIssuesResult,
  type JiraStatus,
} from '../../src/shared/jira'

const signedIn: JiraStatus = { signedIn: true, site: 'mock.atlassian.net', email: 'me@example.com' }

const issue = (key: string, status: string): JiraIssue => ({
  key,
  summary: `Ticket ${key}`,
  type: 'Story',
  kind: 'story',
  status,
  statusCategory: 'indeterminate',
  parent: null,
  description: '',
})
const answer = (...issues: JiraIssue[]): JiraIssuesResult => ({
  ok: true,
  issues,
  doneChildren: {},
})

let issues: ReturnType<typeof vi.fn<(projectId: string) => Promise<JiraIssuesResult>>>

beforeEach(() => {
  setActivePinia(createPinia())
  issues = vi.fn(async () => answer(issue('IDE-1', 'In Arbeit')))
  vi.stubGlobal('window', {
    endurance: {
      jira: {
        status: async () => signedIn,
        projectKey: async () => 'IDE',
        view: async () => defaultJiraView(),
        issues,
        statuses: async () => ['In Arbeit'],
      },
    },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Every kind the list has had, from the moment `watch` was called. */
function kindsSeen(jira: ReturnType<typeof useJiraStore>): string[] {
  const seen: string[] = []
  jira.$subscribe(() => seen.push(jira.list.kind), { flush: 'sync' })
  return seen
}

describe('opening the window again', () => {
  it('shows the list of the same project at once, and fetches it again in the background', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    expect(jira.list.kind).toBe('ready')

    issues.mockResolvedValueOnce(answer(issue('IDE-1', 'Erledigt'), issue('IDE-2', 'Test')))
    const seen = kindsSeen(jira)
    const reload = jira.open('p1')
    // Before the answer of Jira: the old list is in view, and the button says it is working.
    expect(jira.list.kind).toBe('ready')
    expect(jira.list.kind === 'ready' && jira.list.issues.map(({ key }) => key)).toEqual(['IDE-1'])
    expect(jira.refreshing).toBe(true)
    await reload
    expect(seen).not.toContain('loading')
    expect(jira.list.kind === 'ready' && jira.list.issues.map(({ key }) => key)).toEqual([
      'IDE-1',
      'IDE-2',
    ])
    expect(jira.refreshing).toBe(false)
  })

  it('keeps the folded rows, the filter in use and the search', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    jira.search = 'Ticket'
    jira.view = { ...jira.view, collapsed: ['IDE-10'] }
    await jira.open('p1')
    expect(jira.search).toBe('Ticket')
    expect(jira.view.collapsed).toEqual(['IDE-10'])
  })

  it('loads from scratch for another project', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    const seen = kindsSeen(jira)
    await jira.open('p2')
    expect(seen).toContain('loading')
    expect(jira.list.kind).toBe('ready')
  })

  it('loads from scratch after the project was left and came back', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    await jira.open('p2')
    const seen = kindsSeen(jira)
    await jira.open('p1')
    expect(seen).toContain('loading')
  })

  it('loads from scratch without a list, after a problem and after signing out', async () => {
    const jira = useJiraStore()
    const seen = kindsSeen(jira)
    await jira.open('p1')
    expect(seen).toContain('loading')

    issues.mockResolvedValueOnce({ ok: false, problem: 'offline', message: 'Keine Verbindung zu Jira.' })
    await jira.refresh('p1')
    expect(jira.list.kind).toBe('problem')
    seen.length = 0
    await jira.open('p1')
    expect(seen).toContain('loading')
    expect(jira.list.kind).toBe('ready')

    window.endurance.jira.signOut = async () => ({ signedIn: false })
    await jira.signOut()
    seen.length = 0
    await jira.open('p1')
    expect(seen).toContain('loading')
  })
})
