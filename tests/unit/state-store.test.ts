import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { nextTick } from 'vue'
import { useEditorStore, type FileBuffer } from '../../src/renderer/src/stores/editor'
import { useFilesStore } from '../../src/renderer/src/stores/files'
import { useFontsStore } from '../../src/renderer/src/stores/fonts'
import { useLayoutStore } from '../../src/renderer/src/stores/layout'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import { useStateStore } from '../../src/renderer/src/stores/state'
import type { DiskFile, EditorApi } from '../../src/shared/editor'
import { resolve } from '../../src/shared/i18n'
import type { Project, ProjectsApi } from '../../src/shared/projects'
import type { LoadedSession, ProjectView, Session, SessionFile, StateApi } from '../../src/shared/state'

const project = (name: string): Project => ({ id: `id-${name}`, root: `/p/${name}`, name })
const [weather, cash, photos] = [project('weather'), project('cash'), project('photos')]

/** 20 lines of "line <n>". */
const text = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join('\n')

let disk: Map<string, DiskFile>
let changed: (file: { projectId: string; path: string }) => void
let editorBridge: EditorApi
let projectsBridge: ProjectsApi
let stateBridge: { [K in keyof StateApi]: Mock<StateApi[K]> }
let reports: Session[]

/** The state asks the file tree for the view of a project (IDE-196), so the tree needs a bridge. */
const filesBridge = () => ({
  onChanged: () => () => {},
  release: vi.fn(async () => {}),
  list: vi.fn(async () => []),
})

const nothing: LoadedSession = {
  restoreOnStart: true,
  activeProjectId: null,
  projects: [],
  panes: null,
  notices: [],
}

beforeEach(() => {
  setActivePinia(createPinia())
  disk = new Map()
  reports = []
  editorBridge = {
    read: vi.fn(
      async (_id: string, path: string): Promise<DiskFile> =>
        disk.get(path) ?? { kind: 'text', text, eol: 'lf', bom: false, version: 'v1' },
    ),
    readImage: vi.fn(),
    openExternal: vi.fn(),
    write: vi.fn(),
    watch: vi.fn(async () => {}),
    focus: vi.fn(),
    onChanged: (listener) => {
      changed = listener
      return () => {}
    },
    onCloseTab: () => () => {},
    reportUnsaved: () => {},
    onSaveAll: () => () => {},
    answerSaveAll: () => {},
  }
  projectsBridge = {
    list: vi.fn(async () => [weather, cash, photos]),
    openDialog: vi.fn(),
    openPath: vi.fn(),
    close: vi.fn(async () => {}),
    askTrust: vi.fn(async () => true),
    onTrustChanged: vi.fn(() => () => {}),
  }
  stateBridge = {
    load: vi.fn(async () => nothing),
    report: vi.fn(async (session: Session) => {
      // What the real bridge does with it: a copy, which a reactive object would not survive.
      reports.push(structuredClone(session))
    }),
    setRestoreOnStart: vi.fn(async () => {}),
    viewOf: vi.fn(async () => null),
  }
  vi.stubGlobal('document', { querySelector: () => null })
  vi.stubGlobal('window', {
    endurance: {
      editor: editorBridge,
      projects: projectsBridge,
      state: stateBridge,
      files: filesBridge(),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const path = (name: string, of: Project = weather): string => `${of.root}/${name}`

const file = (name: string, line: number | null = null, column = 1): SessionFile => ({
  path: path(name),
  cursor: line === null ? null : { line, column },
  scroll: line === null ? null : { line: Math.max(line - 2, 1), offset: 3 },
})

describe('editor: tabs from the last run', () => {
  const editor = () => useEditorStore()
  beforeEach(() => useProjectsStore().show([weather]))

  async function shown(name: string): Promise<FileBuffer> {
    const buffer = editor().ensureBuffer(weather.id, path(name))
    expect(buffer, `there is a tab for ${name}`).toBeDefined()
    if (!buffer) throw new Error(`no tab: ${name}`)
    await vi.waitFor(() => expect(buffer.status).not.toBe('loading'))
    return buffer
  }

  const cursorIn = (buffer: FileBuffer): number | undefined =>
    editor().stateOfBuffer(buffer)?.selection.main.head

  function documentIn(buffer: FileBuffer) {
    const state = editor().stateOfBuffer(buffer)
    if (!state) throw new Error('not loaded')
    return state
  }

  it('brings tabs back in their order, without reading a file', () => {
    editor().restoreTabs(weather.id, [file('b', 5), file('a'), file('c', 9)], path('a'))

    expect(editor().stateOf(weather.id)).toEqual({
      openPaths: [path('b'), path('a'), path('c')],
      activePath: path('a'),
    })
    expect(editorBridge.read).not.toHaveBeenCalled()
    // A tab that nobody looks at keeps its place for the next time.
    expect(editor().sessionOf(weather.id)).toEqual({
      files: [file('b', 5), file('a'), file('c', 9)],
      activeFile: path('a'),
    })
  })

  it('shows the first tab if none was in front', () => {
    editor().restoreTabs(weather.id, [file('b'), file('a')], null)

    expect(editor().stateOf(weather.id)?.activePath).toBe(path('b'))
  })

  it('puts the cursor back once the file is there, and keeps the scroll position', async () => {
    editor().restoreTabs(weather.id, [file('a', 12, 4)], path('a'))

    const buffer = await shown('a')

    expect(buffer).toMatchObject({ line: 12, column: 4, dirty: false })
    expect(cursorIn(buffer)).toBe(documentIn(buffer).doc.line(12).from + 3)
    expect(buffer.scroll).toEqual({ line: 10, offset: 3 })
    expect(editor().sessionOf(weather.id).files).toEqual([file('a', 12, 4)])
  })

  it('stays within a file that has become shorter', async () => {
    editor().restoreTabs(weather.id, [file('a', 900, 70)], path('a'))

    const buffer = await shown('a')

    expect(buffer).toMatchObject({ line: 20, column: 8 })
    expect(buffer.scroll).toEqual({ line: 20, offset: 3 })
  })

  it('gives a view a line that is still there, if the file shrank before it was shown', async () => {
    editor().restoreTabs(weather.id, [file('a', 18)], path('a'))
    editor().connect()
    const buffer = await shown('a')
    disk.set(path('a'), { kind: 'text', text: 'one\ntwo', eol: 'lf', bom: false, version: 'v2' })
    changed({ projectId: weather.id, path: path('a') })
    await vi.waitFor(() => expect(documentIn(buffer).doc.lines).toBe(2))

    const view = {} as Parameters<ReturnType<typeof editor>['attach']>[1]

    expect(editor().attach(buffer, view)?.top).toEqual({ line: 2, offset: 3 })
  })

  it('reports where the cursor and the view are now', async () => {
    editor().openFile(weather.id, path('a'))
    const buffer = await shown('a')
    expect(editor().sessionOf(weather.id).files).toEqual([
      { path: path('a'), cursor: { line: 1, column: 1 }, scroll: null },
    ])

    const state = documentIn(buffer)
    editor().sync(buffer, state.update({ selection: { anchor: state.doc.line(3).from + 2 } }).state)
    editor().scrolled(buffer, { line: 2, offset: 11 })

    expect(editor().sessionOf(weather.id).files).toEqual([
      { path: path('a'), cursor: { line: 3, column: 3 }, scroll: { line: 2, offset: 11 } },
    ])
  })

  it('keeps the place while the file cannot be shown, and goes there once it can', async () => {
    disk.set(path('a'), { kind: 'refused', reason: 'no-access', version: null })
    editor().restoreTabs(weather.id, [file('a', 12, 4)], path('a'))
    editor().connect()
    const buffer = await shown('a')
    expect(editor().sessionOf(weather.id).files).toEqual([file('a', 12, 4)])

    disk.delete(path('a'))
    changed({ projectId: weather.id, path: path('a') })

    await vi.waitFor(() => expect(buffer.status).toBe('ready'))
    expect(buffer).toMatchObject({ line: 12, column: 4 })
  })

  it('takes the place along when a tab that was never shown is renamed', async () => {
    editor().restoreTabs(weather.id, [file('a', 12, 4), file('b')], path('b'))

    await editor().followRename(weather.id, path('a'), path('z'), async () => ({ ok: true }))

    expect(editor().sessionOf(weather.id).files[0]).toEqual({ ...file('a', 12, 4), path: path('z') })
  })

  it('forgets the place with the tab', async () => {
    editor().restoreTabs(weather.id, [file('a', 12, 4), file('b')], path('b'))

    await editor().closeFile(weather.id, path('a'))
    editor().openFile(weather.id, path('a'))

    expect(editor().sessionOf(weather.id).files[1]).toEqual(file('a'))
  })

  it('leaves a tab alone that is open already', () => {
    editor().openFile(weather.id, path('b'))

    editor().restoreTabs(weather.id, [file('a'), file('b', 3)], path('a'))

    expect(editor().stateOf(weather.id)).toEqual({
      openPaths: [path('b'), path('a')],
      activePath: path('b'),
    })
  })
})

describe('state store', () => {
  const store = () => useStateStore()
  /** What the notice says in German, as the UI writes it. */
  const noticeText = (): string => store().notices.map((each) => resolve('de', each)).join(' ')
  const last = (): Session | undefined => reports.at(-1)

  /** What a project reports whose tree has come back without anything to restore. */
  const noView: ProjectView = { folders: [], leftView: 'files' }

  const saved: LoadedSession = {
    restoreOnStart: false,
    activeProjectId: cash.id,
    panes: { left: 300, right: 400, bottom: 200 },
    bottomShown: { terminal: false, gitLog: true },
    foldedColumns: { left: false, right: true },
    fonts: { editor: 15, terminal: 12 },
    notices: ['Erstens.', 'Zweitens.'],
    projects: [
      { projectId: weather.id, files: [file('a', 4), file('b')], activeFile: path('b') },
      {
        projectId: cash.id,
        files: [{ path: path('c', cash), cursor: null, scroll: null }],
        activeFile: path('c', cash),
      },
      { projectId: photos.id, files: [], activeFile: null },
    ],
  }

  it('asks for the saved state first, and is ready once all of it is applied', async () => {
    stateBridge.load.mockResolvedValue(saved)
    expect(store().ready).toBe(false)

    await store().start()

    expect(stateBridge.load).toHaveBeenCalledOnce()
    expect(stateBridge.load.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(projectsBridge.list).mock.invocationCallOrder[0] ?? 0,
    )
    expect(store().ready).toBe(true)
    expect(useProjectsStore().activeId).toBe(cash.id)
    expect(useLayoutStore().preferred).toEqual(saved.panes)
    expect(useLayoutStore().bottomShown).toEqual({ terminal: false, gitLog: true })
    expect(useLayoutStore().folded).toEqual({ left: false, right: true })
    expect(useFontsStore().sizes).toEqual({ editor: 15, terminal: 12 })
    expect(useEditorStore().stateOf(weather.id)).toEqual({
      openPaths: [path('a'), path('b')],
      activePath: path('b'),
    })
    expect(store().restoreOnStart).toBe(false)
    expect(noticeText()).toBe('Erstens. Zweitens.')
    store().dismissNotice()
    expect(store().notices).toEqual([])
  })

  it('restores the order of the project tabs and which ones are parked (IDE-127)', async () => {
    stateBridge.load.mockResolvedValue({
      ...saved,
      activeProjectId: photos.id,
      projects: [
        { projectId: photos.id, files: [], activeFile: null, parked: true },
        { projectId: weather.id, files: [], activeFile: null },
        { projectId: cash.id, files: [], activeFile: null, parked: true },
      ],
    })

    vi.useFakeTimers()
    await store().start()
    await nextTick()
    // The report that follows the first tree being built (IDE-196) goes out first.
    await vi.advanceTimersByTimeAsync(1000)

    const projects = useProjectsStore()
    expect(projects.projects.map((each) => each.id)).toEqual([photos.id, weather.id, cash.id])
    expect(projects.parked.map((each) => each.id)).toEqual([photos.id, cash.id])
    expect(projects.activeId).toBe(photos.id)
    expect(last()?.projects.map((each) => [each.projectId, each.parked])).toEqual([
      [photos.id, true],
      [weather.id, undefined],
      [cash.id, true],
    ])

    // A later change is reported, too.
    const count = reports.length
    projects.unpark(cash.id)
    await vi.advanceTimersByTimeAsync(1000)
    expect(reports.length).toBeGreaterThan(count)
    expect(last()?.projects.map((each) => [each.projectId, each.parked])).toEqual([
      [photos.id, true],
      [weather.id, undefined],
      [cash.id, undefined],
    ])
  })

  it('reports nothing before the saved state is there: that would wipe it', async () => {
    let answer: (session: LoadedSession) => void = () => {}
    stateBridge.load.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const starting = store().start()
    useProjectsStore().show([weather])
    useLayoutStore().take({ panes: { left: 200, right: 300, bottom: 150 } })
    await nextTick()
    expect(reports).toEqual([])

    answer(saved)
    await starting
    await nextTick()

    expect(last()).toEqual({
      activeProjectId: cash.id,
      panes: saved.panes,
      bottomShown: saved.bottomShown,
      foldedColumns: saved.foldedColumns,
      fonts: saved.fonts,
      // The tree of the project that was shown before the answer is restored (IDE-196).
      projects: saved.projects.map((each) =>
        each.projectId === weather.id ? { ...each, view: noView } : each,
      ),
    })
  })

  describe('the view of a project (IDE-196)', () => {
    const viewOfWeather = (): unknown => last()?.projects.find((each) => each.projectId === weather.id)?.view

    it('reports the unfolded folders and the left view once the tree has them back, not before', async () => {
      vi.useFakeTimers()
      let answer: (view: ProjectView | null) => void = () => {}
      stateBridge.viewOf.mockImplementation(
        () => new Promise((resolve) => (answer = resolve)),
      )
      await store().start()
      await nextTick()
      useFilesStore().stateOf(weather.id)
      await vi.advanceTimersByTimeAsync(1000)
      expect(viewOfWeather(), 'the tree is not restored yet: it would wipe the saved view').toBeUndefined()

      answer({ folders: [], leftView: 'search' })
      await vi.advanceTimersByTimeAsync(1000)

      expect(viewOfWeather()).toEqual({ folders: [], leftView: 'search' })
      expect(stateBridge.viewOf).toHaveBeenCalledWith(weather.id)
    })

    it('asks for a project only when its tree is built, not for all at the start', async () => {
      await store().start()
      await nextTick()

      // The project in front has its tree from the moment it is activated.
      expect(stateBridge.viewOf.mock.calls).toEqual([[weather.id]])
      useFilesStore().stateOf(photos.id)
      expect(stateBridge.viewOf.mock.calls).toEqual([[weather.id], [photos.id]])
    })
  })

  it('reports every change that a restart should keep', async () => {
    vi.useFakeTimers()
    await store().start()
    await nextTick()
    const projects = useProjectsStore()
    const editor = useEditorStore()
    expect(last()?.activeProjectId).toBe(weather.id)
    expect(last()?.panes).toEqual({ left: 250, right: 380, bottom: 250 })

    async function after(change: () => unknown): Promise<Session | undefined> {
      const count = reports.length
      await change()
      await vi.advanceTimersByTimeAsync(1000)
      expect(reports.length, String(change)).toBeGreaterThan(count)
      return last()
    }

    expect((await after(() => projects.activate(photos.id)))?.activeProjectId).toBe(photos.id)
    expect(
      (await after(() => useLayoutStore().resize('left', 333)))?.panes?.left,
    ).toBe(333)
    expect((await after(() => useLayoutStore().toggleBottom('gitLog')))?.bottomShown).toEqual({
      terminal: true,
      gitLog: false,
    })
    expect((await after(() => useFontsStore().change('terminal', 3)))?.fonts).toEqual({
      editor: 13,
      terminal: 16,
    })
    expect((await after(() => useLayoutStore().toggleFold('left')))?.foldedColumns).toEqual({
      left: true,
      right: false,
    })
    expect((await after(() => editor.openFile(cash.id, path('c', cash))))?.projects[1]).toEqual({
      projectId: cash.id,
      files: [{ path: path('c', cash), cursor: null, scroll: null }],
      activeFile: path('c', cash),
    })
    const buffer = editor.ensureBuffer(cash.id, path('c', cash))
    if (!buffer) throw new Error('no buffer')
    await vi.waitFor(() => expect(buffer.status).toBe('ready'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(
      (await after(() => editor.scrolled(buffer, { line: 7, offset: 1 })))?.projects[1]?.files[0]
        ?.scroll,
    ).toEqual({ line: 7, offset: 1 })
    expect(
      (
        await after(() => {
          const state = editor.stateOfBuffer(buffer)
          if (!state) throw new Error('not loaded')
          editor.sync(buffer, state.update({ selection: { anchor: 3 } }).state)
        })
      )?.projects[1]?.files[0]?.cursor,
    ).toEqual({ line: 1, column: 4 })
    expect((await after(() => projects.close(weather.id)))?.projects.map((p) => p.projectId)).toEqual(
      [cash.id, photos.id],
    )

    // Nothing new, nothing to say.
    const count = reports.length
    projects.activate(photos.id)
    editor.scrolled(buffer, { line: 7, offset: 1 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(reports).toHaveLength(count)
  })

  describe('when something does not load (IDE-148)', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    /** Starts and lets every wait of the retries pass. */
    async function started(): Promise<void> {
      const starting = store().start()
      await vi.advanceTimersByTimeAsync(5000)
      await starting
    }

    it('never reports after the saved state could not be loaded, and tried it three times', async () => {
      stateBridge.load.mockRejectedValue(new Error('blocked'))

      await started()
      useProjectsStore().activate(cash.id)
      await vi.advanceTimersByTimeAsync(1000)

      expect(stateBridge.load).toHaveBeenCalledTimes(3)
      expect(store().ready).toBe(true)
      expect(useProjectsStore().projects).toHaveLength(3)
      expect(noticeText()).toBe('Der Zustand vom letzten Mal konnte nicht geladen werden.')
      expect(reports).toEqual([])
    })

    it('takes the saved state of a second try, and then reports', async () => {
      stateBridge.load.mockRejectedValueOnce(new Error('busy')).mockResolvedValue(saved)

      await started()
      await vi.advanceTimersByTimeAsync(1000)

      expect(stateBridge.load).toHaveBeenCalledTimes(2)
      expect(useProjectsStore().activeId).toBe(cash.id)
      expect(noticeText()).toBe('Erstens. Zweitens.')
      // Without the view of the projects whose tree is built (IDE-196).
      expect(last()?.projects.map((each) => ({ ...each, view: undefined }))).toEqual(
        saved.projects.map((each) => ({ ...each, view: undefined })),
      )
    })

    it('does not replace the saved session when the open projects cannot be listed', async () => {
      stateBridge.load.mockResolvedValue(saved)
      vi.mocked(projectsBridge.list).mockRejectedValue(new Error('blocked'))

      await started()
      useLayoutStore().resize('left', 333)
      await vi.advanceTimersByTimeAsync(1000)

      expect(store().ready).toBe(true)
      expect(useProjectsStore().error).not.toBeNull()
      expect(noticeText()).toContain('nicht gespeichert')
      expect(reports).toEqual([])
    })

    it('shows the window and tells so when the saved state cannot be applied', async () => {
      // A shape that the main process never sends: applying it throws.
      stateBridge.load.mockResolvedValue({ ...saved, projects: null } as unknown as LoadedSession)

      await started()
      await vi.advanceTimersByTimeAsync(1000)

      expect(store().ready).toBe(true)
      expect(noticeText()).toContain('nicht gespeichert')
      expect(reports).toEqual([])
    })
  })

  describe('how often it reports (IDE-148)', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('sends one report for a burst of changes, and the last state of it', async () => {
      const starting = store().start()
      await vi.advanceTimersByTimeAsync(1000)
      await starting
      const count = reports.length
      const layout = useLayoutStore()

      for (const width of [301, 302, 303, 304]) layout.resize('left', width)
      await vi.advanceTimersByTimeAsync(10)
      expect(reports.length, 'nothing yet within the quiet time').toBe(count)
      await vi.advanceTimersByTimeAsync(1000)

      expect(reports).toHaveLength(count + 1)
      expect(last()?.panes?.left).toBe(304)
    })

    // IDE-197: the watcher was made after an await, so no scope ever stopped it.
    it('stops watching and listening when the store is disposed', async () => {
      const added = new Map<string, () => void>()
      const removed: string[] = []
      vi.stubGlobal('window', {
        endurance: {
          editor: editorBridge,
          projects: projectsBridge,
          state: stateBridge,
          files: filesBridge(),
        },
        addEventListener: (name: string, listener: () => void) => added.set(name, listener),
        removeEventListener: (name: string, listener: () => void) => {
          if (added.get(name) === listener) removed.push(name)
        },
      })
      const starting = store().start()
      await vi.advanceTimersByTimeAsync(1000)
      await starting
      const count = reports.length

      store().$dispose()
      useLayoutStore().resize('left', 307)
      await vi.advanceTimersByTimeAsync(1000)

      expect(reports, 'no report of a change after the store is gone').toHaveLength(count)
      expect(removed.sort()).toEqual(['pagehide', 'visibilitychange'])
    })

    it('loads the saved state once, however often it is started', async () => {
      await Promise.all([store().start(), store().start()])
      await store().start()

      expect(stateBridge.load).toHaveBeenCalledOnce()
    })

    it('sends what is waiting when the page goes away', async () => {
      const listeners = new Map<string, () => void>()
      vi.stubGlobal('window', {
        endurance: {
          editor: editorBridge,
          projects: projectsBridge,
          state: stateBridge,
          files: filesBridge(),
        },
        addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
        removeEventListener: () => {},
      })
      const starting = store().start()
      await vi.advanceTimersByTimeAsync(1000)
      await starting
      const count = reports.length

      useLayoutStore().resize('left', 305)
      listeners.get('pagehide')?.()

      expect(reports).toHaveLength(count + 1)
      expect(last()?.panes?.left).toBe(305)
    })

    it('sends what is waiting when the window is hidden, and not when it is shown (IDE-183)', async () => {
      const listeners = new Map<string, () => void>()
      vi.stubGlobal('window', {
        endurance: {
          editor: editorBridge,
          projects: projectsBridge,
          state: stateBridge,
          files: filesBridge(),
        },
        addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
        removeEventListener: () => {},
      })
      const page = { hidden: false }
      vi.stubGlobal('document', page)
      const starting = store().start()
      await vi.advanceTimersByTimeAsync(1000)
      await starting
      const count = reports.length

      useLayoutStore().resize('left', 306)
      listeners.get('visibilitychange')?.()
      expect(reports, 'shown again: it waits for the quiet time').toHaveLength(count)

      page.hidden = true
      listeners.get('visibilitychange')?.()
      expect(reports).toHaveLength(count + 1)
      expect(last()?.panes?.left).toBe(306)
    })
  })

  it('turns restoring off and on, and back if that cannot be saved', async () => {
    await store().start()

    await store().setRestoreOnStart(false)
    expect(stateBridge.setRestoreOnStart).toHaveBeenLastCalledWith(false)
    expect(store().restoreOnStart).toBe(false)

    stateBridge.setRestoreOnStart.mockRejectedValue(new Error('blocked'))
    await store().setRestoreOnStart(true)
    expect(store().restoreOnStart).toBe(false)
    expect(noticeText()).toBe('Die Einstellung konnte nicht gespeichert werden.')
  })
})
