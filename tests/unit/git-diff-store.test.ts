import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useEditorStore } from '../../src/renderer/src/stores/editor'
import { useGitDiffStore } from '../../src/renderer/src/stores/git-diff'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { DiskFile } from '../../src/shared/editor'
import type { DiffRequest, DiffResult, GitDiffRequest } from '../../src/shared/git-diff'
import { resolve as writeOut } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }
const other: Project = { id: 'id-other', root: '/p/other', name: 'other' }

const change = (name: string, project: Project = app): GitDiffRequest => ({
  kind: 'working-tree',
  projectId: project.id,
  path: `${project.root}/${name}`,
  originalPath: null,
})

const result = (after: string): DiffResult => ({
  kind: 'compared',
  before: 'before\n',
  after,
  notes: [],
  onDisk: true,
})

/** What the main process would answer, by path. */
let answers: Map<string, DiffResult>
let report: (projectId: string) => void
let focus: () => void
let closeTab: () => void
let readDiff: Mock<(request: GitDiffRequest) => Promise<DiffResult>>
/** What the editor's read of any file says. */
let disk: DiskFile

beforeEach(() => {
  setActivePinia(createPinia())
  disk = { kind: 'missing' }
  answers = new Map()
  report = () => {}
  closeTab = () => {}
  readDiff = vi.fn(async ({ path }) => answers.get(path) ?? result(path))
  const events = new EventTarget()
  focus = () => events.dispatchEvent(new Event('focus'))
  vi.stubGlobal('window', {
    endurance: {
      git: {
        readDiff,
        onChanged: (listener: (changed: { projectId: string }) => void) => {
          report = (projectId) => listener({ projectId })
          return () => {}
        },
      },
      editor: {
        watch: async () => {},
        focus: () => {},
        read: async () => disk,
        onChanged: () => () => {},
        onCloseTab: (listener: () => void) => {
          closeTab = listener
          return () => {}
        },
      },
      projects: { close: async () => {} },
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  })
  vi.stubGlobal('document', { querySelector: () => null, activeElement: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app, other])
  useProjectsStore().activate(app.id)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settled = async (): Promise<void> => {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

/** The tabs as their paths below the project, with "*" for the one in front of the files. */
function tabs(project: Project = app): string[] {
  const diffs = useGitDiffStore()
  const front = diffs.frontOf(project.id)
  return diffs
    .tabsOf(project.id)
    .map((tab) => `${tab === front ? '*' : ''}${tab.request.path.slice(project.root.length + 1)}`)
}

const activeFile = (): string | null | undefined => useEditorStore().stateOf(app.id)?.activePath

describe('the tabs of the comparisons', () => {
  it('opens a change as a tab in front of the files, and reads it', async () => {
    const editor = useEditorStore()
    editor.openFile(app.id, '/p/app/open.ts')

    useGitDiffStore().openDiff(change('a.ts'))
    await settled()

    expect(tabs()).toEqual(['*a.ts'])
    expect(activeFile()).toBeNull()
    expect(editor.stateOf(app.id)?.openPaths).toEqual(['/p/app/open.ts'])
    expect(useGitDiffStore().frontOf(app.id)?.result).toEqual(result('/p/app/a.ts'))
    expect(readDiff).toHaveBeenCalledTimes(1)
  })

  it('has one tab per file and commit, and reads again when it is asked for again', async () => {
    const diffs = useGitDiffStore()
    diffs.openDiff(change('a.ts'))
    diffs.openDiff(change('b.ts'))
    diffs.openDiff({ ...change('a.ts'), kind: 'commit', commit: 'abc1234' })
    await settled()
    readDiff.mockClear()

    diffs.openDiff({ ...change('a.ts'), originalPath: '/p/app/old.ts' })
    await settled()

    expect(tabs()).toEqual(['*a.ts', 'b.ts', 'a.ts'])
    expect(readDiff.mock.calls).toEqual([[{ ...change('a.ts'), originalPath: '/p/app/old.ts' }]])
  })

  it('goes behind when a file is asked for, and comes back when its tab is chosen', async () => {
    const diffs = useGitDiffStore()
    const editor = useEditorStore()
    editor.openFile(app.id, '/p/app/open.ts')
    diffs.openDiff(change('a.ts'))
    await settled()
    const key = diffs.frontOf(app.id)?.key ?? ''

    editor.openFile(app.id, '/p/app/open.ts')
    await settled()
    expect(tabs()).toEqual(['a.ts'])

    diffs.show(app.id, key)
    await settled()
    expect(tabs()).toEqual(['*a.ts'])
    expect(activeFile()).toBeNull()
  })

  it('keeps the file in front for a restart, also when it moves or closes meanwhile', async () => {
    const editor = useEditorStore()
    editor.openFile(app.id, '/p/app/one.ts')
    editor.openFile(app.id, '/p/app/two.ts')
    editor.openFile(app.id, '/p/app/one.ts')

    useGitDiffStore().openDiff(change('a.ts'))
    await settled()
    expect(editor.sessionOf(app.id).activeFile).toBe('/p/app/one.ts')
    expect(editor.sessionOf(app.id).files.map((file) => file.path)).toHaveLength(2)

    await editor.followRename(app.id, '/p/app/one.ts', '/p/app/new.ts', async () => ({
      ok: true,
    }))
    expect(editor.sessionOf(app.id).activeFile).toBe('/p/app/new.ts')
    expect(tabs()).toEqual(['*a.ts'])

    await editor.closeFile(app.id, '/p/app/new.ts')
    expect(editor.sessionOf(app.id).activeFile).toBe('/p/app/two.ts')
    expect(tabs()).toEqual(['*a.ts'])
  })

  it('closes the one in front for its neighbour, and the last one for the file before', async () => {
    const diffs = useGitDiffStore()
    const editor = useEditorStore()
    editor.openFile(app.id, '/p/app/one.ts')
    editor.openFile(app.id, '/p/app/two.ts')
    editor.openFile(app.id, '/p/app/one.ts')
    for (const name of ['a.ts', 'b.ts', 'c.ts']) diffs.openDiff(change(name))
    const keyOf = (name: string): string =>
      diffs.tabsOf(app.id).find((tab) => tab.request.path.endsWith(name))?.key ?? ''

    diffs.show(app.id, keyOf('b.ts'))
    diffs.close(app.id, keyOf('b.ts'))
    expect(tabs()).toEqual(['a.ts', '*c.ts'])
    diffs.close(app.id, keyOf('c.ts'))
    expect(tabs()).toEqual(['*a.ts'])
    diffs.close(app.id, keyOf('a.ts'))
    expect(tabs()).toEqual([])
    expect(activeFile()).toBe('/p/app/one.ts')
  })

  it('leaves what is in front alone when another one closes', async () => {
    const diffs = useGitDiffStore()
    useEditorStore().openFile(app.id, '/p/app/one.ts')
    diffs.openDiff(change('a.ts'))
    const key = diffs.frontOf(app.id)?.key ?? ''
    useEditorStore().openFile(app.id, '/p/app/one.ts')

    diffs.close(app.id, key)

    expect(tabs()).toEqual([])
    expect(activeFile()).toBe('/p/app/one.ts')
  })

  it('comes to the front when the last file closes', async () => {
    const diffs = useGitDiffStore()
    const editor = useEditorStore()
    diffs.openDiff(change('a.ts'))
    editor.openFile(app.id, '/p/app/one.ts')
    await settled()
    answers.set('/p/app/a.ts', result('newer\n'))

    await editor.closeFile(app.id, '/p/app/one.ts')
    await settled()

    expect(tabs()).toEqual(['*a.ts'])
    expect(diffs.frontOf(app.id)?.result).toEqual(result('newer\n'))
  })

  it('is what ⌘W closes while it is in front, and no file with it', async () => {
    const editor = useEditorStore()
    editor.connect()
    editor.openFile(app.id, '/p/app/one.ts')
    useGitDiffStore().openDiff(change('a.ts'))

    closeTab()
    await settled()

    expect(tabs()).toEqual([])
    expect(editor.stateOf(app.id)).toEqual({
      openPaths: ['/p/app/one.ts'],
      activePath: '/p/app/one.ts',
    })

    closeTab()
    await settled()
    expect(editor.stateOf(app.id)?.openPaths).toEqual([])
  })

  it('ignores a project that is not open, and forgets one that closes', async () => {
    const diffs = useGitDiffStore()
    diffs.openDiff({ ...change('a.ts'), projectId: 'unknown' })
    expect(diffs.tabsOf('unknown')).toEqual([])

    diffs.openDiff(change('a.ts'))
    expect(tabs()).toEqual(['*a.ts'])
    await useProjectsStore().close(app.id)
    useProjectsStore().show([app])
    expect(tabs()).toEqual([])
  })
})

describe('keeping the comparison in front current', () => {
  const front = (): DiffResult | null | undefined => useGitDiffStore().frontOf(app.id)?.result

  it('reads again when the repository may have changed, and when the window gets the focus', async () => {
    useGitDiffStore().openDiff(change('a.ts'))
    await settled()

    answers.set('/p/app/a.ts', result('second\n'))
    report(app.id)
    await settled()
    expect(front()).toEqual(result('second\n'))

    answers.set('/p/app/a.ts', { kind: 'unchanged', onDisk: true })
    focus()
    await settled()
    expect(front()).toEqual({ kind: 'unchanged', onDisk: true })
    expect(readDiff).toHaveBeenCalledTimes(3)
  })

  it('keeps the answer it holds if nothing is different, so that the view stays', async () => {
    useGitDiffStore().openDiff(change('a.ts'))
    await settled()
    const held = front()

    report(app.id)
    await settled()

    expect(readDiff).toHaveBeenCalledTimes(2)
    expect(front()).toBe(held)
  })

  it('does not read a comparison of a commit again for a report or the focus, but for a failed one (IDE-180)', async () => {
    const commit: DiffRequest = {
      kind: 'commit',
      projectId: app.id,
      commit: 'abc1234',
      path: '/p/app/a.ts',
      originalPath: null,
    }
    useGitDiffStore().openDiff(commit)
    await settled()
    expect(readDiff).toHaveBeenCalledTimes(1)

    report(app.id)
    focus()
    await settled()
    expect(readDiff).toHaveBeenCalledTimes(1)

    // A read that failed is tried again.
    answers.set('/p/app/a.ts', { kind: 'failed', detail: 'no', onDisk: true })
    useGitDiffStore().openDiff(commit)
    await settled()
    expect(readDiff).toHaveBeenCalledTimes(2)
    answers.set('/p/app/a.ts', result('good\n'))
    report(app.id)
    await settled()
    expect(readDiff).toHaveBeenCalledTimes(3)
    expect(front()).toEqual(result('good\n'))
    report(app.id)
    await settled()
    expect(readDiff).toHaveBeenCalledTimes(3)
  })

  it('tells two answers apart by their texts, notes and sides (IDE-180)', async () => {
    const { isSameResult } = await import('../../src/renderer/src/stores/git-diff')
    const big = 'x'.repeat(1_000_000)
    const noted = (executable: boolean): DiffResult => ({
      kind: 'compared',
      before: 'before\n',
      after: 'a',
      notes: [{ kind: 'mode', executable }],
      onDisk: true,
    })

    expect(isSameResult(result(big), result(big))).toBe(true)
    expect(isSameResult(result(big), result(`${big}!`))).toBe(false)
    expect(isSameResult(noted(true), noted(true))).toBe(true)
    expect(isSameResult(noted(true), noted(false))).toBe(false)
    expect(isSameResult({ ...result('a'), onDisk: false }, result('a'))).toBe(false)
    expect(isSameResult(result('a'), { kind: 'unchanged', onDisk: true })).toBe(false)
    expect(isSameResult({ kind: 'unchanged', onDisk: true }, { kind: 'unchanged', onDisk: true })).toBe(true)
    expect(isSameResult(null, null)).toBe(true)
    expect(isSameResult(null, result('a'))).toBe(false)
  })

  it('leaves what is not seen until it is seen again', async () => {
    const diffs = useGitDiffStore()
    diffs.openDiff(change('a.ts'))
    await settled()
    diffs.openDiff(change('b.ts'))
    await settled()
    useProjectsStore().activate(other.id)
    await settled()
    readDiff.mockClear()

    report(app.id)
    await settled()
    expect(readDiff).not.toHaveBeenCalled()

    useProjectsStore().activate(app.id)
    await settled()
    // Only the one in front of its project.
    expect(readDiff.mock.calls).toEqual([[change('b.ts')]])
  })

  describe('holding the texts only while in front (IDE-185)', () => {
    const resultOf = (name: string): DiffResult | null | undefined =>
      useGitDiffStore()
        .tabsOf(app.id)
        .find((tab) => tab.request.path === `/p/app/${name}`)?.result

    it('lets go of the texts of one that goes behind, keeps where it was scrolled, and reads it again', async () => {
      const diffs = useGitDiffStore()
      diffs.openDiff(change('a.ts'))
      await settled()
      const first = diffs.frontOf(app.id)
      if (first) first.scrollTop = 120

      diffs.openDiff(change('b.ts'))
      await settled()
      expect(resultOf('a.ts')).toBeNull()
      expect(resultOf('b.ts')).toEqual(result('/p/app/b.ts'))
      expect(first?.scrollTop).toBe(120)

      diffs.show(app.id, first?.key ?? '')
      await settled()
      expect(resultOf('a.ts')).toEqual(result('/p/app/a.ts'))
      expect(resultOf('b.ts')).toBeNull()
      expect(first?.scrollTop).toBe(120)
    })

    it('lets go of the texts while a file is in front, and of a commit too, and reads both again', async () => {
      const diffs = useGitDiffStore()
      const editor = useEditorStore()
      editor.openFile(app.id, '/p/app/open.ts')
      const commit: DiffRequest = { ...change('a.ts'), kind: 'commit', commit: 'abc1234' }
      diffs.openDiff(commit)
      await settled()
      expect(resultOf('a.ts')).not.toBeNull()

      editor.openFile(app.id, '/p/app/open.ts')
      await settled()
      expect(resultOf('a.ts')).toBeNull()

      readDiff.mockClear()
      diffs.show(app.id, diffs.tabsOf(app.id)[0]?.key ?? '')
      await settled()
      expect(readDiff).toHaveBeenCalledTimes(1)
      expect(resultOf('a.ts')).toEqual(result('/p/app/a.ts'))
    })

    it('lets go of the texts of a project that goes behind', async () => {
      const diffs = useGitDiffStore()
      diffs.openDiff(change('a.ts'))
      await settled()

      useProjectsStore().activate(other.id)
      await settled()
      expect(resultOf('a.ts')).toBeNull()

      useProjectsStore().activate(app.id)
      await settled()
      expect(resultOf('a.ts')).toEqual(result('/p/app/a.ts'))
    })

    it('does not put an answer back that arrives after the tab went behind', async () => {
      const waiting: ((answer: DiffResult) => void)[] = []
      readDiff.mockImplementation(() => new Promise((resolve) => waiting.push(resolve)))
      const diffs = useGitDiffStore()
      diffs.openDiff(change('a.ts'))
      await settled()
      diffs.openDiff(change('b.ts'))
      await settled()

      waiting[0]?.(result('late\n'))
      await settled()
      expect(resultOf('a.ts')).toBeNull()
    })
  })

  it('reads one at a time, and once more for what came in between', async () => {
    const waiting: ((answer: DiffResult) => void)[] = []
    readDiff.mockImplementation(() => new Promise((resolve) => waiting.push(resolve)))
    useGitDiffStore().openDiff(change('a.ts'))
    await settled()

    report(app.id)
    report(app.id)
    report(app.id)
    await settled()
    expect(waiting).toHaveLength(1)
    waiting[0]?.(result('old\n'))
    await settled()
    expect(waiting).toHaveLength(2)
    waiting[1]?.(result('new\n'))
    await settled()

    expect(waiting).toHaveLength(2)
    expect(front()).toEqual(result('new\n'))
  })

  it('says so when the main process cannot be asked', async () => {
    readDiff.mockRejectedValue(new Error('gone'))
    useGitDiffStore().openDiff(change('a.ts'))
    await settled()

    const shown = front()
    expect(shown?.kind === 'failed' ? { ...shown, detail: writeOut('de', shown.detail) } : shown).toEqual({
      kind: 'failed',
      detail: 'Der Vergleich konnte nicht gelesen werden.',
      onDisk: false,
    })
  })
})

describe('the comparison of the text in the editor with the file (IDE-192)', () => {
  const path = '/p/app/a.ts'
  const unsaved: DiffRequest = { kind: 'unsaved', projectId: app.id, path, originalPath: null }
  const onDisk = (text: string): DiskFile => ({ kind: 'text', version: text, text, eol: 'lf', bom: false })
  const front = (): DiffResult | null | undefined => useGitDiffStore().frontOf(app.id)?.result

  /** A file tab with typed text, while the file on disk says something else. */
  async function conflict(): Promise<void> {
    const editor = useEditorStore()
    disk = onDisk('saved\n')
    editor.openFile(app.id, path)
    const buffer = editor.ensureBuffer(app.id, path)
    await settled()
    if (buffer) editor.editText(buffer, { changes: { from: 0, insert: 'mine ' } })
    disk = onDisk('theirs\n')
  }

  it('shows the file on disk against the text in the editor, without asking git', async () => {
    await conflict()
    useGitDiffStore().openDiff(unsaved)
    await settled()

    expect(front()).toEqual({
      kind: 'compared',
      before: 'theirs\n',
      after: 'mine saved\n',
      notes: [],
      onDisk: true,
    })
    expect(readDiff).not.toHaveBeenCalled()
  })

  it('reads the file again when it is shown again, and lets go of the texts while it is behind', async () => {
    await conflict()
    const editor = useEditorStore()
    const diffs = useGitDiffStore()
    diffs.openDiff(unsaved)
    await settled()
    const tab = diffs.frontOf(app.id)

    editor.openFile(app.id, path)
    await settled()
    expect(tab?.result).toBeNull()

    disk = onDisk('theirs again\n')
    diffs.show(app.id, tab?.key ?? '')
    await settled()
    expect(tab?.result).toMatchObject({ before: 'theirs again\n', after: 'mine saved\n' })
  })

  it('has its own tab, apart from the change of the same file', async () => {
    await conflict()
    const diffs = useGitDiffStore()
    diffs.openDiff(change('a.ts'))
    diffs.openDiff(unsaved)
    await settled()

    expect(diffs.tabsOf(app.id)).toHaveLength(2)
  })

  it('says the sides are the same once the conflict is decided', async () => {
    await conflict()
    const diffs = useGitDiffStore()
    diffs.openDiff(unsaved)
    await settled()
    // "Meine Fassung speichern" has written the text of the editor.
    disk = onDisk('mine saved\n')

    useEditorStore().openFile(app.id, path)
    await settled()
    diffs.show(app.id, diffs.tabsOf(app.id)[0]?.key ?? '')
    await settled()

    expect(front()).toMatchObject({
      kind: 'compared',
      before: 'mine saved\n',
      after: 'mine saved\n',
    })
  })

  it('says so when the tab of the file was closed', async () => {
    await conflict()
    const diffs = useGitDiffStore()
    diffs.openDiff(unsaved)
    await settled()
    // The file in front, so that it can close, and the comparison behind it.
    useEditorStore().openFile(app.id, path)
    await settled()
    const closing = useEditorStore().closeFile(app.id, path)
    await settled()
    useEditorStore().answer('discard')
    await closing
    useEditorStore().openFile(app.id, '/p/app/other.ts')
    await settled()
    diffs.show(app.id, diffs.tabsOf(app.id)[0]?.key ?? '')
    await settled()

    const shown = front()
    expect(shown?.kind === 'failed' ? writeOut('de', shown.detail) : shown).toBe(
      'Die Datei ist im Editor nicht mehr geöffnet.',
    )
  })

  it('refuses what the comparison does not take, as on the other ways', async () => {
    await conflict()
    disk = { kind: 'refused', reason: 'binary', version: 'x' }
    useGitDiffStore().openDiff(unsaved)
    await settled()
    expect(front()).toEqual({ kind: 'refused', reason: 'binary', notes: [], onDisk: true })

    disk = onDisk('x\n'.repeat(50_001))
    useGitDiffStore().openDiff(unsaved)
    await settled()
    expect(front()).toMatchObject({ kind: 'refused', reason: 'too-large' })
  })

  it('shows a file that is gone from the disk as missing on the left', async () => {
    await conflict()
    disk = { kind: 'missing' }
    useGitDiffStore().openDiff(unsaved)
    await settled()
    expect(front()).toMatchObject({ kind: 'compared', before: null, after: 'mine saved\n', onDisk: false })
  })
})
