// The Swift server (IDE-45): finding the package and the program, launching a native server, and
// what the manager does when that fails. The real sourcekit-lsp is in `language-sourcekit.test.ts`.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createLanguageManager,
  type LanguageManager,
  type ManagerOptions,
} from '../../src/main/language/manager'
import { LanguageSetupError, type Prepared } from '../../src/main/language/prepare'
import { launchSpec, type LaunchSpec, type ServerPaths } from '../../src/main/language/servers'
import type { WatchedFileChange } from '../../src/main/language/scss'
import {
  createSwiftFilesForwarder,
  findSourcekitLsp,
  findSwiftProject,
  isSwiftPath,
  swiftLaunchSpec,
  type RunTool,
} from '../../src/main/language/swift'
import {
  languageIdOf,
  languageServerIds,
  languageServerNames,
  serverFor,
  type LanguageMessage,
  type LanguageServerStatus,
} from '../../src/shared/language'
import { onWindows } from './mac-only'

type LocateProgram = NonNullable<ManagerOptions['locate']>

let box: string
beforeEach(() => {
  box = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-swift-')))
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

function touch(...parts: string[]): void {
  const path = join(box, ...parts)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, '// swift-tools-version: 5.9\n')
}

describe('which files the Swift server takes', () => {
  it('is the server of .swift files, with its own language id and name', () => {
    expect(serverFor('/p/Sources/App/main.swift')).toBe('swift')
    expect(serverFor('/p/Package.swift')).toBe('swift')
    expect(languageIdOf('/p/Sources/App/main.swift')).toBe('swift')
    expect(languageServerIds).toContain('swift')
    expect(languageServerNames.swift).toBe('Swift-Server')
  })

  it('leaves the other servers alone', () => {
    expect(serverFor('/p/a.ts')).toBe('typescript')
    expect(serverFor('/p/a.scss')).toBe('scss')
    expect(serverFor('/p/a.m')).toBeNull()
  })
})

describe('the folder of the package', () => {
  // Without Xcode (any platform but a Mac) only packages count, which is what these look at.
  const packageFolder = async (): Promise<string | null> => {
    const found = await findSwiftProject(box, 'linux')
    return found?.folder ?? null
  }

  it('is the project folder when it holds Package.swift', async () => {
    touch('Package.swift')
    touch('Sub', 'Package.swift')

    expect(await packageFolder()).toBe(box)
  })

  it('is the nearest package below the project folder when the project has none', async () => {
    touch('app', 'ios', 'Deep', 'Package.swift')
    touch('app', 'Core', 'Package.swift')

    expect(await packageFolder()).toBe(join(box, 'app', 'Core'))
  })

  it('takes the first of several packages on one level by name', async () => {
    touch('Packages', 'Zeta', 'Package.swift')
    touch('Packages', 'Alpha', 'Package.swift')

    expect(await packageFolder()).toBe(join(box, 'Packages', 'Alpha'))
  })

  it('does not look into hidden folders, installed or built ones, nor deeper than three levels', async () => {
    touch('.build', 'checkouts', 'dep', 'Package.swift')
    touch('node_modules', 'pkg', 'Package.swift')
    touch('Pods', 'Lib', 'Package.swift')
    touch('a', 'b', 'c', 'd', 'Package.swift')

    expect(await packageFolder()).toBeNull()
  })

  it('is none for a project without Package.swift, and for one that is not there', async () => {
    touch('App.xcodeproj', 'project.pbxproj')

    expect(await packageFolder()).toBeNull()
    expect(await findSwiftProject(join(box, 'gone'), 'linux')).toBeNull()
  })
})

describe('the program', () => {
  const env = { PATH: '/usr/bin', HOME: '/h' }

  it('is what xcrun finds, asked with the environment of the user', async () => {
    const run = vi.fn<RunTool>((file) =>
      Promise.resolve(file.endsWith('xcode-select') ? '/Xcode/Developer\n' : '/Xcode/usr/bin/sourcekit-lsp\n'),
    )

    await expect(findSourcekitLsp(env, run)).resolves.toBe('/Xcode/usr/bin/sourcekit-lsp')

    expect(run).toHaveBeenLastCalledWith('/usr/bin/xcrun', ['--find', 'sourcekit-lsp'], env)
  })

  it('fails with a message that names Xcode when xcrun cannot find it', async () => {
    const run = (file: string): Promise<string> =>
      file.endsWith('xcode-select')
        ? Promise.resolve('/Xcode/Developer\n')
        : Promise.reject(new Error('xcrun: error: unable to find utility "sourcekit-lsp"'))

    await expect(findSourcekitLsp(env, run)).rejects.toThrow(/sourcekit-lsp.*Xcode|Xcode.*sourcekit-lsp/s)
  })

  it('does not call xcrun when there is no developer folder, which would open an install dialog', async () => {
    const run = vi.fn<RunTool>(() => Promise.reject(new Error('xcode-select: error: no developer tools')))

    await expect(findSourcekitLsp(env, run)).rejects.toThrow(/Xcode/)

    expect(run).toHaveBeenCalledTimes(1)
  })

  it('asks xcrun directly when DEVELOPER_DIR is set', async () => {
    const run = vi.fn<RunTool>(() => Promise.resolve('/X/sourcekit-lsp\n'))

    await findSourcekitLsp({ ...env, DEVELOPER_DIR: '/Beta/Developer' }, run)

    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith('/usr/bin/xcrun', ['--find', 'sourcekit-lsp'], expect.anything())
  })
})

describe('which changes matter to the Swift server', () => {
  it('are Swift files and Package.resolved, but not what is built, installed or hidden', () => {
    for (const path of ['Sources/App/a.swift', 'Package.swift', 'ios/Package.resolved', 'a.SWIFT']) {
      expect(isSwiftPath(path), path).toBe(true)
    }
    for (const path of [
      'README.md',
      'Sources/App/a.swift.orig',
      '.build/checkouts/dep/Sources/x.swift',
      'Packages/Core/.build/index-build/y.swift',
      '.git/hooks/z.swift',
      'node_modules/p/a.swift',
      'App.xcodeproj/project.pbxproj',
    ]) {
      expect(isSwiftPath(path), path).toBe(false)
    }
  })
})

describe('the forwarder of file changes to the Swift server', () => {
  let sent: { projectId: string; changes: WatchedFileChange[] }[]
  /** The files that exist, with the age of each in ms. */
  let ages: Map<string, number>
  let active: boolean
  const now = 1_000_000

  const forwarder = () =>
    createSwiftFilesForwarder({
      isActive: () => active,
      projectRoot: (projectId) => (projectId === 'p' ? demo : undefined),
      send: (projectId, changes) => sent.push({ projectId, changes }),
      look: (path) => {
        const age = ages.get(path)
        return Promise.resolve(age === undefined ? null : { birthtimeMs: now - age })
      },
      now: () => now,
    })
  // A project that does not exist; on Windows a path needs a drive.
  const demo = onWindows ? 'C:\\p\\demo' : '/p/demo'
  const path = (name: string): string => join(demo, name)
  const uri = (name: string): string => pathToFileURL(path(name)).href

  beforeEach(() => {
    vi.useFakeTimers()
    sent = []
    ages = new Map()
    active = true
  })
  afterEach(() => vi.useRealTimers())

  it('says created for a file that was just made, changed for an old one, deleted for one that is gone', async () => {
    ages.set(path('Sources/New.swift'), 300)
    ages.set(path('Sources/Old.swift'), 3_600_000)
    const events = forwarder()

    events.onPath('p', 'Sources/New.swift')
    events.onPath('p', 'Sources/Old.swift')
    events.onPath('p', 'Sources/Gone.swift')
    await vi.advanceTimersByTimeAsync(200)

    expect(sent).toHaveLength(1)
    expect(sent[0]?.changes).toEqual([
      { uri: uri('Sources/New.swift'), type: 1 },
      { uri: uri('Sources/Old.swift'), type: 2 },
      { uri: uri('Sources/Gone.swift'), type: 3 },
    ])
  })

  it('sends a burst after the one before it, also when that is still being looked at (IDE-147)', async () => {
    let finishSlow: (file: { birthtimeMs: number } | null) => void = () => undefined
    const events = createSwiftFilesForwarder({
      isActive: () => true,
      projectRoot: () => demo,
      send: (projectId, changes) => sent.push({ projectId, changes }),
      look: (file) =>
        file === path('Slow.swift')
          ? new Promise((resolve) => {
              finishSlow = resolve
            })
          : Promise.resolve({ birthtimeMs: now - 3_600_000 }),
      now: () => now,
    })

    events.onPath('p', 'Slow.swift')
    await vi.advanceTimersByTimeAsync(200)
    events.onPath('p', 'Quick.swift')
    await vi.advanceTimersByTimeAsync(200)
    finishSlow(null)
    await vi.advanceTimersByTimeAsync(10)

    expect(sent.flatMap(({ changes }) => changes.map((change) => change.uri))).toEqual([
      uri('Slow.swift'),
      uri('Quick.swift'),
    ])
  })

  it('sends one message for a burst, once it is quiet, with each path once', async () => {
    ages.set(path('a.swift'), 3_600_000)
    const events = forwarder()

    events.onPath('p', 'a.swift')
    events.onPath('p', 'a.swift')
    await vi.advanceTimersByTimeAsync(100)
    expect(sent).toEqual([])
    await vi.advanceTimersByTimeAsync(100)

    expect(sent).toHaveLength(1)
    expect(sent[0]?.changes).toHaveLength(1)
  })

  it('ignores other files, unknown paths and projects without a Swift server', async () => {
    const events = forwarder()
    events.onPath('p', 'a.ts')
    events.onPath('p', null)
    events.onPath('p', '.build/x.swift')
    active = false
    events.onPath('p', 'a.swift')
    await vi.advanceTimersByTimeAsync(500)
    expect(sent).toEqual([])

    // The project closed while the events waited.
    active = true
    events.onPath('other', 'a.swift')
    await vi.advanceTimersByTimeAsync(500)
    expect(sent).toEqual([])
  })

  it('forgets what waits when it is closed', async () => {
    const events = forwarder()
    events.onPath('p', 'a.swift')

    events.close()
    await vi.advanceTimersByTimeAsync(500)

    expect(sent).toEqual([])
  })
})

describe('launching the Swift server', () => {
  const paths: ServerPaths = {
    vtslsBin: '/s/vtsls.js',
    somesassBin: '/s/some-sass',
    pyrightBin: '/s/pyright.js',
    vueServerBin: '/s/vue.js',
    pluginLocation: '/app',
    tsdk: '/ts/lib',
  }

  it('runs the program itself, with the project as its folder', async () => {
    touch('Package.swift')

    const spec = await launchSpec('swift', paths, box, '/X/sourcekit-lsp')

    expect(spec).toMatchObject({
      label: 'swift',
      script: '/X/sourcekit-lsp',
      native: true,
      args: [],
      cwd: box,
    })
  })

  it('starts for a project that has its package below its folder, still in the project', () => {
    touch('ios', 'Package.swift')

    const spec = swiftLaunchSpec(box, '/X/sourcekit-lsp')

    expect(spec.cwd).toBe(box)
  })

  it('has no program without a lookup', () => {
    touch('Package.swift')

    expect(() => swiftLaunchSpec(box, undefined)).toThrow(/sourcekit-lsp/)
  })
})

describe('a native server in the manager', () => {
  // Run by Node, but declared native: the manager and the launcher below do not tell the difference.
  const fakeServer = resolve(__dirname, 'fake-language-server.mts')
  const nativeSpec: LaunchSpec = {
    label: 'swift',
    script: process.execPath,
    native: true,
    args: [fakeServer],
    cwd: box,
    settings: {},
  }
  const pids: number[] = []
  const messages: LanguageMessage[] = []
  const statuses: LanguageServerStatus[] = []
  const logged: string[] = []
  let manager: LanguageManager | undefined

  afterEach(async () => {
    await manager?.stopAll()
    for (const pid of pids.splice(0)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // Gone, as it should be.
      }
    }
    messages.length = 0
    statuses.length = 0
    logged.length = 0
  })

  function makeManager(options: {
    locate?: LocateProgram
    prepare?: ManagerOptions['prepare']
    pollMs?: number
    specFor?: (program: string | undefined) => LaunchSpec
  }): LanguageManager {
    manager = createLanguageManager({
      projectRoot: () => box,
      isTrusted: () => true,
      specFor: (_server, _root, program) => options.specFor?.(program) ?? { ...nativeSpec, cwd: box },
      locate: options.locate,
      prepare: options.prepare,
      pollMs: options.pollMs,
      environment: () => Promise.resolve({ PATH: process.env.PATH }),
      launch: (spec, env) => {
        const child = spec.native
          ? spawn(spec.script, spec.args, { cwd: spec.cwd, env, stdio: 'pipe' })
          : spawn(process.execPath, [spec.script, ...spec.args], { cwd: spec.cwd, env, stdio: 'pipe' })
        if (child.pid !== undefined) pids.push(child.pid)
        return child
      },
      sendMessage: (message) => messages.push(message),
      sendStatus: (status) => statuses.push(status),
      log: (line) => logged.push(line),
    })
    return manager
  }

  it('answers that the start failed, not the app, when the program cannot be found, and starts later when it can', async () => {
    let installed = false
    const located = makeManager({
      locate: () => (installed ? Promise.resolve('/X/sourcekit-lsp') : Promise.reject(new Error('no Xcode'))),
    })

    await expect(located.start('p', 'swift')).resolves.toMatchObject({
      state: 'failed',
      reason: expect.stringContaining('no Xcode') as unknown,
    })
    expect(located.isRunning('p', 'swift')).toBe(false)
    expect(pids).toEqual([])
    expect(logged.join('\n')).toContain('no Xcode')

    installed = true
    await expect(located.start('p', 'swift')).resolves.toMatchObject({ state: 'running', generation: 1 })
    expect(located.isRunning('p', 'swift')).toBe(true)
  })

  it('hands the program that was found to the launch spec', async () => {
    const seen: (string | undefined)[] = []
    const located = makeManager({
      locate: () => Promise.resolve('/X/sourcekit-lsp'),
      specFor: (program) => {
        seen.push(program)
        return { ...nativeSpec, cwd: box }
      },
    })

    await located.start('p', 'swift')

    expect(seen).toEqual(['/X/sourcekit-lsp'])
  })

  it('answers that the start failed when the project has no package, and leaves nothing behind', async () => {
    const located = makeManager({
      specFor: () => {
        throw new Error('no Package.swift')
      },
    })

    await expect(located.start('p', 'swift')).resolves.toMatchObject({
      state: 'failed',
      reason: 'no Package.swift',
    })

    expect(located.isRunning('p', 'swift')).toBe(false)
    expect(statuses).toEqual([])
  })

  it('asks for the program of the server that starts, with the environment of the user', async () => {
    const locate = vi.fn<LocateProgram>(() => Promise.resolve(undefined))
    const located = makeManager({
      locate,
      specFor: () => ({ ...nativeSpec, native: false, script: fakeServer, args: [] }),
    })

    await located.start('p', 'typescript')

    expect(locate).toHaveBeenCalledWith('typescript', { PATH: process.env.PATH })
  })

  describe('an Xcode project', () => {
    const prepareWith = (prepared: Prepared | Error): ManagerOptions['prepare'] =>
      vi.fn(() => (prepared instanceof Error ? Promise.reject(prepared) : Promise.resolve(prepared)))

    it('answers that the start failed, with the sentence for the user, when the project cannot be prepared', async () => {
      const prepared = makeManager({
        locate: () => Promise.resolve('/X/sourcekit-lsp'),
        prepare: prepareWith(new LanguageSetupError('xcode-build-server is not in the PATH', 'xcode-build-server fehlt')),
      })

      await expect(prepared.start('p', 'swift')).resolves.toMatchObject({
        state: 'failed',
        reason: 'xcode-build-server is not in the PATH',
        notice: 'xcode-build-server fehlt',
      })

      expect(prepared.isRunning('p', 'swift')).toBe(false)
      expect(pids).toEqual([])
      expect(logged.join('\n')).toContain('xcode-build-server is not in the PATH')
    })

    it('fails the start without a notice for a preparation that failed for another reason', async () => {
      const prepared = makeManager({
        locate: () => Promise.resolve('/X/sourcekit-lsp'),
        prepare: prepareWith(new Error('no Package.swift or .xcodeproj')),
      })

      await expect(prepared.start('p', 'swift')).resolves.toMatchObject({ state: 'failed', notice: null })
    })

    it('prepares the project of the server that starts, with the folder and the environment', async () => {
      const prepare = vi.fn<NonNullable<ManagerOptions['prepare']>>(() => Promise.resolve(undefined))
      const prepared = makeManager({ locate: () => Promise.resolve('/X/sourcekit-lsp'), prepare })

      await expect(prepared.start('p', 'swift')).resolves.toMatchObject({ state: 'running', notice: null })

      expect(prepare).toHaveBeenCalledWith('swift', box, { PATH: process.env.PATH })
    })

    it('starts with the notice of the preparation', async () => {
      const prepared = makeManager({
        locate: () => Promise.resolve('/X/sourcekit-lsp'),
        prepare: prepareWith({ notice: 'Kein Build gefunden' }),
      })

      await expect(prepared.start('p', 'swift')).resolves.toMatchObject({
        state: 'running',
        generation: 1,
        notice: 'Kein Build gefunden',
      })
    })

    it('starts the process again when the state on disk changes, and tells the notice that fits', async () => {
      let state: string | null = null
      const reads = vi.fn(() => Promise.resolve(state))
      const watched = makeManager({
        locate: () => Promise.resolve('/X/sourcekit-lsp'),
        prepare: prepareWith({
          notice: 'Kein Build gefunden',
          watch: { initial: null, read: reads, noticeFor: (now) => (now === null ? 'Kein Build gefunden' : null) },
        }),
        pollMs: 20,
      })
      await watched.start('p', 'swift')
      const first = [...pids]
      statuses.length = 0

      state = 'built'

      await vi.waitFor(() => expect(statuses.map(({ state }) => state)).toEqual(['restarting', 'running']), {
        timeout: 5000,
      })
      expect(statuses[0]).toMatchObject({ generation: 1 })
      expect(statuses[1]).toMatchObject({ generation: 2, notice: null })
      expect(pids).toHaveLength(2)
      expect(watched.isRunning('p', 'swift')).toBe(true)
      // The first process is gone, and it was not counted as a crash.
      await vi.waitFor(() => expect(() => process.kill(first[0] ?? 0, 0)).toThrow(), { timeout: 5000 })
      expect(logged.join('\n')).not.toMatch(/exited with code/)

      // Once per build: nothing more happens while the state stays.
      await new Promise((done) => setTimeout(done, 150))
      expect(statuses).toHaveLength(2)
    })

    it('stops looking when the project closes', async () => {
      const reads = vi.fn(() => Promise.resolve<string | null>(null))
      const watched = makeManager({
        locate: () => Promise.resolve('/X/sourcekit-lsp'),
        prepare: prepareWith({
          notice: null,
          watch: { initial: null, read: reads, noticeFor: () => null },
        }),
        pollMs: 20,
      })
      await watched.start('p', 'swift')
      await vi.waitFor(() => expect(reads).toHaveBeenCalled(), { timeout: 5000 })

      await watched.stopProject('p')
      const seen = reads.mock.calls.length
      await new Promise((done) => setTimeout(done, 100))

      expect(reads.mock.calls.length).toBe(seen)
    })

    it('does not start a process of a project that was closed while it waited for a build', async () => {
      let state: string | null = null
      const watched = makeManager({
        locate: () => Promise.resolve('/X/sourcekit-lsp'),
        prepare: prepareWith({
          notice: null,
          watch: { initial: null, read: () => Promise.resolve(state), noticeFor: () => null },
        }),
        pollMs: 20,
      })
      await watched.start('p', 'swift')

      await watched.stopProject('p')
      state = 'built'
      await new Promise((done) => setTimeout(done, 150))

      expect(pids).toHaveLength(1)
      expect(watched.isRunning('p', 'swift')).toBe(false)
    })
  })

  it('runs a native program itself and passes its messages on', async () => {
    const native = makeManager({ locate: () => Promise.resolve('/X/sourcekit-lsp') })
    await native.start('p', 'swift')

    native.send('p', 'swift', JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'fake/echo', params: { a: 1 } }))

    await vi.waitFor(() => {
      const answers = messages.map(({ message }) => JSON.parse(message) as { id?: number; result?: unknown })
      expect(answers.find((rpc) => rpc.id === 7)).toMatchObject({ result: { a: 1 } })
    }, { timeout: 5000 })
  })
})
