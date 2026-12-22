import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useGitWorktreesStore } from '../../src/renderer/src/stores/git-worktrees'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { RemovedCopy } from '../../src/shared/claude'
import type { WorktreeListing } from '../../src/shared/git-worktrees'
import { message, resolve } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'

// The store only calls it after a removal, which these tests do not do.
vi.mock('../../src/renderer/src/stores/claude', () => ({
  useClaudeStore: () => ({ refreshCopies: async () => {} }),
}))

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }

const listing = (...names: string[]): WorktreeListing => ({
  kind: 'worktrees',
  worktrees: names.map((name) => ({ folder: `/p/${name}`, name }) as never),
})

let listWorktrees: Mock<(projectId: string) => Promise<WorktreeListing>>
let report: (projectId: string) => void
let removeCopy: Mock<(projectId: string, name: string) => Promise<RemovedCopy>>

beforeEach(() => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
  removeCopy = vi.fn(async () => ({ status: 'removed', notice: null, branch: null }))
  listWorktrees = vi.fn(async () => listing('app'))
  vi.stubGlobal('window', {
    endurance: {
      git: {
        listWorktrees,
        onChanged: (listener: (change: { projectId: string; refs: boolean }) => void) => {
          report = (projectId) => listener({ projectId, refs: false })
          return () => {}
        },
      },
      claude: { removeCopy },
      projects: {},
    },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app])
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('git worktrees store: the list (IDE-151)', () => {
  it('reads the list that a change in the repository came too soon for, once the gap is over', async () => {
    const store = useGitWorktreesStore()
    store.stateOf(app.id)
    await store.refresh(app.id)
    expect(store.worktreesOf(app.id)?.map((each) => each.name)).toEqual(['app'])

    // Two reports 300 ms apart: the second one used to be dropped, and the list stayed old.
    listWorktrees.mockResolvedValue(listing('app', 'side'))
    vi.advanceTimersByTime(300)
    report(app.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(store.worktreesOf(app.id)?.map((each) => each.name)).toEqual(['app'])

    await vi.advanceTimersByTimeAsync(1000)

    expect(store.worktreesOf(app.id)?.map((each) => each.name)).toEqual(['app', 'side'])
    expect(listWorktrees).toHaveBeenCalledTimes(2)
  })

  it('makes one read of many reports in the gap', async () => {
    const store = useGitWorktreesStore()
    store.stateOf(app.id)
    await store.refresh(app.id)

    for (let index = 0; index < 5; index++) void store.refresh(app.id)
    await vi.advanceTimersByTimeAsync(2000)

    expect(listWorktrees).toHaveBeenCalledTimes(2)
  })

  it('forgets the count of a worktree that is gone (IDE-187)', async () => {
    const store = useGitWorktreesStore()
    const state = store.stateOf(app.id)
    ;(window as unknown as { endurance: { git: Record<string, unknown> } }).endurance.git.worktreeChanges =
      async () => 3
    listWorktrees.mockResolvedValue(listing('app', 'side'))
    await store.refresh(app.id, true)
    await store.loadChanges(app.id, ['/p/app', '/p/side'])
    expect(Object.keys(state?.changes ?? {})).toEqual(['/p/app', '/p/side'])

    // The same list again: nothing to forget, and nothing that would draw the window again.
    const counts = state?.changes
    await store.refresh(app.id, true)
    expect(state?.changes).toBe(counts)

    listWorktrees.mockResolvedValue(listing('app'))
    await store.refresh(app.id, true)

    expect(Object.keys(state?.changes ?? {})).toEqual(['/p/app'])
  })

  it('shows an error where the read is refused, instead of waiting for ever', async () => {
    listWorktrees.mockRejectedValue(new Error('boom'))
    const store = useGitWorktreesStore()
    store.stateOf(app.id)

    await store.refresh(app.id)

    expect(store.stateOf(app.id)?.listing).toMatchObject({ kind: 'error' })
  })

  it('takes the list again once the read works', async () => {
    listWorktrees.mockRejectedValueOnce(new Error('boom'))
    const store = useGitWorktreesStore()
    store.stateOf(app.id)
    await store.refresh(app.id)

    await store.refresh(app.id, true)

    expect(store.worktreesOf(app.id)?.map((each) => each.name)).toEqual(['app'])
  })
})

describe('git worktrees store: the answer to a removal (IDE-194)', () => {
  const note = async (): Promise<{ text: string; problem: boolean } | null> => {
    const store = useGitWorktreesStore()
    store.stateOf(app.id)
    const result = await store.removeCopy(app.id, 'charts')
    return result === null ? null : { text: resolve('de', result.text), problem: result.problem }
  }

  it('says that the copy is in the Trash, and that its branch is deleted, as a note and not as a problem', async () => {
    removeCopy.mockResolvedValue({
      status: 'removed',
      notice: null,
      branch: { name: 'claude/charts', deleted: true },
    })

    await expect(note()).resolves.toEqual({
      text: 'Kopie „charts“ liegt im Papierkorb. Zweig claude/charts ist gelöscht.',
      problem: false,
    })
  })

  it('says that the branch stays where it was not merged', async () => {
    removeCopy.mockResolvedValue({
      status: 'removed',
      notice: null,
      branch: { name: 'claude/charts', deleted: false },
    })

    await expect(note()).resolves.toEqual({
      text: 'Kopie „charts“ liegt im Papierkorb. Zweig claude/charts bleibt.',
      problem: false,
    })
  })

  it('says only that the copy is in the Trash where it had no branch', async () => {
    await expect(note()).resolves.toEqual({
      text: 'Kopie „charts“ liegt im Papierkorb.',
      problem: false,
    })
  })

  it('passes on what is left, such as a branch, as a note and not as a problem', async () => {
    removeCopy.mockResolvedValue({
      status: 'removed',
      notice: 'Der Zweig claude/charts bleibt.',
      branch: { name: 'claude/charts', deleted: false },
    })

    await expect(note()).resolves.toEqual({ text: 'Der Zweig claude/charts bleibt.', problem: false })
  })

  it('says nothing where the user answered "keep"', async () => {
    removeCopy.mockResolvedValue({ status: 'kept' })

    await expect(note()).resolves.toBeNull()
  })

  it('reports what was refused, and a failed call, as problems', async () => {
    removeCopy.mockResolvedValueOnce({ status: 'refused', message: 'Gesperrt.' })
    await expect(note()).resolves.toEqual({ text: 'Gesperrt.', problem: true })

    removeCopy.mockRejectedValueOnce(new Error('boom'))
    await expect(note()).resolves.toMatchObject({ problem: true })
  })
})

describe('the button that makes a copy (IDE-194)', () => {
  it('says that it starts a Claude session, in both languages', () => {
    for (const locale of ['de', 'en'] as const) {
      expect(resolve(locale, message('git.worktree.newCopy'))).toContain('Claude')
    }
  })
})
