import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useEditorStore } from '../../src/renderer/src/stores/editor'
import { useFilesStore, type FilesState } from '../../src/renderer/src/stores/files'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import { childPath, parentPath, type FileEntry, type FilesApi } from '../../src/shared/files'
import type { Project } from '../../src/shared/projects'
import { stateLimits, type StateApi } from '../../src/shared/state'
import { useSearchStore } from '../../src/renderer/src/stores/search'
import { restoreBatch } from '../../src/renderer/src/files/saved-folders'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }
const other: Project = { id: 'id-other', root: '/p/other', name: 'other' }

const dir = (name: string): FileEntry => ({ name, kind: 'folder', link: false })
const doc = (name: string): FileEntry => ({ name, kind: 'file', link: false })

/** What the main process would find, by folder. A missing key: there is no such folder. */
let disk: Map<string, FileEntry[]>
let report: (folders: string[], projectId?: string) => void
type Bridge = { [K in keyof FilesApi]: Mock<FilesApi[K]> }
let bridge: Bridge
/** What the main process remembers of the project's view (IDE-196). */
let viewOf: Mock<StateApi['viewOf']>

beforeEach(() => {
  setActivePinia(createPinia())
  disk = new Map([
    ['/p/app', [dir('node_modules'), dir('src'), doc('package.json')]],
    ['/p/app/node_modules', [dir('vue')]],
    ['/p/app/src', [dir('lib'), doc('main.ts')]],
    ['/p/app/src/lib', [doc('a.ts')]],
    ['/p/other', [doc('readme.md')]],
  ])
  bridge = {
    list: vi.fn(async (_id: string, folder: string) => disk.get(folder) ?? null),
    release: vi.fn(async () => {}),
    create: vi.fn(async () => ({ ok: true as const })),
    rename: vi.fn(async () => ({ ok: true as const })),
    trash: vi.fn(async () => ({ ok: true as const })),
    reveal: vi.fn<FilesApi['reveal']>(async () => ({ ok: true })),
    copyPath: vi.fn<FilesApi['copyPath']>(async () => ({ ok: true })),
    openInBrowser: vi.fn<FilesApi['openInBrowser']>(async () => ({ ok: true })),
    onChanged: vi.fn((listener) => {
      report = (folders, projectId = app.id) => listener({ projectId, folders })
      return () => {}
    }),
  }
  viewOf = vi.fn(async () => null)
  vi.stubGlobal('window', {
    endurance: { files: bridge, projects: { close: async () => {} }, state: { viewOf } },
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app, other])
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
/** The rows as the tree draws them: indented by level, folders with a marker. */
const drawn = (state: FilesState): string[] =>
  state.rows.map((row) => {
    const marker = row.kind === 'folder' ? (row.expanded ? 'v ' : '> ') : ''
    return '  '.repeat(row.level - 1) + marker + row.name
  })
const listed = (): string[] => bridge.list.mock.calls.map(([, folder]) => folder)
const released = (): string[] => bridge.release.mock.calls.map(([, folder]) => folder)
const src = '/p/app/src'
const lib = '/p/app/src/lib'

async function expanded(...folders: string[]): Promise<FilesState> {
  const state = await tree()
  for (const folder of folders) await useFilesStore().expand(app.id, folder)
  await settled()
  return state
}

/** Removes a folder or file from the pretend disk, with everything below it. */
function remove(path: string): void {
  for (const key of [...disk.keys()]) {
    if (key === path || key.startsWith(`${path}/`)) disk.delete(key)
  }
  const parent = parentPath(path)
  disk.set(
    parent,
    (disk.get(parent) ?? []).filter((entry) => childPath(parent, entry.name) !== path),
  )
}

describe('files store: lazy loading', () => {
  it('reads only the project folder at first', async () => {
    const state = await tree()

    expect(drawn(state)).toEqual(['> node_modules', '> src', 'package.json'])
    expect(state.status).toBe('ready')
    expect(listed()).toEqual([app.root])
    expect(released()).toEqual([app.root])
  })

  it('reads a folder when it is expanded', async () => {
    const state = await expanded(src)

    expect(drawn(state)).toEqual([
      '> node_modules',
      'v src',
      '  > lib',
      '  main.ts',
      'package.json',
    ])
    expect(listed()).toEqual([app.root, src])
  })

  it('numbers the rows for screen readers', async () => {
    const state = await expanded(src)

    expect(
      state.rows.map(({ level, position, setSize }) => [level, position, setSize]),
    ).toEqual([
      [1, 1, 3],
      [1, 2, 3],
      [2, 1, 2],
      [2, 2, 2],
      [1, 3, 3],
    ])
  })

  it('stops following a collapsed folder, and restores what was open inside it', async () => {
    const state = await expanded(src, lib)
    bridge.release.mockClear()

    useFilesStore().collapse(app.id, src)

    expect(drawn(state)).toEqual(['> node_modules', '> src', 'package.json'])
    expect(released()).toEqual([src])
    bridge.list.mockClear()
    report([src, lib])
    expect(listed()).toEqual([])

    await useFilesStore().expand(app.id, src)
    await settled()

    expect(drawn(state)).toEqual([
      '> node_modules',
      'v src',
      '  v lib',
      '    a.ts',
      '  main.ts',
      'package.json',
    ])
  })

  it('keeps the state of each project while another one is in front', async () => {
    const state = await expanded(src)
    useFilesStore().select(app.id, `${src}/main.ts`)

    useProjectsStore().activate(other.id)
    useFilesStore().stateOf(other.id)
    await settled()
    useProjectsStore().activate(app.id)

    expect(useFilesStore().stateOf(app.id)).toBe(state)
    expect(drawn(state)).toContain('v src')
    expect(state.current).toBe(`${src}/main.ts`)
    expect(drawn(useFilesStore().stateOf(other.id) as FilesState)).toEqual(['readme.md'])
  })

  it('starts over when a project is closed and opened again', async () => {
    await expanded(src)

    await useProjectsStore().close(app.id)
    useProjectsStore().show([{ ...app }])
    const state = await tree()

    expect(drawn(state)).toEqual(['> node_modules', '> src', 'package.json'])
  })

  it('ignores an answer that arrives after the folder was collapsed', async () => {
    const state = await tree()
    let answer: (entries: FileEntry[]) => void = () => {}
    bridge.list.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))

    const expanding = useFilesStore().expand(app.id, src)
    useFilesStore().collapse(app.id, src)
    answer([doc('late.ts')])
    await expanding

    expect(drawn(state)).toEqual(['> node_modules', '> src', 'package.json'])
    // It is not kept for later either.
    bridge.list.mockImplementationOnce(() => new Promise(() => {}))
    void useFilesStore().expand(app.id, src)
    expect(drawn(state)).toEqual(['> node_modules', 'v src', 'package.json'])
  })

  it('settles quietly when the project closes while a listing is on the way', async () => {
    await tree()
    let answer: (entries: FileEntry[]) => void = () => {}
    bridge.list.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const expanding = useFilesStore().expand(app.id, src)

    await useProjectsStore().close(app.id)
    answer([doc('late.ts')])

    await expect(expanding).resolves.toBeUndefined()
  })

  it('keeps the newest listing when an older one arrives last', async () => {
    const state = await expanded(src)
    let answerOld: (entries: FileEntry[]) => void = () => {}
    bridge.list.mockImplementationOnce(() => new Promise((resolve) => (answerOld = resolve)))

    report([src])
    disk.set(src, [doc('new.ts')])
    report([src])
    await settled()
    answerOld([doc('old.ts')])
    await settled()

    expect(drawn(state)).toContain('  new.ts')
    expect(drawn(state)).not.toContain('  old.ts')
  })
})

describe('files store: changes from outside', () => {
  it('reads a reported folder again', async () => {
    const state = await expanded(src)
    disk.set(src, [dir('lib'), doc('main.ts'), doc('added.ts')])

    report([src])
    await settled()

    expect(drawn(state)).toContain('  added.ts')
  })

  it('ignores reports for folders that are not shown and for closed projects', async () => {
    await tree()
    bridge.list.mockClear()

    report([lib, '/p/app/node_modules'])
    report(['/p/gone'], 'id-gone')

    expect(listed()).toEqual([])
    report([app.root])
    expect(listed()).toEqual([app.root])
  })

  it('lists what changed behind the front only when its project comes to the front (IDE-181)', async () => {
    const files = useFilesStore()
    files.stateOf(other.id)
    await tree()
    await settled()
    bridge.list.mockClear()

    disk.set('/p/other', [doc('readme.md'), doc('new.md')])
    report(['/p/other'], other.id)
    report(['/p/other'], other.id)
    await settled()
    expect(listed(), 'a project behind is not listed').toEqual([])
    expect(drawn(files.stateOf(other.id) as FilesState)).toEqual(['readme.md'])

    useProjectsStore().activate(other.id)
    await settled()
    expect(listed(), 'once, when it comes to the front').toEqual(['/p/other'])
    expect(drawn(files.stateOf(other.id) as FilesState)).toEqual(['readme.md', 'new.md'])

    bridge.list.mockClear()
    useProjectsStore().activate(app.id)
    useProjectsStore().activate(other.id)
    await settled()
    expect(listed(), 'nothing is left over').toEqual([])
  })

  it('drops a folder that was deleted, whichever report comes first', async () => {
    for (const order of [
      [app.root, src, lib],
      [lib, src, app.root],
    ]) {
      setActivePinia(createPinia())
      useProjectsStore().show([app])
      const state = await expanded(src, lib)
      const saved = new Map(disk)
      bridge.release.mockClear()
      remove(src)

      report(order)
      await settled()

      expect(drawn(state)).toEqual(['> node_modules', 'package.json'])
      expect(released()).toContain(src)
      // A new folder of that name starts collapsed.
      disk = saved
      report([app.root])
      await settled()
      expect(drawn(state)).toEqual(['> node_modules', '> src', 'package.json'])
    }
  })

  it('collapses a folder that its own listing no longer finds', async () => {
    const state = await expanded(src)
    disk.delete(src)

    report([src])
    await settled()

    expect(drawn(state)).toEqual(['> node_modules', '> src', 'package.json'])
  })

  it('keeps a folder open that was deleted and recreated before the report', async () => {
    const state = await expanded(src)
    disk.set(src, [doc('fresh.ts')])

    report([app.root, src])
    await settled()

    expect(drawn(state)).toEqual(['> node_modules', 'v src', '  fresh.ts', 'package.json'])
  })

  it('forgets a folder that turned into a file', async () => {
    const state = await expanded(src)
    disk.delete(src)
    disk.set(app.root, [doc('src')])

    report([app.root])
    await settled()

    expect(drawn(state)).toEqual(['src'])
  })

  it('says so when the project folder cannot be reached, and comes back as it was', async () => {
    const state = await expanded(src)
    bridge.list.mockRejectedValue(new Error('outside of the project'))

    report([app.root, src])
    await settled()

    expect(state.status).toBe('unreachable')
    expect(state.rows).toEqual([])

    bridge.list.mockImplementation(async (_id, folder) => disk.get(folder) ?? null)
    report([app.root, src])
    await settled()

    expect(state.status).toBe('ready')
    expect(drawn(state)).toContain('  main.ts')
  })

  it('marks a folder that cannot be read', async () => {
    const state = await tree()
    bridge.list.mockRejectedValueOnce(new Error('EACCES'))

    await useFilesStore().expand(app.id, src)

    expect([...state.unreadable]).toEqual([src])
    expect(drawn(state)).toEqual(['> node_modules', 'v src', 'package.json'])
  })

  it('moves the focus to the closest folder still there when the focused row goes', async () => {
    const state = await expanded(src, lib)
    useFilesStore().select(app.id, `${lib}/a.ts`)
    remove(lib)

    report([src, lib])
    await settled()

    expect(state.current).toBe(src)
  })
})

describe('files store: opening, creating, renaming, deleting', () => {
  it('opens a file in the editor, under its path in the tree', async () => {
    await tree()

    useFilesStore().open(app.id, `${src}/main.ts`)

    expect(useEditorStore().stateOf(app.id)).toEqual({
      openPaths: [`${src}/main.ts`],
      activePath: `${src}/main.ts`,
    })
  })

  it('creates a file in a folder, which it expands, and opens the file', async () => {
    const state = await tree()
    bridge.create.mockImplementation(async () => {
      disk.set(src, [dir('lib'), doc('main.ts'), doc('new.ts')])
      return { ok: true }
    })

    useFilesStore().startCreate(app.id, src, 'file')
    await settled()
    expect(state.edit).toEqual({ type: 'create', folder: src, kind: 'file' })
    expect(drawn(state)).toContain('v src')

    await useFilesStore().submitEdit(app.id, 'new.ts')

    expect(bridge.create).toHaveBeenCalledExactlyOnceWith(app.id, src, 'new.ts', 'file')
    expect(state.edit).toBeNull()
    expect(state.current).toBe(`${src}/new.ts`)
    expect(useEditorStore().stateOf(app.id)?.activePath).toBe(`${src}/new.ts`)
  })

  it('waits for the newest listing when a report overtakes its own', async () => {
    const state = await tree()
    const answers: ((entries: FileEntry[]) => void)[] = []
    bridge.list.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const withNew = [doc('new.ts'), doc('package.json')]
    useFilesStore().startCreate(app.id, app.root, 'file')

    const submitting = useFilesStore().submitEdit(app.id, 'new.ts')
    await settled()
    report([app.root])
    answers[0]?.(withNew)
    await settled()

    // The new row is not there yet, so the name field must not give way to it.
    expect(state.edit).not.toBeNull()
    answers[1]?.(withNew)
    await submitting
    expect([state.edit, state.current]).toEqual([null, '/p/app/new.ts'])
  })

  it('does not open a new folder in the editor', async () => {
    const state = await tree()
    bridge.create.mockImplementation(async () => {
      disk.set(app.root, [dir('docs'), ...(disk.get(app.root) ?? [])])
      return { ok: true }
    })

    useFilesStore().startCreate(app.id, app.root, 'folder')
    await useFilesStore().submitEdit(app.id, 'docs')

    expect(state.current).toBe('/p/app/docs')
    expect(useEditorStore().stateOf(app.id)?.openPaths).toEqual([])
  })

  it('keeps the name field open with the reason when the name is taken', async () => {
    const state = await tree()
    bridge.create.mockResolvedValue({ ok: false, reason: 'exists' })

    useFilesStore().startCreate(app.id, app.root, 'file')
    await useFilesStore().submitEdit(app.id, 'package.json')

    expect(state.edit).not.toBeNull()
    expect(state.editError).toBe('„package.json“ gibt es schon.')
    expect(useEditorStore().stateOf(app.id)?.openPaths).toEqual([])

    useFilesStore().cancelEdit(app.id)
    expect([state.edit, state.editError]).toEqual([null, null])
  })

  it('sends a name only once while the answer is on the way', async () => {
    await tree()
    useFilesStore().startCreate(app.id, app.root, 'file')

    await Promise.all([
      useFilesStore().submitEdit(app.id, 'x'),
      useFilesStore().submitEdit(app.id, 'x'),
    ])

    expect(bridge.create).toHaveBeenCalledOnce()
  })

  it('closes the name field without a call for no name and for the old name', async () => {
    const state = await tree()

    useFilesStore().startCreate(app.id, app.root, 'file')
    await useFilesStore().submitEdit(app.id, '')
    expect(state.edit).toBeNull()
    useFilesStore().startRename(app.id, '/p/app/package.json')
    expect(state.edit).toEqual({ type: 'rename', path: '/p/app/package.json' })
    await useFilesStore().submitEdit(app.id, 'package.json')

    expect(state.edit).toBeNull()
    expect(bridge.create).not.toHaveBeenCalled()
    expect(bridge.rename).not.toHaveBeenCalled()
  })

  it('keeps what was open inside a renamed folder open', async () => {
    const state = await expanded(src, lib)
    bridge.rename.mockImplementation(async () => {
      disk.set(app.root, [dir('node_modules'), dir('Source'), doc('package.json')])
      disk.set('/p/app/Source', [dir('lib'), doc('main.ts')])
      disk.set('/p/app/Source/lib', [doc('a.ts')])
      return { ok: true }
    })

    useFilesStore().startRename(app.id, src)
    await useFilesStore().submitEdit(app.id, 'Source')
    await settled()

    expect(bridge.rename).toHaveBeenCalledExactlyOnceWith(app.id, src, 'Source')
    expect(drawn(state)).toEqual([
      '> node_modules',
      'v Source',
      '  v lib',
      '    a.ts',
      '  main.ts',
      'package.json',
    ])
    expect(state.current).toBe('/p/app/Source')
    expect(released()).toContain(src)
  })

  it('takes the open files of a renamed folder along in the editor', async () => {
    await expanded(src)
    useEditorStore().openFile(app.id, `${src}/main.ts`)

    useFilesStore().startRename(app.id, src)
    await useFilesStore().submitEdit(app.id, 'Source')

    expect(useEditorStore().stateOf(app.id)).toEqual({
      openPaths: ['/p/app/Source/main.ts'],
      activePath: '/p/app/Source/main.ts',
    })
  })

  it('says which open file stands in the way of a rename', async () => {
    const state = await expanded(src)
    vi.spyOn(useEditorStore(), 'followRename').mockResolvedValue({
      ok: false,
      reason: 'tab-in-the-way',
      path: '/p/app/readme.md',
    })

    useFilesStore().startRename(app.id, `${src}/main.ts`)
    await useFilesStore().submitEdit(app.id, 'other.ts')

    expect(bridge.rename).not.toHaveBeenCalled()
    expect(state.editError).toBe(
      '„readme.md“ ist im Editor noch ungespeichert offen. Speichere die Datei zuerst oder schließe den Tab.',
    )
  })

  it('closes the name field when what is renamed or its target folder disappears', async () => {
    const state = await expanded(src)
    useFilesStore().startRename(app.id, `${src}/main.ts`)
    disk.set(src, [dir('lib')])

    report([src])
    await settled()
    expect(state.edit).toBeNull()

    useFilesStore().startCreate(app.id, src, 'file')
    remove(src)
    report([app.root, src])
    await settled()
    expect(state.edit).toBeNull()
  })

  it('removes a trashed row and moves the focus to its neighbor', async () => {
    const state = await expanded(src)
    useFilesStore().select(app.id, src)
    bridge.trash.mockImplementation(async () => {
      remove(src)
      return { ok: true }
    })

    await useFilesStore().trash(app.id, src)

    expect(bridge.trash).toHaveBeenCalledExactlyOnceWith(app.id, src, [])
    expect(drawn(state)).toEqual(['> node_modules', 'package.json'])
    expect(state.current).toBe('/p/app/package.json')
  })

  it('names the open files with typed text in the Trash question, and tells the editor (IDE-189)', async () => {
    await expanded(src, lib)
    const editor = useEditorStore()
    vi.spyOn(editor, 'unsavedFiles').mockResolvedValue([`${lib}/a.ts`, '/p/app/package.json'])
    const trashed = vi.spyOn(editor, 'trashed').mockResolvedValue()
    bridge.trash.mockImplementation(async () => {
      remove(src)
      return { ok: true }
    })

    await useFilesStore().trash(app.id, src)

    // Only what lies below the entry, spelled from the folder it is in.
    expect(bridge.trash).toHaveBeenCalledExactlyOnceWith(app.id, src, ['src/lib/a.ts'])
    expect(trashed).toHaveBeenCalledExactlyOnceWith(app.id, src)
  })

  it('leaves the editor alone when nothing was trashed (IDE-189)', async () => {
    await expanded(src)
    const trashed = vi.spyOn(useEditorStore(), 'trashed').mockResolvedValue()
    bridge.trash.mockResolvedValue({ ok: false, reason: 'cancelled' })

    await useFilesStore().trash(app.id, src)

    expect(trashed).not.toHaveBeenCalled()
  })

  it('changes nothing when the user cancels the Trash question', async () => {
    const state = await expanded(src)
    bridge.trash.mockResolvedValue({ ok: false, reason: 'cancelled' })

    await useFilesStore().trash(app.id, src)

    expect(drawn(state)).toContain('v src')
    expect(state.error).toBeNull()
  })

  it('says why something could not be moved to the Trash', async () => {
    const state = await tree()
    bridge.trash.mockRejectedValueOnce(new Error('blocked'))

    await useFilesStore().trash(app.id, '/p/app/package.json')

    expect(state.error).toBe('„package.json“ konnte nicht in den Papierkorb gelegt werden.')
  })
})

describe('files store: showing in the Finder', () => {
  it('asks the main process for the entry and says nothing when it works', async () => {
    const state = await tree()

    await useFilesStore().showInFinder(app.id, '/p/app/package.json')

    expect(bridge.reveal).toHaveBeenCalledExactlyOnceWith(app.id, '/p/app/package.json')
    expect(state.error).toBeNull()
  })

  it('says why it could not be shown', async () => {
    const state = await tree()
    bridge.reveal.mockResolvedValueOnce({ ok: false, reason: 'missing' })

    await useFilesStore().showInFinder(app.id, '/p/app/package.json')
    expect(state.error).toBe('„package.json“ ist nicht mehr da.')

    bridge.reveal.mockRejectedValueOnce(new Error('blocked'))
    await useFilesStore().showInFinder(app.id, '/p/app/package.json')
    expect(state.error).toBe('„package.json“ konnte nicht im Finder gezeigt werden.')
  })
})

describe('files store: copying a path', () => {
  it('asks the main process, counts the copy, and says nothing when it works', async () => {
    const state = await tree()
    const store = useFilesStore()

    await store.copyPath(app.id, '/p/app/package.json', 'relative')

    expect(bridge.copyPath).toHaveBeenCalledExactlyOnceWith(
      app.id,
      '/p/app/package.json',
      'relative',
    )
    expect(store.copiedPaths).toBe(1)
    expect(state.error).toBeNull()
  })

  it('confirms with a note where it was asked for: the tree, or the editor (IDE-195)', async () => {
    const state = await tree()
    const store = useFilesStore()

    await store.copyPath(app.id, '/p/app/package.json', 'relative')
    expect(state.notice).toBe('Pfad kopiert')
    expect(state.origin).toBe('tree')

    await store.copyPath(app.id, '/p/app/package.json', 'relative', 'editor')
    expect(state.notice).toBe('Pfad kopiert')
    expect(state.origin).toBe('editor')
  })

  it('says a failure of the editor in the editor, and forgets it with the next try', async () => {
    const state = await tree()
    const store = useFilesStore()
    bridge.openInBrowser.mockResolvedValueOnce({ ok: false, reason: 'missing' })

    await store.openInBrowser(app.id, '/p/app/report.html', 'editor')
    expect(state.error).toBe('„report.html“ ist nicht mehr da.')
    expect(state.origin).toBe('editor')

    store.dismissMessage(app.id)
    expect(state.error).toBeNull()
  })

  it('says that it failed, and does not count it', async () => {
    const state = await tree()
    const store = useFilesStore()
    bridge.copyPath.mockResolvedValueOnce({ ok: false, reason: 'failed' })

    await store.copyPath(app.id, '/p/app/package.json', 'absolute')
    expect(state.error).toBe('Der Pfad von „package.json“ konnte nicht kopiert werden.')

    state.error = null
    bridge.copyPath.mockRejectedValueOnce(new Error('blocked'))
    await store.copyPath(app.id, '/p/app/package.json', 'absolute')
    expect(state.error).toBe('Der Pfad von „package.json“ konnte nicht kopiert werden.')
    expect(store.copiedPaths).toBe(0)
  })
})

describe('files store: opening in the browser', () => {
  it('asks the main process for the file and says nothing when it works', async () => {
    const state = await tree()

    await useFilesStore().openInBrowser(app.id, '/p/app/report.html')

    expect(bridge.openInBrowser).toHaveBeenCalledExactlyOnceWith(app.id, '/p/app/report.html')
    expect(state.error).toBeNull()
  })

  it('says that the file is gone, or that it could not be opened', async () => {
    const state = await tree()
    bridge.openInBrowser.mockResolvedValueOnce({ ok: false, reason: 'missing' })

    await useFilesStore().openInBrowser(app.id, '/p/app/report.html')
    expect(state.error).toBe('„report.html“ ist nicht mehr da.')

    bridge.openInBrowser.mockRejectedValueOnce(new Error('outside'))
    await useFilesStore().openInBrowser(app.id, '/p/app/report.html')
    expect(state.error).toBe('„report.html“ konnte nicht im Browser geöffnet werden.')
  })
})

describe('files store: revealing a file', () => {
  it('expands every folder above the file and selects it', async () => {
    const state = await tree()

    await useFilesStore().reveal(app.id, `${lib}/a.ts`)

    expect(drawn(state)).toEqual([
      '> node_modules',
      'v src',
      '  v lib',
      '    a.ts',
      '  main.ts',
      'package.json',
    ])
    expect(state.selected).toBe(`${lib}/a.ts`)
    expect(state.current).toBe(`${lib}/a.ts`)
  })

  it('leaves the other folders as they are', async () => {
    const state = await expanded('/p/app/node_modules')

    await useFilesStore().reveal(app.id, `${lib}/a.ts`)

    expect(drawn(state)).toContain('v node_modules')
    expect(drawn(state)).toContain('v src')
  })

  it('keeps a folder expanded that is open already, with what is open in it', async () => {
    const state = await expanded(src, lib)

    await useFilesStore().reveal(app.id, `${src}/main.ts`)

    expect(drawn(state)).toContain('  v lib')
    expect(state.selected).toBe(`${src}/main.ts`)
  })

  it('waits until the file is listed when a folder above it remembers being open', async () => {
    const state = await expanded(src, lib)
    useFilesStore().collapse(app.id, src)
    // Like the main process: an answer takes a moment.
    bridge.list.mockImplementation(async (_id, folder) => {
      await settled()
      return disk.get(folder) ?? null
    })

    await useFilesStore().reveal(app.id, `${lib}/a.ts`)

    expect(drawn(state)).toContain('    a.ts')
    expect(state.current).toBe(`${lib}/a.ts`)
  })

  it('finds a file whose path spells the project folder in another case, on Windows', async () => {
    const windows: Project = { id: 'id-windows', root: 'C:\\work\\demo', name: 'demo' }
    disk.set('C:\\work\\demo', [dir('docs')])
    disk.set('C:\\work\\demo\\docs', [doc('x.md')])
    useProjectsStore().show([windows])
    const state = useFilesStore().stateOf(windows.id)
    await settled()

    await useFilesStore().reveal(windows.id, 'C:\\work\\DEMO\\docs\\x.md')

    expect(state && drawn(state)).toEqual(['v docs', '  x.md'])
    expect(state?.selected).toBe('C:\\work\\demo\\docs\\x.md')
  })

  it('does nothing for a path outside the project folder', async () => {
    const state = await tree()

    await useFilesStore().reveal(app.id, '/p/other/readme.md')

    expect(drawn(state)).toEqual(['> node_modules', '> src', 'package.json'])
    expect(state.selected).toBeNull()
  })
})

describe('files store: bringing back the unfolded folders (IDE-196)', () => {
  const remembered = (folders: string[], leftView: 'files' | 'search' = 'files'): void => {
    viewOf.mockResolvedValue({ folders, leftView })
  }
  /** The view as the report of the state reads it. */
  const reported = () => useFilesStore().viewOf(app.id)

  it('asks the main process for the project when its tree is built, and opens what was open', async () => {
    remembered([src, lib])

    const state = await tree()

    expect(viewOf).toHaveBeenCalledWith(app.id)
    expect(drawn(state)).toEqual([
      '> node_modules',
      'v src',
      '  v lib',
      '    a.ts',
      '  main.ts',
      'package.json',
    ])
  })

  it('reports the unfolded folders only once they are back: before, the tree is empty', async () => {
    let answer: (view: { folders: string[]; leftView: 'files' }) => void = () => {}
    viewOf.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    await tree()
    expect(reported(), 'asked but not answered').toBeUndefined()

    answer({ folders: [src], leftView: 'files' })
    await settled()
    await settled()

    expect(reported()).toEqual({ folders: [src], leftView: 'files' })
  })

  it('reports nothing for a project that has no tree, and starts none to find out', () => {
    expect(reported()).toBeUndefined()
    expect(viewOf).not.toHaveBeenCalled()
  })

  it('leaves out a folder that is gone, and what is below it, without a word', async () => {
    remembered([src, '/p/app/gone', '/p/app/gone/deeper', `${src}/gone-too`])

    const state = await tree()
    await settled()

    expect(drawn(state)).toEqual(['> node_modules', 'v src', '  > lib', '  main.ts', 'package.json'])
    expect(console.error).not.toHaveBeenCalled()
    expect(reported()?.folders).toEqual([src])
  })

  it('does not open a folder that is a link, or a file, or lies outside of the project', async () => {
    disk.set('/p/app', [{ name: 'src', kind: 'folder', link: true }, doc('package.json')])
    remembered(['/p/app/src', '/p/app/package.json', '/elsewhere'])

    const state = await tree()
    await settled()

    expect(drawn(state)).toEqual(['> src', 'package.json'])
    expect(listed()).toEqual([app.root])
  })

  it('opens a deep folder only through the ones above it, shallow ones first', async () => {
    remembered([lib, src])

    await tree()
    await settled()

    expect(listed()).toEqual([app.root, src, lib])
  })

  it('lists no more than a batch at a time, so that hundreds of folders do not arrive at once', async () => {
    const names = Array.from({ length: restoreBatch * 2 + 5 }, (_, index) => `d${index}`)
    disk.set('/p/app', names.map(dir))
    for (const name of names) disk.set(`/p/app/${name}`, [doc('a.ts')])
    remembered(names.map((name) => `/p/app/${name}`))
    let running = 0
    let most = 0
    bridge.list.mockImplementation(async (_id, folder) => {
      running++
      most = Math.max(most, running)
      await settled()
      running--
      return disk.get(folder) ?? null
    })

    const state = await tree()
    await vi.waitFor(() => expect(state.rows.filter((row) => row.expanded)).toHaveLength(names.length))

    expect(most).toBeLessThanOrEqual(restoreBatch)
  })

  it('keeps no more than the limit, the shallowest ones', async () => {
    const names = Array.from({ length: stateLimits.folders + 20 }, (_, index) => `d${index}`)
    disk.set('/p/app', [dir('deep'), ...names.map(dir)])
    disk.set('/p/app/deep', [dir('er')])
    disk.set('/p/app/deep/er', [])
    for (const name of names) disk.set(`/p/app/${name}`, [])
    remembered([])
    const state = await tree()
    await settled()
    for (const name of [...names, 'deep']) await useFilesStore().expand(app.id, `/p/app/${name}`)
    await useFilesStore().expand(app.id, '/p/app/deep/er')

    const folders = reported()?.folders ?? []

    expect(folders).toHaveLength(stateLimits.folders)
    expect(folders, 'the deepest one is the one left out').not.toContain('/p/app/deep/er')
    expect(state.rows.filter((row) => row.expanded).length).toBeGreaterThan(stateLimits.folders)
  })

  it('reports a folder that is collapsed again as gone from the list', async () => {
    remembered([src, lib])
    await tree()
    await settled()

    useFilesStore().collapse(app.id, src)

    expect(reported()?.folders).toEqual([])
  })

  it('brings the left view back, and reports the one that is shown', async () => {
    remembered([], 'search')

    await tree()

    expect(useSearchStore().stateOf(app.id)?.view).toBe('search')
    expect(reported()?.leftView).toBe('search')
    useSearchStore().showView(app.id, 'usages')
    expect(reported()?.leftView, 'usages and problems come back as the files').toBe('files')
  })

  it('goes on with an empty tree when the main process cannot say, and reports it', async () => {
    viewOf.mockRejectedValue(new Error('busy'))

    const state = await tree()

    expect(drawn(state)).toEqual(['> node_modules', '> src', 'package.json'])
    expect(console.error).toHaveBeenCalled()
    expect(reported()).toEqual({ folders: [], leftView: 'files' })
  })

  it('stops opening when everything is collapsed meanwhile', async () => {
    remembered([src, lib])
    bridge.list.mockImplementation(async (_id, folder) => {
      await settled()
      return disk.get(folder) ?? null
    })
    const state = await tree()

    useFilesStore().collapseAll(app.id)
    await settled()
    await settled()

    expect(drawn(state)).toEqual(['> node_modules', '> src', 'package.json'])
  })
})
