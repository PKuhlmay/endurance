// The problems of a project: what the servers reported, per project and file, and when it goes.
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEditorStore } from '../../src/renderer/src/stores/editor'
import { useLanguageStore } from '../../src/renderer/src/stores/language'
import { useProblemsStore } from '../../src/renderer/src/stores/problems'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { LanguageMessage, LanguageServerStatus } from '../../src/shared/language'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/my app @1', name: 'my app @1' }
const other: Project = { id: 'id-other', root: '/p/other', name: 'other' }

const uriOf = (path: string): string => `file://${path.split('/').map(encodeURIComponent).join('/')}`
const diagnostic = (message: string, severity = 1, line = 0) => ({
  range: { start: { line, character: 2 }, end: { line, character: 5 } },
  severity,
  message,
  source: 'ts',
  code: 2322,
})

beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubGlobal('window', { endurance: { projects: { close: async () => {} } } })
  useProjectsStore().show([app, other])
})
afterEach(() => vi.unstubAllGlobals())

describe('what the servers reported', () => {
  it('is kept per file, with the files in order and the problems counted', () => {
    const problems = useProblemsStore()

    problems.report(app.id, 'typescript', uriOf('/p/my app @1/src/b.ts'), [diagnostic('b1'), diagnostic('b2', 2)], true)
    problems.report(app.id, 'typescript', uriOf('/p/my app @1/a.ts'), [diagnostic('a1', 3)], true)

    expect(problems.filesOf(app.id).map(({ path }) => path)).toEqual([
      '/p/my app @1/a.ts',
      '/p/my app @1/src/b.ts',
    ])
    expect(problems.countsOf(app.id)).toEqual({ errors: 1, warnings: 1, infos: 1 })
    expect(problems.filesOf(app.id)[1]?.problems[0]).toMatchObject({
      message: 'b1',
      line: 1,
      column: 3,
      source: 'ts',
      code: '2322',
    })
  })

  it('is replaced by the next report of the file, and goes with an empty one of a file that is open', () => {
    const problems = useProblemsStore()
    const uri = uriOf('/p/my app @1/a.ts')

    problems.report(app.id, 'typescript', uri, [diagnostic('one'), diagnostic('two')], true)
    problems.report(app.id, 'typescript', uri, [diagnostic('three')], true)
    expect(problems.filesOf(app.id)[0]?.problems.map(({ message }) => message)).toEqual(['three'])

    problems.report(app.id, 'typescript', uri, [], true)
    expect(problems.filesOf(app.id)).toEqual([])
    expect(problems.countsOf(app.id)).toEqual({ errors: 0, warnings: 0, infos: 0 })
  })

  it('is merged once for the list and the count, until something changes (IDE-184)', () => {
    const problems = useProblemsStore()
    problems.report(app.id, 'typescript', uriOf('/p/my app @1/a.ts'), [diagnostic('a1')], true)

    const files = problems.filesOf(app.id)
    expect(problems.filesOf(app.id)).toBe(files)
    expect(problems.visibleFilesOf(app.id)).toEqual(files)
    expect(problems.visibleFilesOf(app.id)).toBe(problems.visibleFilesOf(app.id))
    const counts = problems.countsOf(app.id)
    expect(problems.countsOf(app.id)).toBe(counts)

    problems.report(app.id, 'typescript', uriOf('/p/my app @1/b.ts'), [diagnostic('b1')], true)
    expect(problems.filesOf(app.id)).not.toBe(files)
    expect(problems.filesOf(app.id)).toHaveLength(2)
    expect(problems.countsOf(app.id).errors).toBe(2)
  })

  it('does not take hints for problems', () => {
    const problems = useProblemsStore()

    problems.report(app.id, 'typescript', uriOf('/p/my app @1/a.ts'), [diagnostic('unused', 4)], true)

    expect(problems.filesOf(app.id)).toEqual([])
  })

  it('does not include files outside the project, or what is no file', () => {
    const problems = useProblemsStore()

    problems.report(app.id, 'typescript', uriOf('/p/other/a.ts'), [diagnostic('x')], true)
    problems.report(app.id, 'typescript', uriOf('/p/my app @1-more/a.ts'), [diagnostic('x')], true)
    problems.report(app.id, 'typescript', 'untitled:Untitled-1', [diagnostic('x')], true)

    expect(problems.filesOf(app.id)).toEqual([])
  })

  it('does not leak into another project', () => {
    const problems = useProblemsStore()

    problems.report(app.id, 'typescript', uriOf('/p/my app @1/a.ts'), [diagnostic('mine')], true)
    problems.report(other.id, 'typescript', uriOf('/p/other/b.ts'), [diagnostic('theirs')], true)

    expect(problems.filesOf(app.id).map(({ path }) => path)).toEqual(['/p/my app @1/a.ts'])
    expect(problems.filesOf(other.id).map(({ path }) => path)).toEqual(['/p/other/b.ts'])
    problems.clearServer(app.id, 'typescript')
    expect(problems.filesOf(app.id)).toEqual([])
    expect(problems.countsOf(other.id).errors).toBe(1)
  })

  it('stays for a file the server let go of, as long as the file has a tab', () => {
    const problems = useProblemsStore()
    const editor = useEditorStore()
    const path = '/p/my app @1/a.ts'
    editor.openFile(app.id, path)
    problems.report(app.id, 'typescript', uriOf(path), [diagnostic('last seen')], true)

    // The server answers the close of a document with an empty list, in its own spelling.
    problems.report(app.id, 'typescript', 'file:///p/my%20app%20%401/a.ts', [], false)

    expect(problems.filesOf(app.id)).toMatchObject([{ path, live: false }])
    expect(problems.countsOf(app.id).errors).toBe(1)
  })

  it('is not shown for a file that has no tab any more, but comes back with the tab', () => {
    const problems = useProblemsStore()
    const editor = useEditorStore()
    const path = '/p/my app @1/a.ts'
    problems.report(app.id, 'typescript', uriOf(path), [diagnostic('last seen')], true)
    problems.report(app.id, 'typescript', uriOf(path), [], false)

    expect(problems.filesOf(app.id)).toEqual([])
    editor.openFile(app.id, path)
    expect(problems.filesOf(app.id)).toHaveLength(1)
  })

  it('is what the server pushes for a file that is not open, as it stands', () => {
    const problems = useProblemsStore()

    problems.report(app.id, 'typescript', uriOf('/p/my app @1/tsconfig.json'), [diagnostic('pushed')], false)

    expect(problems.filesOf(app.id)).toMatchObject([{ path: '/p/my app @1/tsconfig.json', live: true }])
    problems.report(app.id, 'typescript', uriOf('/p/my app @1/tsconfig.json'), [], false)
    // An empty list for a file that is not open is taken for the answer to a close: it is kept,
    // but a file without a tab is not shown.
    expect(problems.filesOf(app.id)).toEqual([])
  })

  it('is filtered for the list, but not for the count', () => {
    const problems = useProblemsStore()
    problems.report(
      app.id,
      'typescript',
      uriOf('/p/my app @1/a.ts'),
      [diagnostic('bad'), diagnostic('careful', 2)],
      true,
    )
    problems.report(app.id, 'typescript', uriOf('/p/my app @1/b.ts'), [diagnostic('careful', 2)], true)

    expect(problems.stateOf(app.id)?.filter).toBe('all')
    expect(problems.visibleFilesOf(app.id)).toHaveLength(2)

    problems.setFilter(app.id, 'errors')

    expect(problems.visibleFilesOf(app.id).map(({ path, problems: list }) => [path, list.length])).toEqual([
      ['/p/my app @1/a.ts', 1],
    ])
    expect(problems.countsOf(app.id)).toEqual({ errors: 1, warnings: 2, infos: 0 })
  })

  it('has nothing any more once the project is closed', async () => {
    const problems = useProblemsStore()
    problems.report(app.id, 'typescript', uriOf('/p/my app @1/a.ts'), [diagnostic('x')], true)

    await useProjectsStore().close(app.id)

    expect(problems.stateOf(app.id)).toBeUndefined()
    expect(problems.filesOf(app.id)).toEqual([])
    problems.report(app.id, 'typescript', uriOf('/p/my app @1/a.ts'), [diagnostic('late')], true)
    expect(problems.filesOf(app.id)).toEqual([])
  })
})

describe('through the language client', () => {
  let deliver: (message: LanguageMessage) => void
  let report: (status: LanguageServerStatus) => void

  const status = (state: LanguageServerStatus['state'], generation: number): LanguageServerStatus => ({
    projectId: app.id,
    server: 'typescript',
    state,
    generation,
    reason: state === 'running' ? null : 'exited with code 1',
    notice: null,
  })

  /** What the process says: `uri` is spelled as the server spells it. */
  const publish = (generation: number, uri: string, diagnostics: unknown[]): void =>
    deliver({
      projectId: app.id,
      server: 'typescript',
      generation,
      message: JSON.stringify({
        jsonrpc: '2.0',
        method: 'textDocument/publishDiagnostics',
        params: { uri, diagnostics },
      }),
    })

  const serverSpelling = 'file:///p/my%20app%20%401/src/a.ts'
  const aPath = '/p/my app @1/src/a.ts'

  beforeEach(() => {
    vi.stubGlobal('window', {
      endurance: {
        language: {
          start: vi.fn(async () => status('running', 1)),
          send: vi.fn(),
          onMessage: (listener: (message: LanguageMessage) => void) => {
            deliver = listener
            return () => {}
          },
          onStatus: (listener: (status: LanguageServerStatus) => void) => {
            report = listener
            return () => {}
          },
        },
        projects: { close: async () => {} },
      },
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  /** The language store has to exist before a message can come, and a client for the project. */
  async function connected(): Promise<ReturnType<typeof useProblemsStore>> {
    const language = useLanguageStore()
    await language.supportFor(app.id, aPath)
    return useProblemsStore()
  }

  it('collects what the server publishes, for any file, under the path of the file', async () => {
    const problems = await connected()

    publish(1, serverSpelling, [diagnostic('Type error')])
    publish(1, 'file:///p/my%20app%20%401/b.ts', [diagnostic('Other file', 2)])

    expect(problems.filesOf(app.id).map(({ path }) => path)).toEqual(['/p/my app @1/b.ts', aPath])
    expect(problems.countsOf(app.id)).toEqual({ errors: 1, warnings: 1, infos: 0 })
  })

  it('drops what a process reported when it ends, and when it fails', async () => {
    const problems = await connected()
    publish(1, serverSpelling, [diagnostic('old')])

    report(status('restarting', 1))
    expect(problems.filesOf(app.id)).toEqual([])

    report(status('running', 2))
    publish(2, serverSpelling, [diagnostic('new')])
    expect(problems.filesOf(app.id)).toHaveLength(1)

    report(status('failed', 2))
    expect(problems.filesOf(app.id)).toEqual([])
  })

  it('takes nothing from a process that was replaced', async () => {
    const problems = await connected()
    report(status('restarting', 1))
    report(status('running', 2))

    publish(1, serverSpelling, [diagnostic('from the dead')])

    expect(problems.filesOf(app.id)).toEqual([])
  })

  it('starts over with the new process even if it came without the restart being seen', async () => {
    const problems = await connected()
    publish(1, serverSpelling, [diagnostic('old')])

    report(status('running', 2))

    expect(problems.filesOf(app.id)).toEqual([])
  })

  it('goes with the project', async () => {
    const problems = await connected()
    publish(1, serverSpelling, [diagnostic('x')])

    await useProjectsStore().close(app.id)

    expect(problems.filesOf(app.id)).toEqual([])
    publish(1, serverSpelling, [diagnostic('late')])
    expect(problems.filesOf(app.id)).toEqual([])
  })
})
