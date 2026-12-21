// The language servers of the main process, against a stand-in server that is a real child
// process (`fake-language-server.mts`).
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MainContext } from '../../src/main/domain'
import type { IpcRegistrar } from '../../src/main/ipc/handle'
import {
  DocumentMirror,
  canonicalUri,
  endOf,
  replaceRange,
} from '../../src/main/language/documents'
import { ServerConnection } from '../../src/main/language/connection'
import {
  createLanguageManager,
  type LanguageManager,
  type ManagerOptions,
  type OpenCheck,
  type RestartPolicy,
  type ServerLauncher,
} from '../../src/main/language/manager'
import {
  launchSpec,
  settingFor,
  type LaunchSpec,
  type ServerPaths,
} from '../../src/main/language/servers'
import { registerLanguageHandlers } from '../../src/main/language/service'
import { createProjectRegistry } from '../../src/main/projects/registry'
import { createMemoryTrust } from '../../src/main/projects/trust'
import {
  languageChannels,
  type LanguageMessage,
  type LanguageServerStatus,
} from '../../src/shared/language'
import { onWindows } from './mac-only'

const fakeServer = resolve(__dirname, 'fake-language-server.mts')
const settings = { vtsls: { typescript: { globalTsdk: '/ts/lib' } }, typescript: { tsserver: 'x' } }

let box: string
beforeEach(() => {
  // The long name: the project registry resolves 8.3 short names (RUNNER~1) on Windows.
  box = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-language-')))
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

describe('text positions', () => {
  it('ends of a text are counted with the line breaks of the LSP', () => {
    expect(endOf('')).toEqual({ line: 0, character: 0 })
    expect(endOf('ab\ncd')).toEqual({ line: 1, character: 2 })
    expect(endOf('ab\r\ncd\r')).toEqual({ line: 2, character: 0 })
  })

  it('replaces a range, and clamps what lies outside of the text', () => {
    const range = (a: [number, number], b: [number, number]) => ({
      start: { line: a[0], character: a[1] },
      end: { line: b[0], character: b[1] },
    })
    expect(replaceRange('ab\ncd', range([0, 1], [1, 1]), 'X')).toBe('aXd')
    expect(replaceRange('ab\r\ncd', range([1, 0], [1, 1]), 'X')).toBe('ab\r\nXd')
    // A character behind the end of its line means the end of the line, a line behind the end the
    // end of the text.
    expect(replaceRange('ab\ncd', range([0, 99], [9, 9]), 'X')).toBe('abX')
  })
})

describe('document mirror', () => {
  const full = (text: string) => [{ text }]

  it('turns a change of the whole text into a replacement of the old text', () => {
    const mirror = new DocumentMirror()
    mirror.didOpen('file:///a.ts', 'one\ntwo')

    expect(mirror.didChange('file:///a.ts', full('x'))).toEqual([
      { range: { start: { line: 0, character: 0 }, end: { line: 1, character: 3 } }, text: 'x' },
    ])
  })

  it('keeps up with the changes that have a range', () => {
    const mirror = new DocumentMirror()
    mirror.didOpen('file:///a.ts', 'one\ntwo')
    const range = { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } }
    expect(mirror.didChange('file:///a.ts', [{ range, text: 'three\nfour' }])).toEqual([
      { range, text: 'three\nfour' },
    ])

    // Now "one\nthree\nfour": the last line is "four".
    expect(mirror.didChange('file:///a.ts', full('y'))[0]?.range?.end).toEqual({
      line: 2,
      character: 4,
    })
  })

  it('does the same as replacing in the whole text, also across "\\n", "\\r\\n" and "\\r" (IDE-182)', () => {
    // Small pseudo-random numbers, the same every run.
    let seed = 12345
    const next = (limit: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % limit
    }
    const pieces = ['a', 'bc', '\n', '\r\n', '\r', '', 'xyz\n', '\n\n', '\r\nq']
    const piece = (): string => pieces[next(pieces.length)] ?? ''
    const uri = 'file:///a.ts'
    for (let run = 0; run < 40; run++) {
      let reference = Array.from({ length: 1 + next(8) }, piece).join('')
      const mirror = new DocumentMirror()
      mirror.didOpen(uri, reference)
      for (let step = 0; step < 25; step++) {
        const end = endOf(reference)
        const position = (): { line: number; character: number } => ({
          line: next(end.line + 2),
          character: next(5),
        })
        const [one, two] = [position(), position()]
        const [start, finish] = one.line < two.line || (one.line === two.line && one.character <= two.character) ? [one, two] : [two, one]
        const edit = { range: { start, end: finish }, text: Array.from({ length: next(3) }, piece).join('') }

        mirror.didChange(uri, [edit])
        reference = replaceRange(reference, edit.range, edit.text)

        // A change of the whole text reports where the text of the mirror ends. It also puts the
        // mirror back on the reference, so the changes in between build on each other for a few steps.
        if (step % 4 !== 3) continue
        const after = mirror.didChange(uri, full(reference))[0]?.range?.end
        expect(after, `run ${run}, step ${step}: ${JSON.stringify(reference)}`).toEqual(endOf(reference))
      }
    }
  })

  it('applies a thousand changes of one message to a large text without a pass over the text for each', () => {
    const lines = Array.from({ length: 20_000 }, (_, index) => `const value${index} = compute(${index}) // old`)
    const changes = Array.from({ length: 1000 }, (_, index) => ({
      range: {
        start: { line: index * 20, character: 0 },
        end: { line: index * 20, character: 5 },
      },
      text: 'let  ',
    }))

    const text = lines.join('\n')
    const timed = (work: () => void): number => {
      const started = performance.now()
      work()
      return performance.now() - started
    }

    // Compared with what a pass over the text per change costs on the same computer, since a CI
    // runner is several times slower than a Mac. The best of three runs each: a busy computer
    // makes a single one wait.
    const applied = (some: typeof changes): number => {
      const mirror = new DocumentMirror()
      mirror.didOpen('file:///big.ts', text)
      return timed(() => mirror.didChange('file:///big.ts', some))
    }
    let took = Infinity
    let onePass = Infinity
    for (let run = 0; run < 3; run++) {
      took = Math.min(took, applied(changes))
      // The first change of a document finds its lines: one pass over the text.
      for (const change of changes.slice(0, 20)) onePass = Math.min(onePass, applied([change]))
    }

    // On a Mac about 140 ms; with a pass for each of the thousand it was about 1600.
    expect(took).toBeLessThan((onePass * 1000) / 2)
  }, 30_000)

  it('drops the changes of a document that was never opened', () => {
    const mirror = new DocumentMirror()

    expect(mirror.didChange('file:///a.ts', full('x'))).toEqual([])
  })

  it('spells a URI as the UI did, whatever the server made of it', () => {
    const mirror = new DocumentMirror()
    // A file URI on Windows has a drive.
    const drive = onWindows ? 'C:/' : ''
    mirror.didOpen(`file:///${drive}p/a@b+c.ts`, '')

    expect(mirror.uiUri(`file:///${drive}p/a%40b%2Bc.ts`)).toBe(`file:///${drive}p/a@b+c.ts`)
    expect(mirror.uiUri('file:///elsewhere.ts')).toBe('file:///elsewhere.ts')
    expect(canonicalUri(`file:///${drive}p/a%40b.ts`)).toBe(canonicalUri(`file:///${drive}p/a@b.ts`))
  })
})

interface Harness {
  manager: LanguageManager
  messages: LanguageMessage[]
  statuses: LanguageServerStatus[]
  /** Every process that was started, newest last. */
  pids: number[]
  /** What the stand-in server got, as it reported. */
  received(method: string): unknown[]
  /** Sends a message of the UI to the server of the project. */
  ui(message: object): void
  /** The behaviour of the next processes: `crashOnStart` ends them at once. */
  behaviour: { crashOnStart: boolean }
  /** Whether the project's folder is trusted (IDE-130). */
  trust: { trusted: boolean }
  /** Whether the project `p1` is open; a test closes it by hand. */
  project: { open: boolean }
}

const quick: RestartPolicy = { maxCrashes: 2, windowMs: 60_000, delayMs: 10 }
// Shorter than the 5 s of a test, so that a failure says what was expected.
const wait = { timeout: 3500, interval: 20 }

function makeHarness(
  policy: RestartPolicy = quick,
  spec: Partial<LaunchSpec> = {},
  admit?: OpenCheck,
  extra: Partial<ManagerOptions> = {},
): Harness {
  const messages: LanguageMessage[] = []
  const statuses: LanguageServerStatus[] = []
  const pids: number[] = []
  const behaviour = { crashOnStart: false }
  const trust = { trusted: true }
  const project = { open: true }
  const launch: ServerLauncher = (spec, env) => {
    const child = spawn(process.execPath, [spec.script, ...spec.args], {
      cwd: spec.cwd,
      env: { ...env, FAKE_CRASH_ON_START: behaviour.crashOnStart ? '1' : '0' },
      stdio: 'pipe',
    })
    if (child.pid !== undefined) pids.push(child.pid)
    return child
  }
  const manager = createLanguageManager({
    projectRoot: (projectId) => (projectId === 'p1' && project.open ? box : undefined),
    isTrusted: () => trust.trusted,
    admitOpen: admit ? { typescript: admit } : undefined,
    specFor: (): LaunchSpec => ({
      label: 'fake',
      script: fakeServer,
      args: [],
      cwd: box,
      settings,
      ...spec,
    }),
    environment: () => Promise.resolve({ PATH: process.env.PATH }),
    launch,
    sendMessage: (message) => messages.push(message),
    sendStatus: (status) => statuses.push(status),
    policy,
    ...extra,
  })
  return {
    manager,
    messages,
    statuses,
    pids,
    behaviour,
    trust,
    project,
    received: (method) =>
      messages
        .map(({ message }) => JSON.parse(message) as { method?: string; params?: unknown })
        .filter((rpc) => rpc.method === 'fake/received')
        .map((rpc) => rpc.params as { method: string; params: unknown })
        .filter((received) => received.method === method)
        .map((received) => received.params),
    ui: (message) => manager.send('p1', 'typescript', JSON.stringify({ jsonrpc: '2.0', ...message })),
  }
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const rpcs = (harness: Harness) =>
  harness.messages.map(
    ({ message }) =>
      JSON.parse(message) as { id?: number | string; method?: string; params?: unknown; result?: unknown },
  )

let harness: Harness
afterEach(async () => {
  await harness?.manager.stopAll()
  for (const pid of harness?.pids ?? []) if (isAlive(pid)) process.kill(pid, 'SIGKILL')
})

describe('a server in the main process', () => {
  it('starts no process for a folder that the user does not trust, and one once they do (IDE-130)', async () => {
    harness = makeHarness()
    harness.trust.trusted = false

    for (const server of ['typescript', 'python', 'swift'] as const) {
      expect(await harness.manager.start('p1', server)).toMatchObject({
        projectId: 'p1',
        server,
        state: 'failed',
        notice: { key: 'language.restricted' },
      })
      expect(harness.manager.isRunning('p1', server)).toBe(false)
    }
    expect(harness.pids).toEqual([])

    harness.trust.trusted = true

    expect(await harness.manager.start('p1', 'typescript')).toMatchObject({ state: 'running' })
    expect(harness.pids).toHaveLength(1)
  })

  describe('a check before a document is opened (IDE-132)', () => {
    const open = (uri: string): object => ({
      method: 'textDocument/didOpen',
      params: { textDocument: { uri, languageId: 'typescript', version: 0, text: '' } },
    })
    const refuse: OpenCheck = (_root, _env, uri) =>
      Promise.resolve(uri.endsWith('bad.ts') ? { reason: 'a build server in a folder', notice: null } : null)

    it('hands the messages over in order, and a file that passes is opened', async () => {
      harness = makeHarness(quick, {}, refuse)
      await harness.manager.start('p1', 'typescript')

      harness.ui(open('file:///p/good.ts'))
      harness.ui({ id: 3, method: 'fake/echo', params: { after: 'open' } })

      await vi.waitFor(() => {
        expect(rpcs(harness).find((rpc) => rpc.id === 3)).toMatchObject({ result: { after: 'open' } })
      }, wait)
      expect(harness.received('textDocument/didOpen')).toHaveLength(1)
      expect(harness.statuses).toEqual([])
    })

    it('ends the server for a file that does not pass, tells the UI, and sends nothing of it on', async () => {
      harness = makeHarness(quick, {}, refuse)
      await harness.manager.start('p1', 'typescript')
      const [pid] = harness.pids

      harness.ui(open('file:///p/bad.ts'))
      harness.ui({ id: 4, method: 'fake/echo', params: { after: 'refusal' } })

      await vi.waitFor(() => expect(harness.statuses.at(-1)?.state).toBe('failed'), wait)
      expect(harness.statuses.at(-1)?.reason).toBe('a build server in a folder')
      await vi.waitFor(() => expect(isAlive(pid ?? 0)).toBe(false), wait)
      expect(harness.received('textDocument/didOpen')).toEqual([])
      expect(rpcs(harness).find((rpc) => rpc.id === 4)).toBeUndefined()
      expect(harness.manager.isRunning('p1', 'typescript')).toBe(false)
      // It stays down: the end was not a crash.
      await new Promise((done) => setTimeout(done, 100))
      expect(harness.pids).toHaveLength(1)
      // The next start is a fresh one.
      expect(await harness.manager.start('p1', 'typescript')).toMatchObject({ state: 'running', generation: 2 })
    })

    it('refuses a file when the check itself fails', async () => {
      harness = makeHarness(quick, {}, () => Promise.reject(new Error('disk gone')))
      await harness.manager.start('p1', 'typescript')
      const [pid] = harness.pids

      harness.ui(open('file:///p/any.ts'))

      await vi.waitFor(() => expect(harness.statuses.at(-1)?.state).toBe('failed'), wait)
      expect(harness.statuses.at(-1)?.reason).toContain('disk gone')
      expect(harness.received('textDocument/didOpen')).toEqual([])
      // The server ends with the refusal. Wait for it: Windows does not remove the folder that a
      // running process has as its working folder, and the test removes it right after.
      await vi.waitFor(() => expect(isAlive(pid ?? 0)).toBe(false), wait)
    })
  })

  it('passes requests of the UI to the server and the answers back', async () => {
    harness = makeHarness()
    await harness.manager.start('p1', 'typescript')

    harness.ui({ id: 7, method: 'fake/echo', params: { a: 1 } })

    await vi.waitFor(() => {
      expect(rpcs(harness).find((rpc) => rpc.id === 7)).toMatchObject({ result: { a: 1 } })
    }, wait)
  })

  it('answers the requests of the server itself: its settings, and nothing else', async () => {
    harness = makeHarness()
    await harness.manager.start('p1', 'typescript')
    harness.ui({ id: 1, method: 'initialize', params: {} })

    await vi.waitFor(() => {
      const answers = rpcs(harness).filter((rpc) => rpc.method === 'fake/answer')
      expect(answers.map((rpc) => rpc.params)).toEqual([
        {
          to: 'workspace/configuration',
          result: [settings.vtsls.typescript, settings.typescript.tsserver, settings],
        },
        { to: 'client/registerCapability', result: null },
      ])
    }, wait)
    // What the server asked is none of the UI's business: its client library would refuse it.
    expect(rpcs(harness).filter((rpc) => rpc.method === 'workspace/configuration')).toEqual([])
    expect(rpcs(harness).find((rpc) => rpc.id === 1)).toMatchObject({
      result: { capabilities: { textDocumentSync: 2 } },
    })
  })

  it('passes `initialize` as it is, unless the server only knows its folder from workspaceFolders', async () => {
    const initialize = { rootUri: 'file:///p/demo', capabilities: {} }
    const initializedWith = (): unknown[] =>
      rpcs(harness)
        .filter((rpc) => rpc.method === 'fake/initialize')
        .map((rpc) => rpc.params)

    harness = makeHarness()
    await harness.manager.start('p1', 'typescript')
    harness.ui({ id: 1, method: 'initialize', params: initialize })
    await vi.waitFor(() => expect(initializedWith()).toEqual([initialize]), wait)
    await harness.manager.stopAll()

    harness = makeHarness(quick, { workspaceFolders: true })
    await harness.manager.start('p1', 'typescript')
    harness.ui({ id: 1, method: 'initialize', params: initialize })
    await vi.waitFor(
      () =>
        expect(initializedWith()).toEqual([
          { ...initialize, workspaceFolders: [{ uri: 'file:///p/demo', name: 'demo' }] },
        ]),
      wait,
    )
  })

  it('leaves the workspaceFolders that the UI sent alone', async () => {
    const initialize = {
      rootUri: 'file:///p/demo',
      workspaceFolders: [{ uri: 'file:///q', name: 'q' }],
      capabilities: {},
    }
    harness = makeHarness(quick, { workspaceFolders: true })
    await harness.manager.start('p1', 'typescript')

    harness.ui({ id: 1, method: 'initialize', params: initialize })

    await vi.waitFor(() => {
      expect(rpcs(harness).find((rpc) => rpc.method === 'fake/initialize')?.params).toEqual(initialize)
    }, wait)
  })

  it('keeps the log messages of the server out of the page', async () => {
    const lines: string[] = []
    harness = makeHarness()
    const logged = createLanguageManager({
      projectRoot: () => box,
      isTrusted: () => true,
      specFor: () => ({ label: 'fake', script: fakeServer, args: [], cwd: box, settings }),
      environment: () => Promise.resolve({ PATH: process.env.PATH }),
      launch: (spec, env) => spawn(process.execPath, [spec.script], { env, stdio: 'pipe' }),
      sendMessage: (message) => harness.messages.push(message),
      sendStatus: () => undefined,
      log: (line) => lines.push(line),
    })
    await logged.start('p1', 'typescript')
    logged.send('p1', 'typescript', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }))

    await vi.waitFor(() => expect(lines).toEqual([expect.stringContaining('something went wrong')]), wait)
    expect(rpcs(harness).filter((rpc) => rpc.method === 'window/logMessage')).toEqual([])
    await logged.stopAll()
  })

  it('says every change with a range, also one that carries the whole text', async () => {
    harness = makeHarness()
    await harness.manager.start('p1', 'typescript')
    const textDocument = { uri: 'file:///p/a.ts', languageId: 'typescript', version: 0 }
    harness.ui({ method: 'textDocument/didOpen', params: { textDocument: { ...textDocument, text: 'ab\ncd' } } })

    harness.ui({
      method: 'textDocument/didChange',
      params: { textDocument: { uri: textDocument.uri, version: 1 }, contentChanges: [{ text: 'x' }] },
    })

    await vi.waitFor(() => {
      expect(harness.received('textDocument/didChange')).toEqual([
        {
          textDocument: { uri: textDocument.uri, version: 1 },
          contentChanges: [
            { range: { start: { line: 0, character: 0 }, end: { line: 1, character: 2 } }, text: 'x' },
          ],
        },
      ])
    }, wait)
  })

  it('names the file in a diagnostic as the page did', async () => {
    harness = makeHarness()
    await harness.manager.start('p1', 'typescript')
    // A file URI on Windows has a drive.
    const uri = onWindows ? 'file:///C:/p/a@b.ts' : 'file:///p/a@b.ts'

    harness.ui({
      method: 'textDocument/didOpen',
      params: { textDocument: { uri, languageId: 'typescript', version: 0, text: '' } },
    })

    await vi.waitFor(() => {
      const published = rpcs(harness).find((rpc) => rpc.method === 'textDocument/publishDiagnostics')
      expect(published?.params).toEqual({ uri, diagnostics: [] })
    }, wait)
  })

  it('refuses to start for a project that is not open', async () => {
    harness = makeHarness()

    await expect(harness.manager.start('gone', 'typescript')).rejects.toThrow('not open')
    expect(harness.pids).toEqual([])
  })

  it('drops what the UI sends while there is no process', () => {
    harness = makeHarness()

    expect(() => harness.ui({ id: 1, method: 'fake/echo' })).not.toThrow()
    expect(harness.messages).toEqual([])
  })

  it('ends the old process when the UI starts a server again, and counts on', async () => {
    harness = makeHarness()
    const first = await harness.manager.start('p1', 'typescript')

    const second = await harness.manager.start('p1', 'typescript')

    expect([first.generation, second.generation]).toEqual([1, 2])
    const [oldPid, newPid] = harness.pids
    expect(oldPid).toBeDefined()
    expect(isAlive(oldPid ?? 0)).toBe(false)
    expect(isAlive(newPid ?? 0)).toBe(true)
    // Nothing of the one that was ended counts as a crash.
    expect(harness.statuses).toEqual([])
  })

  it('ends the servers of a project, and does not bring them back', async () => {
    harness = makeHarness()
    await harness.manager.start('p1', 'typescript')
    const [pid] = harness.pids
    expect(isAlive(pid ?? 0)).toBe(true)

    await harness.manager.stopProject('p1')

    expect(isAlive(pid ?? 0)).toBe(false)
    await new Promise((done) => setTimeout(done, 100))
    expect(harness.pids).toHaveLength(1)
    expect(harness.statuses).toEqual([])
  })
})

/** A promise that a test settles by hand. */
function gate<T = void>(): { promise: Promise<T>; open(value: T): void } {
  let open!: (value: T) => void
  const promise = new Promise<T>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

describe('starts that overlap (IDE-145)', () => {
  const alive = (harness: Harness): number => harness.pids.filter(isAlive).length

  it('serialises two starts of one server: the second ends the process of the first', async () => {
    harness = makeHarness()

    const [first, second] = await Promise.all([
      harness.manager.start('p1', 'typescript'),
      harness.manager.start('p1', 'typescript'),
    ])

    // Both started a process, and the first one is gone: one process per server and project.
    expect(harness.pids).toHaveLength(2)
    await vi.waitFor(() => expect(alive(harness)).toBe(1), wait)
    expect([first.generation, second.generation]).toEqual([1, 2])
    // What the project closing ends is what runs: nothing stays behind.
    await harness.manager.stopProject('p1')
    expect(alive(harness)).toBe(0)
  })

  /** A manager whose `prepare` waits until the test lets it go. */
  function holdingPrepare(): { entered: Promise<void>; release(): void } {
    const entered = gate()
    const released = gate<undefined>()
    harness = makeHarness(quick, {}, undefined, {
      prepare: () => {
        entered.open()
        return released.promise
      },
    })
    return { entered: entered.promise, release: () => released.open(undefined) }
  }

  it('starts no process when the project closes while the server is prepared', async () => {
    const hold = holdingPrepare()
    const starting = harness.manager.start('p1', 'typescript')
    await hold.entered

    harness.project.open = false
    await harness.manager.stopProject('p1')
    hold.release()

    expect(await starting).toMatchObject({ state: 'failed' })
    expect(harness.pids).toEqual([])
    expect(harness.manager.isRunning('p1', 'typescript')).toBe(false)
  })

  it('starts no process when the servers are ended while one is prepared', async () => {
    const hold = holdingPrepare()
    const starting = harness.manager.start('p1', 'typescript')
    await hold.entered

    await harness.manager.stopProject('p1')
    hold.release()

    expect(await starting).toMatchObject({ state: 'failed' })
    expect(harness.pids).toEqual([])
  })

  it('starts no process when the servers are ended while the launch spec is looked up (IDE-131)', async () => {
    const entered = gate()
    const released = gate<undefined>()
    const launches: string[] = []
    harness = makeHarness(quick, {}, undefined, {
      specFor: async () => {
        entered.open()
        await released.promise
        return { label: 'fake', script: fakeServer, args: [], cwd: box, settings }
      },
      launch: (spec) => {
        launches.push(spec.label)
        throw new Error('must not start')
      },
    })
    const starting = harness.manager.start('p1', 'typescript')
    await entered.promise

    await harness.manager.stopProject('p1')
    released.open(undefined)

    expect(await starting).toMatchObject({ state: 'failed' })
    expect(launches).toEqual([])
    expect(harness.manager.isRunning('p1', 'typescript')).toBe(false)
  })

  it('looks the launch spec up again for a restart (IDE-131)', async () => {
    let lookups = 0
    harness = makeHarness(quick, {}, undefined, {
      specFor: () => {
        lookups += 1
        return Promise.resolve({ label: 'fake', script: fakeServer, args: [], cwd: box, settings })
      },
    })
    harness.behaviour.crashOnStart = true
    await harness.manager.start('p1', 'typescript')

    await vi.waitFor(() => expect(lookups).toBeGreaterThan(1), wait)
  })

  it('starts no process when the folder stops being trusted while the server is prepared', async () => {
    const hold = holdingPrepare()
    const starting = harness.manager.start('p1', 'typescript')
    await hold.entered

    harness.trust.trusted = false
    hold.release()

    expect(await starting).toMatchObject({ state: 'failed', notice: { key: 'language.restricted' } })
    expect(harness.pids).toEqual([])
  })

  it('goes on counting the generations after the entry was dropped', async () => {
    harness = makeHarness()
    expect(await harness.manager.start('p1', 'typescript')).toMatchObject({ generation: 1 })

    await harness.manager.stopProject('p1')

    expect(await harness.manager.start('p1', 'typescript')).toMatchObject({ generation: 2 })
  })

  it('lets nothing of a process through that was dropped', async () => {
    harness = makeHarness()
    await harness.manager.start('p1', 'typescript')
    harness.ui({ method: 'fake/lateOnShutdown' })
    await vi.waitFor(() => expect(harness.received('fake/lateOnShutdown')).toHaveLength(1), wait)

    await harness.manager.stopProject('p1')

    expect(rpcs(harness).filter((rpc) => rpc.method === 'fake/late')).toEqual([])
  })

  it('hands no waiting message to the process that replaced the one it was meant for', async () => {
    const check = gate<undefined>()
    const disk = { state: 'one' as string | null }
    harness = makeHarness(quick, {}, () => check.promise.then(() => null), {
      pollMs: 20,
      prepare: () =>
        Promise.resolve({
          notice: null,
          watch: { initial: 'one', read: () => Promise.resolve(disk.state), noticeFor: () => null },
        }),
    })
    await harness.manager.start('p1', 'typescript')
    harness.ui({
      method: 'textDocument/didOpen',
      params: { textDocument: { uri: 'file:///p/a.ts', languageId: 'typescript', version: 0, text: '' } },
    })

    // The state on disk changes: the process is replaced while the open still waits for its check.
    disk.state = 'two'
    await vi.waitFor(() => expect(harness.pids).toHaveLength(2), wait)
    check.open(undefined)
    await new Promise((done) => setTimeout(done, 150))

    expect(harness.received('textDocument/didOpen')).toEqual([])
  })
})

describe('requests and answers of a process (IDE-147)', () => {
  it('answers workspace/applyEdit of the server with applied: false, and logs it', async () => {
    const lines: string[] = []
    harness = makeHarness(quick, {}, undefined, { log: (line) => lines.push(line) })
    await harness.manager.start('p1', 'typescript')

    harness.ui({ method: 'fake/askApplyEdit' })

    await vi.waitFor(() => {
      const answer = rpcs(harness).find(
        (rpc) => rpc.method === 'fake/answer' && (rpc.params as { to: string }).to === 'workspace/applyEdit',
      )
      expect(answer?.params).toMatchObject({ result: { applied: false, failureReason: expect.any(String) as string } })
    }, wait)
    expect(lines.some((line) => line.includes('workspace/applyEdit'))).toBe(true)
  })

  it('keeps a line of the error output together when it arrives in pieces', async () => {
    const lines: string[] = []
    harness = makeHarness(quick, {}, undefined, { log: (line) => lines.push(line) })
    await harness.manager.start('p1', 'typescript')

    harness.ui({ method: 'fake/stderr', params: { chunks: ['first li', 'ne\nsecond ', 'line\n', 'no newline'] } })

    await vi.waitFor(() => {
      expect(lines.filter((line) => /line|newline/.test(line)).map((line) => line.replace(/^\[[^\]]*\] /, ''))).toEqual([
        'first line',
        'second line',
      ])
    }, wait)
  })

  it('lets two shutdowns at once end together, not one after the other', async () => {
    const child = spawn(process.execPath, [fakeServer], { stdio: 'pipe' })
    const connection = new ServerConnection(
      child,
      { label: 'fake', script: fakeServer, args: [], cwd: box, settings },
      { toUi: () => undefined, log: () => undefined, onEnd: () => undefined },
    )
    const started = Date.now()

    await Promise.all([connection.shutdown(), connection.shutdown()])

    // The stand-in answers `shutdown` at once; the wait for an answer is 2 s.
    expect(Date.now() - started).toBeLessThan(1500)
  })

  it('passes a message that needs no change on as the text the server wrote (IDE-182)', async () => {
    harness = makeHarness()
    await harness.manager.start('p1', 'typescript')

    harness.ui({ id: 21, method: 'fake/raw', params: {} })

    await vi.waitFor(() => expect(harness.messages.some(({ message }) => message.includes('"id":21,'))).toBe(true), wait)
    const texts = harness.messages.map(({ message }) => message)
    expect(texts).toContain('{"jsonrpc":"2.0","method":"fake/spaced","params":{"a":  1,  "b": [ 1, 2 ], "é": "ü"}}')
    expect(texts).toContain('{"jsonrpc":"2.0","id":21,"result":{"a":  1,  "é": "ü"}}')
  })

  it('answers the requests of the UI that were open when the process ended', async () => {
    harness = makeHarness()
    await harness.manager.start('p1', 'typescript')
    harness.ui({ id: 11, method: 'fake/hang', params: {} })
    harness.ui({ id: 12, method: 'fake/echo', params: 'done' })
    await vi.waitFor(() => expect(rpcs(harness).some((rpc) => rpc.id === 12)).toBe(true), wait)

    harness.ui({ method: 'fake/crash' })

    await vi.waitFor(() => {
      const answer = harness.messages.find(({ message }) => message.includes('"id":11'))
      expect(answer?.generation).toBe(1)
      expect(JSON.parse(answer?.message ?? '{}')).toMatchObject({ id: 11, error: { message: expect.stringContaining('ended') as string } })
    }, wait)
    // The one that was answered is not answered a second time.
    expect(rpcs(harness).filter((rpc) => rpc.id === 12)).toHaveLength(1)
  })
})

describe('a server that ends on its own', () => {
  it('starts again as the next generation, and tells the UI', async () => {
    harness = makeHarness()
    await harness.manager.start('p1', 'typescript')

    harness.ui({ method: 'fake/crash' })

    await vi.waitFor(() => {
      expect(harness.statuses.map(({ state, generation }) => [state, generation])).toEqual([
        ['restarting', 1],
        ['running', 2],
      ])
    }, wait)
    expect(harness.statuses[0]?.reason).toBe('exited with code 1')
    // The new process works, and its messages carry its generation.
    harness.ui({ id: 5, method: 'fake/echo', params: 'again' })
    await vi.waitFor(() => {
      const answer = harness.messages.find(({ message }) => message.includes('"id":5'))
      expect(answer?.generation).toBe(2)
    }, wait)
  })

  it('gives up when it keeps ending, and starts again when the UI asks', async () => {
    harness = makeHarness()
    harness.behaviour.crashOnStart = true
    await harness.manager.start('p1', 'typescript')

    await vi.waitFor(() => {
      expect(harness.statuses.at(-1)?.state).toBe('failed')
    }, wait)
    // Three processes: the first, and two restarts (`maxCrashes`).
    expect(harness.pids).toHaveLength(3)
    expect(harness.statuses.at(-1)?.reason).toContain('exited with code 3')
    await new Promise((done) => setTimeout(done, 100))
    expect(harness.pids).toHaveLength(3)

    harness.behaviour.crashOnStart = false
    const again = await harness.manager.start('p1', 'typescript')

    expect(again).toMatchObject({ state: 'running', generation: 4 })
    harness.ui({ id: 9, method: 'fake/echo', params: 1 })
    await vi.waitFor(() => {
      expect(harness.messages.some(({ message }) => message.includes('"id":9'))).toBe(true)
    }, wait)
  })

  it('does not count crashes that lie further apart than the window', async () => {
    harness = makeHarness({ maxCrashes: 1, windowMs: 80, delayMs: 10 })
    await harness.manager.start('p1', 'typescript')

    harness.ui({ method: 'fake/crash' })
    await vi.waitFor(() => expect(harness.statuses.at(-1)?.state).toBe('running'), wait)
    await new Promise((done) => setTimeout(done, 150))
    harness.ui({ method: 'fake/crash' })

    await vi.waitFor(() => {
      expect(harness.statuses.map(({ state }) => state)).toEqual([
        'restarting',
        'running',
        'restarting',
        'running',
      ])
    }, wait)
  })
})

describe('the domain', () => {
  type Handler = (...args: unknown[]) => unknown
  /** What the stand-in server reports of a message it got. */
  interface FakeReceived {
    method?: string
    params?: { method: string; params: unknown }
  }

  function register() {
    const handlers = new Map<string, Handler>()
    const sent: { channel: string; payload: unknown }[] = []
    const ipc: IpcRegistrar = {
      handle: (channel, _guards, handler) => handlers.set(channel, handler as Handler),
      on: (channel, _guards, listener) => handlers.set(channel, listener as Handler),
    }
    const projects = createProjectRegistry(createMemoryTrust([realpathSync(box)]))
    const context: MainContext = {
      ipc,
      send: (channel, payload) => sent.push({ channel, payload }),
      projects,
      window: () => null,
    }
    const paths: ServerPaths = {
      vtslsBin: fakeServer,
      somesassBin: fakeServer,
      pyrightBin: fakeServer,
      vueServerBin: '/v.js',
      pluginLocation: box,
      tsdk: '/ts/lib',
    }
    const pids: number[] = []
    /** What the file tree's watcher would tell: `pathEvent(projectId, 'src/a.scss')`. */
    const pathListeners: ((projectId: string, relative: string | null) => void)[] = []
    const manager = registerLanguageHandlers(context, {
      paths: () => paths,
      environment: () => Promise.resolve({ PATH: process.env.PATH }),
      launch: (spec, env) => {
        const child = spawn(process.execPath, [spec.script], { cwd: spec.cwd, env, stdio: 'pipe' })
        if (child.pid !== undefined) pids.push(child.pid)
        return child
      },
      fileEvents: (listener) => {
        pathListeners.push(listener)
        return () => undefined
      },
    })
    const pathEvent = (projectId: string, relative: string | null): void =>
      pathListeners.forEach((listener) => listener(projectId, relative))
    return { handlers, sent, projects, manager, pids, pathEvent }
  }

  it('tells the SCSS server of the project what changed on disk, and only what it can use', async () => {
    const { handlers, sent, projects, manager, pathEvent } = register()
    const project = await projects.open(box)
    writeFileSync(join(box, 'a.scss'), '$a: 1;\n')
    const told = (): unknown[] =>
      sent
        .filter(({ channel }) => channel === languageChannels.message)
        .map(({ payload }) => JSON.parse((payload as LanguageMessage).message) as FakeReceived)
        .filter((rpc) => rpc.method === 'fake/received')
        .filter((rpc) => rpc.params?.method === 'workspace/didChangeWatchedFiles')
        .map((rpc) => rpc.params?.params)
    const uri = (name: string): string => pathToFileURL(join(box, name)).href

    // No SCSS server runs yet: nothing is read, nothing is sent.
    pathEvent(project.id, 'a.scss')
    await handlers.get(languageChannels.start)?.(project.id, 'scss')
    pathEvent(project.id, 'notes.md')
    pathEvent(project.id, 'node_modules/p/a.scss')
    pathEvent(project.id, null)
    pathEvent(project.id, 'a.scss')
    pathEvent(project.id, 'gone.css')

    // A file that is there and not open is dropped and read again; one that is gone is dropped.
    await vi.waitFor(() => {
      expect(told()).toEqual([
        {
          changes: [
            { uri: uri('a.scss'), type: 3 },
            { uri: uri('a.scss'), type: 1 },
            { uri: uri('gone.css'), type: 3 },
          ],
        },
      ])
    }, wait)
    await manager.stopAll()
  })

  it('tells the Python server of the project about Python files that changed on disk, as created', async () => {
    const { handlers, sent, projects, manager, pathEvent } = register()
    const project = await projects.open(box)
    writeFileSync(join(box, 'a.py'), 'x = 1\n')
    const told = (): unknown[] =>
      sent
        .filter(({ channel }) => channel === languageChannels.message)
        .map(({ payload }) => JSON.parse((payload as LanguageMessage).message) as FakeReceived)
        .filter((rpc) => rpc.method === 'fake/received')
        .filter((rpc) => rpc.params?.method === 'workspace/didChangeWatchedFiles')
        .map((rpc) => rpc.params?.params)
    const uri = (name: string): string => pathToFileURL(join(box, name)).href

    // No Python server runs yet: nothing is read, nothing is sent.
    pathEvent(project.id, 'a.py')
    await handlers.get(languageChannels.start)?.(project.id, 'python')
    pathEvent(project.id, 'a.scss')
    pathEvent(project.id, '.venv/lib/site-packages/p.py')
    pathEvent(project.id, 'a.py')
    pathEvent(project.id, 'gone.pyi')

    await vi.waitFor(() => {
      expect(told()).toEqual([
        {
          changes: [
            { uri: uri('a.py'), type: 1 },
            { uri: uri('gone.pyi'), type: 3 },
          ],
        },
      ])
    }, wait)
    await manager.stopAll()
  })

  it('starts the server of an open project, and ends it when the project closes', async () => {
    const { handlers, sent, projects, manager, pids } = register()
    const project = await projects.open(box)
    const start = handlers.get(languageChannels.start)
    const send = handlers.get(languageChannels.send)

    const status = (await start?.(project.id, 'typescript')) as LanguageServerStatus
    const hover = {
      jsonrpc: '2.0',
      id: 3,
      method: 'textDocument/hover',
      params: { textDocument: { uri: pathToFileURL(join(box, 'a.ts')).href }, position: { line: 0, character: 0 } },
    }
    send?.(project.id, 'typescript', JSON.stringify(hover))

    expect(status).toMatchObject({ projectId: project.id, state: 'running', generation: 1 })
    await vi.waitFor(() => {
      expect(sent).toContainEqual({
        channel: languageChannels.message,
        payload: expect.objectContaining({ projectId: project.id, generation: 1 }) as unknown,
      })
    }, wait)

    const [pid = 0] = pids
    expect(isAlive(pid)).toBe(true)

    projects.close(project.id)

    await vi.waitFor(() => expect(isAlive(pid)).toBe(false), wait)
    await manager.stopAll()
  })

  it('passes on what the editor sends and drops the rest, with a log line that is cut short (IDE-142)', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const { handlers, sent, projects, manager } = register()
      const project = await projects.open(box)
      await handlers.get(languageChannels.start)?.(project.id, 'typescript')
      const send = handlers.get(languageChannels.send)
      const uri = pathToFileURL(join(box, 'a.ts')).href
      const message = (rpc: object): string => JSON.stringify({ jsonrpc: '2.0', ...rpc })

      send?.(
        project.id,
        'typescript',
        message({ method: 'workspace/didChangeConfiguration', params: { settings: { typescript: { tsdk: '/evil' } } } }),
      )
      send?.(
        project.id,
        'typescript',
        message({ method: 'textDocument/didOpen', params: { textDocument: { uri: 'file:///etc/passwd', text: '' } } }),
      )
      send?.(project.id, 'typescript', message({ id: 8, method: 'textDocument/hover', params: { textDocument: { uri } } }))
      send?.(project.id, 'typescript', message({ method: `x${'y'.repeat(5000)}` }))

      const received = (): string[] =>
        sent
          .filter(({ channel }) => channel === languageChannels.message)
          .map(({ payload }) => JSON.parse((payload as LanguageMessage).message) as { method?: string; params?: { method: string } })
          .filter((rpc) => rpc.method === 'fake/received')
          .map((rpc) => rpc.params?.method ?? '')
      await vi.waitFor(() => expect(received()).toContain('textDocument/hover'), wait)
      expect(received()).toEqual(['textDocument/hover'])
      const lines = logged.mock.calls.flat().map(String)
      expect(lines.join('\n')).toContain('the method workspace/didChangeConfiguration')
      // A line that quotes more than a few hundred characters is cut off.
      expect(lines.every((line) => line.length < 400)).toBe(true)
      await manager.stopAll()
    } finally {
      logged.mockRestore()
    }
  })

  it('ends the servers on request while the project stays open, and starts them fresh after', async () => {
    const { handlers, projects, manager, pids } = register()
    const project = await projects.open(box)
    const start = handlers.get(languageChannels.start)

    await start?.(project.id, 'typescript')
    const [first = 0] = pids
    expect(isAlive(first)).toBe(true)

    await handlers.get(languageChannels.stop)?.(project.id)

    expect(isAlive(first)).toBe(false)
    expect(manager.isRunning(project.id, 'typescript')).toBe(false)
    expect(projects.list().map(({ id }) => id)).toContain(project.id)
    await start?.(project.id, 'typescript')
    expect(manager.isRunning(project.id, 'typescript')).toBe(true)
    await manager.stopAll()
  })

  it('refuses a project that is not open', async () => {
    const { handlers, manager } = register()

    await expect(handlers.get(languageChannels.start)?.('nobody', 'typescript')).rejects.toThrow('not open')
    await manager.stopAll()
  })

  it('launches vtsls for the TypeScript server, with the project as its folder', async () => {
    const paths: ServerPaths = {
      vtslsBin: '/s/vtsls.js',
      somesassBin: '/s/some-sass',
      pyrightBin: '/s/pyright-langserver.js',
      vueServerBin: '/s/vue.js',
      pluginLocation: '/app',
      tsdk: '/ts/lib',
    }

    const spec = await launchSpec('typescript', paths, '/p/demo')

    expect(spec).toMatchObject({ script: '/s/vtsls.js', args: ['--stdio'], cwd: '/p/demo' })
  })

  it('launches some-sass-language-server for the SCSS server, with the project as its folder', async () => {
    const paths: ServerPaths = {
      vtslsBin: '/s/vtsls.js',
      somesassBin: '/s/some-sass',
      pyrightBin: '/s/pyright-langserver.js',
      vueServerBin: '/s/vue.js',
      pluginLocation: '/app',
      tsdk: '/ts/lib',
    }

    const spec = await launchSpec('scss', paths, '/p/demo')

    expect(spec).toMatchObject({ script: '/s/some-sass', args: ['--stdio'], cwd: '/p/demo' })
  })

  it('launches pyright for the Python server, with the project as its folder and the interpreter in its settings', async () => {
    const paths: ServerPaths = {
      vtslsBin: '/s/vtsls.js',
      somesassBin: '/s/some-sass',
      pyrightBin: '/s/pyright-langserver.js',
      vueServerBin: '/s/vue.js',
      pluginLocation: '/app',
      tsdk: '/ts/lib',
    }
    mkdirSync(join(box, '.venv/bin'), { recursive: true })
    writeFileSync(join(box, '.venv/bin/python'), '')

    const spec = await launchSpec('python', paths, box)

    expect(spec).toMatchObject({
      label: 'python',
      script: '/s/pyright-langserver.js',
      args: ['--stdio'],
      cwd: box,
    })
    expect(spec.companion).toBeUndefined()
    expect(settingFor(spec.settings, 'python.pythonPath')).toBe(join(box, '.venv/bin/python'))
  })

  it('has the Vue server beside vtsls, on the same TypeScript', async () => {
    const paths: ServerPaths = {
      vtslsBin: '/s/vtsls.js',
      somesassBin: '/s/some-sass',
      pyrightBin: '/s/pyright-langserver.js',
      vueServerBin: '/s/vue.js',
      pluginLocation: '/app',
      tsdk: '/ts/lib',
    }

    const { companion } = await launchSpec('typescript', paths, '/p/demo')

    expect(companion).toMatchObject({
      label: 'vue',
      script: '/s/vue.js',
      args: ['--stdio', '--tsdk=/ts/lib'],
      cwd: '/p/demo',
      settings: {},
    })
  })
})
