import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useGitStore } from '../../src/renderer/src/stores/git'
import { useGitLogStore } from '../../src/renderer/src/stores/git-log'
import { useLayoutStore } from '../../src/renderer/src/stores/layout'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { GitRepositoryStatus, GitStatus } from '../../src/shared/git'
import {
  logPageSize,
  type CommitRequest,
  type CommitResult,
  type LogCommit,
  type LogRequest,
  type LogResult,
} from '../../src/shared/git-log'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }
const other: Project = { id: 'id-other', root: '/p/other', name: 'other' }

const idOf = (n: number): string => n.toString(16).padStart(40, '0')

/** Newest first: commit n has the id n. */
const historyOf = (count: number, unpushed = 0): LogCommit[] =>
  Array.from({ length: count }, (_, i) => ({
    id: idOf(count - i),
    parents: count - i === 1 ? 0 : 1,
    parentIds: count - i === 1 ? [] : [idOf(count - i - 1)],
    subject: `commit ${count - i}`,
    author: 'Test',
    time: 1_700_000_000 + count - i,
    unpushed: i < unpushed,
    refs: [],
  }))

function status(head: string, ahead = 0): GitRepositoryStatus {
  return {
    kind: 'repository',
    head: { branch: 'main', commit: head },
    upstream: { name: 'origin/main', ahead, behind: 0 },
    changes: [],
    total: 0,
    ignored: [],
    untracked: [],
  }
}

/** What the main process would answer, by project. */
let statuses: Map<string, GitStatus>
let histories: Map<string, LogCommit[]>
let report: (projectId: string, refs?: boolean) => void
let readLog: Mock<(request: LogRequest) => Promise<LogResult>>
let readCommit: Mock<(request: CommitRequest) => Promise<CommitResult>>

beforeEach(() => {
  setActivePinia(createPinia())
  statuses = new Map([
    [app.id, status(idOf(250))],
    [other.id, status(idOf(5))],
  ])
  histories = new Map([
    [app.id, historyOf(250)],
    [other.id, historyOf(5)],
  ])
  readLog = vi.fn(async ({ projectId, head, skip, count }) => {
    const all = histories.get(projectId) ?? []
    const from = head === null ? 0 : all.findIndex((commit) => commit.id === head)
    const commits = all.slice(from + skip, from + skip + count)
    return {
      kind: 'commits',
      head: all[from]?.id ?? '',
      branch: 'main',
      upstream: { kind: 'tracking', name: 'origin/main' },
      marked: true,
      ahead: all.filter((commit) => commit.unpushed).length,
      commits,
      hasMore: from + skip + count < all.length,
    }
  })
  readCommit = vi.fn(async ({ commit }) => ({
    kind: 'commit',
    id: commit,
    parents: [],
    author: 'Test',
    time: 1,
    message: 'message',
    files: [],
    total: 0,
    outside: 0,
    parentMissing: false,
  }))
  const events = new EventTarget()
  vi.stubGlobal('window', {
    endurance: {
      git: {
        status: vi.fn(async (id: string) => statuses.get(id) ?? { kind: 'no-repository' as const }),
        onChanged: (listener: (changed: { projectId: string; refs: boolean }) => void) => {
          report = (projectId, refs = false) => listener({ projectId, refs })
          return () => {}
        },
        readLog,
        readCommit,
      },
      projects: { close: async () => {} },
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app, other])
  useProjectsStore().activate(app.id)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settled = async (): Promise<void> => {
  for (let round = 0; round < 3; round++) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** The store, with the history of `app` asked for and read. */
async function opened() {
  const log = useGitLogStore()
  log.stateOf(app.id)
  await settled()
  return log
}

/** The answer of the stand-in for `readLog` as it was set up, to build another from. */
function realRead(): (request: LogRequest) => Promise<LogResult> {
  const real = readLog.getMockImplementation()
  if (!real) throw new Error('readLog has no stand-in')
  return real
}

/** The main process now answers this, and says that something has changed. */
async function becomes(projectId: string, next: GitStatus, history?: LogCommit[]): Promise<void> {
  statuses.set(projectId, next)
  if (history) histories.set(projectId, history)
  report(projectId)
  await settled()
}

const subjects = (projectId = app.id): string[] =>
  (useGitLogStore().stateOf(projectId)?.commits ?? []).map((commit) => commit.subject)

describe('git log store: reading', () => {
  it('reads the first page once the status is there', async () => {
    const log = await opened()

    expect(log.stateOf(app.id)?.commits).toHaveLength(logPageSize)
    expect(log.stateOf(app.id)?.view).toMatchObject({ kind: 'commits', hasMore: true })
    expect(readLog).toHaveBeenCalledTimes(1)
    expect(readLog).toHaveBeenCalledWith({
      projectId: app.id,
      head: null,
      skip: 0,
      count: logPageSize,
    })
  })

  it('reads the next page from the same commit, and not again while one is under way', async () => {
    const log = await opened()

    log.loadMore(app.id)
    log.loadMore(app.id)
    await settled()

    expect(readLog).toHaveBeenCalledTimes(2)
    expect(readLog).toHaveBeenLastCalledWith({
      projectId: app.id,
      head: idOf(250),
      skip: logPageSize,
      count: logPageSize,
    })
    expect(log.stateOf(app.id)?.commits).toHaveLength(2 * logPageSize)

    log.loadMore(app.id)
    await settled()
    expect(log.stateOf(app.id)?.commits).toHaveLength(250)
    expect(log.stateOf(app.id)?.view).toMatchObject({ hasMore: false })
    log.loadMore(app.id)
    await settled()
    expect(readLog).toHaveBeenCalledTimes(3)
  })

  it('reads a project that is not in front when it comes to the front', async () => {
    const log = useGitLogStore()
    useGitStore().stateOf(other.id)
    log.stateOf(other.id)
    await settled()
    expect(readLog).not.toHaveBeenCalled()

    useProjectsStore().activate(other.id)
    await settled()

    expect(subjects(other.id)).toHaveLength(5)
  })

  it('reads again when HEAD or the upstream has moved, not for other changes', async () => {
    await opened()

    await becomes(app.id, { ...status(idOf(250)), total: 3 })
    expect(readLog).toHaveBeenCalledTimes(1)

    await becomes(app.id, status(idOf(251), 1), [...historyOf(251, 1)])
    expect(readLog).toHaveBeenCalledTimes(2)
    expect(subjects()[0]).toBe('commit 251')
    expect(useGitLogStore().stateOf(app.id)?.commits[0]?.unpushed).toBe(true)

    // A push: only the upstream moves.
    await becomes(app.id, status(idOf(251), 0), historyOf(251, 0))
    expect(readLog).toHaveBeenCalledTimes(3)
    expect(useGitLogStore().stateOf(app.id)?.commits[0]?.unpushed).toBe(false)
  })

  describe('the refs at the commits (IDE-69)', () => {
    const tagged = (history: LogCommit[], index: number, refs: LogCommit['refs']): LogCommit[] =>
      history.map((commit, i) => (i === index ? { ...commit, refs } : commit))
    const v1 = { kind: 'tag', name: 'v1.0.0', head: false } as const
    const refsOf = (projectId = app.id) =>
      useGitLogStore()
        .stateOf(projectId)
        ?.commits.map((commit) => commit.refs.map(({ name }) => name))

    it('reads again when refs changed while HEAD and the upstream stand still', async () => {
      await opened()
      expect(refsOf()?.[3]).toEqual([])

      // A new tag, a fetch or a push of another branch: the status says nothing new.
      histories.set(app.id, tagged(historyOf(250), 3, [v1]))
      report(app.id, true)
      await settled()

      expect(readLog).toHaveBeenCalledTimes(2)
      expect(refsOf()?.[3]).toEqual(['v1.0.0'])

      // An edit of a file is no reason to read the history.
      report(app.id, false)
      await settled()
      expect(readLog).toHaveBeenCalledTimes(2)
    })

    it('takes the new refs although the commits are the same ones', async () => {
      const log = await opened()
      const before = log.stateOf(app.id)?.commits

      histories.set(app.id, tagged(historyOf(250), 0, [v1]))
      await log.refresh(app.id)
      expect(log.stateOf(app.id)?.commits).not.toBe(before)
      expect(refsOf()?.[0]).toEqual(['v1.0.0'])

      const same = log.stateOf(app.id)?.commits
      histories.set(app.id, tagged(historyOf(250), 0, [{ ...v1 }]))
      await log.refresh(app.id)
      expect(log.stateOf(app.id)?.commits, 'equal refs keep the list').toBe(same)
    })

    it('reads a project that is not in front when it comes to the front', async () => {
      const log = useGitLogStore()
      useGitStore().stateOf(other.id)
      log.stateOf(other.id)
      useProjectsStore().activate(other.id)
      await settled()
      useProjectsStore().activate(app.id)
      await settled()
      readLog.mockClear()

      histories.set(other.id, tagged(historyOf(5), 0, [v1]))
      report(other.id, true)
      await settled()
      expect(readLog).not.toHaveBeenCalled()

      useProjectsStore().activate(other.id)
      await settled()
      expect(refsOf(other.id)?.[0]).toEqual(['v1.0.0'])
    })
  })

  it('reads as many commits again as were loaded', async () => {
    const log = await opened()
    log.loadMore(app.id)
    await settled()

    await becomes(app.id, status(idOf(251)), historyOf(251))

    expect(readLog).toHaveBeenLastCalledWith({
      projectId: app.id,
      head: null,
      skip: 0,
      count: 2 * logPageSize,
    })
    expect(log.stateOf(app.id)?.commits).toHaveLength(2 * logPageSize)
  })

  it('keeps the same list when nothing in it has changed', async () => {
    const log = await opened()
    const before = log.stateOf(app.id)?.commits

    await becomes(app.id, status(idOf(250), 0))
    await log.refresh(app.id)

    expect(log.stateOf(app.id)?.commits).toBe(before)
  })

  it('forgets the history when the folder is no repository any more', async () => {
    const log = await opened()

    await becomes(app.id, { kind: 'no-repository' })

    expect(log.stateOf(app.id)?.commits).toEqual([])
    expect(log.stateOf(app.id)?.view).toEqual({ kind: 'loading' })
  })

  it('says why a page could not be read, and keeps what it has', async () => {
    const log = await opened()
    readLog.mockResolvedValueOnce({ kind: 'failed', detail: 'boom' })

    log.loadMore(app.id)
    await settled()

    expect(log.stateOf(app.id)?.moreError).toBe('boom')
    expect(log.stateOf(app.id)?.commits).toHaveLength(logPageSize)
    expect(log.stateOf(app.id)?.loadingMore).toBe(false)

    log.loadMore(app.id)
    await settled()
    expect(log.stateOf(app.id)?.moreError).toBeNull()
    expect(log.stateOf(app.id)?.commits).toHaveLength(2 * logPageSize)
  })

  it('reads again from the top when the history moved while reading the next page', async () => {
    const log = await opened()
    readLog.mockResolvedValueOnce({
      kind: 'commits',
      head: idOf(999),
      branch: 'main',
      upstream: { kind: 'none' },
      marked: false,
      ahead: null,
      commits: [],
      hasMore: false,
    })

    log.loadMore(app.id)
    await settled()

    expect(readLog).toHaveBeenCalledTimes(3)
    expect(readLog).toHaveBeenLastCalledWith(expect.objectContaining({ head: null, skip: 0 }))
  })
})

describe('git log store: the chosen commit', () => {
  it('reads the files of a commit, and ignores an answer for one that is no longer chosen', async () => {
    const log = await opened()
    const answers: ((result: CommitResult) => void)[] = []
    readCommit.mockImplementation(
      () => new Promise<CommitResult>((resolve) => answers.push(resolve)),
    )

    void log.choose(app.id, idOf(250))
    void log.choose(app.id, idOf(249))
    expect(log.stateOf(app.id)?.detail).toEqual({ commit: idOf(249), result: null })
    const missing: CommitResult = { kind: 'missing' }
    answers[1]?.(missing)
    await settled()
    answers[0]?.({ kind: 'failed', detail: 'late' })
    await settled()

    expect(log.stateOf(app.id)?.detail).toEqual({ commit: idOf(249), result: missing })
  })

  it('keeps the choice while the commit is in the history, and drops it when it is gone', async () => {
    const log = await opened()
    await log.choose(app.id, idOf(250))
    expect(log.stateOf(app.id)?.detail?.result).toMatchObject({ kind: 'commit' })

    // A new commit on top: the chosen one stays, and so does what was read of it.
    await becomes(app.id, status(idOf(251)), historyOf(251))
    expect(log.stateOf(app.id)?.detail?.commit).toBe(idOf(250))

    // Amended away, with the whole history in view.
    useProjectsStore().activate(other.id)
    await settled()
    await log.choose(other.id, idOf(5))
    await becomes(other.id, status(idOf(6)), historyOf(6).filter((commit) => commit.id !== idOf(5)))
    expect(log.stateOf(other.id)?.detail).toBeNull()
  })

  it('keeps the choice of a commit that may only be further down than what was read', async () => {
    const log = await opened()
    await log.choose(app.id, idOf(10))

    await becomes(app.id, status(idOf(260)), historyOf(260))

    expect(log.stateOf(app.id)?.detail?.commit).toBe(idOf(10))
  })

  it('closes the files', async () => {
    const log = await opened()
    await log.choose(app.id, idOf(250))

    await log.choose(app.id, null)

    expect(log.stateOf(app.id)?.detail).toBeNull()
  })

  it('keeps where the list was scrolled to', async () => {
    const log = await opened()

    log.setScroll(app.id, 420)
    await becomes(app.id, status(idOf(251)), historyOf(251))

    expect(log.stateOf(app.id)?.scrollTop).toBe(420)
  })
})

describe('git log store: revealing a commit by its id (IDE-84)', () => {
  it('reads pages until the commit is there, chooses it and asks the list to scroll to it', async () => {
    const log = await opened()
    expect(log.stateOf(app.id)?.commits).toHaveLength(logPageSize)

    // Commit 10 is the 241st of 250: two pages further down.
    expect(await log.reveal(app.id, idOf(10))).toBe(true)

    const state = log.stateOf(app.id)
    expect(state?.commits.some((commit) => commit.id === idOf(10))).toBe(true)
    expect(state?.detail?.commit).toBe(idOf(10))
    expect(state?.scrollTo).toEqual({ commit: idOf(10), seq: 1 })
    expect(readCommit).toHaveBeenCalledWith({ projectId: app.id, commit: idOf(10) })
  })

  it('does not read further than it needs to', async () => {
    const log = await opened()

    await log.reveal(app.id, idOf(250 - logPageSize - 5))

    expect(log.stateOf(app.id)?.commits).toHaveLength(2 * logPageSize)
  })

  it('asks again for the same commit with a new request, so that the list scrolls again', async () => {
    const log = await opened()
    await log.reveal(app.id, idOf(250))

    await log.reveal(app.id, idOf(250))

    expect(log.stateOf(app.id)?.scrollTo).toEqual({ commit: idOf(250), seq: 2 })
  })

  it('shows the history again if it was hidden', async () => {
    const layout = useLayoutStore()
    layout.toggleBottom('gitLog')
    expect(layout.bottomShown.gitLog).toBe(false)
    const log = await opened()

    await log.reveal(app.id, idOf(250))

    expect(layout.bottomShown.gitLog).toBe(true)
  })

  it('gives up on a commit that is not in the history, and chooses nothing', async () => {
    const log = await opened()

    expect(await log.reveal(app.id, idOf(999))).toBe(false)

    const state = log.stateOf(app.id)
    expect(state?.detail).toBeNull()
    expect(state?.scrollTo).toBeNull()
    expect(state?.commits).toHaveLength(250)
  })

  it('does nothing for a project that is not open', async () => {
    const log = await opened()

    expect(await log.reveal('id-unknown', idOf(1))).toBe(false)
  })

  it('gives up when a page brings nothing new, instead of reading the same one for ever (IDE-151)', async () => {
    const log = await opened()
    const real = realRead()
    const first = (histories.get(app.id) ?? []).slice(0, logPageSize)
    let pages = 0
    readLog.mockImplementation(async (request) => {
      const answer = await real(request)
      if (request.skip === 0 || answer.kind !== 'commits') return answer
      // Every further page is the first one again, and says there is more.
      pages += 1
      return { ...answer, commits: first, hasMore: pages < 20 }
    })

    expect(await log.reveal(app.id, idOf(1))).toBe(false)

    expect(pages).toBeLessThanOrEqual(2)
  })
})

describe('git log store: a read that goes wrong (IDE-151)', () => {
  it('lets go of "loading more" and reads on afterwards', async () => {
    const log = await opened()
    const real = realRead()
    // An answer the store cannot make sense of: it throws while it takes the page in.
    readLog.mockImplementationOnce(async (request) => ({
      ...(await real(request)),
      commits: null as never,
    }))

    log.loadMore(app.id)
    await settled()
    expect(log.stateOf(app.id)?.loadingMore).toBe(false)

    log.loadMore(app.id)
    await settled()
    expect(log.stateOf(app.id)?.commits).toHaveLength(2 * logPageSize)
  })
})
