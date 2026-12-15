// The real pyright, asked through the manager like the UI's client does, on a small project with
// a real virtual environment (`tests/python-project.ts`). Slow (a few seconds per test): every
// test starts the server.
import { mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pythonWatchOptions } from '../../src/main/language/python'
import { createWatchedFilesForwarder } from '../../src/main/language/scss'
import { resolveServerPaths } from '../../src/main/language/servers'
import { greeterPy, mainPy, writePythonProject } from '../python-project'
import { LanguageClient, applyEdits, uriOf, type Position, type Range, type TextEdit } from './language-client'
import { onWindows } from './mac-only'

const paths = resolveServerPaths(resolve(__dirname, '../..'))

interface Location {
  uri: string
  range: Range
}

interface Hover {
  contents: { kind?: string; value: string } | string
}

interface CompletionList {
  items: { label: string }[]
}

interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>
  documentChanges?: { textDocument: { uri: string }; edits: TextEdit[] }[]
}

const unresolved = 'Import "fakelib" could not be resolved'

let box: string
let root: string
let client: LanguageClient

const main = (): string => join(root, 'app/main.py')
const greeter = (): string => join(root, 'app/greeter.py')

/** The messages of the diagnostics of a file, once the server has said anything about it. */
async function problemsOf(path: string): Promise<string[]> {
  await vi.waitFor(() => expect(client.problems(path)).toBeDefined(), { timeout: 60_000, interval: 50 })
  return client.problems(path) ?? []
}

async function startOn(withEnvironment: boolean): Promise<void> {
  writePythonProject(root, withEnvironment)
  client = new LanguageClient(root, paths, { server: 'python' })
  await client.start()
}

beforeEach(() => {
  box = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-pyright-')))
  // A name with a space, a bracket and an umlaut: the answers still have to match the files.
  root = join(box, 'dëmo (1)')
})
afterEach(async () => {
  await client.stop()
  rmSync(box, { recursive: true, force: true })
})

describe('the virtual environment', () => {
  it.skipIf(onWindows)('is where pyright finds the installed packages: an import of one resolves (not on Windows: the helper makes a POSIX venv, .venv/bin/python)', async () => {
    await startOn(true)

    client.open(main(), 'python', mainPy)

    const problems = await problemsOf(main())
    expect(problems.filter((message) => message.includes('could not be resolved'))).toEqual([])
    expect(problems).toContain('"undefined_name" is not defined')
  }, 120_000)

  it('is what makes the difference: without it the same import is reported', async () => {
    await startOn(false)

    client.open(main(), 'python', mainPy)

    expect(await problemsOf(main())).toContain(unresolved)
  }, 120_000)
})

describe.skipIf(onWindows)('what pyright answers (not on Windows: the helper makes a POSIX venv, .venv/bin/python)', () => {
  beforeEach(async () => {
    await startOn(true)
    client.open(main(), 'python', mainPy)
    await problemsOf(main())
  })

  it('reports a type error with its place', async () => {
    const problems = await problemsOf(main())

    expect(problems.some((message) => message.includes('"str" is not assignable to "int"'))).toBe(true)
  }, 120_000)

  it('completes members, and what an installed package offers', async () => {
    const members = await client.ask<CompletionList>('textDocument/completion', {
      textDocument: { uri: uriOf(main()) },
      position: client.at(main(), 'greeter.gr', 'greeter.gr'.length),
    })
    expect(members.items.map(({ label }) => label)).toContain('greet')

    client.change(main(), mainPy.replace('greeter.gr\n', 'import fakelib\nfakelib.sh\n'))
    const fromPackage = await client.ask<CompletionList>('textDocument/completion', {
      textDocument: { uri: uriOf(main()) },
      position: client.at(main(), 'fakelib.sh', 'fakelib.sh'.length),
    })
    expect(fromPackage.items.map(({ label }) => label)).toContain('shout')
  }, 120_000)

  it('shows the signature of a function on hover', async () => {
    const hover = await client.ask<Hover | null>('textDocument/hover', {
      textDocument: { uri: uriOf(main()) },
      position: client.at(main(), 'make_greeting("Grace")', 3),
    })

    const text = typeof hover?.contents === 'string' ? hover.contents : (hover?.contents.value ?? '')
    expect(text).toContain('def make_greeting(name: str) -> str')
  }, 120_000)

  it('goes to a definition in the project, and into the environment', async () => {
    const own = await client.ask<Location[] | Location | null>('textDocument/definition', {
      textDocument: { uri: uriOf(main()) },
      position: client.at(main(), 'make_greeting("Grace")', 3),
    })
    const inProject = [own ?? []].flat()
    expect(inProject).toHaveLength(1)
    // The server spells the URI of this folder its own way; the path is what counts.
    expect(fileURLToPath(inProject[0]?.uri ?? '')).toBe(greeter())
    expect(inProject[0]?.range.start).toEqual<Position>({ line: 10, character: 4 })

    const installed = await client.ask<Location[] | Location | null>('textDocument/definition', {
      textDocument: { uri: uriOf(main()) },
      position: client.at(main(), 'shout(text)', 2),
    })
    const target = [installed ?? []].flat()[0]
    const installedPath = fileURLToPath(target?.uri ?? '')
    expect(installedPath).toContain('/.venv/')
    expect(installedPath).toMatch(/fakelib\/__init__\.py$/)
  }, 120_000)

  it('finds the usages of a function in other files', async () => {
    const found = await client.ask<Location[] | null>('textDocument/references', {
      textDocument: { uri: uriOf(greeter()) },
      position: { line: 10, character: 6 },
      context: { includeDeclaration: true },
    })

    const places = (found ?? []).map(({ uri, range }) => `${uri.slice(uri.lastIndexOf('/') + 1)}:${range.start.line}`)
    expect(places.toSorted()).toEqual(['greeter.py:10', 'greeter.py:7', 'main.py:2', 'main.py:5'].toSorted())
  }, 120_000)

  it('renames a function in every file that uses it', async () => {
    const position = { line: 10, character: 6 }
    const prepared = await client.ask<Range | null>('textDocument/prepareRename', {
      textDocument: { uri: uriOf(greeter()) },
      position,
    })
    expect(prepared?.start).toEqual<Position>({ line: 10, character: 4 })

    const edit = await client.ask<WorkspaceEdit>('textDocument/rename', {
      textDocument: { uri: uriOf(greeter()) },
      position,
      newName: 'compose_greeting',
    })

    // Keyed by path: the server spells the URI of this folder its own way.
    const edits = new Map<string, TextEdit[]>()
    for (const [uri, list] of Object.entries(edit.changes ?? {})) edits.set(fileURLToPath(uri), list)
    for (const change of edit.documentChanges ?? []) {
      edits.set(fileURLToPath(change.textDocument.uri), change.edits)
    }
    expect([...edits.keys()].toSorted()).toEqual([greeter(), main()].toSorted())
    expect(applyEdits(greeterPy, edits.get(greeter()) ?? [])).toBe(
      greeterPy.replaceAll('make_greeting', 'compose_greeting'),
    )
    expect(applyEdits(mainPy, edits.get(main()) ?? [])).toBe(
      mainPy.replaceAll('make_greeting', 'compose_greeting'),
    )
  }, 120_000)
})

describe.skipIf(onWindows)('a change on disk, as the app forwards it (not on Windows: the helper makes a POSIX venv, .venv/bin/python)', () => {
  const hoverAt = async (): Promise<string> => {
    const hover = await client.ask<Hover | null>('textDocument/hover', {
      textDocument: { uri: uriOf(main()) },
      position: client.at(main(), 'make_greeting("Grace")', 3),
    })
    return typeof hover?.contents === 'string' ? hover.contents : (hover?.contents.value ?? '')
  }
  /** What the file tree's watcher would tell the forwarder of the app. */
  let pathEvent: (relative: string) => void

  beforeEach(async () => {
    await startOn(true)
    const forwarder = createWatchedFilesForwarder({
      ...pythonWatchOptions,
      isActive: () => true,
      projectRoot: () => root,
      isOpen: (_projectId, uri) => client.manager.isOpen('p', 'python', uri),
      send: (_projectId, changes) =>
        client.manager.notify('p', 'python', 'workspace/didChangeWatchedFiles', { changes }),
      delayMs: 20,
    })
    pathEvent = (relative) => forwarder.onPath('p', relative)
  })

  it('is read again in a file that is not open', async () => {
    client.open(main(), 'python', mainPy)
    await problemsOf(main())
    expect(await hoverAt()).toContain('(name: str)')

    writeFileSync(
      greeter(),
      greeterPy.replace('(name: str) -> str:\n    return f', '(name: str, shout: bool) -> str:\n    return f'),
    )
    pathEvent('app/greeter.py')

    await vi.waitFor(async () => expect(await hoverAt()).toContain('shout: bool'), { timeout: 30_000, interval: 200 })
  }, 120_000)

  it('makes a new module importable', async () => {
    client.open(main(), 'python', `${mainPy}from app.util import helper\n`)
    expect(await problemsOf(main())).toContain('Import "app.util" could not be resolved')

    writeFileSync(join(root, 'app/util.py'), 'def helper() -> int:\n    return 1\n')
    pathEvent('app/util.py')
    client.change(main(), `${mainPy}from app.util import helper\n# touched\n`)

    await vi.waitFor(async () => expect(await problemsOf(main())).not.toContain('Import "app.util" could not be resolved'), {
      timeout: 30_000,
      interval: 200,
    })
  }, 120_000)

  it('makes a module that was deleted unresolvable', async () => {
    client.open(main(), 'python', mainPy)
    expect((await problemsOf(main())).some((message) => message.includes('app.greeter'))).toBe(false)

    unlinkSync(greeter())
    pathEvent('app/greeter.py')
    client.change(main(), `${mainPy}# touched\n`)

    await vi.waitFor(async () => expect(await problemsOf(main())).toContain('Import "app.greeter" could not be resolved'), {
      timeout: 30_000,
      interval: 200,
    })
  }, 120_000)
})
