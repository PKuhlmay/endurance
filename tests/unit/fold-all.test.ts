import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { watch } from 'vue'
import {
  isExpandable,
  maxOpenFolders,
  type ExpandPolicy,
  type FolderCandidate,
} from '../../src/renderer/src/files/expand-all'
import { changeTreeOf, folderKeys } from '../../src/renderer/src/git/change-tree'
import { useFilesStore, type FilesState } from '../../src/renderer/src/stores/files'
import { useGitChangeTreeStore } from '../../src/renderer/src/stores/git-change-tree'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { GitChange } from '../../src/shared/git'
import { childPath, type FileEntry, type FilesApi } from '../../src/shared/files'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }

const folder = (path: string, extra: Partial<FolderCandidate> = {}): FolderCandidate => ({
  path,
  name: path.slice(path.lastIndexOf('/') + 1),
  kind: 'folder',
  link: false,
  expanded: false,
  ...extra,
})

const withGit = (...ignored: string[]): ExpandPolicy => ({
  hasRepository: true,
  isIgnored: (path) => ignored.some((each) => path === each || path.startsWith(`${each}/`)),
})
const withoutGit: ExpandPolicy = { hasRepository: false, isIgnored: () => false }

describe('isExpandable', () => {
  it('opens a plain closed folder', () => {
    expect(isExpandable(folder('/p/app/src'), withGit())).toBe(true)
    expect(isExpandable(folder('/p/app/src'), withoutGit)).toBe(true)
  })

  it('leaves files, unavailable entries and open folders alone', () => {
    expect(isExpandable(folder('/p/app/a', { kind: 'file' }), withGit())).toBe(false)
    expect(isExpandable(folder('/p/app/a', { kind: 'unavailable' }), withGit())).toBe(false)
    expect(isExpandable(folder('/p/app/a', { expanded: true }), withGit())).toBe(false)
  })

  it('never opens a link', () => {
    expect(isExpandable(folder('/p/app/linked', { link: true }), withGit())).toBe(false)
    expect(isExpandable(folder('/p/app/linked', { link: true }), withoutGit)).toBe(false)
  })

  it('leaves what git ignores closed, also below an ignored folder', () => {
    const policy = withGit('/p/app/dist')
    expect(isExpandable(folder('/p/app/dist'), policy)).toBe(false)
    expect(isExpandable(folder('/p/app/dist/assets'), policy)).toBe(false)
    expect(isExpandable(folder('/p/app/distant'), policy)).toBe(true)
  })

  it('opens node_modules and hidden folders in a repository, if git does not ignore them', () => {
    expect(isExpandable(folder('/p/app/node_modules'), withGit())).toBe(true)
    expect(isExpandable(folder('/p/app/.github'), withGit())).toBe(true)
  })

  it('leaves node_modules and hidden folders closed without a repository', () => {
    expect(isExpandable(folder('/p/app/node_modules'), withoutGit)).toBe(false)
    expect(isExpandable(folder('/p/app/.github'), withoutGit)).toBe(false)
    expect(isExpandable(folder('/p/app/src/node_modules'), withoutGit)).toBe(false)
  })
})

const dir = (name: string, link = false): FileEntry => ({ name, kind: 'folder', link })
const doc = (name: string): FileEntry => ({ name, kind: 'file', link: false })

let disk: Map<string, FileEntry[]>
let report: (folders: string[]) => void
type Bridge = { [K in keyof FilesApi]: Mock<FilesApi[K]> }
let bridge: Bridge

beforeEach(() => {
  setActivePinia(createPinia())
  disk = new Map([
    ['/p/app', [dir('dist'), dir('linked', true), dir('node_modules'), dir('src'), doc('a.md')]],
    ['/p/app/dist', [dir('assets')]],
    ['/p/app/dist/assets', [doc('x.js')]],
    ['/p/app/linked', [dir('inside')]],
    ['/p/app/node_modules', [dir('vue')]],
    ['/p/app/src', [dir('lib'), dir('ui'), doc('main.ts')]],
    ['/p/app/src/lib', [dir('deep')]],
    ['/p/app/src/lib/deep', [doc('b.ts')]],
    ['/p/app/src/ui', [doc('c.vue')]],
  ])
  bridge = {
    list: vi.fn(async (_id: string, path: string) => disk.get(path) ?? null),
    release: vi.fn(async () => {}),
    create: vi.fn(async () => ({ ok: true as const })),
    rename: vi.fn(async () => ({ ok: true as const })),
    trash: vi.fn(async () => ({ ok: true as const })),
    reveal: vi.fn<FilesApi['reveal']>(async () => ({ ok: true })),
    copyPath: vi.fn<FilesApi['copyPath']>(async () => ({ ok: true })),
    openInBrowser: vi.fn<FilesApi['openInBrowser']>(async () => ({ ok: true })),
    onChanged: vi.fn((listener) => {
      report = (folders) => listener({ projectId: app.id, folders })
      return () => {}
    }),
  }
  vi.stubGlobal('window', {
    endurance: { files: bridge, projects: { close: async () => {} } },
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

async function tree(): Promise<FilesState> {
  const state = useFilesStore().stateOf(app.id)
  await settled()
  if (!state) throw new Error('no state')
  return state
}
const open = (state: FilesState): string[] =>
  state.rows.filter((row) => row.expanded).map((row) => row.path)

describe('files store: expandAll', () => {
  it('opens every folder below the project, level by level, except what the policy refuses', async () => {
    const state = await tree()

    await useFilesStore().expandAll(app.id, withGit('/p/app/dist', '/p/app/node_modules'))

    expect(open(state)).toEqual([
      '/p/app/src',
      '/p/app/src/lib',
      '/p/app/src/lib/deep',
      '/p/app/src/ui',
    ])
    expect(state.expanding).toBe(false)
    expect(state.notice).toBeNull()
    // The ignored folders, and the link, were not even read.
    const listed = bridge.list.mock.calls.map(([, path]) => path)
    expect(listed).not.toContain('/p/app/dist')
    expect(listed).not.toContain('/p/app/linked')
    expect(listed).not.toContain('/p/app/node_modules')
  })

  it('leaves an ignored folder that was open already as it is', async () => {
    const state = await tree()
    await useFilesStore().expand(app.id, '/p/app/dist')
    await settled()

    await useFilesStore().expandAll(app.id, withGit('/p/app/dist'))

    expect(open(state)).toContain('/p/app/dist')
    expect(open(state)).not.toContain('/p/app/dist/assets')
  })

  it('stops at the limit, says so, and prefers the folders closest to the top', async () => {
    const names = Array.from({ length: maxOpenFolders + 20 }, (_, index) => `f${index}`)
    disk = new Map([
      ['/p/app', names.map((name) => dir(name))],
      ...names.map((name): [string, FileEntry[]] => [childPath('/p/app', name), [dir('inner')]]),
    ])
    const state = await tree()

    await useFilesStore().expandAll(app.id, withGit())

    expect(open(state)).toHaveLength(maxOpenFolders)
    expect(open(state)).toEqual(names.slice(0, maxOpenFolders).map((name) => `/p/app/${name}`))
    expect(state.notice).toContain(String(maxOpenFolders))
  })

  it('counts folders that were open before against the limit', async () => {
    const names = Array.from({ length: maxOpenFolders + 20 }, (_, index) => `f${index}`)
    disk = new Map([
      ['/p/app', names.map((name) => dir(name))],
      ...names.map((name): [string, FileEntry[]] => [childPath('/p/app', name), []]),
    ])
    const state = await tree()
    await useFilesStore().expand(app.id, '/p/app/f3')
    await settled()

    await useFilesStore().expandAll(app.id, withGit())

    expect(open(state)).toHaveLength(maxOpenFolders)
    expect(state.notice).not.toBeNull()
  })

  it('does nothing before the project folder is listed', async () => {
    const state = useFilesStore().stateOf(app.id)
    await useFilesStore().expandAll(app.id, withGit())
    expect(state?.expanding).toBe(false)
    expect(bridge.list).toHaveBeenCalledTimes(1)
  })

  it('is stopped by collapseAll while it runs', async () => {
    const state = await tree()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    bridge.list.mockImplementation(async (_id, path) => {
      if (path === '/p/app/src') await gate
      return disk.get(path) ?? null
    })

    const running = useFilesStore().expandAll(app.id, withGit())
    await settled()
    expect(state.expanding).toBe(true)
    useFilesStore().collapseAll(app.id)
    expect(state.expanding).toBe(false)
    release()
    await running

    expect(open(state)).toEqual([])
    expect(state.rows.map((row) => row.path)).toEqual([
      '/p/app/dist',
      '/p/app/linked',
      '/p/app/node_modules',
      '/p/app/src',
      '/p/app/a.md',
    ])
  })
})

describe('files store: reports about many folders', () => {
  const everyOpen = ['/p/app/src', '/p/app/src/lib', '/p/app/src/lib/deep', '/p/app/src/ui']

  async function openedTree(): Promise<{ state: FilesState; redraws: Mock }> {
    const state = await tree()
    await useFilesStore().expandAll(app.id, withGit('/p/app/dist', '/p/app/node_modules'))
    const redraws = vi.fn()
    // `sync`: every change that would redraw the tree is counted, not only one per tick.
    watch(() => state.rows, redraws, { flush: 'sync' })
    return { state, redraws }
  }

  it('shows the answers for all folders together: one redraw, not one each', async () => {
    const { state, redraws } = await openedTree()
    disk.set('/p/app/src', [dir('lib'), dir('ui'), doc('main.ts'), doc('new.ts')])
    disk.set('/p/app/src/lib', [dir('deep'), doc('l.ts')])
    disk.set('/p/app/src/lib/deep', [doc('b.ts'), doc('c.ts')])
    disk.set('/p/app/src/ui', [doc('c.vue'), doc('d.vue')])

    report(everyOpen)
    await settled()

    expect(redraws).toHaveBeenCalledTimes(1)
    expect(state.rows.map((row) => row.name)).toContain('new.ts')
    expect(state.rows.map((row) => row.name)).toContain('d.vue')
  })

  it('does not redraw for folders that have not changed', async () => {
    const { redraws } = await openedTree()

    report(everyOpen)
    await settled()

    expect(redraws).not.toHaveBeenCalled()
    expect(bridge.list.mock.calls.map(([, path]) => path)).toEqual(
      expect.arrayContaining(everyOpen),
    )
  })
})

describe('files store: collapseAll', () => {
  it('closes every folder, also what was open inside a closed one, and stops watching them', async () => {
    const state = await tree()
    await useFilesStore().expandAll(app.id, withGit())
    useFilesStore().collapse(app.id, '/p/app/src')
    bridge.release.mockClear()

    useFilesStore().collapseAll(app.id)

    expect(state.rows.every((row) => !row.expanded)).toBe(true)
    expect(bridge.release.mock.calls.map(([, path]) => path).sort()).toEqual([
      '/p/app/dist',
      '/p/app/node_modules',
    ])
    // Opening one folder again shows its folders closed.
    await useFilesStore().expand(app.id, '/p/app/src')
    await settled()
    expect(open(state)).toEqual(['/p/app/src'])
  })

  it('moves the focus of the tree to the topmost folder in sight', async () => {
    const state = await tree()
    await useFilesStore().expandAll(app.id, withGit())
    useFilesStore().select(app.id, '/p/app/src/lib/deep/b.ts')
    expect(state.current).toBe('/p/app/src/lib/deep/b.ts')

    useFilesStore().collapseAll(app.id)

    expect(state.current).toBe('/p/app/src')
  })
})

const change = (path: string): GitChange => ({
  path: `/p/app/${path}`,
  originalPath: null,
  kind: 'modified',
  repository: null,
})

describe('the list of changes: all folders', () => {
  const changes = [change('src/a/x.ts'), change('src/a/y.ts'), change('src/b/z.ts'), change('docs/r.md')]

  it('lists the key of every folder row', () => {
    expect(folderKeys(changeTreeOf('/p/app', changes))).toEqual(['docs', 'src', 'src/a', 'src/b'])
  })

  it('builds the tree once for one list', () => {
    expect(changeTreeOf('/p/app', changes)).toBe(changeTreeOf('/p/app', changes))
    expect(changeTreeOf('/p/other', changes)).not.toBe(changeTreeOf('/p/app', changes))
  })

  it('closes all folders of one project, and opens them all again', () => {
    const folders = useGitChangeTreeStore()
    folders.setExpanded(app.id, 'src/a', false)

    folders.collapseAll(app.id, folderKeys(changeTreeOf('/p/app', changes)))
    expect(['docs', 'src', 'src/a', 'src/b'].map((key) => folders.isExpanded(app.id, key))).toEqual([
      false,
      false,
      false,
      false,
    ])

    folders.expandAll(app.id)
    expect(['docs', 'src', 'src/a', 'src/b'].map((key) => folders.isExpanded(app.id, key))).toEqual([
      true,
      true,
      true,
      true,
    ])
  })
})
