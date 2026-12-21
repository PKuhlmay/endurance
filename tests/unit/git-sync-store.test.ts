import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { failureOf, noticeOf } from '../../src/renderer/src/git/sync-text'
import { useGitStore } from '../../src/renderer/src/stores/git'
import { useGitCommitStore, type GitCommitState } from '../../src/renderer/src/stores/git-commit'
import { useGitSyncStore } from '../../src/renderer/src/stores/git-sync'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { GitChange, GitStatus, GitStatusApi, GitUpstream } from '../../src/shared/git'
import type { CommitResult, GitCommitApi } from '../../src/shared/git-commit'
import {
  fetchIntervalMs,
  type FetchOutcome,
  type GitSyncApi,
  type SyncResult,
} from '../../src/shared/git-sync'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }
const other: Project = { id: 'id-other', root: '/p/other', name: 'other' }

const change = (name: string, root = '/p/app'): GitChange => ({
  path: `${root}/${name}`,
  originalPath: null,
  kind: 'modified',
  repository: null,
})

const upstream: GitUpstream = { name: 'origin/main', ahead: 1, behind: 2 }

function repository(
  changes: GitChange[],
  {
    branch = 'main',
    commit = 'c1',
    tracking = upstream,
  }: { branch?: string | null; commit?: string; tracking?: GitUpstream | null } = {},
): GitStatus {
  return {
    kind: 'repository',
    head: { branch, commit },
    upstream: tracking,
    changes,
    total: changes.length,
    ignored: [],
    untracked: [],
  }
}

const synced: SyncResult = { ok: true, changed: true, detail: null }
const committed: CommitResult = {
  ok: true,
  commit: 'abcdef0123456789',
  addedByHooks: [],
  keptOnDisk: [],
  partlyStaged: [],
  indexProblem: null,
}

let answers: Map<string, GitStatus>
let report: (projectId: string) => void
let bridge: {
  push: Mock<GitSyncApi['push']>
  pull: Mock<GitSyncApi['pull']>
  fetch: Mock<GitSyncApi['fetch']>
  cancelSync: Mock<GitSyncApi['cancelSync']>
  commit: Mock<GitCommitApi['commit']>
  commitTemplate: Mock<GitCommitApi['commitTemplate']>
  setCommitTemplate: Mock<GitCommitApi['setCommitTemplate']>
}

beforeEach(() => {
  setActivePinia(createPinia())
  answers = new Map([
    [app.id, repository([change('a.ts'), change('b.ts')])],
    [other.id, repository([], { branch: 'main' })],
  ])
  bridge = {
    push: vi.fn<GitSyncApi['push']>(async () => synced),
    pull: vi.fn<GitSyncApi['pull']>(async () => synced),
    fetch: vi.fn<GitSyncApi['fetch']>(async () => 'done' as FetchOutcome),
    commit: vi.fn<GitCommitApi['commit']>(async () => committed),
    cancelSync: vi.fn<GitSyncApi['cancelSync']>(async () => {}),
    commitTemplate: vi.fn<GitCommitApi['commitTemplate']>(async () => true),
    setCommitTemplate: vi.fn<GitCommitApi['setCommitTemplate']>(async () => {}),
  }
  const status: GitStatusApi = {
    status: vi.fn(async (id: string) => answers.get(id) ?? { kind: 'no-repository' as const }),
    discard: vi.fn(async () => ({ ok: true as const })),
    onChanged: vi.fn((listener) => {
      report = (projectId) => listener({ projectId })
      return () => {}
    }),
  }
  const events = new EventTarget()
  vi.stubGlobal('window', {
    endurance: { git: { ...status, ...bridge }, projects: { close: async () => {} } },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app, other])
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** The stores, with the status of the first project read. */
async function opened() {
  const git = useGitStore()
  const sync = useGitSyncStore()
  const commits = useGitCommitStore()
  git.stateOf(app.id)
  await settled()
  const state = sync.stateOf(app.id)
  // Read only for the app; the tests set the draft up the way the form's fields do.
  const draft: GitCommitState | undefined = commits.stateOf(app.id)
  if (!state || !draft) throw new Error('no state')
  return { git, sync, commits, state, draft }
}

async function becomes(status: GitStatus, id = app.id): Promise<void> {
  answers.set(id, status)
  report(id)
  await settled()
}

describe('push and pull', () => {
  it('push the branch in view, and say that it worked', async () => {
    const { sync, state } = await opened()
    await sync.push(app.id)
    expect(bridge.push).toHaveBeenCalledWith(app.id, 'main', false)
    expect(state.running).toBeNull()
    expect(state.notice).toBe('Push abgeschlossen.')
    expect(state.failure).toBeNull()

    await sync.pull(app.id)
    expect(bridge.pull).toHaveBeenCalledWith(app.id, 'main')
    expect(state.notice).toBe('Pull abgeschlossen.')
  })

  it('say what git said when it did not work, and keep the words', async () => {
    bridge.push.mockResolvedValue({
      ok: false,
      reason: 'git',
      problem: 'rejected',
      detail: ' ! [rejected] main -> main (fetch first)',
      activity: null,
    })
    const { sync, state } = await opened()

    await sync.push(app.id)

    expect(state.failure?.text).toContain('abgelehnt')
    expect(state.failure?.text).toContain('Pull')
    expect(state.failure?.detail).toBe(' ! [rejected] main -> main (fetch first)')
    expect(state.notice).toBeNull()
    // The next try starts clean.
    bridge.push.mockResolvedValue(synced)
    await sync.push(app.id)
    expect(state.failure).toBeNull()
  })

  it('show that they run, and do not start a second one meanwhile', async () => {
    let finish: (result: SyncResult) => void = () => {}
    bridge.pull.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const { sync, state } = await opened()

    const first = sync.pull(app.id)
    expect(state.running).toBe('pull')
    expect(sync.canSync(app.id)).toBe(false)
    expect(await sync.push(app.id)).toBeNull()
    expect(await sync.pull(app.id)).toBeNull()
    expect(bridge.push).not.toHaveBeenCalled()
    expect(bridge.pull).toHaveBeenCalledTimes(1)

    finish(synced)
    await first
    expect(state.running).toBeNull()
    expect(sync.canSync(app.id)).toBe(true)
  })

  it('can be cancelled while they run, and say it plainly (IDE-193)', async () => {
    let finish: (result: SyncResult) => void = () => {}
    bridge.push.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const { sync, state } = await opened()
    // Nothing runs: nothing to ask the main process to stop.
    await sync.cancel(app.id)
    expect(bridge.cancelSync).not.toHaveBeenCalled()

    const running = sync.push(app.id)
    await sync.cancel(app.id)
    expect(bridge.cancelSync).toHaveBeenCalledWith(app.id)
    finish({ ok: false, reason: 'cancelled' })
    await running

    expect(state.running).toBeNull()
    expect(state.failure?.text).toBe('Push wurde abgebrochen.')
  })

  it('tells what a pull that was stopped half-way left, and what was taken back', async () => {
    const left = { activity: 'rebase', undone: true, stashed: false, detail: null } as const
    bridge.pull.mockResolvedValue({ ok: false, reason: 'cancelled', left })
    const { sync, state } = await opened()

    await sync.pull(app.id)
    expect(state.failure?.text).toContain('abgebrochen, nachdem er schon begonnen hatte')
    expect(state.failure?.text).toContain('Der Rebase wurde zurückgenommen')

    bridge.pull.mockResolvedValue({
      ok: false,
      reason: 'cancelled',
      left: { activity: 'rebase', undone: false, stashed: true, detail: null },
    })
    await sync.pull(app.id)
    expect(state.failure?.text).toContain('läuft noch')
    expect(state.failure?.text).toContain('liegen noch im Stash')
    expect(state.failure?.text).not.toContain('wurde zurückgenommen')
  })

  it('need a branch, and pull needs a counterpart on the server', async () => {
    const { sync } = await opened()
    expect(sync.canSync(app.id)).toBe(true)
    expect(sync.canPull(app.id)).toBe(true)

    await becomes(repository([], { tracking: null }))
    expect(sync.canSync(app.id)).toBe(true)
    expect(sync.canPull(app.id)).toBe(false)
    expect(await sync.pull(app.id)).toBeNull()

    await becomes(repository([], { branch: null }))
    expect(sync.canSync(app.id)).toBe(false)
    expect(await sync.push(app.id)).toBeNull()
    expect(bridge.push).not.toHaveBeenCalled()
  })

  it('create a branch that the server does not have, and say so', async () => {
    const { sync, state } = await opened()
    await becomes(repository([], { tracking: null }))
    expect(sync.createsOnServer(app.id)).toBe(true)

    await sync.push(app.id)

    expect(bridge.push).toHaveBeenCalledWith(app.id, 'main', true)
    expect(state.notice).toBe('Der Zweig ist jetzt auf dem Server.')
  })

  it('push as usual once the branch has a counterpart', async () => {
    const { sync } = await opened()
    expect(sync.createsOnServer(app.id)).toBe(false)
    await sync.push(app.id)
    expect(bridge.push).toHaveBeenCalledWith(app.id, 'main', false)
  })

  it('tell the bridge a failure of its own as a message', async () => {
    bridge.push.mockRejectedValue(new Error('gone'))
    const { sync, state } = await opened()
    await sync.push(app.id)
    expect(state.failure?.text).toContain('nicht erreichbar')
    expect(state.running).toBeNull()
  })

  it('read the status again afterwards', async () => {
    const { sync } = await opened()
    await becomes(repository([], { tracking: { name: 'origin/main', ahead: 1, behind: 0 } }))
    answers.set(app.id, repository([], { tracking: { name: 'origin/main', ahead: 0, behind: 0 } }))
    await sync.push(app.id)
    const status = useGitStore().stateOf(app.id)?.status
    expect(status?.kind === 'repository' && status.upstream?.ahead).toBe(0)
  })
})

describe('a pull with changes that are not committed', () => {
  /** While the changes are parked, git has moved the branch and the list is empty. */
  function pullsWhileParked(): void {
    bridge.pull.mockImplementation(async () => {
      answers.set(app.id, repository([], { commit: 'c2' }))
      report(app.id)
      await settled()
      answers.set(app.id, repository([change('a.ts'), change('b.ts'), change('new.ts')], { commit: 'c2' }))
      return synced
    })
  }

  it('keeps the file that was unchecked unchecked, and leaves what was checked', async () => {
    pullsWhileParked()
    const { git, sync } = await opened()
    git.setChecked(app.id, '/p/app/b.ts', false)
    expect(git.checkedChanges(app.id).map((each) => each.path)).toEqual(['/p/app/a.ts'])

    await sync.pull(app.id)

    const status = git.stateOf(app.id)?.status
    expect(status?.kind === 'repository' && status.head.commit).toBe('c2')
    expect(git.checkedChanges(app.id).map((each) => each.path)).toEqual([
      '/p/app/a.ts',
      '/p/app/new.ts',
    ])
  })

  it('does not bring back a choice for a file that is not changed any more', async () => {
    bridge.pull.mockImplementation(async () => {
      answers.set(app.id, repository([change('a.ts')], { commit: 'c2' }))
      return synced
    })
    const { git, sync } = await opened()
    git.setChecked(app.id, '/p/app/b.ts', false)

    await sync.pull(app.id)
    answers.set(app.id, repository([change('a.ts'), change('b.ts')], { commit: 'c3' }))
    await git.refresh(app.id)

    expect(git.checkedChanges(app.id).map((each) => each.path)).toEqual([
      '/p/app/a.ts',
      '/p/app/b.ts',
    ])
  })

  it('is not needed after a push, which moves nothing', async () => {
    const { git, sync } = await opened()
    git.setChecked(app.id, '/p/app/b.ts', false)
    await sync.push(app.id)
    expect(git.checkedChanges(app.id).map((each) => each.path)).toEqual(['/p/app/a.ts'])
  })
})

describe('Commit und Push', () => {
  /** What the repository looks like after the commit: the files are in it. */
  function afterCommit(): void {
    bridge.commit.mockImplementation(async () => {
      answers.set(app.id, repository([], { commit: 'abcdef0123456789', tracking: { ...upstream, ahead: 2 } }))
      return committed
    })
  }

  async function ready() {
    const stores = await opened()
    stores.draft.message = 'Add the thing'
    return stores
  }

  it('pushes after the commit, and tells both', async () => {
    afterCommit()
    const { sync, draft } = await ready()

    await sync.commitAndPush(app.id)

    expect(bridge.commit).toHaveBeenCalledTimes(1)
    expect(bridge.push).toHaveBeenCalledWith(app.id, 'main', false)
    expect(draft.message).toBe('')
    expect(draft.failure).toBeNull()
    expect(draft.notice).toBe('Commit abcdef0 erstellt.\nPush abgeschlossen.')
    expect(sync.stateOf(app.id)?.afterCommit).toBe(false)
  })

  it('creates the branch on the server when it has none yet, and tells both', async () => {
    bridge.commit.mockImplementation(async () => {
      answers.set(app.id, repository([], { commit: 'abcdef0123456789', tracking: null }))
      return committed
    })
    const { sync, draft } = await ready()
    await becomes(repository([change('a.ts')], { tracking: null }))

    await sync.commitAndPush(app.id)

    expect(bridge.push).toHaveBeenCalledWith(app.id, 'main', true)
    expect(draft.notice).toBe('Commit abcdef0 erstellt.\nDer Zweig ist jetzt auf dem Server.')
  })

  it('does not push when no commit was made', async () => {
    bridge.commit.mockResolvedValue({ ok: false, reason: 'nothing-to-commit' })
    const { sync, draft } = await ready()

    await sync.commitAndPush(app.id)

    expect(bridge.push).not.toHaveBeenCalled()
    expect(draft.message).toBe('Add the thing')
    expect(draft.failure?.text).toContain('nichts committet')
  })

  it('keeps the commit when the push fails, and says so where the commit is told', async () => {
    afterCommit()
    bridge.push.mockResolvedValue({
      ok: false,
      reason: 'git',
      problem: 'authentication',
      detail: 'fatal: could not read Username',
      activity: null,
    })
    const { sync, draft } = await ready()

    await sync.commitAndPush(app.id)

    // The commit is there and the draft went with it.
    expect(draft.message).toBe('')
    expect(draft.failure?.text).toContain('Der Commit abcdef0 ist da, aber der Push hat nicht geklappt.')
    expect(draft.failure?.text).toContain('Anmeldung')
    expect(draft.failure?.detail).toBe('fatal: could not read Username')
    // And nothing is said twice, in the status bar.
    expect(sync.stateOf(app.id)?.failure).toBeNull()
    expect(sync.stateOf(app.id)?.notice).toBeNull()
  })

  it('is not possible without a message, without checked files, or without a branch', async () => {
    const { sync, draft, git } = await opened()
    expect(sync.canCommitAndPush(app.id)).toBe(false)

    draft.message = 'Add the thing'
    expect(sync.canCommitAndPush(app.id)).toBe(true)

    git.setAllChecked(app.id, false)
    expect(sync.canCommitAndPush(app.id)).toBe(false)
    git.setAllChecked(app.id, true)

    await becomes(repository([change('a.ts')], { branch: null }))
    expect(sync.canCommitAndPush(app.id)).toBe(false)
    await sync.commitAndPush(app.id)
    expect(bridge.commit).not.toHaveBeenCalled()
  })

  it('is not possible while a pull runs', async () => {
    bridge.pull.mockImplementation(() => new Promise(() => {}))
    const { sync, commits } = await ready()
    void sync.pull(app.id)
    expect(commits.canCommit(app.id)).toBe(true)
    expect(sync.canCommitAndPush(app.id)).toBe(false)
  })
})

describe('the quiet fetch', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  })

  it('looks at the project in front when it is known, and then every few minutes', async () => {
    await opened()
    expect(bridge.fetch.mock.calls).toEqual([[app.id]])

    await vi.advanceTimersByTimeAsync(fetchIntervalMs - 1)
    expect(bridge.fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(bridge.fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(fetchIntervalMs)
    expect(bridge.fetch).toHaveBeenCalledTimes(3)
    expect(bridge.fetch.mock.calls.every(([id]) => id === app.id)).toBe(true)
  })

  it('notes when the last fetch worked, and says so when it failed (IDE-193)', async () => {
    vi.setSystemTime(new Date('2026-12-20T10:00:00'))
    const { sync } = await opened()
    expect(sync.stateOf(app.id)).toMatchObject({
      fetchFailed: false,
      lastSyncAt: new Date('2026-12-20T10:00:00').getTime(),
    })

    bridge.fetch.mockResolvedValue('failed')
    await vi.advanceTimersByTimeAsync(fetchIntervalMs)
    expect(sync.stateOf(app.id)?.fetchFailed).toBe(true)
    // The time of the last fetch that worked stays.
    expect(sync.stateOf(app.id)?.lastSyncAt).toBe(new Date('2026-12-20T10:00:00').getTime())

    bridge.fetch.mockResolvedValue('skipped')
    await vi.advanceTimersByTimeAsync(fetchIntervalMs)
    expect(sync.stateOf(app.id)?.fetchFailed).toBe(true)

    bridge.fetch.mockResolvedValue('done')
    await vi.advanceTimersByTimeAsync(fetchIntervalMs)
    expect(sync.stateOf(app.id)?.fetchFailed).toBe(false)
  })

  it('counts a fetch that threw as a failed one', async () => {
    bridge.fetch.mockRejectedValue(new Error('ipc'))
    const { sync } = await opened()
    expect(sync.stateOf(app.id)?.fetchFailed).toBe(true)
    expect(sync.stateOf(app.id)?.lastSyncAt).toBeNull()
  })

  it('is for the project in front only, and takes up the other when it comes to the front', async () => {
    await opened()
    useProjectsStore().activate(other.id)
    await vi.advanceTimersByTimeAsync(10)
    expect(bridge.fetch.mock.calls).toEqual([[app.id], [other.id]])

    await vi.advanceTimersByTimeAsync(fetchIntervalMs)
    expect(bridge.fetch.mock.calls.slice(2)).toEqual([[other.id]])

    // Back to the first one, which was fetched a while ago.
    useProjectsStore().activate(app.id)
    await vi.advanceTimersByTimeAsync(10)
    expect(bridge.fetch.mock.calls.slice(3)).toEqual([[app.id]])
  })

  it('does not fetch again when the project comes to the front soon after its last fetch', async () => {
    await opened()
    useProjectsStore().activate(other.id)
    await vi.advanceTimersByTimeAsync(10)
    useProjectsStore().activate(app.id)
    await vi.advanceTimersByTimeAsync(10)
    expect(bridge.fetch.mock.calls).toEqual([[app.id], [other.id]])
  })

  it('does not fetch a project on the timer that was fetched a moment ago when it came to the front (IDE-151)', async () => {
    await opened()
    await vi.advanceTimersByTimeAsync(100_000)
    useProjectsStore().activate(other.id)
    await vi.advanceTimersByTimeAsync(10)
    expect(bridge.fetch.mock.calls).toEqual([[app.id], [other.id]])

    // The timer ticks at the interval of the store, 200 s after the fetch of `other`.
    await vi.advanceTimersByTimeAsync(fetchIntervalMs - 100_000)
    expect(bridge.fetch).toHaveBeenCalledTimes(2)

    // It is due at the tick after that.
    await vi.advanceTimersByTimeAsync(fetchIntervalMs)
    expect(bridge.fetch.mock.calls.at(-1)).toEqual([other.id])
  })

  it('fetches a project that is opened again, however soon after it was closed (IDE-151)', async () => {
    await opened()
    const ofApp = (): number => bridge.fetch.mock.calls.filter(([id]) => id === app.id).length
    expect(ofApp()).toBe(1)

    await useProjectsStore().close(app.id)
    useProjectsStore().show([app])
    useProjectsStore().activate(app.id)
    await opened()
    await vi.advanceTimersByTimeAsync(10)

    expect(ofApp()).toBe(2)
  })

  it('has nothing to fetch for a branch without a counterpart, or without a repository', async () => {
    answers.set(app.id, repository([], { tracking: null }))
    await opened()
    await vi.advanceTimersByTimeAsync(fetchIntervalMs * 2)
    expect(bridge.fetch).not.toHaveBeenCalled()
  })

  it('says nothing when it does not work', async () => {
    bridge.fetch.mockRejectedValue(new Error('no network'))
    const { state } = await opened()

    await vi.advanceTimersByTimeAsync(fetchIntervalMs)

    expect(bridge.fetch).toHaveBeenCalledTimes(2)
    expect(state.failure).toBeNull()
    expect(state.notice).toBeNull()
    expect(console.error).not.toHaveBeenCalled()
  })
})

describe('what the user is told', () => {
  it('has words for every failure, and git\'s own below', () => {
    const reasons: Parameters<typeof failureOf>[1][] = [
      { ok: false, reason: 'cancelled' },
      { ok: false, reason: 'unavailable' },
      { ok: false, reason: 'head-moved' },
      { ok: false, reason: 'detached' },
      { ok: false, reason: 'in-progress', activity: 'rebase' },
    ]
    for (const reason of reasons) {
      expect(failureOf('pull', reason, 'main').text).not.toBe('')
    }
    expect(failureOf('push', { ok: false, reason: 'in-progress', activity: 'merge' }, 'main').text).toContain('Merge')
  })

  it.each([
    ['rejected', 'Pull'],
    ['refused', 'Hook'],
    ['no-upstream', 'Gegenstück auf dem Server'],
    ['no-remote', 'git remote add origin'],
    ['conflict', 'Änderungen'],
    ['stash-conflict', 'Stash'],
    ['authentication', 'Anmeldung'],
    ['network', 'nicht erreichbar'],
    ['other', 'fehlgeschlagen'],
  ] as const)('%s says "%s"', (problem, word) => {
    const message = failureOf(
      'push',
      { ok: false, reason: 'git', problem, detail: 'git said', activity: null },
      'feature',
    )
    expect(message.text).toContain(word)
    expect(message.detail).toBe('git said')
  })

  it('names what a conflict leaves in the repository', () => {
    const message = failureOf(
      'pull',
      { ok: false, reason: 'git', problem: 'conflict', detail: null, activity: 'rebase' },
      'main',
    )
    expect(message.text).toContain('git rebase --continue')
    // The way out is the button of the area "Änderungen", not a command (IDE-198).
    expect(message.text).toContain('Knopf im Bereich „Änderungen“')
  })

  it('says that the server has the branch already, when creating it was refused', () => {
    const message = failureOf(
      'push',
      { ok: false, reason: 'git', problem: 'rejected', detail: 'git said', activity: null },
      'feature',
      true,
    )
    expect(message.text).toContain('Auf dem Server gibt es schon einen Zweig „feature“')
    // Pull is not there for a branch without a counterpart.
    expect(message.text).not.toContain('„Pull“')
  })

  it('tells the creation of a branch, also when no commit had to go', () => {
    expect(noticeOf('push', true, true)).toBe('Der Zweig ist jetzt auf dem Server.')
    expect(noticeOf('push', false, true)).toBe('Der Zweig ist jetzt auf dem Server.')
    expect(noticeOf('pull', true, true)).toBe('Pull abgeschlossen.')
  })

  it('says that nothing happened when nothing did', () => {
    expect(noticeOf('push', false)).toBe('Es gab nichts zu pushen.')
    expect(noticeOf('pull', false)).toBe('Schon auf dem neuesten Stand.')
  })
})
