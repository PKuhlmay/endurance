import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitWorktreeSizesStore } from '../../src/renderer/src/stores/git-worktree-sizes'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { WorktreeSizes, WorktreeSizesChange } from '../../src/shared/git-worktree-sizes'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }

const sizes = (revision: number, measuring: boolean): WorktreeSizes => ({
  sizes: measuring ? {} : { '/p/app': 10 },
  measuring,
  measuredAt: measuring ? null : 1,
  revision,
})

let readWorktreeSizes: (projectId: string) => Promise<WorktreeSizes>
let tell: (change: WorktreeSizesChange) => void

beforeEach(() => {
  setActivePinia(createPinia())
  readWorktreeSizes = async () => sizes(1, true)
  vi.stubGlobal('window', {
    endurance: {
      git: {
        readWorktreeSizes: (projectId: string) => readWorktreeSizes(projectId),
        measureWorktreeSizes: async () => sizes(1, true),
        onWorktreeSizesChanged: (listener: (change: WorktreeSizesChange) => void) => {
          tell = listener
          return () => {}
        },
      },
      projects: {},
    },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('git worktree sizes store (IDE-151)', () => {
  it('keeps the newer state when an older answer comes in after it', async () => {
    const store = useGitWorktreeSizesStore()
    store.snapshotOf(app.id)
    let answer: (value: WorktreeSizes) => void = () => {}
    readWorktreeSizes = () => new Promise((resolve) => (answer = resolve))

    const reading = store.read(app.id)
    // The measurement ended meanwhile, and the main process said so.
    tell({ projectId: app.id, snapshot: sizes(3, false) })
    // The slow answer to the question that was asked before it was done.
    answer(sizes(2, true))
    await reading

    expect(store.snapshotOf(app.id)).toEqual(sizes(3, false))
  })

  it('takes a newer answer', async () => {
    const store = useGitWorktreeSizesStore()
    store.snapshotOf(app.id)
    tell({ projectId: app.id, snapshot: sizes(2, true) })

    tell({ projectId: app.id, snapshot: sizes(3, false) })

    expect(store.snapshotOf(app.id)?.measuring).toBe(false)
  })
})
