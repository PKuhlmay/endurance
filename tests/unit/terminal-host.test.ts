import type { MessageBoxOptions } from 'electron'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { terminalChannels } from '../../src/shared/terminal'
import type { Project } from '../../src/shared/projects'
import type { UserEnvironment } from '../../src/main/environment'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { createProjectRegistry, type ProjectRegistry } from '../../src/main/projects/registry'
import { registerTerminalHandlers, type TerminalHost } from '../../src/main/terminal/host'
import { closeQuestion, type OpenWork } from '../../src/main/terminal/questions'
import {
  endTerminalsBeforeQuit,
  guardWindow,
  mayReload,
  mayRestartForUpdate,
  type AskLater,
  type AskNow,
  type ClosingPage,
  type ConfirmLater,
  type ConfirmNow,
} from '../../src/main/terminal/lifecycle'
import type { PtyExit, PtyService, PtySession, PtySpec } from '../../src/main/terminal/pty-service'

const first = '11111111-1111-4111-8111-111111111111'
const second = '22222222-2222-4222-8222-222222222222'
const third = '33333333-3333-4333-8333-333333333333'
const size = { cols: 80, rows: 24 }
const user: UserEnvironment = {
  env: { PATH: '/user/bin', LANG: 'de_DE.UTF-8' },
  shell: '/bin/zsh',
  source: 'login-shell',
  failure: null,
}

class FakeSession implements PtySession {
  exit: PtyExit | null = null
  job: string | null = null
  readonly owner: string
  readonly pid = 1
  private data = new Set<(data: string) => void>()
  private exits = new Set<(exit: PtyExit) => void>()
  constructor(readonly spec: PtySpec) {
    this.owner = spec.owner
  }
  write = vi.fn()
  resize = vi.fn()
  pause = vi.fn()
  resume = vi.fn()
  kill = vi.fn(async () => this.end({ exitCode: 0, signal: 1 }))
  onData(listener: (data: string) => void) {
    this.data.add(listener)
    return () => this.data.delete(listener)
  }
  onExit(listener: (exit: PtyExit) => void) {
    this.exits.add(listener)
    return () => this.exits.delete(listener)
  }
  print(text: string): void {
    for (const listener of this.data) listener(text)
  }
  end(exit: PtyExit): void {
    if (this.exit) return
    this.exit = exit
    for (const listener of this.exits) listener(exit)
  }
}

function fakePty() {
  const sessions: FakeSession[] = []
  const running = (owner?: string) =>
    sessions.filter((each) => !each.exit && (owner === undefined || each.owner === owner))
  const service: PtyService = {
    spawn(spec) {
      const session = new FakeSession(spec)
      sessions.push(session)
      return session
    },
    running,
    foregroundJobs: async (asked) => asked.flatMap((each) => (each as FakeSession).job ?? []),
    foregroundJobsNow: (asked) => asked.flatMap((each) => (each as FakeSession).job ?? []),
    killOwner: async (owner) => {
      await Promise.all(running(owner).map((each) => each.kill()))
    },
    killAll: async () => {
      await Promise.all(running().map((each) => each.kill()))
    },
  }
  return { service, sessions }
}

interface Channel {
  guards: Guard<unknown>[]
  run: (...args: never[]) => unknown
}

let box: string
let registry: ProjectRegistry
let weather: Project
let cash: Project
let pty: ReturnType<typeof fakePty>
let host: TerminalHost
let calls: Map<string, Channel>
let messages: Map<string, Channel>
let sent: [string, unknown][]
let answer: boolean
/** The button of a question with more than two (IDE-192); null: the first or second by `answer`. */
let button: number | null
/** The ids of the projects with a git operation under way. */
let gitProjects: string[]
let asked: MessageBoxOptions[]
let environment: () => Promise<UserEnvironment>

beforeEach(async () => {
  box = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-terminal-')))
  registry = createProjectRegistry()
  for (const name of ['weather', 'cash']) mkdirSync(join(box, name))
  weather = await registry.open(join(box, 'weather'))
  cash = await registry.open(join(box, 'cash'))
  pty = fakePty()
  calls = new Map()
  messages = new Map()
  sent = []
  asked = []
  answer = true
  button = null
  gitProjects = []
  environment = async () => user
  const register =
    (into: Map<string, Channel>) =>
    (channel: string, guards: unknown, run: unknown): void => {
      into.set(channel, { guards, run } as Channel)
    }
  host = registerTerminalHandlers(
    {
      ipc: { handle: register(calls), on: register(messages) } as unknown as IpcRegistrar,
      send: (channel, payload) => sent.push([channel, payload]),
      projects: registry,
    },
    {
      pty: pty.service,
      environment: () => environment(),
      appVersion: '1.2.3',
      confirm: async (question) => {
        asked.push(question)
        return answer
      },
      ask: async (question) => {
        asked.push(question)
        return button ?? (answer ? 1 : 0)
      },
      gitRunning: () => gitProjects,
      flow: { pauseAbove: 10, resumeBelow: 5, pieceSize: 1, delayMs: 1 },
    },
  )
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

/** What the page can send: through the guards, as the registrar applies them. */
function accepts(channel: string, ...args: unknown[]): boolean {
  const found = calls.get(channel) ?? messages.get(channel)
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

function tell(channel: string, ...args: unknown[]): void {
  expect(accepts(channel, ...args), `${channel} accepts the arguments`).toBe(true)
  messages.get(channel)?.run(...(args as never[]))
}

async function openShell(id = first, project = weather): Promise<FakeSession> {
  await invoke(terminalChannels.openShell, project.id, id, size)
  const session = pty.sessions.at(-1)
  if (!session) throw new Error('nothing was started')
  return session
}

describe('what the page can ask for', () => {
  it('is a shell, writing, resizing, acknowledging and closing', () => {
    expect([...calls.keys()].sort()).toEqual([
      'terminal:close',
      'terminal:confirm-close-project',
      'terminal:open-shell',
      'terminal:run-script',
    ])
    expect([...messages.keys()].sort()).toEqual([
      'terminal:acknowledge',
      'terminal:resize',
      'terminal:write',
    ])
  })

  it('names a project, an id and a size, never a program or a folder', () => {
    const open = terminalChannels.openShell
    expect(accepts(open, 'project', first, size)).toBe(true)
    expect(accepts(open, 'project', first, size, '/bin/rm'), 'a command').toBe(false)
    expect(accepts(open, 'project', first, { ...size, cwd: '/' }), 'a folder').toBe(false)
    expect(accepts(open, 'project', 'not-a-uuid', size)).toBe(false)
    expect(accepts(open, 7, first, size)).toBe(false)
    for (const bad of [
      null,
      { cols: 80 },
      { cols: 0, rows: 24 },
      { cols: 80, rows: 2001 },
      { cols: 80.5, rows: 24 },
      { cols: '80', rows: 24 },
    ]) {
      expect(accepts(open, 'project', first, bad), JSON.stringify(bad)).toBe(false)
    }
    expect(accepts(terminalChannels.write, first, 'x')).toBe(true)
    expect(accepts(terminalChannels.write, first, 1)).toBe(false)
    expect(accepts(terminalChannels.resize, first, { cols: 1, rows: 2000 })).toBe(true)
    expect(accepts(terminalChannels.resize, first, { cols: -1, rows: 1 })).toBe(false)
    expect(accepts(terminalChannels.acknowledge, first, 12)).toBe(true)
    expect(accepts(terminalChannels.acknowledge, first, -1)).toBe(false)
    expect(accepts(terminalChannels.acknowledge, first, Number.NaN)).toBe(false)
    expect(accepts(terminalChannels.close, first)).toBe(true)
    expect(accepts(terminalChannels.close, 'x')).toBe(false)
    expect(accepts(terminalChannels.confirmCloseProject, 'project', ['a.ts'])).toBe(true)
    expect(accepts(terminalChannels.confirmCloseProject, 'project')).toBe(false)
    expect(accepts(terminalChannels.confirmCloseProject, 'project', [1])).toBe(false)
    expect(accepts(terminalChannels.confirmCloseProject, null, [])).toBe(false)
  })
})

describe('opening a shell', () => {
  it('starts the user’s shell in the folder of the project, with the terminal variables', async () => {
    await expect(invoke(terminalChannels.openShell, weather.id, first, size)).resolves.toEqual({
      title: 'zsh',
    })

    expect(pty.sessions.map((session) => session.spec)).toEqual([
      {
        owner: weather.id,
        file: '/bin/zsh',
        args: ['-l', '-i'],
        cwd: weather.root,
        env: {
          PATH: '/user/bin',
          LANG: 'de_DE.UTF-8',
          TERM: 'xterm-256color',
          COLORTERM: 'truecolor',
          TERM_PROGRAM: 'Endurance',
          TERM_PROGRAM_VERSION: '1.2.3',
        },
        size,
      },
    ])
  })

  it('refuses a project that is not open', async () => {
    await expect(invoke(terminalChannels.openShell, 'unknown', first, size)).rejects.toThrow(
      /not open/,
    )
    expect(pty.sessions).toEqual([])
    expect(host.isBusy()).toBe(false)
  })

  it('refuses a folder that something else has taken the place of', async () => {
    renameSync(weather.root, `${weather.root}-moved`)
    mkdirSync(weather.root)

    await expect(invoke(terminalChannels.openShell, weather.id, first, size)).rejects.toThrow()
    expect(pty.sessions).toEqual([])
  })

  it('refuses an id that is in use', async () => {
    await openShell()

    await expect(invoke(terminalChannels.openShell, cash.id, first, size)).rejects.toThrow(
      /already in use/,
    )
    expect(pty.sessions).toHaveLength(1)
  })

  it.each([
    ['the terminal', () => invoke(terminalChannels.close, first)],
    ['the project', async () => registry.close(weather.id)],
    ['every terminal', () => host.closeAll()],
  ])('starts nothing if %s closes while the environment is still read', async (_label, close) => {
    let ready: (value: UserEnvironment) => void = () => {}
    environment = () => new Promise((resolve) => (ready = resolve))
    const starting = invoke(terminalChannels.openShell, weather.id, first, size)
    await vi.waitFor(() => expect(host.isBusy()).toBe(true))

    await close()
    ready(user)

    await expect(starting).rejects.toThrow()
    expect(pty.sessions).toEqual([])
    expect(host.isBusy()).toBe(false)
  })
})

describe('running a script of a package.json', () => {
  const manifest = join('packages', 'web', 'package.json')

  beforeEach(() => {
    mkdirSync(join(weather.root, 'packages', 'web'), { recursive: true })
    writeFileSync(
      join(weather.root, manifest),
      JSON.stringify({ scripts: { dev: 'vite', 'test:unit': 'vitest run' } }),
    )
    writeFileSync(join(weather.root, 'pnpm-lock.yaml'), '')
  })

  it('names a project, an id, a size, the path of the package.json and the script', () => {
    const run = terminalChannels.runScript
    const path = join(weather.root, manifest)
    expect(accepts(run, 'project', first, size, path, 'dev')).toBe(true)
    expect(accepts(run, 'project', first, size, path, 'dev', 'extra'), 'an argument').toBe(false)
    expect(accepts(run, 'project', first, size, path)).toBe(false)
    expect(accepts(run, 'project', first, size, path, 7)).toBe(false)
    expect(accepts(run, 'project', first, size, 7, 'dev')).toBe(false)
    expect(accepts(run, 'project', 'not-a-uuid', size, path, 'dev')).toBe(false)
    expect(accepts(run, 'project', first, { ...size, cwd: '/' }, path, 'dev')).toBe(false)
  })

  it('starts the package manager of the project in the folder of the file, titled with the script', async () => {
    const path = join(weather.root, manifest)

    await expect(
      invoke(terminalChannels.runScript, weather.id, first, size, path, 'test:unit'),
    ).resolves.toEqual({ title: 'test:unit' })

    expect(pty.sessions.map((session) => session.spec)).toMatchObject([
      {
        owner: weather.id,
        file: 'pnpm',
        args: ['run', 'test:unit'],
        cwd: join(weather.root, 'packages', 'web'),
        env: { PATH: '/user/bin', TERM: 'xterm-256color', TERM_PROGRAM: 'Endurance' },
        size,
      },
    ])
  })

  it('is a terminal like any other: it can be written to and closed', async () => {
    await invoke(terminalChannels.runScript, weather.id, first, size, join(weather.root, manifest), 'dev')

    tell(terminalChannels.write, first, 'q')
    expect(pty.sessions[0]?.write).toHaveBeenCalledWith('q')
    await invoke(terminalChannels.close, first)
    expect(pty.sessions[0]?.kill).toHaveBeenCalled()
  })

  it('refuses a script that is not in the file, and starts nothing', async () => {
    const path = join(weather.root, manifest)

    await expect(
      invoke(terminalChannels.runScript, weather.id, first, size, path, 'build'),
    ).rejects.toThrow(/no script/i)
    expect(pty.sessions).toEqual([])
    expect(host.isBusy()).toBe(false)
  })

  it('refuses a package.json of another project or outside of any', async () => {
    mkdirSync(join(cash.root, 'x'))
    writeFileSync(join(cash.root, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }))

    await expect(
      invoke(terminalChannels.runScript, weather.id, first, size, join(cash.root, 'package.json'), 'dev'),
    ).rejects.toThrow()
    expect(pty.sessions).toEqual([])
  })
})

describe('a program started by the main process', () => {
  it('gets its variables and may have a folder of its own', async () => {
    const session = await host.start({ projectId: weather.id, id: first, size }, ({ env }) => ({
      file: '/user/bin/claude',
      args: ['--session-id', 'x'],
      title: 'Claude',
      env: { FOR_CLAUDE: env.LANG ?? '' },
      cwd: '/somewhere/worktree',
    }))

    expect(session).toBe(pty.sessions[0])
    expect(pty.sessions[0]?.spec).toMatchObject({
      owner: weather.id,
      file: '/user/bin/claude',
      args: ['--session-id', 'x'],
      cwd: '/somewhere/worktree',
      env: { FOR_CLAUDE: 'de_DE.UTF-8', TERM_PROGRAM: 'Endurance' },
    })
    // The page writes to it and closes it like to a shell.
    tell(terminalChannels.write, first, 'hello')
    expect(pty.sessions[0]?.write).toHaveBeenCalledExactlyOnceWith('hello')
  })
})

describe('a running terminal', () => {
  it('passes input and size on, and ignores unknown terminals', async () => {
    const session = await openShell()

    tell(terminalChannels.write, first, 'ls\r')
    tell(terminalChannels.resize, first, { cols: 100, rows: 30 })
    tell(terminalChannels.write, second, 'nobody')
    tell(terminalChannels.resize, second, size)
    tell(terminalChannels.acknowledge, second, 1)

    expect(session.write.mock.calls).toEqual([['ls\r']])
    expect(session.resize.mock.calls).toEqual([[{ cols: 100, rows: 30 }]])
  })

  // IDE-150: the login shell takes up to 10 s to be read; the window may be resized meanwhile.
  it('starts with the size that was reported last, also if it came while it was starting', async () => {
    let release = (): void => {}
    const waiting = new Promise<void>((resolve) => (release = resolve))
    environment = async () => {
      await waiting
      return user
    }
    const starting = invoke(terminalChannels.openShell, weather.id, first, size)

    tell(terminalChannels.resize, first, { cols: 120, rows: 40 })
    tell(terminalChannels.resize, first, { cols: 132, rows: 43 })
    release()
    await starting

    expect(pty.sessions[0]?.spec.size).toEqual({ cols: 132, rows: 43 })
  })

  it('sends output under its id, and holds it back until the page has processed it', async () => {
    const session = await openShell()

    session.print('12345678')
    expect(session.pause).not.toHaveBeenCalled()
    session.print('90ab')

    expect(sent).toEqual([
      [terminalChannels.data, { id: first, data: '12345678' }],
      [terminalChannels.data, { id: first, data: '90ab' }],
    ])
    expect(session.pause).toHaveBeenCalledOnce()
    expect(session.resume).not.toHaveBeenCalled()
    tell(terminalChannels.acknowledge, first, 8)
    expect(session.resume).toHaveBeenCalledOnce()
  })

  it('reports the end after the last output, and forgets the terminal', async () => {
    const session = await openShell()
    session.print('bye')

    session.end({ exitCode: 2, signal: null })

    expect(sent.at(-1)).toEqual([
      terminalChannels.exit,
      { id: first, exitCode: 2, signal: null },
    ])
    expect(sent.at(-2)).toEqual([terminalChannels.data, { id: first, data: 'bye' }])
    expect(host.isBusy()).toBe(false)
    await expect(invoke(terminalChannels.close, first)).resolves.toBe(true)
    expect(session.kill).not.toHaveBeenCalled()
  })
})

describe('closing', () => {
  it('ends an idle terminal without a question, and says nothing more about it', async () => {
    const session = await openShell()

    await expect(invoke(terminalChannels.close, first)).resolves.toBe(true)
    session.print('too late')

    expect(session.kill).toHaveBeenCalledOnce()
    expect(asked).toEqual([])
    expect(sent).toEqual([])
  })

  it('asks while a job runs, and keeps the terminal if the user says so', async () => {
    const session = await openShell()
    session.job = 'pnpm'
    answer = false

    await expect(invoke(terminalChannels.close, first)).resolves.toBe(false)

    expect(session.kill).not.toHaveBeenCalled()
    expect(asked).toMatchObject([{ message: 'Terminal schließen?' }])
    expect(asked[0]?.detail).toContain('„pnpm“')
    tell(terminalChannels.write, first, 'still there')
    expect(session.write).toHaveBeenCalledOnce()

    answer = true
    await expect(invoke(terminalChannels.close, first)).resolves.toBe(true)
    expect(session.kill).toHaveBeenCalledOnce()
  })

  it('asks once for all jobs of a project, and ends nothing itself', async () => {
    const one = await openShell(first)
    const two = await openShell(second)
    const other = await openShell(third, cash)
    one.job = 'pnpm'
    two.job = 'vim'
    other.job = 'sleep'
    answer = false

    await expect(invoke(terminalChannels.confirmCloseProject, weather.id, [])).resolves.toBe('cancel')

    expect(asked).toMatchObject([{ message: '„weather“ schließen?' }])
    expect(asked[0]?.detail).toContain('„pnpm“, „vim“')
    expect(asked[0]?.detail).not.toContain('sleep')
    expect(pty.service.running()).toHaveLength(3)
  })

  // IDE-192: unsaved text and a git operation are part of the same question.
  it('asks once for unsaved files and a git operation, with a button that saves first', async () => {
    gitProjects = [weather.id]
    button = 2

    await expect(
      invoke(terminalChannels.confirmCloseProject, weather.id, ['src/a.ts', 'b.md']),
    ).resolves.toBe('save')

    expect(asked).toHaveLength(1)
    expect(asked[0]?.buttons).toEqual([
      'Abbrechen',
      'Ohne Speichern schließen',
      'Alle speichern und schließen',
    ])
    expect(asked[0]?.detail).toContain('2 Dateien sind nicht gespeichert: src/a.ts, b.md.')
    expect(asked[0]?.detail).toContain('Git-Vorgang')
  })

  it.each([
    [1, 'close'],
    [0, 'cancel'],
  ])('answers button %s of the question with unsaved files with %s', async (pressed, result) => {
    button = pressed

    await expect(
      invoke(terminalChannels.confirmCloseProject, weather.id, ['a.ts']),
    ).resolves.toBe(result)
  })

  it('does not ask about a project without jobs', async () => {
    await openShell()
    answer = false

    await expect(invoke(terminalChannels.confirmCloseProject, weather.id, [])).resolves.toBe('close')
    expect(asked).toEqual([])
  })

  it('ends the terminals of a project that closes, and only those', async () => {
    const one = await openShell(first)
    const two = await openShell(second)
    const other = await openShell(third, cash)

    registry.close(weather.id)

    expect(one.kill).toHaveBeenCalledOnce()
    expect(two.kill).toHaveBeenCalledOnce()
    expect(other.kill).not.toHaveBeenCalled()
    expect(sent).toEqual([])
  })

  it('ends everything on shut down, and starts nothing after it', async () => {
    const one = await openShell(first)
    const other = await openShell(third, cash)
    expect(host.isBusy()).toBe(true)

    await host.shutDown()

    expect(one.kill).toHaveBeenCalled()
    expect(other.kill).toHaveBeenCalled()
    expect(host.isBusy()).toBe(false)
    await expect(invoke(terminalChannels.openShell, cash.id, second, size)).rejects.toThrow()
    expect(pty.sessions).toHaveLength(2)
  })

  it('counts a program that is still ending as busy', async () => {
    const session = await openShell()
    session.kill.mockImplementation(async () => {})

    await invoke(terminalChannels.close, first)

    expect(host.isBusy()).toBe(true)
  })
})

describe('a Claude session', () => {
  /** What the claude domain starts: it holds no foreground job, but must not just vanish. */
  async function startClaude(
    id: string,
    name: () => string,
    project = weather,
  ): Promise<FakeSession> {
    await host.start({ projectId: project.id, id, size }, () => ({
      file: '/user/bin/claude',
      args: [],
      title: 'Claude',
      claudeSession: name,
      graceMs: 5000,
    }))
    const session = pty.sessions.at(-1)
    if (!session) throw new Error('nothing was started')
    return session
  }

  it('may take longer to end than a shell', async () => {
    await startClaude(first, () => 'Sitzung 1')

    expect(pty.sessions[0]?.spec.graceMs).toBe(5000)
  })

  it('is asked about by its current name before it is closed', async () => {
    let name = 'Sitzung 1'
    const session = await startClaude(first, () => name)
    name = 'Diagramme'
    answer = false

    await expect(host.close(first)).resolves.toBe(false)

    expect(session.kill).not.toHaveBeenCalled()
    expect(asked).toMatchObject([
      {
        message: 'Claude-Sitzung schließen?',
        detail:
          '„Diagramme“ läuft noch. Claude wird dabei beendet, die Sitzung wird nicht wiederhergestellt.',
      },
    ])

    answer = true
    await expect(invoke(terminalChannels.close, first)).resolves.toBe(true)
    expect(session.kill).toHaveBeenCalledOnce()
  })

  it('is closed without a question once it has ended', async () => {
    const session = await startClaude(first, () => 'Sitzung 1')
    expect((await host.openWork()).claude).toHaveLength(1)
    session.end({ exitCode: 0, signal: null })
    answer = false

    await expect(host.close(first)).resolves.toBe(true)

    expect(asked).toEqual([])
    expect(await host.openWork()).toEqual({ jobs: [], claude: [] })
    expect(host.openWorkNow()).toEqual({ jobs: [], claude: [] })
  })

  it('goes into one question with the other sessions and jobs of its project', async () => {
    const shell = await openShell(first)
    shell.job = 'pnpm'
    const one = await startClaude(second, () => 'Sitzung 1')
    // What claude itself may hand the terminal to is part of the session, not a second job.
    one.job = 'vim'
    await startClaude(third, () => 'Tests')
    await startClaude('44444444-4444-4444-8444-444444444444', () => 'Andere', cash)
    answer = false

    await expect(invoke(terminalChannels.confirmCloseProject, weather.id, [])).resolves.toBe('cancel')

    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({
      message: '„weather“ schließen?',
      detail:
        'Im Terminal läuft noch „pnpm“. Der Prozess wird dabei beendet.\n\n' +
        '2 Claude-Sitzungen laufen noch: „Sitzung 1“, „Tests“. ' +
        'Sie werden dabei beendet und nicht wiederhergestellt.',
    })
    expect(await host.openWork()).toEqual({
      jobs: ['pnpm'],
      claude: [
        { title: 'Sitzung 1', project: 'weather' },
        { title: 'Tests', project: 'weather' },
        { title: 'Andere', project: 'cash' },
      ],
    })
  })

  it('is asked about even if it is all that runs in the project', async () => {
    await startClaude(first, () => 'Sitzung 1')
    answer = false

    await expect(invoke(terminalChannels.confirmCloseProject, weather.id, [])).resolves.toBe('cancel')

    expect(asked[0]?.detail).toBe(
      'Die Claude-Sitzung „Sitzung 1“ läuft noch. Sie wird dabei beendet und nicht wiederhergestellt.',
    )
  })
})

describe('the window and the app', () => {
  const noWork: OpenWork = { jobs: [], claude: [] }
  const work = (jobs: string[], claude: string[] = []): OpenWork => ({
    jobs,
    claude: claude.map((title) => ({ title, project: 'weather' })),
  })

  function fakeHost(open: OpenWork) {
    return {
      openWorkNow: vi.fn(() => open),
      openWork: vi.fn(async () => open),
      // Whether a terminal runs whose job has to be looked for in the process table.
      hasPlainTerminals: vi.fn(() => open.jobs.length > 0),
      closeAll: vi.fn(async () => {}),
    }
  }

  function guard(
    open: OpenWork,
    proceed: boolean,
    restarting: () => boolean = () => false,
    restoresOnStart: () => boolean = () => true,
    asking?: ReturnType<typeof vi.fn<AskNow>>,
    confirmLater?: ReturnType<typeof vi.fn<AskLater>>,
    page?: ClosingPage,
  ) {
    const listeners = new Map<string, (event: { preventDefault(): void }) => void>()
    const on = (name: string, listener: (event: { preventDefault(): void }) => void): void => {
      listeners.set(name, listener)
    }
    const guarded = fakeHost(open)
    const confirm = asking ?? vi.fn<AskNow>(() => (proceed ? 1 : 0))
    const close = vi.fn()
    guardWindow(
      { on, webContents: { on }, close, isDestroyed: () => false } as unknown as Parameters<
        typeof guardWindow
      >[0],
      guarded,
      confirm,
      restoresOnStart,
      restarting,
      confirmLater,
      page,
    )
    const preventDefault = vi.fn()
    const fire = (name: string): void => listeners.get(name)?.({ preventDefault })
    return { fire, confirm, preventDefault, host: guarded, close }
  }

  it('closes the window without a question while no job runs', () => {
    const { fire, confirm, preventDefault } = guard(noWork, false)

    fire('close')

    expect(confirm).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
  })

  it.each([
    [false, 1],
    [true, 0],
  ])('asks before closing the window with a running job (answer %s)', (proceed, prevented) => {
    const { fire, confirm, preventDefault, host } = guard(work(['pnpm']), proceed)

    fire('close')

    expect(confirm).toHaveBeenCalledOnce()
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({ message: 'Endurance beenden?' })
    expect(preventDefault).toHaveBeenCalledTimes(prevented)
    // The page may still object to being closed (unsaved text): nothing ends yet.
    expect(host.closeAll).not.toHaveBeenCalled()
  })

  // IDE-188: "Installieren und neu starten" has asked already; quitting for it must not ask again.
  it('does not ask a second time while the app quits for an update the user confirmed', () => {
    const { fire, confirm, preventDefault } = guard(work(['pnpm']), false, () => true)

    fire('close')

    expect(confirm).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
  })

  it('asks before the restart for an update only while a job runs', () => {
    const confirm = vi.fn<ConfirmNow>(() => false)

    expect(mayRestartForUpdate(fakeHost(noWork), confirm, () => true)).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    expect(mayRestartForUpdate(fakeHost(work(['vim'])), confirm, () => true)).toBe(false)
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({
      message: 'Endurance für das Update neu starten?',
      buttons: ['Abbrechen', 'Neu starten'],
    })
    expect(mayRestartForUpdate(fakeHost(work([], ['Sitzung 1'])), () => true, () => true)).toBe(true)
  })

  it.each(['did-navigate', 'render-process-gone'])(
    'ends the terminals when the page that showed them is gone (%s)',
    (event) => {
      const { fire, host } = guard(noWork, true)

      fire(event)

      expect(host.closeAll).toHaveBeenCalledOnce()
    },
  )

  it('asks before a reload only while a job runs, and reads the processes without blocking', async () => {
    const confirm = vi.fn<ConfirmLater>(async () => false)

    await expect(mayReload(fakeHost(noWork), confirm)).resolves.toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    const busy = fakeHost(work(['vim']))
    await expect(mayReload(busy, confirm)).resolves.toBe(false)
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({ message: 'Fenster neu laden?' })
    await expect(mayReload(fakeHost(work(['vim'])), async () => true)).resolves.toBe(true)
    expect(busy.openWork).toHaveBeenCalledOnce()
    expect(busy.openWorkNow).not.toHaveBeenCalled()
  })

  describe('closing the window on Windows, where reading the processes takes a second (IDE-154)', () => {
    const later = (answer: boolean) => vi.fn<AskLater>(async () => (answer ? 1 : 0))
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

    it('holds the close back, asks without blocking, and closes again after a yes', async () => {
      const yes = later(true)
      const { fire, preventDefault, host, close, confirm } = guard(
        work(['pnpm']), true, () => false, () => true, undefined, yes,
      )

      fire('close')
      expect(preventDefault).toHaveBeenCalledOnce()
      expect(host.openWorkNow, 'the app does not wait for the process table').not.toHaveBeenCalled()
      expect(close).not.toHaveBeenCalled()
      await settle()

      expect(yes.mock.calls[0]?.[0]).toMatchObject({ message: 'Endurance beenden?' })
      expect(confirm).not.toHaveBeenCalled()
      expect(close).toHaveBeenCalledOnce()
      // The close that follows passes, once.
      fire('close')
      expect(preventDefault).toHaveBeenCalledOnce()
    })

    it('keeps the window open after a no, and asks again at the next try', async () => {
      const no = later(false)
      const { fire, preventDefault, close } = guard(
        work(['pnpm']), true, () => false, () => true, undefined, no,
      )

      fire('close')
      await settle()
      fire('close')
      await settle()

      expect(close).not.toHaveBeenCalled()
      expect(preventDefault).toHaveBeenCalledTimes(2)
      expect(no).toHaveBeenCalledTimes(2)
    })

    it('asks once if the window is closed again while the question is open', async () => {
      const yes = later(true)
      const { fire, close } = guard(work(['pnpm']), true, () => false, () => true, undefined, yes)

      fire('close')
      fire('close')
      await settle()

      expect(yes).toHaveBeenCalledOnce()
      expect(close).toHaveBeenCalledOnce()
    })

    it('closes without a question when the terminals run no program of their own', async () => {
      const yes = later(true)
      const idle = guard(noWork, true, () => false, () => true, undefined, yes)

      idle.fire('close')
      await settle()

      expect(idle.preventDefault).not.toHaveBeenCalled()
      expect(yes).not.toHaveBeenCalled()
      expect(idle.close).not.toHaveBeenCalled()
    })

    it('does not ask while the app quits for an update', async () => {
      const yes = later(true)
      const { fire, preventDefault } = guard(work(['pnpm']), true, () => true, () => true, undefined, yes)

      fire('close')
      await settle()

      expect(preventDefault).not.toHaveBeenCalled()
      expect(yes).not.toHaveBeenCalled()
    })
  })

  it('asks before closing the window or reloading while only Claude sessions run', async () => {
    const { fire, confirm, preventDefault } = guard(work([], ['Sitzung 1', 'Tests']), false)

    fire('close')

    expect(preventDefault).toHaveBeenCalledOnce()
    expect(confirm.mock.calls).toHaveLength(1)
    expect(confirm.mock.calls[0]?.[0].detail).toBe(
      '2 Claude-Sitzungen laufen noch: „Sitzung 1“ (weather), „Tests“ (weather). ' +
        'Sie werden dabei beendet und beim nächsten Start fortgesetzt.',
    )
    await expect(mayReload(fakeHost(work([], ['Sitzung 1'])), async () => false)).resolves.toBe(false)
  })

  describe('what becomes of the sessions (IDE-191, IDE-194)', () => {
    const claude = [{ title: 'Sitzung 1', project: 'weather' }]
    const two = [...claude, { title: 'Tests', project: 'weather' }]
    const start = 'Die Claude-Sitzung „Sitzung 1“ (weather) läuft noch. Sie wird dabei beendet'
    const detailOf = (closing: Parameters<typeof closeQuestion>[0], sessions = claude) =>
      closeQuestion(closing, { jobs: [], claude: sessions }).detail

    it('says that they continue at the next start, while the projects are reopened', () => {
      expect(detailOf({ what: 'quit', restoresOnStart: true })).toBe(
        `${start} und beim nächsten Start fortgesetzt.`,
      )
      expect(detailOf({ what: 'update', restoresOnStart: true })).toBe(
        `${start} und beim nächsten Start fortgesetzt.`,
      )
    })

    it('says that they do not come back with the switch off, for quitting and for the update', () => {
      const notBack = `${start} und beim nächsten Start nicht wiederhergestellt: Dann werden die Projekte vom letzten Mal nicht wieder geöffnet.`
      expect(detailOf({ what: 'quit', restoresOnStart: false })).toBe(notBack)
      expect(detailOf({ what: 'update', restoresOnStart: false })).toBe(notBack)
      expect(detailOf({ what: 'quit', restoresOnStart: false }, two)).toBe(
        '2 Claude-Sitzungen laufen noch: „Sitzung 1“ (weather), „Tests“ (weather). ' +
          'Sie werden dabei beendet und beim nächsten Start nicht wiederhergestellt: ' +
          'Dann werden die Projekte vom letzten Mal nicht wieder geöffnet.',
      )
    })

    it('keeps the reload as it is: the main process holds the sessions, whatever the switch says', () => {
      expect(detailOf({ what: 'reload' })).toBe(`${start} und danach fortgesetzt.`)
    })
  })

  it('reads the switch when the question is asked, for the window and for the update', () => {
    let restores = true
    const claude = [{ title: 'Sitzung 1', project: 'weather' }]
    const confirm = vi.fn<ConfirmNow>(() => true)
    const asking = vi.fn<AskNow>(() => 1)
    const { fire } = guard(work([], ['Sitzung 1']), true, () => false, () => restores, asking)

    fire('close')
    restores = false
    fire('close')
    mayRestartForUpdate(fakeHost({ jobs: [], claude }), confirm, () => restores)

    const details = [...asking.mock.calls, ...confirm.mock.calls].map(
      ([question]) => question.detail ?? '',
    )
    expect(details[0]).toContain('beim nächsten Start fortgesetzt.')
    expect(details[1]).toContain('nicht wiederhergestellt')
    expect(details[2]).toContain('nicht wiederhergestellt')
  })

  function quitting(busy: boolean, shutDown: () => Promise<void> = async () => {}) {
    let willQuit: ((event: { preventDefault(): void }) => void) | undefined
    const app = {
      on: (_name: string, listener: typeof willQuit) => {
        willQuit = listener
      },
      quit: vi.fn(),
    }
    const guarded = { isBusy: vi.fn(() => busy), shutDown: vi.fn(shutDown) }
    endTerminalsBeforeQuit(
      app as unknown as Parameters<typeof endTerminalsBeforeQuit>[0],
      guarded,
    )
    const preventDefault = vi.fn()
    return { app, host: guarded, preventDefault, fire: () => willQuit?.({ preventDefault }) }
  }

  it('lets the app quit when no terminal runs', () => {
    const { fire, preventDefault, host } = quitting(false)

    fire()

    expect(preventDefault).not.toHaveBeenCalled()
    expect(host.shutDown).not.toHaveBeenCalled()
  })

  it('holds the app back until the processes have ended, then quits', async () => {
    let done: () => void = () => {}
    const { fire, preventDefault, host, app } = quitting(
      true,
      () => new Promise((resolve) => (done = resolve)),
    )

    fire()
    await Promise.resolve()

    expect(preventDefault).toHaveBeenCalledOnce()
    expect(host.shutDown).toHaveBeenCalledOnce()
    expect(app.quit).not.toHaveBeenCalled()
    done()
    await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce())
    // Even if something did not end, the second time it lets the app go.
    fire()
    expect(preventDefault).toHaveBeenCalledOnce()
  })

  it('still quits if ending them fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { fire, app } = quitting(true, () => Promise.reject(new Error('stuck')))

    fire()

    await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce())
    vi.restoreAllMocks()
  })
})
