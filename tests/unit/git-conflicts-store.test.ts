import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useGitStore } from '../../src/renderer/src/stores/git'
import { useGitConflictsStore } from '../../src/renderer/src/stores/git-conflicts'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { GitStatus, GitStatusApi } from '../../src/shared/git'
import type { GitActivity } from '../../src/shared/git-commit'
import type { GitConflictsApi } from '../../src/shared/git-conflicts'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }

const conflicted: GitStatus = {
  kind: 'repository',
  head: { branch: 'main', commit: 'c1' },
  upstream: null,
  changes: [{ path: '/p/app/a.txt', originalPath: null, kind: 'conflicted', repository: null }],
  total: 1,
  ignored: [],
  untracked: [],
}

let going: GitActivity | null
let report: (projectId: string) => void
let bridge: {
  conflictActivity: Mock<GitConflictsApi['conflictActivity']>
  markResolved: Mock<GitConflictsApi['markResolved']>
  abortActivity: Mock<GitConflictsApi['abortActivity']>
}

beforeEach(() => {
  setActivePinia(createPinia())
  going = 'merge'
  bridge = {
    conflictActivity: vi.fn<GitConflictsApi['conflictActivity']>(async () => going),
    markResolved: vi.fn<GitConflictsApi['markResolved']>(async () => ({ ok: true })),
    abortActivity: vi.fn<GitConflictsApi['abortActivity']>(async () => {
      going = null
      return { ok: true }
    }),
  }
  const status: GitStatusApi = {
    status: vi.fn(async () => structuredClone(conflicted)),
    discard: vi.fn(async () => ({ ok: true as const })),
    onChanged: vi.fn((listener) => {
      report = (projectId) => listener({ projectId })
      return () => {}
    }),
  }
  vi.stubGlobal('window', {
    endurance: { git: { ...status, ...bridge }, projects: { close: async () => {} } },
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function opened() {
  const git = useGitStore()
  const conflicts = useGitConflictsStore()
  git.stateOf(app.id)
  conflicts.stateOf(app.id)
  await settled()
  await settled()
  return { git, conflicts }
}

describe('what is going on', () => {
  it('is read with the status, and again when the status changes', async () => {
    const { conflicts } = await opened()
    expect(conflicts.stateOf(app.id)?.activity).toBe('merge')

    going = null
    report(app.id)
    await settled()
    await settled()

    expect(conflicts.stateOf(app.id)?.activity).toBeNull()
  })
})

describe('marking as resolved', () => {
  it('asks the main process and reads the status again', async () => {
    const { conflicts } = await opened()

    await expect(conflicts.markResolved(app.id, '/p/app/a.txt')).resolves.toBe(true)

    expect(bridge.markResolved).toHaveBeenCalledWith(app.id, '/p/app/a.txt')
  })

  it('shows nothing when the user said no, and a sentence when it was refused', async () => {
    const { git, conflicts } = await opened()

    bridge.markResolved.mockResolvedValueOnce({ ok: false, reason: 'cancelled' })
    await expect(conflicts.markResolved(app.id, '/p/app/a.txt')).resolves.toBe(false)
    expect(git.stateOf(app.id)?.error).toBeNull()

    bridge.markResolved.mockResolvedValueOnce({ ok: false, reason: 'not-conflicted' })
    await conflicts.markResolved(app.id, '/p/app/a.txt')
    expect(git.stateOf(app.id)?.error).toContain('a.txt')
  })
})

describe('ending what is going on', () => {
  it('passes on the activity the user saw, and has none afterwards', async () => {
    const { conflicts } = await opened()

    await expect(conflicts.abort(app.id)).resolves.toBe(true)

    expect(bridge.abortActivity).toHaveBeenCalledWith(app.id, 'merge')
    expect(conflicts.stateOf(app.id)?.activity).toBeNull()
  })

  it('says so when something else was going on than what the user saw', async () => {
    const { git, conflicts } = await opened()
    bridge.abortActivity.mockResolvedValueOnce({ ok: false, reason: 'changed', activity: 'rebase' })

    await expect(conflicts.abort(app.id)).resolves.toBe(false)

    expect(git.stateOf(app.id)?.error).toMatch(/rebase/i)
  })

  it('does nothing when nothing is going on', async () => {
    going = null
    const { conflicts } = await opened()

    await expect(conflicts.abort(app.id)).resolves.toBe(false)

    expect(bridge.abortActivity).not.toHaveBeenCalled()
  })

  it('takes no second request while one is under way', async () => {
    const { conflicts } = await opened()
    let finish: () => void = () => {}
    bridge.abortActivity.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ ok: true })
        }),
    )

    const first = conflicts.abort(app.id)
    await expect(conflicts.abort(app.id)).resolves.toBe(false)
    finish()
    await first

    expect(bridge.abortActivity).toHaveBeenCalledTimes(1)
  })
})
