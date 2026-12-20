// Claude sessions across restarts and reloads. The state file, the session of a run and the
// Claude handlers are the real ones; the terminals and the hooks are fakes, and no claude runs.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerClaudeHandlers } from '../../src/main/claude/service'
import type { UserEnvironment } from '../../src/main/environment'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { createProjectRegistry } from '../../src/main/projects/registry'
import { openStateFile } from '../../src/main/state/file'
import { createSessionStore, saveDelayMs } from '../../src/main/state/session'
import type { TerminalRequest } from '../../src/main/terminal/host'
import type { Program } from '../../src/main/terminal/programs'
import type { PtyExit, PtySession } from '../../src/main/terminal/pty-service'
import { useClaudeStore } from '../../src/renderer/src/stores/claude'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { TerminalDisplay } from '../../src/renderer/src/terminal/display'
import {
  claudeChannels,
  type ClaudeApi,
  type CreatedClaudeSession,
  type KeptClaudeSessions,
  type RestartMode,
  type ResumeProblem,
} from '../../src/shared/claude'
import type { ClaudeStatusChange } from '../../src/shared/claude-status'
import { resolve as german, type LocalizedText } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'
import { stateLimits } from '../../src/shared/state'
import type { TerminalApi, TerminalExit } from '../../src/shared/terminal'
import { writeFakeClaude } from './fake-claude'
import { onWindows } from './mac-only'

const displays = vi.hoisted(() => [] as unknown[])

interface FakeDisplay extends TerminalDisplay {
  disposed: boolean
}

// xterm.js needs a real page. The end-to-end tests cover the real display.
vi.mock('../../src/renderer/src/terminal/xterm-display', () => ({
  createTerminalDisplay() {
    const display = {
      size: { cols: 80, rows: 24 },
      receive: () => {},
      notice: () => {},
      setTitle: () => {},
      disposed: false,
      dispose: () => {
        display.disposed = true
      },
    }
    displays.push(display)
    return display
  },
}))

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const size = { cols: 80, rows: 24 }
/** Ids as the UI makes them for terminals, and as claude reports them. */
const id = (digit: string): string =>
  `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`
/** What a text of the main process says in German, as the UI writes it. */
const said = (text: LocalizedText | null | undefined): string =>
  text === null || text === undefined ? '' : german('de', text)

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

let box: string

beforeEach(() => {
  // `.native` also expands the short names of Windows (RUNNER~1), as the registry does.
  box = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-resume-')))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  rmSync(box, { recursive: true, force: true })
})

function folder(...parts: string[]): string {
  const path = join(box, ...parts)
  mkdirSync(path, { recursive: true })
  return path
}

const stateFile = (): string => join(box, 'data', 'state.json')

interface SavedSession {
  id: string
  claudeSessionId: string
  title: string
  folder: string
}

interface Written {
  projects: { root: string; claude?: { sessions: SavedSession[]; activeSession: string | null } }[]
}

const written = (): Written => JSON.parse(readFileSync(stateFile(), 'utf8')) as Written
const savedClaude = (root: string) =>
  written().projects.find((project) => project.root === root)?.claude
const savedSessions = (root: string): SavedSession[] => savedClaude(root)?.sessions ?? []

function save(projects: unknown[], more: object = {}): void {
  folder('data')
  writeFileSync(stateFile(), JSON.stringify({ version: 1, ...more, projects }))
}

const keptIn = (root: string, ...sessions: unknown[]) => ({
  root,
  files: [],
  activeFile: null,
  claude: { sessions, activeSession: null },
})

const sessionAt = (digit: string, path: string, title = `Sitzung ${digit}`): SavedSession => ({
  id: id(digit),
  claudeSessionId: id(digit),
  title,
  folder: path,
})

// --- One run of the main process ------------------------------------------------------------

type Registered = Map<string, { guards: Guard<unknown>[]; run: (...args: never[]) => unknown }>

interface Started {
  request: TerminalRequest
  program: Program
  /** Ends the program. */
  exit(code: number): void
}

/** The app from its start: restored, as far as the state file has something to restore. */
async function run() {
  const registry = createProjectRegistry()
  const session = createSessionStore(openStateFile(stateFile()), registry)
  const calls: Registered = new Map()
  const messages: Registered = new Map()
  const sent: ClaudeStatusChange[] = []
  const started: Started[] = []
  const hooked: { deliver: (payload: unknown) => void; released: boolean }[] = []
  /** Holds back what is asked of the environment, until `answer` is called. */
  let held: (() => void)[] | null = null
  /** Terminals that have been closed while their program was still to start. */
  const closed = new Set<string>()
  const bin = folder('bin')
  writeFakeClaude(bin)
  const user: UserEnvironment = {
    env: { PATH: bin },
    shell: '/bin/zsh',
    source: 'login-shell',
    failure: null,
  }

  const service = registerClaudeHandlers(
    {
      ipc: {
        handle: (channel: string, guards: unknown, handler: unknown) =>
          calls.set(channel, { guards, run: handler } as never),
        on: (channel: string, guards: unknown, handler: unknown) =>
          messages.set(channel, { guards, run: handler } as never),
      } as unknown as IpcRegistrar,
      send: (_channel, payload) => void sent.push(payload as ClaudeStatusChange),
      projects: registry,
    },
    {
      keep: (source) => session.keepClaudeSessions(source),
      environment: async () => user,
      refreshEnvironment: async () => user,
      removal: { confirm: async () => false, trash: async () => {} },
      hooks: {
        async open(deliver) {
          const each = { deliver, released: false }
          hooked.push(each)
          return {
            settingsFile: `/hooks/${hooked.length}.json`,
            release: () => void (each.released = true),
          }
        },
        dispose: () => {},
      },
      terminals: {
        async start(request, describeProgram) {
          if (held) await new Promise<void>((resolve) => held?.push(resolve))
          const program = await describeProgram(user)
          if (closed.has(request.id)) throw new Error('The terminal was closed')
          let ended: PtyExit | null = null
          const listeners: ((exit: PtyExit) => void)[] = []
          started.push({
            request,
            program,
            exit(exitCode) {
              ended = { exitCode, signal: null }
              for (const listener of listeners.splice(0)) listener(ended)
            },
          })
          return {
            onExit(listener: (exit: PtyExit) => void) {
              if (ended) listener(ended)
              else listeners.push(listener)
              return () => {}
            },
          } as unknown as PtySession
        },
        close: async () => true,
      },
    },
  )
  const loaded = await session.load()

  const accepts = (registered: Registered, channel: string, args: unknown[]): boolean => {
    const found = registered.get(channel)
    return (
      found !== undefined &&
      found.guards.length === args.length &&
      found.guards.every((guard, index) => guard(args[index]))
    )
  }
  const invoke = async (channel: string, ...args: unknown[]): Promise<unknown> => {
    expect(accepts(calls, channel, args), `${channel} accepts the arguments`).toBe(true)
    return calls.get(channel)?.run(...(args as never[]))
  }
  const post = (channel: string, ...args: unknown[]): void => {
    expect(accepts(messages, channel, args), `${channel} accepts the arguments`).toBe(true)
    messages.get(channel)?.run(...(args as never[]))
  }

  let terminals = 0
  const app = {
    registry,
    session,
    service,
    loaded,
    started,
    hooked,
    sent,
    closed,
    invoke,
    post,
    accepts: (channel: string, ...args: unknown[]) => accepts(calls, channel, args),
    hold(): () => void {
      held = []
      return () => {
        const waiting = held ?? []
        held = null
        for (const go of waiting) go()
      }
    },
    open: (name: string): Promise<Project> => registry.open(folder('projects', name)),
    projectIn(root: string): Project {
      const found = registry.list().find((each) => each.root === root)
      if (!found) throw new Error(`not open: ${root}`)
      return found
    },
    list: async (project: Project) =>
      (await invoke(claudeChannels.list, project.id)) as KeptClaudeSessions,
    async create(project: Project): Promise<string> {
      const result = (await invoke(claudeChannels.create, project.id)) as CreatedClaudeSession
      if (result.status !== 'created') throw new Error('not created')
      return result.session.id
    },
    /** Starts the session in a new terminal and resolves to what was started. */
    async start(sessionId: string): Promise<Started> {
      const before = started.length
      await invoke(claudeChannels.start, sessionId, id(String(++terminals % 10)), size)
      const found = started[before]
      if (!found) throw new Error('nothing started')
      return found
    },
    problem: async (sessionId: string) =>
      (await invoke(claudeChannels.problem, sessionId)) as ResumeProblem | null,
    restart: (sessionId: string, mode: RestartMode) =>
      invoke(claudeChannels.restart, sessionId, mode),
    hook(index: number, name: string, fields: object = {}): void {
      hooked[index]?.deliver({ hook_event_name: name, session_id: id('0'), ...fields })
    },
    report: (sessionId: string, data: string) =>
      post(claudeChannels.reportProgramStatus, sessionId, data),
    quit: () => session.flush(),
  }
  return app
}

const argsOf = ({ program }: Started): string[] => program.args.slice(0, 2)

describe('keeping sessions', () => {
  it('saves id, claude id, title and folder per project, in tab order, and the one in front', async () => {
    const app = await run()
    const [weather, cash] = [await app.open('weather'), await app.open('cash')]
    const one = await app.create(weather)
    const two = await app.create(weather)
    const other = await app.create(cash)
    await app.invoke(claudeChannels.rename, two, 'Diagramme')
    app.post(claudeChannels.activate, one)

    app.quit()

    expect(savedClaude(weather.root)).toEqual({
      sessions: [
        { id: one, claudeSessionId: one, title: 'Sitzung 1', folder: weather.root },
        { id: two, claudeSessionId: two, title: 'Diagramme', folder: weather.root },
      ],
      activeSession: one,
    })
    expect(savedClaude(cash.root)).toEqual({
      sessions: [{ id: other, claudeSessionId: other, title: 'Sitzung 1', folder: cash.root }],
      activeSession: other,
    })
  })

  it('follows the id that claude reports, as after /clear, by itself', async () => {
    const app = await run()
    const weather = await app.open('weather')
    const session = await app.create(weather)
    await app.start(session)
    app.quit()
    vi.useFakeTimers()

    app.hook(0, 'SessionStart', { source: 'startup', session_id: session })
    app.hook(0, 'SessionEnd', { reason: 'clear', session_id: session })
    app.hook(0, 'SessionStart', { source: 'clear', session_id: id('a') })
    // No quit and no other change: the new id alone has to be saved.
    vi.advanceTimersByTime(saveDelayMs)

    expect(savedSessions(weather.root)).toMatchObject([
      { id: session, claudeSessionId: id('a') },
    ])
  })

  it('does not take an id from the end of a session, or one that is no UUID', async () => {
    const app = await run()
    const weather = await app.open('weather')
    const session = await app.create(weather)
    await app.start(session)

    app.hook(0, 'SessionStart', { source: 'resume', session_id: id('a') })
    app.hook(0, 'SessionEnd', { reason: 'clear', session_id: id('b') })
    app.hook(0, 'UserPromptSubmit', { session_id: '--dangerously-skip-permissions' })
    app.quit()

    expect(savedSessions(weather.root)).toMatchObject([{ claudeSessionId: id('a') }])
  })

  it('forgets a session whose tab is closed, and those of a project that is closed', async () => {
    const app = await run()
    const [weather, cash] = [await app.open('weather'), await app.open('cash')]
    const one = await app.create(weather)
    const two = await app.create(weather)
    await app.create(cash)
    app.quit()
    expect(savedSessions(weather.root)).toHaveLength(2)

    await app.invoke(claudeChannels.close, two)
    app.registry.close(cash.id)
    app.quit()

    expect(savedSessions(weather.root).map((each) => each.id)).toEqual([one])
    expect(savedClaude(weather.root)?.activeSession).toBeNull()
    expect(written().projects.map((project) => project.root)).toEqual([weather.root])
  })

  it('keeps a session whose claude has ended by itself, and all of them at quit', async () => {
    const app = await run()
    const weather = await app.open('weather')
    const one = await app.create(weather)
    const two = await app.create(weather)
    const first = await app.start(one)
    const second = await app.start(two)

    first.exit(0)
    app.quit()
    // What happens after the window is gone: claude ends, and the state is written once more.
    app.hook(1, 'SessionEnd', { reason: 'other', session_id: two })
    second.exit(129)
    app.quit()

    expect(savedSessions(weather.root).map((each) => each.id)).toEqual([one, two])
  })
})

describe('the next run', () => {
  /** A run with two sessions in "weather", the first in front, and one in "cash". */
  async function firstRun() {
    const app = await run()
    const [weather, cash] = [await app.open('weather'), await app.open('cash')]
    const one = await app.create(weather)
    const two = await app.create(weather)
    const other = await app.create(cash)
    await app.invoke(claudeChannels.rename, two, 'Diagramme')
    await app.start(one)
    app.hook(0, 'SessionStart', { source: 'clear', session_id: id('a') })
    app.post(claudeChannels.activate, one)
    app.quit()
    return { weather, cash, one, two, other }
  }

  it('has the sessions in their order, with their titles and the one in front', async () => {
    const { weather, cash, one, two, other } = await firstRun()

    const app = await run()

    await expect(app.list(app.projectIn(weather.root))).resolves.toEqual({
      sessions: [
        { id: one, title: 'Sitzung 1' },
        { id: two, title: 'Diagramme' },
      ],
      activeId: one,
    })
    await expect(app.list(app.projectIn(cash.root))).resolves.toEqual({
      sessions: [{ id: other, title: 'Sitzung 1' }],
      activeId: other,
    })
    // As new sessions have: IDE-27 and IDE-28 read the status of every session.
    expect(app.service.status.list().map(({ sessionId, status }) => [sessionId, status.phase]))
      .toEqual([
        [one, 'starting'],
        [two, 'starting'],
        [other, 'starting'],
      ])
    expect(app.started, 'nothing runs before the page has a terminal for it').toEqual([])
  })

  it('resumes each conversation under the id claude had last, in its folder', async () => {
    const { weather, one, two } = await firstRun()
    const app = await run()

    const first = await app.start(one)
    const second = await app.start(two)

    expect(first.program).toMatchObject({
      args: ['--resume', id('a'), '--settings', '/hooks/1.json'],
      cwd: weather.root,
    })
    expect(argsOf(second)).toEqual(['--resume', two])
    expect(first.program.claudeSession?.()).toBe('Sitzung 1')
  })

  it('keeps them if the page never asks for them', async () => {
    const { weather } = await firstRun()
    const before = savedClaude(weather.root)

    const app = await run()
    app.quit()

    expect(before?.sessions).toHaveLength(2)
    expect(savedClaude(weather.root)).toEqual(before)
  })

  it('gives a new session a name that the restored ones leave free', async () => {
    const { weather } = await firstRun()
    const app = await run()

    await app.create(app.projectIn(weather.root))
    app.quit()

    expect(savedSessions(weather.root).map((each) => each.title)).toEqual([
      'Sitzung 1',
      'Diagramme',
      'Sitzung 2',
    ])
  })

  it('has them only if the user wants the last projects again', async () => {
    const { weather, one } = await firstRun()
    const restoring = await run()
    await expect(restoring.list(restoring.projectIn(weather.root))).resolves.toMatchObject({
      activeId: one,
    })
    restoring.session.setRestoreOnStart(false)

    const app = await run()
    const again = await app.registry.open(weather.root)

    await expect(app.list(again)).resolves.toEqual({ sessions: [], activeId: null })
    expect(app.service.status.list()).toEqual([])
  })

  it('works in a folder that is not the one of the project', async () => {
    const weather = folder('projects', 'weather')
    const worktree = folder('worktrees', 'weather-feature')
    save([keptIn(weather, sessionAt('1', worktree))])
    const app = await run()

    const started = await app.start(id('1'))
    app.quit()

    expect(started.program.cwd).toBe(worktree)
    expect(argsOf(started)).toEqual(['--resume', id('1')])
    expect(savedSessions(weather)).toMatchObject([{ folder: worktree }])
  })
})

describe('the sessions in state.json are not trusted', () => {
  const good = (path: string) => sessionAt('1', path)

  it.each<[string, (path: string) => unknown]>([
    ['an option as its id', (path) => ({ ...sessionAt('2', path), id: '--debug' })],
    ['an id with capitals', (path) => ({ ...sessionAt('2', path), id: id('A') })],
    [
      'an option as the id of claude',
      (path) => ({ ...sessionAt('2', path), claudeSessionId: '--dangerously-skip-permissions' }),
    ],
    [
      'more than a UUID as the id of claude',
      (path) => ({ ...sessionAt('2', path), claudeSessionId: `${id('2')} --debug` }),
    ],
    ['no id of claude', (path) => ({ id: id('2'), title: 'x', folder: path })],
    ['a relative folder', (path) => ({ ...sessionAt('2', path), folder: 'projects/weather' })],
    ['a folder with ".."', (path) => ({ ...sessionAt('2', path), folder: `${path}/../cash` })],
    ['a folder with a NUL', (path) => ({ ...sessionAt('2', path), folder: `${path}\u0000` })],
    ['no folder', () => ({ id: id('2'), claudeSessionId: id('2'), title: 'x' })],
    ['a title that is no text', (path) => ({ ...sessionAt('2', path), title: 7 })],
    ['a title with nothing in it', (path) => ({ ...sessionAt('2', path), title: ' \n ' })],
    ['the id of another session', (path) => sessionAt('1', path, 'again')],
    ['something else', () => 'a session'],
  ])('leaves out a session with %s, and keeps a copy of the file', async (_case, bad) => {
    const weather = folder('projects', 'weather')
    save([keptIn(weather, bad(weather), good(weather))])
    // The one with the id of another comes second, so that the good one stays.
    if ((bad(weather) as { title?: string }).title === 'again') {
      save([keptIn(weather, good(weather), bad(weather))])
    }

    const app = await run()

    await expect(app.list(app.projectIn(weather))).resolves.toEqual({
      sessions: [{ id: id('1'), title: 'Sitzung 1' }],
      activeId: id('1'),
    })
    expect(app.loaded.notices.map(said).join(' ')).toContain('unbrauchbar')
    expect(readdirSync(join(box, 'data')).some((name) => name.includes('partly-invalid'))).toBe(
      true,
    )
  })

  it('makes one short line of a title', async () => {
    const weather = folder('projects', 'weather')
    save([keptIn(weather, { ...good(weather), title: `a\u001b[31m\nb ${'x'.repeat(80)}` })])

    const app = await run()
    const [session] = (await app.list(app.projectIn(weather))).sessions

    expect(session?.title).toBe(`a [31m b ${'x'.repeat(80)}`.slice(0, 60))
  })

  it('takes a number of sessions per project only', async () => {
    const weather = folder('projects', 'weather')
    const many = Array.from({ length: stateLimits.claudeSessions + 3 }, (_, index) => {
      const each = `${String(index).padStart(8, '0')}${id('1').slice(8)}`
      return { ...good(weather), id: each, claudeSessionId: each }
    })
    save([keptIn(weather, ...many)])

    const app = await run()
    const { sessions } = await app.list(app.projectIn(weather))

    expect(sessions).toHaveLength(stateLimits.claudeSessions)
  })

  it('takes a session only once, also if two projects have it', async () => {
    const weather = folder('projects', 'weather')
    const cash = folder('projects', 'cash')
    save([keptIn(weather, good(weather)), keptIn(cash, good(cash))])

    const app = await run()

    expect((await app.list(app.projectIn(weather))).sessions).toHaveLength(1)
    expect((await app.list(app.projectIn(cash))).sessions).toEqual([])
  })

  it('takes the first one if the one in front is none of the project', async () => {
    const weather = folder('projects', 'weather')
    save([
      {
        ...keptIn(weather),
        claude: {
          sessions: [good(weather), sessionAt('2', weather)],
          activeSession: id('9'),
        },
      },
    ])

    const app = await run()

    await expect(app.list(app.projectIn(weather))).resolves.toMatchObject({ activeId: id('1') })
  })
})

describe('a session whose folder is gone', () => {
  async function startsNothingIf(replace: (path: string) => void): Promise<void> {
    const weather = folder('projects', 'weather')
    folder('worktrees')
    const worktree = join(box, 'worktrees', 'feature')
    replace(worktree)
    save([keptIn(weather, sessionAt('1', worktree))])
    const app = await run()

    await expect(app.invoke(claudeChannels.start, id('1'), id('5'), size)).rejects.toThrow(
      /folder/,
    )

    // Nothing at all, and certainly not in the folder of the project.
    expect(app.started).toEqual([])
    await expect(app.problem(id('1'))).resolves.toEqual({ kind: 'folder-gone', folder: worktree })
    app.quit()
    expect(savedSessions(weather)).toMatchObject([{ folder: worktree }])
  }

  it.each<[string, (path: string) => void]>([
    ['is gone', () => {}],
    ['is a file now', (path) => writeFileSync(path, '')],
  ])('starts nothing if the folder %s, and says so', (_case, replace) => startsNothingIf(replace))

  it.skipIf(onWindows)(
    'starts nothing if the folder is a link to another folder now, and says so (not on Windows: a symbolic link needs a privilege)',
    () => startsNothingIf((path) => symlinkSync(folder('elsewhere'), path)),
  )

  async function gone() {
    const weather = folder('projects', 'weather')
    const worktree = join(folder('worktrees'), 'feature')
    save([keptIn(weather, sessionAt('1', worktree))])
    const app = await run()
    await expect(app.invoke(claudeChannels.start, id('1'), id('5'), size)).rejects.toThrow()
    return { app, weather, worktree }
  }

  it('can be tried again once the folder is back', async () => {
    const { app, worktree } = await gone()
    mkdirSync(worktree)

    await app.restart(id('1'), 'resume')
    const started = await app.start(id('1'))

    expect(argsOf(started)).toEqual(['--resume', id('1')])
    expect(started.program.cwd).toBe(worktree)
    await expect(app.problem(id('1'))).resolves.toBeNull()
  })

  it('does not move anywhere when a new conversation is asked for', async () => {
    const { app } = await gone()

    await app.restart(id('1'), 'fresh')

    await expect(app.invoke(claudeChannels.start, id('1'), id('6'), size)).rejects.toThrow(
      /folder/,
    )
    expect(app.started).toEqual([])
  })

  it('moves to the folder of the project only when the user asks for that', async () => {
    const { app, weather } = await gone()

    await app.restart(id('1'), 'fresh-in-project')
    await expect(app.invoke(claudeChannels.start, id('1'), id('6'), size)).resolves.toEqual({
      title: 'Claude',
    })
    const [started] = app.started as [Started]
    app.quit()

    expect(started.program.cwd).toBe(weather)
    expect(argsOf(started)).toEqual(['--session-id', expect.stringMatching(uuid)])
    expect(savedSessions(weather)).toMatchObject([
      { id: id('1'), folder: weather, claudeSessionId: argsOf(started)[1] },
    ])
  })
})

describe('a conversation that claude cannot resume', () => {
  async function resumed() {
    const weather = folder('projects', 'weather')
    save([keptIn(weather, sessionAt('1', weather))])
    const app = await run()
    return { app, weather, started: await app.start(id('1')) }
  }

  /** What claude 2.1.333 does: no SessionStart and no report, but SessionEnd, and code 1. */
  function refuse(app: Awaited<ReturnType<typeof run>>, started: Started, hook = 0): void {
    app.hook(hook, 'SessionEnd', { reason: 'other', session_id: id('1') })
    started.exit(1)
  }

  it('is told apart by claude ending with a failure before it has come up', async () => {
    const { app, started } = await resumed()
    await expect(app.problem(id('1'))).resolves.toBeNull()

    refuse(app, started)

    await expect(app.problem(id('1'))).resolves.toEqual({ kind: 'not-resumed' })
  })

  it.each<[string, (app: Awaited<ReturnType<typeof run>>) => void, number]>([
    ['has reported to its terminal', (app) => app.report(id('1'), 'state=idle'), 1],
    ['has started its session', (app) => app.hook(0, 'SessionStart', { source: 'resume' }), 1],
    ['ends without a failure', () => {}, 0],
  ])('is not assumed if claude %s', async (_case, before, code) => {
    const { app, started } = await resumed()
    const other = await run()
    // The same ending is one that is told apart without what happens before it.
    const control = await other.start(id('1'))
    refuse(other, control)
    await expect(other.problem(id('1'))).resolves.toEqual({ kind: 'not-resumed' })

    before(app)
    started.exit(code)

    await expect(app.problem(id('1'))).resolves.toBeNull()
  })

  it('is not assumed for a new session, only for one that was to be resumed', async () => {
    const app = await run()
    const weather = await app.open('weather')
    const session = await app.create(weather)
    const started = await app.start(session)

    started.exit(1)

    expect(argsOf(started)[0]).toBe('--session-id')
    await expect(app.problem(session)).resolves.toBeNull()
    // The same ending of the same session, once it is one that is to be resumed.
    await app.restart(session, 'resume')
    const again = await app.start(session)
    again.exit(1)
    expect(argsOf(again)[0]).toBe('--resume')
    await expect(app.problem(session)).resolves.toEqual({ kind: 'not-resumed' })
  })

  it('can be tried again', async () => {
    const { app, started } = await resumed()
    refuse(app, started)

    await app.restart(id('1'), 'resume')

    await expect(app.problem(id('1'))).resolves.toBeNull()
    expect(app.service.status.get(id('1'))?.status.phase).toBe('starting')
    const again = await app.start(id('1'))
    expect(argsOf(again)).toEqual(['--resume', id('1')])
    app.report(id('1'), 'state=working')
    expect(app.service.status.get(id('1'))?.status.phase).toBe('working')
  })

  it('can be replaced by a new one, which is the one resumed from then on', async () => {
    const { app, weather, started } = await resumed()
    refuse(app, started)

    await app.restart(id('1'), 'fresh')
    const fresh = await app.start(id('1'))
    const [option, claudeId] = argsOf(fresh)
    app.quit()

    expect(option).toBe('--session-id')
    expect(claudeId).toMatch(uuid)
    expect(claudeId).not.toBe(id('1'))
    expect(fresh.program.cwd).toBe(weather)
    const next = await run()
    expect(argsOf(await next.start(id('1')))).toEqual(['--resume', claudeId])
  })

  it('is not started again while claude runs or is about to', async () => {
    const weather = folder('projects', 'weather')
    save([keptIn(weather, sessionAt('1', weather))])
    const app = await run()
    const answer = app.hold()
    const starting = app.invoke(claudeChannels.start, id('1'), id('5'), size)

    await expect(app.restart(id('1'), 'fresh')).rejects.toThrow(/runs/)
    answer()
    await starting
    await expect(app.restart(id('1'), 'fresh')).rejects.toThrow(/runs/)

    app.started[0]?.exit(0)
    await expect(app.restart(id('1'), 'fresh')).resolves.toBeUndefined()
  })

  it('takes a session and one of the known ways only', async () => {
    const app = await run()

    expect(app.accepts(claudeChannels.restart, id('1'), 'resume')).toBe(true)
    expect(app.accepts(claudeChannels.restart, id('1'), 'fresh')).toBe(true)
    expect(app.accepts(claudeChannels.restart, id('1'), 'fresh-in-project')).toBe(true)
    expect(app.accepts(claudeChannels.restart, id('1'), '/somewhere')).toBe(false)
    expect(app.accepts(claudeChannels.restart, id('1'), 'resume', '/somewhere')).toBe(false)
    expect(app.accepts(claudeChannels.restart, '--resume', 'resume')).toBe(false)
    expect(app.accepts(claudeChannels.problem, '--resume')).toBe(false)
    expect(app.accepts(claudeChannels.list, 7)).toBe(false)
    await expect(app.restart(id('1'), 'resume')).rejects.toThrow(/No such/)
  })
})

describe('a page that is loaded anew', () => {
  async function twoSessions() {
    const app = await run()
    const weather = await app.open('weather')
    const one = await app.create(weather)
    const two = await app.create(weather)
    const running = await app.start(one)
    app.hook(0, 'SessionStart', { source: 'startup', session_id: one })
    app.hook(0, 'UserPromptSubmit', { session_id: one })
    app.post(claudeChannels.activate, one)
    return { app, weather, one, two, running }
  }

  it('gets the sessions again, whose status starts over', async () => {
    const { app, weather, one, two } = await twoSessions()
    expect(app.service.status.get(one)?.status.phase).toBe('working')

    app.service.pageGone()

    await expect(app.list(weather)).resolves.toEqual({
      sessions: [
        { id: one, title: 'Sitzung 1' },
        { id: two, title: 'Sitzung 2' },
      ],
      activeId: one,
    })
    expect(app.service.status.list().map(({ status }) => status.phase)).toEqual([
      'starting',
      'starting',
    ])
  })

  it('resumes what has run, and begins what has not', async () => {
    const { app, one, two, running } = await twoSessions()
    app.service.pageGone()
    running.exit(129)

    expect(argsOf(await app.start(one))).toEqual(['--resume', one])
    expect(argsOf(await app.start(two))).toEqual(['--session-id', two])
  })

  it('starts a session again only after its old claude has ended', async () => {
    const { app, one, running } = await twoSessions()
    app.service.pageGone()

    const again = app.invoke(claudeChannels.start, one, id('7'), size)
    await settle()
    expect(app.started, 'the old claude may still be saving').toHaveLength(1)

    running.exit(129)
    await again
    expect(app.started).toHaveLength(2)
  })

  it('takes nothing more from the old claude', async () => {
    const { app, weather, one, running } = await twoSessions()
    app.service.pageGone()
    await expect(app.list(weather)).resolves.toMatchObject({ activeId: one })

    // It reports while it ends.
    app.hook(0, 'SessionStart', { source: 'clear', session_id: id('b') })
    app.hook(0, 'SessionEnd', { reason: 'other', session_id: id('b') })
    running.exit(1)
    app.quit()

    expect(app.service.status.get(one)?.status.phase).toBe('starting')
    expect(savedSessions(weather.root)[0]?.claudeSessionId).toBe(one)
    await expect(app.problem(one)).resolves.toBeNull()
    expect(app.hooked[0]?.released).toBe(true)
  })

  it('is not disturbed by a start of the old page that fails late', async () => {
    const app = await run()
    const weather = await app.open('weather')
    const session = await app.create(weather)
    const answer = app.hold()
    const old = app.invoke(claudeChannels.start, session, id('5'), size)
    app.closed.add(id('5'))
    app.service.pageGone()
    await expect(app.list(weather)).resolves.toMatchObject({ activeId: session })
    const next = app.invoke(claudeChannels.start, session, id('6'), size)

    answer()

    await expect(old).rejects.toThrow()
    await expect(next).resolves.toEqual({ title: 'Claude' })
    await expect(app.invoke(claudeChannels.start, session, id('7'), size)).rejects.toThrow(
      /already/,
    )
    app.report(session, 'state=working')
    expect(app.service.status.get(session)?.status.phase).toBe('working')
  })
})

// --- Sessions that never got a prompt -------------------------------------------------------

describe('a conversation that certainly never got a prompt', () => {
  type App = Awaited<ReturnType<typeof run>>

  /** What a claude tells that comes up for a conversation of its own and is sent nothing. */
  const comesUp = (app: App, conversation: string, hook = 0): void =>
    app.hook(hook, 'SessionStart', { source: 'startup', session_id: conversation })

  /** How claude ends when its terminal goes: it runs SessionEnd first. */
  function ends(app: App, started: Started, conversation: string, hook = 0, code = 129): void {
    app.hook(hook, 'SessionEnd', { reason: 'other', session_id: conversation })
    started.exit(code)
  }

  /** A run with one session. `meanwhile` is what happens while claude runs, then it is quit. */
  async function firstRun(
    meanwhile: (app: App, session: string) => void = comesUp,
    afterwards: (app: App, session: string, started: Started) => void = (app, session, started) =>
      ends(app, started, session),
  ) {
    const app = await run()
    const weather = await app.open('weather')
    const session = await app.create(weather)
    const started = await app.start(session)
    meanwhile(app, session)
    // The window closes first, which saves; claude ends after that, and quitting saves again.
    app.quit()
    afterwards(app, session, started)
    app.quit()
    return { weather, session }
  }

  /** The next run, in which claude refuses to resume: what the page is told then. */
  async function refusedAfterRestart(session: string): Promise<ResumeProblem | null> {
    const app = await run()
    const started = await app.start(session)
    expect(argsOf(started)[0]).toBe('--resume')
    ends(app, started, argsOf(started)[1] ?? '', 0, 1)
    return app.problem(session)
  }

  it('is saved as such once claude has ended, and told apart when it is refused', async () => {
    const { weather, session } = await firstRun()

    expect(savedSessions(weather.root)).toEqual([
      {
        id: session,
        claudeSessionId: session,
        title: 'Sitzung 1',
        folder: weather.root,
        unused: true,
      },
    ])
    await expect(refusedAfterRestart(session)).resolves.toEqual({ kind: 'unused' })
  })

  it.each<[string, (app: App, session: string) => void]>([
    [
      'claude has only reported to be idle, blocked or cleared, as at the trust dialog',
      (app, session) => {
        app.report(session, 'state=blocked:kind=permission')
        app.report(session, 'state=clear')
        app.report(session, 'state=idle')
        comesUp(app, session)
      },
    ],
    [
      'the report that claude is idle arrives after the hook',
      (app, session) => {
        comesUp(app, session)
        app.report(session, 'state=idle')
      },
    ],
    [
      'claude says that it has been waiting for a prompt',
      (app, session) => {
        comesUp(app, session)
        app.hook(0, 'Notification', { notification_type: 'idle_prompt', session_id: session })
      },
    ],
  ])('stays one if %s', async (_case, meanwhile) => {
    const { session } = await firstRun(meanwhile)

    await expect(refusedAfterRestart(session)).resolves.toEqual({ kind: 'unused' })
  })

  const prompt = (app: App, session: string): void =>
    app.hook(0, 'UserPromptSubmit', { session_id: session })

  it.each<[string, (app: App, session: string) => void]>([
    [
      'no hook has arrived at all, as with hooks disabled',
      (app, session) => app.report(session, 'state=idle'),
    ],
    [
      'claude has got a prompt',
      (app, session) => {
        comesUp(app, session)
        prompt(app, session)
      },
    ],
    [
      'only the report to the terminal tells of the prompt',
      (app, session) => {
        comesUp(app, session)
        app.report(session, 'state=working')
      },
    ],
    [
      'the report of work overtakes the hook of the start',
      (app, session) => {
        app.report(session, 'state=working')
        comesUp(app, session)
        app.report(session, 'state=idle')
      },
    ],
    [
      'the hook of a prompt overtakes that of the start',
      (app, session) => {
        prompt(app, session)
        comesUp(app, session)
      },
    ],
    [
      'a turn has finished',
      (app, session) => {
        comesUp(app, session)
        app.report(session, 'state=done')
      },
    ],
    [
      'a turn has failed',
      (app, session) => {
        comesUp(app, session)
        app.report(session, 'state=error')
      },
    ],
    [
      'a subagent works',
      (app, session) => {
        comesUp(app, session)
        app.report(session, 'state=working:id=agent-1')
      },
    ],
    [
      'any other hook tells of a turn',
      (app, session) => {
        comesUp(app, session)
        app.hook(0, 'Stop', { session_id: session })
      },
    ],
    [
      'the conversation has been cleared',
      (app, session) => {
        comesUp(app, session)
        app.hook(0, 'SessionEnd', { reason: 'clear', session_id: session })
        app.hook(0, 'SessionStart', { source: 'clear', session_id: id('a') })
      },
    ],
    [
      'only the end of a cleared conversation has arrived',
      (app, session) => {
        comesUp(app, session)
        app.hook(0, 'SessionEnd', { reason: 'clear', session_id: session })
      },
    ],
    [
      'only the start after a /clear has arrived',
      (app, session) => {
        comesUp(app, session)
        app.hook(0, 'SessionStart', { source: 'clear', session_id: id('a') })
      },
    ],
    [
      'claude has started another conversation',
      (app) => app.hook(0, 'SessionStart', { source: 'startup', session_id: id('b') }),
    ],
  ])('is not assumed if %s', async (_case, meanwhile) => {
    const { weather, session } = await firstRun(meanwhile)

    expect(savedSessions(weather.root)[0]).not.toHaveProperty('unused')
    await expect(refusedAfterRestart(session)).resolves.toEqual({ kind: 'not-resumed' })
  })

  it.each<[string, (app: App, session: string, started: Started) => void]>([
    // SIGKILL, a crash of claude, or hooks that have been switched off while it ran.
    ['no hook has told of its end', (_app, _session, started) => started.exit(137)],
    [
      'a report of work arrives after claude has ended',
      (app, session, started) => {
        ends(app, started, session)
        app.report(session, 'state=working')
      },
    ],
    [
      'a prompt is sent right before the quit',
      (app, session, started) => {
        prompt(app, session)
        ends(app, started, session)
      },
    ],
  ])('is not assumed if %s', async (_case, afterwards) => {
    const { weather, session } = await firstRun(comesUp, afterwards)

    expect(savedSessions(weather.root)[0]).not.toHaveProperty('unused')
    await expect(refusedAfterRestart(session)).resolves.toEqual({ kind: 'not-resumed' })
  })

  it('is not saved as such while claude runs, so that a crash leaves it unknown', async () => {
    // Nothing after the first save: as if the app had crashed with claude running.
    const { weather } = await firstRun(comesUp, () => {})
    expect(savedSessions(weather.root)).toHaveLength(1)
    expect(savedSessions(weather.root)[0]).not.toHaveProperty('unused')

    // The same, once claude has ended.
    rmSync(stateFile())
    const ended = await firstRun()
    expect(savedSessions(ended.weather.root)[0]).toHaveProperty('unused', true)
  })

  /** A session that the last run has saved as unused, started again. */
  async function restored(...unused: unknown[]) {
    const weather = folder('projects', 'weather')
    const extra = unused.length === 0 ? { unused: true } : { unused: unused[0] }
    save([keptIn(weather, { ...sessionAt('1', weather), ...extra })])
    const app = await run()
    return { app, weather, started: await app.start(id('1')) }
  }

  it('is not assumed for what an earlier version has saved', async () => {
    const { app, started } = await restored(undefined)

    ends(app, started, id('1'), 0, 1)

    await expect(app.problem(id('1'))).resolves.toEqual({ kind: 'not-resumed' })
  })

  it.each<[string, unknown, boolean]>([
    ['false', false, true],
    ['a text', 'true', false],
    ['a number', 1, false],
  ])('is not read from state.json if it says %s', async (_case, value, complete) => {
    const { app, started } = await restored(value)

    expect(app.loaded.notices.map(said).join(' ').includes('unbrauchbar')).toBe(!complete)
    // The session stays; only what could not be read is left out.
    expect(argsOf(started)).toEqual(['--resume', id('1')])
    ends(app, started, id('1'), 0, 1)
    await expect(app.problem(id('1'))).resolves.toEqual({ kind: 'not-resumed' })
  })

  it('needs the refusal itself to be heard of', async () => {
    const { app, weather, started } = await restored()

    // No SessionEnd: hooks are off now, so nothing tells what this claude has done.
    started.exit(1)
    app.quit()

    await expect(app.problem(id('1'))).resolves.toEqual({ kind: 'not-resumed' })
    expect(savedSessions(weather)[0]).not.toHaveProperty('unused')
  })

  it('stays one while a resume is under way, and over a quit after the refusal', async () => {
    const { app, weather, started } = await restored()
    app.quit()
    expect(savedSessions(weather)[0]).toHaveProperty('unused', true)

    ends(app, started, id('1'), 0, 1)
    app.quit()

    expect(savedSessions(weather)[0]).toHaveProperty('unused', true)
    await expect(app.problem(id('1'))).resolves.toEqual({ kind: 'unused' })
  })

  it.each<[string, (app: App) => void]>([
    ['reports to its terminal', (app) => app.report(id('1'), 'state=idle')],
    [
      'starts its session',
      (app) => app.hook(0, 'SessionStart', { source: 'resume', session_id: id('1') }),
    ],
    ['gets a prompt', (app) => app.hook(0, 'UserPromptSubmit', { session_id: id('1') })],
  ])('is none any more, and saved so at once, if a resumed claude %s', async (_case, does) => {
    const { app, weather, started } = await restored()
    app.quit()
    expect(savedSessions(weather)[0]).toHaveProperty('unused', true)
    vi.useFakeTimers()

    does(app)

    // Without a timer and without a quit: a crash must not leave the old word behind.
    expect(savedSessions(weather)[0]).not.toHaveProperty('unused')
    ends(app, started, id('1'), 0, 1)
    await expect(app.problem(id('1'))).resolves.not.toEqual({ kind: 'unused' })
  })

  it('is replaced by a new one, which can be one that never got a prompt again', async () => {
    const { app, weather, started } = await restored()
    ends(app, started, id('1'), 0, 1)

    await app.restart(id('1'), 'fresh')
    const fresh = await app.start(id('1'))
    const [option, conversation = ''] = argsOf(fresh)
    comesUp(app, conversation, 1)
    ends(app, fresh, conversation, 1)
    app.quit()

    expect(option).toBe('--session-id')
    expect(conversation).not.toBe(id('1'))
    await expect(app.problem(id('1'))).resolves.toBeNull()
    expect(savedSessions(weather)).toMatchObject([{ claudeSessionId: conversation, unused: true }])
  })

  it('is not replaced a second time if the new claude fails too', async () => {
    const { app, weather, started } = await restored()
    ends(app, started, id('1'), 0, 1)
    await expect(app.problem(id('1'))).resolves.toEqual({ kind: 'unused' })

    await app.restart(id('1'), 'fresh')
    const fresh = await app.start(id('1'))
    ends(app, fresh, argsOf(fresh)[1] ?? '', 1, 1)
    app.quit()

    expect(argsOf(fresh)[0]).toBe('--session-id')
    // Now the user is asked.
    await expect(app.problem(id('1'))).resolves.toEqual({ kind: 'not-resumed' })
    expect(savedSessions(weather)[0]).not.toHaveProperty('unused')
  })

  /** A new session whose claude is up when the page is loaded anew, and the next start. */
  async function reloaded() {
    const app = await run()
    const weather = await app.open('weather')
    const session = await app.create(weather)
    const running = await app.start(session)
    comesUp(app, session)
    app.service.pageGone()
    return { app, session, running, next: app.start(session) }
  }

  it('is still known after the page is loaded anew', async () => {
    const { app, session, running, next } = await reloaded()

    // The old claude ends: nothing of it counts for the status any more, but it does here.
    ends(app, running, session)
    const resumed = await next
    ends(app, resumed, session, 1, 1)

    expect(argsOf(resumed)).toEqual(['--resume', session])
    await expect(app.problem(session)).resolves.toEqual({ kind: 'unused' })
  })

  it('is none if the claude of the page before still tells of a prompt', async () => {
    const { app, session, running, next } = await reloaded()

    prompt(app, session)
    ends(app, running, session)
    const resumed = await next
    ends(app, resumed, session, 1, 1)

    await expect(app.problem(session)).resolves.toEqual({ kind: 'not-resumed' })
  })
})

// --- The UI ---------------------------------------------------------------------------------

describe('claude store: sessions from before', () => {
  const projects = ['a', 'b'].map((name) => ({ id: name, root: `/dev/${name}`, name }))
  type Bridge<Api> = { [Key in keyof Api]: ReturnType<typeof vi.fn> & Api[Key] }
  let bridge: Bridge<ClaudeApi>
  let exit: (event: TerminalExit) => void
  let kept: Record<string, KeptClaudeSessions>
  /** How the starts end, by session: they run unless a test says otherwise. */
  let failing: Set<string>
  let problems: Record<string, ResumeProblem | null>

  beforeEach(() => {
    displays.length = 0
    exit = () => {}
    failing = new Set()
    problems = {}
    kept = {
      a: {
        sessions: [
          { id: 'one', title: 'Sitzung 1' },
          { id: 'two', title: 'Diagramme' },
        ],
        activeId: 'two',
      },
      b: { sessions: [{ id: 'other', title: 'Sitzung 1' }], activeId: 'other' },
    }
    setActivePinia(createPinia())
    bridge = {
      create: vi.fn(
        async (): Promise<CreatedClaudeSession> => ({
          status: 'created',
          session: { id: 'new', title: 'Sitzung 2' },
        }),
      ),
      start: vi.fn(async (sessionId: string) => {
        if (failing.has(sessionId)) throw new Error('no')
        return { title: 'Claude' }
      }),
      rename: vi.fn(async (_id: string, title: string) => title),
      close: vi.fn(async () => true),
      reportProgramStatus: vi.fn(),
      onStatusChanged: vi.fn(() => () => {}),
      list: vi.fn(async (projectId: string) => kept[projectId] ?? { sessions: [], activeId: null }),
      activate: vi.fn(),
      problem: vi.fn(async (sessionId: string) => problems[sessionId] ?? null),
      restart: vi.fn(async () => {}),
      reportFrontProject: vi.fn(),
      onRevealRequested: vi.fn(() => () => {}),
      createInCopy: vi.fn(),
      copies: vi.fn(async () => ({ own: null, sessions: {} })),
      openCopy: vi.fn(),
      onCopyNotice: vi.fn(() => () => {}),
    } as Bridge<ClaudeApi>
    const terminal: Partial<TerminalApi> = {
      confirmCloseProject: async () => 'close',
      write: () => {},
      resize: () => {},
      acknowledge: () => {},
      onData: () => () => {},
      onExit: (listener) => {
        exit = listener
        return () => {}
      },
    }
    vi.stubGlobal('window', {
      endurance: { claude: bridge, terminal, projects: { close: async () => {} } },
    })
    useProjectsStore().show(projects)
  })

  const store = () => useClaudeStore()
  const tabs = (project = 'a') => store().stateOf(project)?.tabs ?? []
  const tab = (name: string, project = 'a') => {
    const found = tabs(project).find((each) => each.id === name)
    expect(found, `tab ${name}`).toBeDefined()
    return found as NonNullable<typeof found>
  }
  async function loaded(): Promise<void> {
    store()
    await settle()
  }
  const end = (name: string, code: number, project = 'a'): void =>
    exit({ id: tab(name, project).terminalId, exitCode: code, signal: null })

  it('shows them as tabs and starts them all, also those of projects behind', async () => {
    await loaded()

    expect(tabs().map((each) => [each.title, each.status])).toEqual([
      ['Sitzung 1', 'running'],
      ['Diagramme', 'running'],
    ])
    expect(tabs('b').map((each) => each.title)).toEqual(['Sitzung 1'])
    expect(bridge.start.mock.calls.map(([sessionId]) => sessionId)).toEqual([
      'one',
      'two',
      'other',
    ])
    expect(store().stateOf('a')?.activeId).toBe('two')
    // Nothing the user did: the cursor stays where it is.
    expect(store().stateOf('a')?.focusRequests).toBe(0)
    expect(bridge.create).not.toHaveBeenCalled()
  })

  it('asks once per project, and again for one that was closed and opened again', async () => {
    await loaded()
    useProjectsStore().activate('b')
    await settle()
    expect(bridge.list.mock.calls).toEqual([['a'], ['b']])

    kept.b = { sessions: [], activeId: null }
    await useProjectsStore().close('b')
    useProjectsStore().show([projects[1] as Project])
    await settle()

    expect(bridge.list.mock.calls).toEqual([['a'], ['b'], ['b']])
    expect(tabs('b')).toEqual([])
    expect(tabs()).toHaveLength(2)
  })

  it('tells the main process which session of a project is in front', async () => {
    await loaded()
    bridge.activate.mockClear()

    store().activate('a', 'one')
    await settle()
    await store().createSession('a')
    await settle()
    await store().close('a', 'new')
    await settle()

    expect(bridge.activate.mock.calls).toEqual([['one'], ['new'], ['two']])
  })

  it('says if they cannot be loaded', async () => {
    bridge.list.mockRejectedValue(new Error('no'))

    await loaded()

    expect(said(store().stateOf('a')?.error)).toBe(
      'Die Claude-Sitzungen vom letzten Mal konnten nicht geladen werden.',
    )
  })

  it('asks what happened when one ends, and keeps it with its tab', async () => {
    problems.one = { kind: 'not-resumed' }
    await loaded()
    expect(tab('one').problem).toBeNull()

    end('one', 1)
    await settle()

    expect(tab('one')).toMatchObject({ status: 'exited', problem: { kind: 'not-resumed' } })
    expect(tab('two').problem).toBeNull()
  })

  it('says why one could not be started, also if the main process has no reason', async () => {
    failing = new Set(['one', 'two'])
    problems.one = { kind: 'folder-gone', folder: '/dev/gone' }

    await loaded()

    expect(tab('one').problem).toEqual({ kind: 'folder-gone', folder: '/dev/gone' })
    expect(tab('two')).toMatchObject({ status: 'failed', problem: { kind: 'not-started' } })
    expect(tab('other', 'b').problem).toBeNull()
  })

  it('asks about a session that is new, too, so that it can be continued (IDE-191)', async () => {
    await loaded()
    await store().createSession('a')
    await settle()
    end('one', 1)
    await settle()

    end('new', 1)
    await settle()

    expect(bridge.problem.mock.calls).toEqual([['one'], ['new']])
    expect(tab('new', 'a').problem).toEqual({ kind: 'ended' })
  })

  it('starts one again in a new terminal, which gets the cursor', async () => {
    problems.two = { kind: 'not-resumed' }
    await loaded()
    end('two', 1)
    await settle()
    const before = tab('two').terminalId
    const old = store().displayOf('two') as FakeDisplay
    bridge.start.mockClear()

    await store().restart('a', 'two', 'fresh')
    await settle()

    expect(bridge.restart).toHaveBeenCalledExactlyOnceWith('two', 'fresh')
    expect(tab('two')).toMatchObject({ status: 'running', problem: null, exitCode: null })
    expect(tab('two').terminalId).not.toBe(before)
    expect(bridge.start).toHaveBeenCalledExactlyOnceWith('two', tab('two').terminalId, size)
    expect(old.disposed).toBe(true)
    expect(store().displayOf('two')).not.toBe(old)
    expect(store().stateOf('a')?.focusRequests).toBe(1)
    expect(tabs().map((each) => each.id)).toEqual(['one', 'two'])
  })

  it('asks only once, however often it is told to start again', async () => {
    problems.two = { kind: 'not-resumed' }
    await loaded()
    end('two', 1)
    await settle()

    await Promise.all([
      store().restart('a', 'two', 'resume'),
      store().restart('a', 'two', 'resume'),
    ])

    expect(bridge.restart).toHaveBeenCalledOnce()
  })

  it('keeps the reason if it cannot be started again', async () => {
    problems.two = { kind: 'not-resumed' }
    await loaded()
    end('two', 1)
    await settle()
    bridge.restart.mockRejectedValueOnce(new Error('no'))
    bridge.start.mockClear()

    await store().restart('a', 'two', 'resume')

    expect(tab('two').problem).toEqual({ kind: 'not-resumed' })
    expect(said(store().stateOf('a')?.error)).toBe(
      'Die Claude-Sitzung konnte nicht neu gestartet werden.',
    )
    expect(bridge.start).not.toHaveBeenCalled()
  })

  it('starts nothing for a session that is closed meanwhile', async () => {
    problems.two = { kind: 'not-resumed' }
    await loaded()
    end('two', 1)
    await settle()
    let answer = (): void => {}
    bridge.restart.mockImplementationOnce(() => new Promise<void>((done) => (answer = done)))
    bridge.start.mockClear()

    const restarting = store().restart('a', 'two', 'resume')
    await store().close('a', 'two')
    answer()
    await restarting

    expect(bridge.restart).toHaveBeenCalledOnce()
    expect(bridge.start).not.toHaveBeenCalled()
    expect(tabs().map((each) => each.id)).toEqual(['one'])
  })

  describe('whose conversation never got a prompt', () => {
    /** The session in front of project "a" is refused once, as one without a prompt. */
    async function refused(name = 'two', project = 'a'): Promise<void> {
      problems[name] = { kind: 'unused' }
      end(name, 1, project)
      await settle()
    }

    it('begins a new one without a word and without the cursor', async () => {
      await loaded()
      const before = tab('two').terminalId
      const old = store().displayOf('two') as FakeDisplay
      bridge.start.mockClear()

      await refused()

      expect(bridge.restart).toHaveBeenCalledExactlyOnceWith('two', 'fresh')
      expect(tab('two')).toMatchObject({ status: 'running', problem: null, exitCode: null })
      expect(tab('two').terminalId).not.toBe(before)
      expect(bridge.start).toHaveBeenCalledExactlyOnceWith('two', tab('two').terminalId, size)
      expect(old.disposed).toBe(true)
      expect(store().stateOf('a')?.focusRequests).toBe(0)
      expect(store().stateOf('a')?.error).toBeNull()
    })

    it('gives the cursor to the new terminal if the old one had it', async () => {
      await loaded()
      Object.assign(store().displayOf('two') as FakeDisplay, { focused: true })

      await refused()

      expect(tab('two').status).toBe('running')
      expect(store().stateOf('a')?.focusRequests).toBe(1)
    })

    it('does so in a project behind too', async () => {
      await loaded()

      await refused('other', 'b')

      expect(bridge.restart).toHaveBeenCalledExactlyOnceWith('other', 'fresh')
      expect(tab('other', 'b')).toMatchObject({ status: 'running', problem: null })
    })

    it('shows the notice if the new one cannot be set up', async () => {
      await loaded()
      bridge.restart.mockRejectedValueOnce(new Error('no'))
      bridge.start.mockClear()

      await refused()

      expect(tab('two').problem).toEqual({ kind: 'not-resumed' })
      expect(said(store().stateOf('a')?.error)).toBe(
        'Die Claude-Sitzung konnte nicht neu gestartet werden.',
      )
      expect(bridge.start).not.toHaveBeenCalled()
    })

    it('starts nothing for one that is closed meanwhile', async () => {
      await loaded()
      let answer = (): void => {}
      bridge.restart.mockImplementationOnce(() => new Promise<void>((done) => (answer = done)))
      bridge.start.mockClear()

      await refused()
      expect(bridge.restart).toHaveBeenCalledOnce()
      await store().close('a', 'two')
      answer()
      await settle()

      expect(bridge.start).not.toHaveBeenCalled()
    })
  })
})
