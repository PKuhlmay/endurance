// The main-process side of the Claude sessions. No claude runs here: the terminal host is a fake
// that records what it was asked to start.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findClaude } from '../../src/main/claude/program'
import type { HookService } from '../../src/main/claude/status/hook-service'
import { registerClaudeHandlers, type ClaudeService } from '../../src/main/claude/service'
import { createSessionTracking, type SessionTracking } from '../../src/main/claude/session-tracking'
import type { UserEnvironment } from '../../src/main/environment'
import { setMainLocale } from '../../src/main/i18n'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { createProjectRegistry, type ProjectRegistry } from '../../src/main/projects/registry'
import type { TerminalHost, TerminalRequest } from '../../src/main/terminal/host'
import type { Program } from '../../src/main/terminal/programs'
import type { PtyExit, PtySession } from '../../src/main/terminal/pty-service'
import {
  claudeChannels,
  cleanSessionTitle,
  type CreatedClaudeSession,
} from '../../src/shared/claude'
import { programStatusLimit, type ClaudeStatusChange } from '../../src/shared/claude-status'
import type { Project } from '../../src/shared/projects'
import { claudeFile, pathOf, writeFakeClaude } from './fake-claude'
import { onWindows } from './mac-only'

const first = '11111111-1111-4111-8111-111111111111'
const second = '22222222-2222-4222-8222-222222222222'
const size = { cols: 80, rows: 24 }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

let box: string
let registry: ProjectRegistry
let weather: Project
let cash: Project
let calls: Map<string, { guards: Guard<unknown>[]; run: (...args: never[]) => unknown }>
let service: ClaudeService
/** What the terminal host was asked to start, in the order asked. */
let started: { request: TerminalRequest; program: Program }[]
let close: ReturnType<typeof vi.fn<TerminalHost['close']>>
let userPath: string
let refreshedPath: string
let refreshes: number
/** What reading the profile waits for. */
let refreshTakes: () => Promise<void>
/** The one-way messages that the page can send. */
let messages: Map<string, { guards: Guard<unknown>[]; run: (...args: never[]) => unknown }>
/** The changes of status that went to the page. */
let sent: ClaudeStatusChange[]
/** The hooks that were set up: what arrives at one, and whether it has been released. */
let hooked: { settingsFile: string; deliver: (payload: unknown) => void; released: boolean }[]
let hooksFail: boolean
/** The terminal is closed before the program runs. */
let failStart: boolean
/** The terminal host fails before it asks for the program at all (the environment cannot be read). */
let failBeforeProgram = false
/** Ends the programs of the terminals, by the order started. */
let ends: ((exit: PtyExit) => void)[]
/** What the service notes about the sessions besides their records (IDE-187). */
let tracking: SessionTracking

/** While set, setting up hooks waits for it: a start that stands between `prepare` and the spawn. */
let hooksGate: Promise<void> | null = null
/** How many times setting up hooks has been asked for, also while it waits. */
let hooksAsked = 0

const hooks: HookService = {
  async open(deliver) {
    hooksAsked++
    await hooksGate
    if (hooksFail) throw new Error('no hooks')
    const each = { settingsFile: `/hooks/${hooked.length}.json`, deliver, released: false }
    hooked.push(each)
    return { settingsFile: each.settingsFile, release: () => void (each.released = true) }
  },
  dispose: () => {},
}

const environmentWith = (PATH: string): UserEnvironment => ({
  env: { PATH, CLAUDE_CONFIG_DIR: '/mine' },
  shell: '/bin/zsh',
  source: 'login-shell',
  failure: null,
})

/** A file called `claude` in a folder of its own below the box. */
function install(folder: string, mode = 0o755): string {
  return writeFakeClaude(join(box, folder), mode)
}

beforeEach(async () => {
  // `.native` also expands the short names of Windows (RUNNER~1), as the registry does.
  box = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-claude-')))
  registry = createProjectRegistry()
  for (const name of ['weather', 'cash']) mkdirSync(join(box, name))
  weather = await registry.open(join(box, 'weather'))
  cash = await registry.open(join(box, 'cash'))
  install('bin')
  userPath = pathOf(join(box, 'bin'), join(box, 'usr-bin'))
  refreshedPath = userPath
  refreshes = 0
  refreshTakes = async () => {}
  started = []
  close = vi.fn<TerminalHost['close']>(async () => true)
  calls = new Map()
  messages = new Map()
  sent = []
  hooked = []
  hooksFail = false
  hooksGate = null
  hooksAsked = 0
  failStart = false
  failBeforeProgram = false
  ends = []
  tracking = createSessionTracking()
  service = registerClaudeHandlers(
    {
      ipc: {
        handle: (channel: string, guards: unknown, run: unknown) =>
          calls.set(channel, { guards, run } as never),
        on: (channel: string, guards: unknown, run: unknown) =>
          messages.set(channel, { guards, run } as never),
      } as unknown as IpcRegistrar,
      send: (channel, payload) => {
        expect(channel).toBe(claudeChannels.statusChanged)
        sent.push(payload as ClaudeStatusChange)
      },
      projects: registry,
    },
    {
      hooks,
      removal: { confirm: async () => false, trash: async () => {} },
      keep: () => () => {},
      terminals: {
        start: async (request, describeProgram) => {
          if (failBeforeProgram) throw new Error('The environment could not be read')
          const program = await describeProgram(environmentWith(userPath))
          if (failStart) throw new Error('The terminal was closed before it started')
          started.push({ request, program })
          return {
            onExit: (listener: (exit: PtyExit) => void) => {
              ends.push(listener)
              return () => {}
            },
          } as unknown as PtySession
        },
        close,
      },
      environment: async () => environmentWith(userPath),
      refreshEnvironment: async () => {
        refreshes++
        await refreshTakes()
        userPath = refreshedPath
        return environmentWith(userPath)
      },
      tracking,
    },
  )
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

function accepts(channel: string, ...args: unknown[]): boolean {
  const found = calls.get(channel)
  return (
    found !== undefined &&
    found.guards.length === args.length &&
    found.guards.every((guard, index) => guard(args[index]))
  )
}

async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  expect(accepts(channel, ...args), `${channel} accepts the arguments`).toBe(true)
  return calls.get(channel)?.run(...(args as never[]))
}

async function create(project = weather): Promise<{ id: string; title: string }> {
  const result = (await invoke(claudeChannels.create, project.id)) as CreatedClaudeSession
  expect(result.status).toBe('created')
  if (result.status !== 'created') throw new Error('not created')
  return result.session
}

describe('what the page can ask for', () => {
  it('is creating, starting, renaming, closing and continuing sessions', () => {
    expect([...calls.keys()].sort()).toEqual([
      'claude:close',
      'claude:copies',
      'claude:create',
      'claude:create-in-copy',
      'claude:list',
      'claude:open-copy',
      'claude:problem',
      'claude:remove-copy',
      'claude:rename',
      'claude:restart',
      'claude:start',
    ])
    expect([...messages.keys()].sort()).toEqual([
      'claude:activate',
      'claude:report-program-status',
    ])
  })

  it('names a project or a session, never a program, an argument or a folder', () => {
    expect(accepts(claudeChannels.create, 'project')).toBe(true)
    expect(accepts(claudeChannels.create, 'project', '/somewhere')).toBe(false)
    expect(accepts(claudeChannels.create, 7)).toBe(false)
    expect(accepts(claudeChannels.createInCopy, 'project', 'charts')).toBe(true)
    expect(accepts(claudeChannels.createInCopy, 'project')).toBe(false)
    expect(accepts(claudeChannels.createInCopy, 'project', 'charts', '/somewhere')).toBe(false)
    expect(accepts(claudeChannels.copies, 'project')).toBe(true)
    expect(accepts(claudeChannels.openCopy, first)).toBe(true)
    expect(accepts(claudeChannels.openCopy, '/somewhere')).toBe(false)
    expect(accepts(claudeChannels.removeCopy, 'project', 'charts')).toBe(true)
    expect(accepts(claudeChannels.removeCopy, 'project')).toBe(false)
    expect(accepts(claudeChannels.removeCopy, 'project', 'charts', '/somewhere')).toBe(false)
    expect(accepts(claudeChannels.removeCopy, 'project', 7)).toBe(false)
    expect(accepts(claudeChannels.start, first, second, size)).toBe(true)
    expect(accepts(claudeChannels.start, first, second, size, '--dangerously')).toBe(false)
    expect(accepts(claudeChannels.start, first, second, { ...size, cwd: '/' })).toBe(false)
    expect(accepts(claudeChannels.start, '--resume', second, size)).toBe(false)
    expect(accepts(claudeChannels.start, first, 'not-a-uuid', size)).toBe(false)
    expect(accepts(claudeChannels.rename, first, 'Diagramme')).toBe(true)
    expect(accepts(claudeChannels.rename, first, 7)).toBe(false)
    expect(accepts(claudeChannels.rename, first, 'x'.repeat(1001))).toBe(false)
    expect(accepts(claudeChannels.close, first)).toBe(true)
    expect(accepts(claudeChannels.close, 'x')).toBe(false)
  })
})

describe('finding claude', () => {
  it('takes the first folder of PATH that has it as a program', async () => {
    mkdirSync(join(box, 'folder', claudeFile), { recursive: true })
    // Windows has no permission bit that makes a file no program.
    if (!onWindows) install('plain', 0o644)
    const found = install('good')
    install('later')
    const path = ['missing', 'folder', 'plain', 'good', 'later'].map((each) => join(box, each))

    await expect(findClaude(pathOf(...path))).resolves.toBe(found)
  })

  it('never looks in a folder that depends on where one is', async () => {
    install('relative')
    const before = process.cwd()
    process.chdir(box)
    try {
      await expect(findClaude(`relative${delimiter}.${delimiter}`)).resolves.toBeNull()
      process.chdir(join(box, 'relative'))
      await expect(findClaude(`.${delimiter}${delimiter}`)).resolves.toBeNull()
      await expect(findClaude(join(box, 'relative'))).resolves.not.toBeNull()
    } finally {
      process.chdir(before)
    }
  })

  it.each([undefined, '', '/nowhere'])('finds nothing in %j', async (path) => {
    await expect(findClaude(path)).resolves.toBeNull()
  })
})

describe('a new session', () => {
  it('gets an id of its own and a numbered name, per project, and starts nothing', async () => {
    const one = await create()
    const two = await create()
    const other = await create(cash)

    expect(one.id).toMatch(uuid)
    expect(new Set([one.id, two.id, other.id]).size).toBe(3)
    expect([one.title, two.title, other.title]).toEqual(['Sitzung 1', 'Sitzung 2', 'Sitzung 1'])
    expect(started).toEqual([])
  })

  it('takes the lowest number that is free again', async () => {
    const one = await create()
    await create()

    await invoke(claudeChannels.close, one.id)

    await expect(create()).resolves.toMatchObject({ title: 'Sitzung 1' })
  })

  it('is named in the language of the app, and keeps that name when the language changes', async () => {
    const german = await create()
    setMainLocale('en')
    try {
      const one = await create()
      const two = await create()

      expect([one.title, two.title]).toEqual(['Session 1', 'Session 2'])
      await expect(invoke(claudeChannels.rename, german.id, ' ')).resolves.toBe('Sitzung 1')
    } finally {
      setMainLocale('de')
    }
  })

  it('does not read the profile again while claude is there', async () => {
    await create()

    expect(refreshes).toBe(0)
  })

  it('reports that claude is not installed, after reading the profile again', async () => {
    userPath = refreshedPath = '/nowhere'

    await expect(invoke(claudeChannels.create, weather.id)).resolves.toEqual({
      status: 'not-installed',
    })
    expect(refreshes).toBe(1)
  })

  it('starts one login shell for attempts at the same time, and a new one for a retry at once (IDE-187)', async () => {
    userPath = refreshedPath = '/nowhere'
    // A login shell takes its time, long enough for all five to ask for it.
    refreshTakes = () => new Promise((resolve) => setTimeout(resolve, 200))

    const attempts = Array.from({ length: 5 }, () => invoke(claudeChannels.create, weather.id))
    for (const attempt of attempts) {
      await expect(attempt).resolves.toEqual({ status: 'not-installed' })
    }
    expect(refreshes).toBe(1)

    // Installed right after that: "Erneut versuchen" must find it, however soon it is pressed.
    install('late')
    refreshedPath = join(box, 'late')
    await expect(create()).resolves.toMatchObject({ title: 'Sitzung 1' })
    expect(refreshes).toBe(2)
  })

  it('finds a claude that has been installed since, in a folder new to PATH', async () => {
    userPath = '/nowhere'
    install('new')
    refreshedPath = join(box, 'new')

    await expect(create()).resolves.toMatchObject({ title: 'Sitzung 1' })
  })

  it('refuses a project that is not open', async () => {
    await expect(invoke(claudeChannels.create, 'unknown')).rejects.toThrow(/not open/)
  })
})

describe('starting a session', () => {
  it('runs the found claude in the project folder, with the session id', async () => {
    const session = await create()

    await expect(invoke(claudeChannels.start, session.id, first, size)).resolves.toEqual({
      title: 'Claude',
    })

    expect(started).toHaveLength(1)
    expect(started[0]?.request).toEqual({ projectId: weather.id, id: first, size })
    const program = started[0]?.program
    expect(program).toMatchObject({
      file: join(box, 'bin', claudeFile),
      args: ['--session-id', session.id, '--settings', '/hooks/0.json'],
      cwd: weather.root,
    })
    // The user's environment as it is: nothing is added, nothing of it is taken away.
    expect(program?.env).toBeUndefined()
    expect(program?.graceMs).toBe(5000)
    expect(program?.claudeSession?.()).toBe('Sitzung 1')
  })

  it('happens once: the session id cannot be used again', async () => {
    const session = await create()
    await invoke(claudeChannels.start, session.id, first, size)

    await expect(invoke(claudeChannels.start, session.id, second, size)).rejects.toThrow(
      /already/,
    )
    expect(started).toHaveLength(1)
  })

  it('can be tried again if it failed', async () => {
    const session = await create()
    const installed = userPath
    userPath = '/nowhere'
    await expect(invoke(claudeChannels.start, session.id, first, size)).rejects.toThrow(
      /not installed/,
    )

    userPath = installed
    await invoke(claudeChannels.start, session.id, second, size)

    expect(started.map(({ request }) => request.id)).toEqual([second])
  })

  it('refuses a session that there is none of', async () => {
    await expect(invoke(claudeChannels.start, first, second, size)).rejects.toThrow(/No such/)
    expect(started).toEqual([])
  })

  // IDE-150: two claude with one session id would write one conversation twice.
  it('never runs two claude for one session, if the page is loaded anew while a start is under way', async () => {
    const session = await create()
    let open = (): void => {}
    hooksGate = new Promise<void>((resolve) => (open = resolve))
    const old = invoke(claudeChannels.start, session.id, first, size)
    old.catch(() => {})
    await vi.waitFor(() => expect(hooksAsked).toBe(1))

    service.pageGone()
    const next = invoke(claudeChannels.start, session.id, second, size)
    next.catch(() => {})
    open()

    await expect(old).rejects.toThrow(/gone/)
    await expect(next).resolves.toEqual({ title: 'Claude' })
    expect(started.map(({ request }) => request.id)).toEqual([second])
    // What the old start had set up is let go.
    expect(hooked.filter(({ released }) => !released)).toHaveLength(1)
  })

  it('waits for a claude of before even if the start in between failed at once', async () => {
    const third = '33333333-3333-4333-8333-333333333333'
    const session = await create()
    await invoke(claudeChannels.start, session.id, first, size)
    service.pageGone()
    failBeforeProgram = true
    await expect(invoke(claudeChannels.start, session.id, second, size)).rejects.toThrow(/environment/)
    failBeforeProgram = false

    const next = invoke(claudeChannels.start, session.id, third, size)
    next.catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 50))

    // The first claude has not ended: no second one beside it.
    expect(started.map(({ request }) => request.id)).toEqual([first])
    // Everything that listens for the end of the first program: the status and the service.
    for (const end of ends) end({ exitCode: 0, signal: null })
    await next
    expect(started.map(({ request }) => request.id)).toEqual([first, third])
  })

  it('does not start claude for a session that was closed while its start is under way', async () => {
    const session = await create()
    let open = (): void => {}
    hooksGate = new Promise<void>((resolve) => (open = resolve))
    const starting = invoke(claudeChannels.start, session.id, first, size)
    starting.catch(() => {})
    await vi.waitFor(() => expect(hooksAsked).toBe(1))

    await expect(invoke(claudeChannels.close, session.id)).resolves.toBe(true)
    open()

    await expect(starting).rejects.toThrow(/gone/)
    expect(started).toEqual([])
    expect(hooked.every(({ released }) => released)).toBe(true)
  })
})

describe('renaming a session', () => {
  it('changes the name that the app asks by', async () => {
    const session = await create()
    await invoke(claudeChannels.start, session.id, first, size)

    await expect(invoke(claudeChannels.rename, session.id, '  Diagramme  ')).resolves.toBe(
      'Diagramme',
    )

    expect(started[0]?.program.claudeSession?.()).toBe('Diagramme')
  })

  it('keeps the old name if nothing is left of the new one', async () => {
    const session = await create()

    await expect(invoke(claudeChannels.rename, session.id, ' \n\t ')).resolves.toBe('Sitzung 1')
  })

  it('makes one short line of any name', () => {
    expect(cleanSessionTitle(' a\r\nb\tc\u0007\u009b ')).toBe('a b c')
    expect(cleanSessionTitle('x'.repeat(80))).toBe('x'.repeat(60))
  })
})

describe('closing a session', () => {
  it('closes its terminal, which asks, and keeps it if the user says so', async () => {
    const session = await create()
    await invoke(claudeChannels.start, session.id, first, size)
    close.mockResolvedValueOnce(false)

    await expect(invoke(claudeChannels.close, session.id)).resolves.toBe(false)

    expect(close).toHaveBeenCalledExactlyOnceWith(first)
    await expect(invoke(claudeChannels.rename, session.id, 'still there')).resolves.toBe(
      'still there',
    )

    await expect(invoke(claudeChannels.close, session.id)).resolves.toBe(true)
    await expect(invoke(claudeChannels.rename, session.id, 'gone')).rejects.toThrow(/No such/)
  })

  it('needs no terminal for a session that never started', async () => {
    const session = await create()

    await expect(invoke(claudeChannels.close, session.id)).resolves.toBe(true)

    expect(close).not.toHaveBeenCalled()
    await expect(invoke(claudeChannels.rename, session.id, 'gone')).rejects.toThrow(/No such/)
  })

  it('is fine with a session that is gone already', async () => {
    await expect(invoke(claudeChannels.close, first)).resolves.toBe(true)
  })

  it('leaves nothing noted about a session that is closed (IDE-187)', async () => {
    const session = await create()
    await invoke(claudeChannels.start, session.id, first, size)
    expect(tracking.size()).toBeGreaterThan(0)

    await invoke(claudeChannels.close, session.id)

    expect(tracking.size()).toBe(0)
  })

  it('leaves nothing noted about the sessions of a project that closes (IDE-187)', async () => {
    const one = await create()
    const other = await create(cash)
    await invoke(claudeChannels.start, one.id, first, size)
    await invoke(claudeChannels.start, other.id, second, size)
    const both = tracking.size()

    registry.close(weather.id)

    // What belongs to the other project stays, and what belongs to this one goes.
    expect(tracking.size()).toBeGreaterThan(0)
    expect(tracking.size()).toBeLessThan(both)
    registry.close(cash.id)
    expect(tracking.size()).toBe(0)
  })

  it('drops the sessions of a project that closes, and only those', async () => {
    const one = await create()
    const other = await create(cash)

    registry.close(weather.id)

    await expect(invoke(claudeChannels.rename, one.id, 'x')).rejects.toThrow(/No such/)
    await expect(invoke(claudeChannels.rename, other.id, 'x')).resolves.toBe('x')
  })

  it('keeps the sessions when the page that showed them is gone', async () => {
    const one = await create()

    service.pageGone()

    await expect(invoke(claudeChannels.rename, one.id, 'x')).resolves.toBe('x')
    await expect(create()).resolves.toMatchObject({ title: 'Sitzung 1' })
  })
})

describe('the status of a session', () => {
  const phases = (): string[] => sent.map(({ current }) => current.phase)

  async function running(): Promise<string> {
    const { id } = await create()
    await invoke(claudeChannels.start, id, first, size)
    return id
  }

  /** What the page sends, if the guards let it through. */
  function report(...args: unknown[]): boolean {
    const found = messages.get(claudeChannels.reportProgramStatus)
    const passes =
      found?.guards.length === args.length &&
      found.guards.every((guard, index) => guard(args[index]))
    if (passes) found.run(...(args as never[]))
    return passes
  }

  const hookEvent = (name: string, fields: object = {}): object => ({
    hook_event_name: name,
    session_id: first,
    ...fields,
  })

  it('is there from the moment the session is, and the main process can read it', async () => {
    const { id } = await create()

    expect(service.status.list()).toMatchObject([
      { sessionId: id, projectId: weather.id, status: { phase: 'starting' } },
    ])
    expect(sent).toEqual([])
  })

  it('follows what the terminal reports, and tells the page and the main process', async () => {
    const id = await running()
    const heard: ClaudeStatusChange[] = []
    service.status.onChange((change) => heard.push(change))

    expect(report(id, 'state=blocked:app=claude-code:kind=question')).toBe(true)

    expect(sent).toEqual([
      {
        sessionId: id,
        projectId: weather.id,
        previous: { phase: 'starting', waitingReason: null, errorType: null },
        current: { phase: 'waiting', waitingReason: 'question', errorType: null },
      },
    ])
    expect(heard).toEqual(sent)
  })

  it('takes a report only for a session, of limited size, and ignores junk', async () => {
    const id = await running()

    expect(report('weather', 'state=working')).toBe(false)
    expect(report(id, 7)).toBe(false)
    expect(report(id, 'state=working', 'more')).toBe(false)
    expect(report(id, `state=working:msg=${'A'.repeat(programStatusLimit)}`)).toBe(false)
    expect(report(id, 'state=sleeping')).toBe(true)
    expect(report(second, 'state=working')).toBe(true)
    expect(sent).toEqual([])
  })

  it('follows the hooks of the session, and keeps claude\'s own id', async () => {
    const id = await running()

    hooked[0]?.deliver(hookEvent('SessionStart', { source: 'startup' }))
    hooked[0]?.deliver({ nonsense: true })
    hooked[0]?.deliver(hookEvent('UserPromptSubmit'))

    expect(phases()).toEqual(['idle', 'working'])
    expect(service.status.get(id)?.claudeSessionId).toBe(first)
  })

  it('gives each session hooks of its own', async () => {
    const one = await running()
    const other = await create(cash)
    await invoke(claudeChannels.start, other.id, second, size)

    hooked[1]?.deliver(hookEvent('UserPromptSubmit'))

    expect(started.map(({ program }) => program.args.at(-1))).toEqual([
      '/hooks/0.json',
      '/hooks/1.json',
    ])
    expect(sent.map(({ sessionId, projectId }) => [sessionId, projectId])).toEqual([
      [other.id, cash.id],
    ])
    expect(service.status.get(one)?.status.phase).toBe('starting')
  })

  it('has ended once claude has, whatever its hooks said, and only then do they go', async () => {
    await running()
    hooked[0]?.deliver(hookEvent('UserPromptSubmit'))
    expect(hooked[0]?.released).toBe(false)

    ends[0]?.({ exitCode: 0, signal: 9 })

    expect(phases()).toEqual(['working', 'ended'])
    expect(hooked[0]?.released).toBe(true)
  })

  it('keeps the hooks of a closed session until claude has ended, for SessionEnd', async () => {
    const id = await running()

    await invoke(claudeChannels.close, id)

    expect(phases()).toEqual(['ended'])
    expect(service.status.get(id)).toBeUndefined()
    expect(hooked[0]?.released).toBe(false)
    // Hooks of a session that is gone are normal.
    hooked[0]?.deliver(hookEvent('SessionEnd', { reason: 'other' }))
    ends[0]?.({ exitCode: 129, signal: null })
    expect(phases()).toEqual(['ended'])
    expect(hooked[0]?.released).toBe(true)
  })

  it('keeps a session that the user keeps', async () => {
    const id = await running()
    close.mockResolvedValueOnce(false)

    await invoke(claudeChannels.close, id)

    expect(service.status.get(id)?.status.phase).toBe('starting')
  })

  it('goes with its project, and starts over with the page', async () => {
    const one = await create()
    const other = await create(cash)

    registry.close(weather.id)

    expect(sent.map(({ sessionId }) => sessionId)).toEqual([one.id])
    service.pageGone()
    expect(sent.map(({ sessionId }) => sessionId)).toEqual([one.id, other.id])
    expect(service.status.list()).toMatchObject([
      { sessionId: other.id, status: { phase: 'starting' } },
    ])
  })

  it('does not keep claude from running if the hooks cannot be set up', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    hooksFail = true

    const id = await running()

    expect(started[0]?.program.args).toEqual(['--session-id', id])
    report(id, 'state=working')
    expect(phases()).toEqual(['working'])
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('removes the hooks of a start that fails', async () => {
    const { id } = await create()
    failStart = true

    await expect(invoke(claudeChannels.start, id, first, size)).rejects.toThrow(/closed/)

    expect(hooked.map(({ released }) => released)).toEqual([true])
  })
})
