// The real sourcekit-lsp of the installed Xcode, driven through the manager like the UI's client
// does, on the package in `tests/fixtures/swift-package`. Slow (a few seconds per server start)
// and skipped as a whole when Xcode is not installed. It prints what it measured.
import { execFileSync, spawn } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createLanguageManager, type LanguageManager } from '../../src/main/language/manager'
import { launchSpec, resolveServerPaths } from '../../src/main/language/servers'
import {
  createSwiftFilesForwarder,
  findSourcekitLsp,
  type SwiftFilesForwarder,
} from '../../src/main/language/swift'
import { languageServerNames, type LanguageMessage } from '../../src/shared/language'

interface Position {
  line: number
  character: number
}

interface Location {
  uri: string
  range: { start: Position }
}

interface Rpc {
  id?: number
  method?: string
  params?: { uri?: string; diagnostics?: { message: string; severity?: number }[] }
  result?: unknown
  error?: { message: string }
}

// `ENDURANCE_SKIP_SWIFT=1` switches the file off: on the CI runners the index of the server does
// not come up, which is a matter of the machine (IDE-126).
const installed = ((): boolean => {
  if (process.env.ENDURANCE_SKIP_SWIFT) return false
  try {
    return existsSync(execFileSync('/usr/bin/xcrun', ['--find', 'sourcekit-lsp'], { encoding: 'utf8' }).trim())
  } catch {
    return false
  }
})()

const fixture = resolve(__dirname, '../fixtures/swift-package')
const wait = { timeout: 60_000, interval: 100 }

/** A fresh copy of the fixture, without the `.build` that an earlier run of a tool may have left. */
function copyFixture(to: string): void {
  cpSync(fixture, to, { recursive: true, filter: (source) => !source.includes('/.build') })
}

/** Resident memory of a process and everything below it, in MB, from one `ps`. */
function treeMemoryMb(rootPid: number): number {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' })
    .split('\n')
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line)
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), kb: Number(match[3]) }] : []
    })
  const tree = [rootPid]
  for (const parent of tree) for (const row of rows) if (row.ppid === parent) tree.push(row.pid)
  return Math.round(rows.filter(({ pid }) => tree.includes(pid)).reduce((sum, { kb }) => sum + kb, 0) / 1024)
}

/** One server on one project folder, spoken to as the UI's client does. */
class Session {
  readonly messages: LanguageMessage[] = []
  readonly pids: number[] = []
  readonly manager: LanguageManager
  private nextId = 1

  constructor(readonly projectRoot: string) {
    const paths = resolveServerPaths(resolve(__dirname, '../..'))
    this.manager = createLanguageManager({
      projectRoot: () => projectRoot,
      isTrusted: () => true,
      specFor: (server, root, program) => launchSpec(server, paths, root, program),
      locate: (server, env) => (server === 'swift' ? findSourcekitLsp(env) : Promise.resolve(undefined)),
      environment: () => Promise.resolve({ ...process.env }),
      launch: (spec, env) => {
        const child = spawn(spec.script, spec.args, { cwd: spec.cwd, env, stdio: 'pipe' })
        if (child.pid !== undefined) this.pids.push(child.pid)
        return child
      },
      sendMessage: (message) => this.messages.push(message),
      sendStatus: () => undefined,
    })
  }

  private get rpcs(): Rpc[] {
    return this.messages.map(({ message }) => JSON.parse(message) as Rpc)
  }

  private send(message: object): void {
    this.manager.send('p', 'swift', JSON.stringify({ jsonrpc: '2.0', ...message }))
  }

  notify(method: string, params: object): void {
    this.send({ method, params })
  }

  async request<T>(method: string, params: object): Promise<T> {
    const id = this.nextId++
    this.send({ id, method, params })
    await vi.waitFor(() => expect(this.rpcs.some((rpc) => rpc.id === id)).toBe(true), wait)
    const answer = this.rpcs.find((rpc) => rpc.id === id)
    if (answer?.error) throw new Error(answer.error.message)
    return answer?.result as T
  }

  /** Starts the server and initializes it as the UI does: with the project folder as the root. */
  async start(): Promise<number> {
    const began = Date.now()
    await this.manager.start('p', 'swift')
    await this.request('initialize', {
      processId: null,
      rootUri: pathToFileURL(this.projectRoot).href,
      capabilities: {
        workspace: { configuration: true },
        textDocument: {
          publishDiagnostics: { versionSupport: true },
          definition: { linkSupport: true },
          hover: { contentFormat: ['markdown', 'plaintext'] },
          rename: { prepareSupport: true },
        },
      },
    })
    this.notify('initialized', {})
    return Date.now() - began
  }

  uriOf(path: string): string {
    return pathToFileURL(join(this.projectRoot, path)).href
  }

  open(path: string): string {
    const text = readFileSync(join(this.projectRoot, path), 'utf8')
    this.notify('textDocument/didOpen', {
      textDocument: { uri: this.uriOf(path), languageId: 'swift', version: 1, text },
    })
    return text
  }

  /** The messages of the latest list of diagnostics of a file, or undefined if none came. */
  problems(path: string): string[] | undefined {
    const latest = this.rpcs
      .filter((rpc) => rpc.method === 'textDocument/publishDiagnostics' && rpc.params?.uri === this.uriOf(path))
      .at(-1)
    return latest?.params?.diagnostics?.map(({ message }) => message)
  }

  async stop(): Promise<void> {
    await this.manager.stopAll()
    for (const pid of this.pids) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // Gone, as it should be.
      }
    }
  }
}

const greetInWelcome: Position = { line: 2, character: 19 }

describe.skipIf(!installed)('sourcekit-lsp on a Swift package', { timeout: 60_000 }, () => {
  let root: string
  let session: Session

  beforeAll(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-sourcekit-')))
    copyFixture(root)
    session = new Session(root)
    const startMs = await session.start()
    const text = session.open('Sources/Greeter/Welcome.swift')
    const openedAt = Date.now()
    await vi.waitFor(() => expect(session.problems('Sources/Greeter/Welcome.swift')).toBeDefined(), wait)
    const pid = session.pids[0] ?? 0
    console.info(
      `[sourcekit-lsp] start and initialize ${startMs} ms, first diagnostics ${Date.now() - openedAt} ms after didOpen, ` +
        `${treeMemoryMb(pid)} MB resident (process tree), ${text.split('\n').length} lines opened`,
    )
  }, 120_000)

  afterAll(async () => {
    await session?.stop()
    rmSync(root, { recursive: true, force: true })
  })

  it('is called the Swift server in the status bar', () => {
    expect(languageServerNames.swift).toBe('Swift-Server')
  })

  it('has no diagnostics for code that compiles', () => {
    expect(session.problems('Sources/Greeter/Welcome.swift')).toEqual([])
  })

  it('shows the declaration and its doc comment on hover', async () => {
    // The first diagnostics can be there before the server knows the other files: it then
    // answers with nothing (IDE-126).
    await vi.waitFor(async () => {
      const hover = await session.request<{ contents: { value: string } } | null>('textDocument/hover', {
        textDocument: { uri: session.uriOf('Sources/Greeter/Welcome.swift') },
        position: greetInWelcome,
      })

      expect(hover?.contents.value).toContain('func greet(name: String) -> String')
      expect(hover?.contents.value).toContain('Builds the sentence for one name.')
    }, wait)
  })

  it('goes to the definition in another file of the package', async () => {
    await vi.waitFor(async () => {
      const found = await session.request<Location[] | null>('textDocument/definition', {
        textDocument: { uri: session.uriOf('Sources/Greeter/Welcome.swift') },
        position: greetInWelcome,
      })
      expect(found).toEqual([
        expect.objectContaining({
          uri: session.uriOf('Sources/Greeter/Greeter.swift'),
          range: expect.objectContaining({ start: { line: 9, character: 14 } }) as unknown,
        }),
      ])
    }, wait)
  })

  it('completes the members of a type', async () => {
    const items = await session.request<{ items: { label: string }[] }>('textDocument/completion', {
      textDocument: { uri: session.uriOf('Sources/Greeter/Welcome.swift') },
      position: { line: 2, character: 17 },
    })

    expect(items.items.map(({ label }) => label)).toEqual(expect.arrayContaining(['greet(name: String)', 'greeting']))
  })

  it('finds the usages in both files', async () => {
    await vi.waitFor(async () => {
      const found = await session.request<Location[] | null>('textDocument/references', {
        textDocument: { uri: session.uriOf('Sources/Greeter/Welcome.swift') },
        position: greetInWelcome,
        context: { includeDeclaration: true },
      })
      expect(found?.map(({ uri }) => uri.slice(uri.lastIndexOf('/') + 1)).sort()).toEqual([
        'Greeter.swift',
        'Welcome.swift',
      ])
    }, wait)
  })

  it('renames across files, as edits that the editor can apply', async () => {
    const edit = await session.request<{ changes: Record<string, { newText: string; range: { start: Position } }[]> }>(
      'textDocument/rename',
      {
        textDocument: { uri: session.uriOf('Sources/Greeter/Welcome.swift') },
        position: greetInWelcome,
        newName: 'sayHello',
      },
    )

    expect(Object.keys(edit.changes).map((uri) => uri.slice(uri.lastIndexOf('/') + 1)).sort()).toEqual([
      'Greeter.swift',
      'Welcome.swift',
    ])
    for (const edits of Object.values(edit.changes)) {
      expect(edits.map(({ newText }) => newText)).toEqual(['sayHello'])
    }
  })

  it('reports a type error after a change, and takes it back when the text is right again', async () => {
    const path = 'Sources/Greeter/Welcome.swift'
    const uri = session.uriOf(path)
    const right = '  return greeter.greet(name: name)'
    const wrong = '  return greeter.greet(name: 42)'
    const lineOf = (text: string) => ({
      start: { line: 2, character: 0 },
      end: { line: 2, character: text.length },
    })
    session.notify('textDocument/didChange', {
      textDocument: { uri, version: 2 },
      contentChanges: [{ range: lineOf(right), text: wrong }],
    })

    await vi.waitFor(
      () => expect(session.problems(path)?.join('\n')).toContain("Cannot convert value of type 'Int'"),
      { ...wait, timeout: 20_000 },
    )

    session.notify('textDocument/didChange', {
      textDocument: { uri, version: 3 },
      contentChanges: [{ range: lineOf(wrong), text: right }],
    })
    await vi.waitFor(() => expect(session.problems(path)).toEqual([]), wait)
  })

  it('writes its index into .build of the package, not next to the sources', () => {
    expect(existsSync(join(root, '.build', 'index-build'))).toBe(true)
    expect(existsSync(join(root, 'Sources', 'Greeter', '.build'))).toBe(false)
  })

  describe('with what happens on disk, told by the forwarder of the app', () => {
    const path = 'Sources/Greeter/Welcome.swift'
    let events: SwiftFilesForwarder

    beforeAll(() => {
      events = createSwiftFilesForwarder({
        isActive: () => true,
        projectRoot: () => root,
        send: (_projectId, changes) =>
          session.manager.notify('p', 'swift', 'workspace/didChangeWatchedFiles', { changes }),
        delayMs: 20,
      })
    })
    afterAll(() => events.close())

    it('knows a file that was made, in the usages of a name', async () => {
      writeFileSync(join(root, 'Sources/Greeter/Extra.swift'), 'public func extra() -> String { Greeter().greet(name: "x") }\n')
      events.onPath('p', 'Sources/Greeter/Extra.swift')

      await vi.waitFor(async () => {
        const found = await session.request<Location[] | null>('textDocument/references', {
          textDocument: { uri: session.uriOf(path) },
          position: greetInWelcome,
          context: { includeDeclaration: true },
        })
        expect(found?.map(({ uri }) => uri.slice(uri.lastIndexOf('/') + 1)).sort()).toContain('Extra.swift')
      }, wait)
    })

    it('shows the error in an open file when a file that it uses changes on disk', async () => {
      const greeter = join(root, 'Sources/Greeter/Greeter.swift')
      writeFileSync(greeter, readFileSync(greeter, 'utf8').replace('func greet(name', 'func greetAll(name'))
      events.onPath('p', 'Sources/Greeter/Greeter.swift')

      await vi.waitFor(
        () => expect(session.problems(path)?.join('\n')).toContain("has no member 'greet'"),
        wait,
      )
    })
  })
})

describe.skipIf(!installed)('sourcekit-lsp for a project that holds the package below its folder', { timeout: 60_000 }, () => {
  const packageFolder = 'ios/Packages/Greeter'
  let project: string
  let session: Session

  beforeAll(async () => {
    project = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-sourcekit-nested-')))
    // Three levels down: the deepest that `findSwiftProject` looks.
    mkdirSync(join(project, 'ios', 'Packages'), { recursive: true })
    copyFixture(join(project, packageFolder))
    session = new Session(project)
    await session.start()
  }, 120_000)

  afterAll(async () => {
    await session?.stop()
    rmSync(project, { recursive: true, force: true })
  })

  it('finds the package by itself, although the UI names the project folder as the root', async () => {
    const path = `${packageFolder}/Sources/Greeter/Welcome.swift`
    session.open(path)

    await vi.waitFor(async () => {
      const hover = await session.request<{ contents: { value: string } } | null>('textDocument/hover', {
        textDocument: { uri: session.uriOf(path) },
        position: greetInWelcome,
      })
      expect(hover?.contents.value).toContain('Builds the sentence for one name.')
    }, wait)
    expect(existsSync(join(project, packageFolder, '.build', 'index-build'))).toBe(true)
    expect(existsSync(join(project, '.build'))).toBe(false)
  })
})
