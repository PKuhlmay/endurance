import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useGitWorktreesStore } from '../../src/renderer/src/stores/git-worktrees'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { WorktreeListing } from '../../src/shared/git-worktrees'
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

beforeEach(() => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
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
      claude: {},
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
