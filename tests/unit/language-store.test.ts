// The UI side of the language servers: when a server is started, and how its client is kept.
import { createPinia, setActivePinia } from 'pinia'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { fileUri } from '../../src/renderer/src/editor/language'
import { backgroundStopMs, useLanguageStore } from '../../src/renderer/src/stores/language'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import {
  languageIdOf,
  languageServerNames,
  serverFor,
  type LanguageApi,
  type LanguageMessage,
  type LanguageServerStatus,
} from '../../src/shared/language'
import type { Project } from '../../src/shared/projects'
import { onWindows } from './mac-only'

const app: Project = { id: 'id-app', root: '/p/my app @1', name: 'my app @1' }

let bridge: {
  start: Mock<LanguageApi['start']>
  send: Mock<LanguageApi['send']>
  stop: Mock<LanguageApi['stop']>
}
let deliver: (message: LanguageMessage) => void
let report: (status: LanguageServerStatus) => void

const status = (
  state: LanguageServerStatus['state'],
  generation: number,
): LanguageServerStatus => ({
  projectId: app.id,
  server: 'typescript',
  state,
  generation,
  reason: state === 'running' ? null : 'exited with code 1',
  notice: null,
})

beforeEach(() => {
  setActivePinia(createPinia())
  bridge = {
    start: vi.fn<LanguageApi['start']>(async () => status('running', 1)),
    send: vi.fn<LanguageApi['send']>(),
    stop: vi.fn<LanguageApi['stop']>(async () => {}),
  }
  vi.stubGlobal('window', {
    endurance: {
      language: {
        ...bridge,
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
  useProjectsStore().show([app])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** The JSON-RPC messages that the client sent so far. */
const sent = (): { id?: number; method?: string; params?: Record<string, unknown> }[] =>
  bridge.send.mock.calls.map(
    ([, , message]) => JSON.parse(message) as { id?: number; method?: string },
  )

describe('file names', () => {
  it('are told to the server as URIs that stand for the same path', () => {
    // Node reads a file URI on Windows only with a drive, and gives back a path with backslashes.
    const paths = ['/p/a.ts', '/p/my app @1/ü+[x]/a b#c?d%e.ts', "/p/it's (1).ts"]
    for (const path of onWindows ? paths.map((each) => `C:${each.replaceAll('/', '\\')}`) : paths) {
      expect(fileURLToPath(fileUri(path)), path).toBe(path)
    }
    expect(fileUri('/p/my app @1/a.ts')).toBe('file:///p/my%20app%20%401/a.ts')
  })

  it('belong to the TypeScript server by their ending, with the language id of the LSP', () => {
    expect(serverFor('/p/a.ts')).toBe('typescript')
    expect(serverFor('/p/A.VUE')).toBe('typescript')
    expect(languageIdOf('/p/a.mjs')).toBe('javascript')
    expect(languageIdOf('/p/a.tsx')).toBe('typescriptreact')
    expect(serverFor('/p/notes.md')).toBeNull()
    expect(serverFor('/p/Makefile')).toBeNull()
  })

  it('belong to the Python server when they are Python files', () => {
    expect(serverFor('/p/main.py')).toBe('python')
    expect(serverFor('/p/stubs.PYI')).toBe('python')
    expect(languageIdOf('/p/main.py')).toBe('python')
    expect(languageIdOf('/p/stubs.pyi')).toBe('python')
    expect(languageServerNames.python).toBe('Python-Server')
  })

  it('belong to the SCSS server when they are stylesheets', () => {
    expect(serverFor('/p/a.scss')).toBe('scss')
    expect(serverFor('/p/a.SASS')).toBe('scss')
    expect(serverFor('/p/a.css')).toBe('scss')
    expect(languageIdOf('/p/a.scss')).toBe('scss')
    expect(languageIdOf('/p/a.sass')).toBe('sass')
    expect(languageIdOf('/p/a.css')).toBe('css')
    // `<style lang="scss">` in a `.vue` file is IDE-40's: the file stays with the TypeScript server.
    expect(serverFor('/p/a.vue')).toBe('typescript')
  })
})

describe('the server of a project', () => {
  it('does not start for a file that no server takes', async () => {
    const language = useLanguageStore()

    expect(await language.supportFor(app.id, '/p/my app @1/notes.md')).toBeNull()

    expect(bridge.start).not.toHaveBeenCalled()
    expect(language.viewOf(app.id, 'typescript')?.state).toBe('idle')
  })

  it('starts once for the first file it takes, however many ask', async () => {
    const language = useLanguageStore()

    const both = await Promise.all([
      language.supportFor(app.id, '/p/my app @1/a.ts'),
      language.supportFor(app.id, '/p/my app @1/b.vue'),
    ])
    const later = await language.supportFor(app.id, '/p/my app @1/c.js')

    expect([...both, later].every((support) => support !== null)).toBe(true)
    expect(bridge.start).toHaveBeenCalledExactlyOnceWith(app.id, 'typescript')
    expect(language.viewOf(app.id, 'typescript')).toMatchObject({ state: 'running', epoch: 1 })
  })

  it('is not running until a server has started, and not any more after it failed (IDE-198)', async () => {
    const language = useLanguageStore()
    expect(language.isRunning(app.id)).toBe(false)

    await language.supportFor(app.id, '/p/my app @1/a.ts')
    expect(language.isRunning(app.id)).toBe(true)

    report(status('failed', 1))
    expect(language.isRunning(app.id)).toBe(false)
    expect(language.isRunning('id-other')).toBe(false)
  })

  it('starts the SCSS server with the first stylesheet, apart from the TypeScript server', async () => {
    const language = useLanguageStore()
    await language.supportFor(app.id, '/p/my app @1/a.ts')
    expect(language.viewOf(app.id, 'scss')?.state).toBe('idle')
    bridge.start.mockResolvedValue({ ...status('running', 1), server: 'scss' })

    const both = await Promise.all([
      language.supportFor(app.id, '/p/my app @1/a.scss'),
      language.supportFor(app.id, '/p/my app @1/b.css'),
    ])

    expect(both.every((support) => support !== null)).toBe(true)
    expect(bridge.start.mock.calls).toEqual([
      [app.id, 'typescript'],
      [app.id, 'scss'],
    ])
    expect(language.viewOf(app.id, 'scss')).toMatchObject({ state: 'running', epoch: 1 })
    expect(bridge.send).toHaveBeenCalledWith(app.id, 'scss', expect.stringContaining('"initialize"'))
  })

  it('starts the Python server with the first Python file, for .py and .pyi', async () => {
    const language = useLanguageStore()
    expect(language.viewOf(app.id, 'python')?.state).toBe('idle')
    bridge.start.mockResolvedValue({ ...status('running', 1), server: 'python' })

    const both = await Promise.all([
      language.supportFor(app.id, '/p/my app @1/main.py'),
      language.supportFor(app.id, '/p/my app @1/stubs.pyi'),
    ])

    expect(both.every((support) => support !== null)).toBe(true)
    expect(bridge.start).toHaveBeenCalledExactlyOnceWith(app.id, 'python')
    expect(language.viewOf(app.id, 'python')).toMatchObject({ state: 'running', epoch: 1 })
    expect(bridge.send).toHaveBeenCalledWith(app.id, 'python', expect.stringContaining('"initialize"'))
  })

  it('starts no server for a folder that is not trusted, and starts one when it is, without a reload (IDE-130)', async () => {
    const language = useLanguageStore()
    const projects = useProjectsStore()
    projects.show([{ ...app, trusted: false }])

    expect(await language.supportFor(app.id, '/p/my app @1/a.ts')).toBeNull()
    expect(await language.supportFor(app.id, '/p/my app @1/main.py', true)).toBeNull()

    expect(bridge.start).not.toHaveBeenCalled()
    expect(language.viewOf(app.id, 'typescript')?.state).toBe('idle')
    const epoch = language.viewOf(app.id, 'typescript')?.epoch ?? 0

    // The editor connects the file again when the epoch changes.
    projects.show([{ ...app, trusted: true }])

    expect(language.viewOf(app.id, 'typescript')?.epoch).toBe(epoch + 1)
    expect(await language.supportFor(app.id, '/p/my app @1/a.ts')).not.toBeNull()
    expect(bridge.start).toHaveBeenCalledExactlyOnceWith(app.id, 'typescript')
  })

  it('does not start for a project that is not open', async () => {
    const language = useLanguageStore()

    expect(await language.supportFor('id-gone', '/p/a.ts')).toBeNull()

    expect(bridge.start).not.toHaveBeenCalled()
  })

  it('talks to its process through the bridge, with the project as the root', async () => {
    const language = useLanguageStore()
    await language.supportFor(app.id, '/p/my app @1/a.ts')

    const [initialize] = sent()
    expect(initialize).toMatchObject({ method: 'initialize' })
    expect(bridge.send).toHaveBeenCalledWith(app.id, 'typescript', expect.any(String))
    expect(initialize?.params).toMatchObject({
      rootUri: 'file:///p/my%20app%20%401',
      capabilities: { workspace: { configuration: true } },
    })
  })

  it('starts over with a new client when the process was replaced, and drops the old one', async () => {
    const language = useLanguageStore()
    await language.supportFor(app.id, '/p/my app @1/a.ts')
    expect(sent().filter(({ method }) => method === 'initialize')).toHaveLength(1)

    report(status('restarting', 1))
    expect(language.viewOf(app.id, 'typescript')?.state).toBe('restarting')
    report(status('running', 2))

    expect(language.viewOf(app.id, 'typescript')).toMatchObject({ state: 'running', epoch: 2 })
    expect(sent().filter(({ method }) => method === 'initialize')).toHaveLength(2)
    // What the old process says after that is not for the new client.
    const calls = bridge.send.mock.calls.length
    deliver({ projectId: app.id, server: 'typescript', generation: 1, message: '{"jsonrpc":"2.0","id":1,"result":{"capabilities":{}}}' })
    await settled()
    expect(bridge.send).toHaveBeenCalledTimes(calls)
    deliver({ projectId: app.id, server: 'typescript', generation: 2, message: '{"jsonrpc":"2.0","id":1,"result":{"capabilities":{}}}' })
    await settled()
    // The new client answers the process of its generation: it is `initialized` now.
    expect(sent().at(-1)).toMatchObject({ method: 'initialized' })
  })

  it('is given up on after a failure, and tried again for a file that the user brings to the front', async () => {
    const language = useLanguageStore()
    await language.supportFor(app.id, '/p/my app @1/a.ts')

    report(status('failed', 3))

    expect(language.viewOf(app.id, 'typescript')?.state).toBe('failed')
    expect(await language.supportFor(app.id, '/p/my app @1/a.ts')).toBeNull()
    expect(bridge.start).toHaveBeenCalledTimes(1)
    bridge.start.mockResolvedValue(status('running', 4))
    expect(await language.supportFor(app.id, '/p/my app @1/b.ts', true)).not.toBeNull()
    expect(bridge.start).toHaveBeenCalledTimes(2)
    expect(language.viewOf(app.id, 'typescript')?.state).toBe('running')
  })

  it('keeps the sentence that the main process has for the user, while running, after a restart and after a failure', async () => {
    const language = useLanguageStore()
    bridge.start.mockResolvedValue({ ...status('running', 1), notice: 'Kein Build gefunden' })

    await language.supportFor(app.id, '/p/my app @1/a.ts')
    expect(language.viewOf(app.id, 'typescript')?.notice).toBe('Kein Build gefunden')

    report({ ...status('restarting', 1), notice: null })
    report({ ...status('running', 2), notice: null })
    expect(language.viewOf(app.id, 'typescript')?.state).toBe('running')
    expect(language.viewOf(app.id, 'typescript')?.notice).toBeNull()

    report({ ...status('failed', 2), notice: 'xcode-build-server fehlt' })
    expect(language.viewOf(app.id, 'typescript')?.notice).toBe('xcode-build-server fehlt')
  })

  it('keeps the sentence of a start that failed', async () => {
    const language = useLanguageStore()
    bridge.start.mockResolvedValue({ ...status('failed', 0), notice: 'xcode-build-server fehlt' })

    await language.supportFor(app.id, '/p/my app @1/a.ts')

    expect(language.viewOf(app.id, 'typescript')).toMatchObject({
      state: 'failed',
      notice: 'xcode-build-server fehlt',
    })
  })

  it('is failed when it cannot be started at all', async () => {
    const language = useLanguageStore()
    bridge.start.mockRejectedValue(new Error('nothing to run'))

    expect(await language.supportFor(app.id, '/p/my app @1/a.ts')).toBeNull()

    expect(language.viewOf(app.id, 'typescript')?.state).toBe('failed')
  })

  it('is failed, without an error and without a client, when the start answers that it failed', async () => {
    const language = useLanguageStore()
    bridge.start.mockResolvedValue({ ...status('failed', 0), reason: 'no Package.swift in /p' })

    expect(await language.supportFor(app.id, '/p/my app @1/a.ts')).toBeNull()

    expect(language.viewOf(app.id, 'typescript')?.state).toBe('failed')
    expect(console.error).not.toHaveBeenCalled()
    expect(sent()).toEqual([])
  })

  it('has no state any more once the project is closed', async () => {
    const language = useLanguageStore()
    await language.supportFor(app.id, '/p/my app @1/a.ts')
    expect(language.viewOf(app.id, 'typescript')).toBeDefined()

    await useProjectsStore().close(app.id)

    expect(language.viewOf(app.id, 'typescript')).toBeUndefined()
    // A late message of its process finds nobody.
    const calls = bridge.send.mock.calls.length
    deliver({ projectId: app.id, server: 'typescript', generation: 1, message: '{"jsonrpc":"2.0","id":1,"result":{"capabilities":{}}}' })
    await settled()
    expect(bridge.send).toHaveBeenCalledTimes(calls)
  })
})

describe('a project in the background', () => {
  const other: Project = { id: 'id-other', root: '/p/other', name: 'other' }
  const file = '/p/my app @1/a.ts'

  beforeEach(() => {
    vi.useFakeTimers()
    bridge.start.mockImplementation(async (projectId) => ({ ...status('running', 1), projectId }))
    // A server that answers `initialize`: a client that waits in vain fails after 30 s.
    bridge.send.mockImplementation((projectId, server, message) => {
      const request = JSON.parse(message) as { id?: number; method?: string }
      if (request.method !== 'initialize') return
      deliver({
        projectId,
        server,
        generation: 1,
        message: JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { capabilities: {} } }),
      })
    })
    useProjectsStore().show([app, other])
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('has its servers ended after the delay, and its project stays open', async () => {
    const language = useLanguageStore()
    const projects = useProjectsStore()
    await language.supportFor(app.id, file)

    projects.activate(other.id)
    await vi.advanceTimersByTimeAsync(backgroundStopMs - 1)
    expect(bridge.stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(bridge.stop).toHaveBeenCalledExactlyOnceWith(app.id)
    expect(language.viewOf(app.id, 'typescript')?.state).toBe('idle')
    expect(projects.find(app.id)).toBeDefined()
  })

  it('keeps its servers when the user is back before the delay', async () => {
    const language = useLanguageStore()
    const projects = useProjectsStore()
    await language.supportFor(app.id, file)

    projects.activate(other.id)
    await vi.advanceTimersByTimeAsync(backgroundStopMs - 1000)
    projects.activate(app.id)
    await vi.advanceTimersByTimeAsync(backgroundStopMs * 2)

    expect(bridge.stop).not.toHaveBeenCalled()
    expect(language.viewOf(app.id, 'typescript')?.state).toBe('running')
  })

  it('does not start the server again for a file that is only shown in the background', async () => {
    const language = useLanguageStore()
    await language.supportFor(app.id, file)
    useProjectsStore().activate(other.id)
    await vi.advanceTimersByTimeAsync(backgroundStopMs)

    expect(await language.supportFor(app.id, file)).toBeNull()

    expect(bridge.start).toHaveBeenCalledTimes(1)
  })

  it('starts again when the user comes back, and tells the editor by a new epoch', async () => {
    const language = useLanguageStore()
    const projects = useProjectsStore()
    await language.supportFor(app.id, file)
    const epoch = language.viewOf(app.id, 'typescript')?.epoch ?? 0
    projects.activate(other.id)
    await vi.advanceTimersByTimeAsync(backgroundStopMs)

    projects.activate(app.id)
    expect(language.viewOf(app.id, 'typescript')?.epoch).toBeGreaterThan(epoch)
    expect(await language.supportFor(app.id, file)).not.toBeNull()

    expect(bridge.start).toHaveBeenCalledTimes(2)
    expect(language.viewOf(app.id, 'typescript')?.state).toBe('running')
  })

  it('does not end servers that never started', async () => {
    useProjectsStore().activate(other.id)
    await vi.advanceTimersByTimeAsync(backgroundStopMs * 2)

    expect(bridge.stop).not.toHaveBeenCalled()
  })
})
