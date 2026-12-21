import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watch } from 'vue'
import { jiraSearchDelayMs, useJiraStore } from '../../src/renderer/src/stores/jira'
import { message } from '../../src/shared/i18n'
import {
  defaultJiraView,
  type JiraIssue,
  type JiraIssuesResult,
  type JiraStatus,
  type JiraView,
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
  truncated: false,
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
        setView: async (_projectId: string, view: JiraView) => view,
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
  watch(() => jira.list.kind, (kind) => seen.push(kind), { flush: 'sync' })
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
    jira.setSearch('Ticket')
    await jira.toggleFold('p1', 'IDE-10')
    await jira.open('p1')
    expect(jira.search).toBe('Ticket')
    expect(jira.view.collapsed).toEqual(['IDE-10'])
  })

  it('cuts the tree down once typing has paused, and gives it back at once (IDE-184)', async () => {
    const jira = useJiraStore()
    issues.mockResolvedValueOnce(answer(issue('IDE-1', 'Test'), issue('IDE-2', 'Test')))
    await jira.open('p1')
    const keys = (): string[] => jira.tree.loose.map((node) => node.issue.key)
    vi.useFakeTimers()
    try {
      jira.setSearch('IDE-')
      vi.advanceTimersByTime(jiraSearchDelayMs - 1)
      jira.setSearch('IDE-2')
      vi.advanceTimersByTime(jiraSearchDelayMs - 1)
      expect(jira.search).toBe('IDE-2')
      expect(keys()).toEqual(['IDE-1', 'IDE-2'])
      vi.advanceTimersByTime(1)
      expect(keys()).toEqual(['IDE-2'])

      jira.setSearch('')
      expect(keys()).toEqual(['IDE-1', 'IDE-2'])
      // What was typed right before must not come back.
      jira.setSearch('IDE-1')
      jira.setSearch('')
      vi.advanceTimersByTime(jiraSearchDelayMs)
      expect(keys()).toEqual(['IDE-1', 'IDE-2'])
    } finally {
      vi.useRealTimers()
    }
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

    // A first load that fails has no list to keep.
    issues.mockResolvedValueOnce({ ok: false, problem: 'offline', message: 'Keine Verbindung zu Jira.' })
    await jira.load('p1')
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

describe('what comes back late or goes wrong (IDE-152)', () => {
  type Bridge = Record<string, (...args: never[]) => unknown>
  const bridge = (): Bridge => (window as unknown as { endurance: { jira: Bridge } }).endurance.jira
  const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

  it('keeps the view of the latest change when an older answer comes in last', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    const delays = [40, 0]
    bridge().setView = async (_id: string, next: unknown) => {
      await wait(delays.shift() ?? 0)
      return next
    }

    const slow = jira.toggleFold('p1', 'IDE-1')
    const fast = jira.toggleFold('p1', 'IDE-2')
    await Promise.all([slow, fast])

    expect(jira.view.collapsed).toEqual(['IDE-1', 'IDE-2'])
  })

  it('does not let the view of the project that was left replace the one in front', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    const other = { ...defaultJiraView(), collapsed: ['B-1'] }
    bridge().view = async (id: string) => (id === 'p2' ? other : defaultJiraView())
    bridge().setView = async (_id: string, next: unknown) => {
      await wait(30)
      return next
    }

    const pending = jira.toggleFold('p1', 'A-1')
    await jira.open('p2')
    await pending

    expect(jira.view.collapsed).toEqual(['B-1'])
  })

  it('asks Jira for the statuses while it is still reading the tickets (IDE-187)', async () => {
    const jira = useJiraStore()
    let reply: (result: JiraIssuesResult) => void = () => {}
    issues.mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)))
    const asked = vi.fn(async () => ['In Arbeit'])
    bridge().statuses = asked

    const loading = jira.open('p1')
    await vi.waitFor(() => expect(issues).toHaveBeenCalled())

    // Two requests to Jira, one round trip of time: the second does not wait for the first.
    expect(asked).toHaveBeenCalledTimes(1)
    reply(answer(issue('IDE-1', 'In Arbeit')))
    await loading
    expect(jira.projectStatuses).toEqual(['In Arbeit'])
  })

  it('leaves the statuses out when the tickets could not be read (IDE-187)', async () => {
    const jira = useJiraStore()
    issues.mockResolvedValueOnce({
      ok: false,
      problem: 'offline',
      message: message('jira.unreachable'),
    })

    await jira.open('p1')

    expect(jira.list.kind).toBe('problem')
    expect(jira.projectStatuses).toEqual([])
  })

  it('keeps the list when the statuses cannot be had', async () => {
    const jira = useJiraStore()
    bridge().statuses = async () => {
      throw new Error('bridge')
    }

    await jira.open('p1')

    expect(jira.list.kind).toBe('ready')
    expect(jira.projectStatuses).toEqual([])
  })

  it('forgets the statuses of the project that was left', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    expect(jira.projectStatuses).toEqual(['In Arbeit'])
    bridge().statuses = async () => {
      throw new Error('bridge')
    }

    await jira.open('p2')

    expect(jira.projectStatuses).toEqual([])
  })

  it('says why the sign-in failed when the bridge breaks, and blocks a second one meanwhile', async () => {
    const jira = useJiraStore()
    let release: () => void = () => {}
    bridge().signIn = () =>
      new Promise((_resolve, reject) => {
        release = () => reject(new Error('bridge'))
      })

    const attempt = jira.signIn('p1', 'mock.atlassian.net', 'me@example.com', 'tok')
    expect(jira.signingIn).toBe(true)
    release()
    await attempt

    expect(jira.signingIn).toBe(false)
    expect(jira.signInError).not.toBeNull()
  })

  it('reports a setting of the key that the bridge could not do, not an error that is thrown', async () => {
    const jira = useJiraStore()
    bridge().setProjectKey = async () => {
      throw new Error('bridge')
    }

    const done = await jira.setProjectKey('p1', 'IDE').then(
      () => 'resolved',
      () => 'rejected',
    )

    expect(done).toBe('resolved')
    expect(jira.keyError).not.toBeNull()
  })

  it('knows that the list was cut off', async () => {
    const jira = useJiraStore()
    issues.mockResolvedValueOnce({ ...answer(issue('IDE-1', 'In Arbeit')), truncated: true } as JiraIssuesResult)

    await jira.open('p1')

    expect(jira.list.kind === 'ready' && jira.list.truncated).toBe(true)
  })
})

describe('a refresh that fails (IDE-194)', () => {
  type Bridge = Record<string, (...args: never[]) => unknown>
  const bridge = (): Bridge => (window as unknown as { endurance: { jira: Bridge } }).endurance.jira
  const offline: JiraIssuesResult = {
    ok: false,
    problem: 'offline',
    message: 'Keine Verbindung zu Jira.',
  }
  const keysOf = (jira: ReturnType<typeof useJiraStore>): string[] =>
    jira.list.kind === 'ready' ? jira.list.issues.map(({ key }) => key) : []

  it('keeps the list, and says that refreshing failed and the state of the list', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    const loadedAt = jira.loadedAt
    expect(loadedAt).not.toBeNull()

    issues.mockResolvedValueOnce(offline)
    await jira.refresh('p1')

    expect(jira.list.kind).toBe('ready')
    expect(keysOf(jira)).toEqual(['IDE-1'])
    expect(jira.refreshError).toEqual({ message: 'Keine Verbindung zu Jira.', needsSignIn: false })
    expect(jira.loadedAt).toBe(loadedAt)
    expect(jira.refreshing).toBe(false)
  })

  it('does the same when the bridge breaks, and also when the window opens again', async () => {
    const jira = useJiraStore()
    await jira.open('p1')

    issues.mockRejectedValueOnce(new Error('bridge'))
    await jira.open('p1')

    expect(keysOf(jira)).toEqual(['IDE-1'])
    expect(jira.refreshError).toEqual({ message: message('jira.unreachable'), needsSignIn: false })
  })

  it('forgets the failure once a refresh works, and the state moves on', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    issues.mockResolvedValueOnce(offline)
    await jira.refresh('p1')

    issues.mockResolvedValueOnce(answer(issue('IDE-1', 'In Arbeit'), issue('IDE-2', 'Test')))
    await jira.refresh('p1')

    expect(jira.refreshError).toBeNull()
    expect(keysOf(jira)).toEqual(['IDE-1', 'IDE-2'])
  })

  it('asks for a new sign-in where Atlassian no longer takes the token', async () => {
    const jira = useJiraStore()
    await jira.open('p1')

    issues.mockResolvedValueOnce({ ok: false, problem: 'unauthorized', message: 'Abgelehnt.' })
    await jira.refresh('p1')

    expect(keysOf(jira)).toEqual(['IDE-1'])
    expect(jira.refreshError).toEqual({ message: 'Abgelehnt.', needsSignIn: true })
  })

  it('shows the problem of a first load, with the way to sign in again for a token', async () => {
    const jira = useJiraStore()

    issues.mockResolvedValueOnce({ ok: false, problem: 'unauthorized', message: 'Abgelehnt.' })
    await jira.load('p1')
    expect(jira.list).toMatchObject({ kind: 'problem', needsSignIn: true })

    issues.mockResolvedValueOnce(offline)
    await jira.load('p1')
    expect(jira.list).toMatchObject({ kind: 'problem', needsSignIn: false })
  })

  it('signs in again on request, and stops asking once it worked or was cancelled', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    bridge().signIn = async () => ({ ok: true, status: signedIn })

    jira.beginSignInAgain()
    expect(jira.signingAgain).toBe(true)
    jira.cancelSignInAgain()
    expect(jira.signingAgain).toBe(false)

    jira.beginSignInAgain()
    await jira.signIn('p1', 'mock.atlassian.net', 'me@example.com', 'new')
    expect(jira.signingAgain).toBe(false)
    expect(keysOf(jira)).toEqual(['IDE-1'])
  })

  it('keeps asking if the new sign-in fails', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    bridge().signIn = async () => ({ ok: false, message: 'Abgelehnt.' })

    jira.beginSignInAgain()
    await jira.signIn('p1', 'mock.atlassian.net', 'me@example.com', 'bad')

    expect(jira.signingAgain).toBe(true)
    expect(jira.signInError).toBe('Abgelehnt.')
  })

  it('forgets all of it on signing out', async () => {
    const jira = useJiraStore()
    await jira.open('p1')
    issues.mockResolvedValueOnce(offline)
    await jira.refresh('p1')
    jira.beginSignInAgain()
    bridge().signOut = async () => ({ signedIn: false })

    await jira.signOut()

    expect(jira.refreshError).toBeNull()
    expect(jira.signingAgain).toBe(false)
    expect(jira.loadedAt).toBeNull()
  })
})
