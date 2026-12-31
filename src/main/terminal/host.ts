/** The terminals that the UI shows: IPC, output with flow control, and cleanup per project. */
import type { MessageBoxOptions } from 'electron'
import {
  terminalChannels,
  terminalSizeLimit,
  type CloseAnswer,
  type StartedTerminal,
  type TerminalData,
  type TerminalExit,
  type TerminalSize,
} from '../../shared/terminal'
import type { MainContext } from '../domain'
import { isFileNames } from '../editor/unsaved'
import type { UserEnvironment } from '../environment'
import { createOutputPipe, type FlowLimits, type OutputPipe } from './output'
import { shellProgram, terminalEnvironment, type Program } from './programs'
import type { PtyService, PtySession } from './pty-service'
import {
  closeAnswerOf,
  closeQuestion,
  hasOpenWork,
  proceedResponse,
  type ClaudeAtRisk,
  type OpenWork,
} from './questions'
import { packageScriptProgram } from './scripts'

export interface TerminalRequest {
  projectId: string
  /** A UUID that the UI made. */
  id: string
  size: TerminalSize
}

/** A terminal whose program runs, for the list of the running processes (IDE-206). */
export interface RunningTerminal {
  id: string
  projectId: string
  /** The program: the user's shell, a script of a package.json, or claude. */
  kind: 'shell' | 'script' | 'claude'
  /** The name of the Claude session, or of the script with its package manager ("pnpm dev"). */
  title: string
  /** Of the program; it leads a process group of its own. */
  pid: number
  write(data: string): void
}

export interface TerminalHost {
  runningTerminals(): RunningTerminal[]
  /**
   * Starts a program in the folder of a project and connects it to the UI under `id`. Only for
   * main-process code: the program is decided here. Rejects if the project is not open, the id
   * is taken, or the terminal was closed before the program had started.
   */
  start(
    request: TerminalRequest,
    program: (user: UserEnvironment) => Program | Promise<Program>,
  ): Promise<PtySession>
  /** What would be lost with the terminals of one project or of all. */
  openWork(projectId?: string): Promise<OpenWork>
  /**
   * The same, with the app waiting while the processes are read. Only for the window that is
   * about to close and the page that is about to reload, which need the answer in the same turn.
   */
  openWorkNow(projectId?: string): OpenWork
  /**
   * Whether a terminal runs that is not a Claude session: only those need the process table to
   * tell whether a job is in the foreground. Without one the work is known without reading it.
   */
  hasPlainTerminals(): boolean
  /**
   * Ends a terminal, after asking the user if something would be lost. False if the user keeps
   * it. True also for a terminal that is gone already.
   */
  close(id: string): Promise<boolean>
  /** Ends every terminal, for example when the page that showed them is gone. */
  closeAll(): Promise<void>
  /** Like `closeAll`, and nothing starts any more. */
  shutDown(): Promise<void>
  /** Whether a program still runs or is about to start. */
  isBusy(): boolean
  /**
   * The folders whose pages open from a click in the output without a question: the open
   * projects, and where the programs of the terminals run (a Claude session's copy of a project).
   */
  folders(): string[]
}

export interface TerminalHandlerOptions {
  pty: PtyService
  environment: () => Promise<UserEnvironment>
  appVersion: string
  /** Asks the user. True means: go ahead. */
  confirm: (question: MessageBoxOptions) => Promise<boolean>
  /**
   * Asks the user and tells the button. The question before a project closes can have a third
   * one, "Alle speichern und …". Without it, `confirm` answers: "go ahead" is the second button.
   */
  ask?: (question: MessageBoxOptions) => Promise<number>
  /** The ids of the projects with a git operation under way. */
  gitRunning?: () => string[]
  flow?: FlowLimits
}

const isString = (value: unknown): value is string => typeof value === 'string'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const isTerminalId = (value: unknown): value is string => isString(value) && uuid.test(value)

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0

const isDimension = (value: unknown): boolean =>
  isCount(value) && value >= 1 && value <= terminalSizeLimit

export function isTerminalSize(value: unknown): value is TerminalSize {
  if (typeof value !== 'object' || value === null) return false
  const { cols, rows } = value as Partial<Record<keyof TerminalSize, unknown>>
  // Nothing else: what a page adds must not travel on into a spawn.
  return Object.keys(value).length === 2 && isDimension(cols) && isDimension(rows)
}

/** A terminal of the UI, from the moment it is asked for. */
interface Entry {
  projectId: string
  /** The size last reported; the program starts with it, whatever came while it was starting. */
  size: TerminalSize
  /** Null until the program runs. */
  running: {
    session: PtySession
    output: OutputPipe
    claude: Program['claudeSession']
    /** The folder the program started in. */
    cwd: string
    /** The script of a package.json with its package manager; null for every other program. */
    script: string | null
  } | null
}

export function registerTerminalHandlers(
  { ipc, send, projects }: Pick<MainContext, 'ipc' | 'send' | 'projects'>,
  { pty, environment, appVersion, confirm, ask: askOption, gitRunning = () => [], flow }: TerminalHandlerOptions,
): TerminalHost {
  const entries = new Map<string, Entry>()
  let stopped = false
  const ask =
    askOption ?? (async (question: MessageBoxOptions): Promise<number> =>
      (await confirm(question)) ? proceedResponse : 0)

  const projectName = (id: string): string =>
    projects.list().find((each) => each.id === id)?.name ?? ''

  /**
   * What would be lost with these terminals. A Claude session counts as long as it runs, as a
   * whole: it does not hand the terminal to what it starts, so it never looks like a job.
   */
  function workOf(
    open: readonly Entry[],
  ): { plain: PtySession[]; claude: ClaudeAtRisk[] } {
    const plain: PtySession[] = []
    const claude: ClaudeAtRisk[] = []
    for (const { projectId, running } of open) {
      if (!running || running.session.exit) continue
      if (running.claude) {
        claude.push({ title: running.claude(), project: projectName(projectId) })
      } else {
        plain.push(running.session)
      }
    }
    return { plain, claude }
  }
  const askWork = async (open: readonly Entry[]): Promise<OpenWork> => {
    const { plain, claude } = workOf(open)
    return { jobs: await pty.foregroundJobs(plain), claude }
  }

  const entriesOf = (projectId?: string): Entry[] =>
    [...entries.values()].filter((entry) => projectId === undefined || entry.projectId === projectId)
  const openWork = (projectId?: string): Promise<OpenWork> => askWork(entriesOf(projectId))
  const openWorkNow = (projectId?: string): OpenWork => {
    const { plain, claude } = workOf(entriesOf(projectId))
    return { jobs: pty.foregroundJobsNow(plain), claude }
  }

  /** Takes a terminal away from the UI and ends its program. */
  function end(id: string): Promise<void> {
    const entry = entries.get(id)
    if (!entry) return Promise.resolve()
    entries.delete(id)
    entry.running?.output.dispose()
    return entry.running?.session.kill() ?? Promise.resolve()
  }

  function connect(id: string, session: PtySession): OutputPipe {
    const output = createOutputPipe(
      {
        send: (data) => send(terminalChannels.data, { id, data } satisfies TerminalData),
        pause: () => session.pause(),
        resume: () => session.resume(),
      },
      flow,
    )
    session.onData((data) => output.push(data))
    session.onExit((exit) => {
      // Not for a terminal that has been closed meanwhile.
      if (entries.get(id)?.running?.session !== session) return
      output.flush()
      output.dispose()
      entries.delete(id)
      send(terminalChannels.exit, { id, ...exit } satisfies TerminalExit)
    })
    return output
  }

  const start: TerminalHost['start'] = async ({ projectId, id, size }, describe) => {
    if (stopped) throw new Error('The app is quitting')
    if (entries.has(id)) throw new Error(`Terminal id is already in use: ${id}`)
    const project = projects.list().find((each) => each.id === projectId)
    if (!project) throw new Error(`Project is not open: ${projectId}`)
    // From here on it can be closed, also while the following waits.
    const entry: Entry = { projectId, size: { cols: size.cols, rows: size.rows }, running: null }
    entries.set(id, entry)
    try {
      const user = await environment()
      const program = await describe(user)
      // Also the check that the folder still is the one that was opened.
      const root = await projects.resolvePath(projectId, project.root)
      if (entries.get(id) !== entry) throw new Error('The terminal was closed before it started')
      const cwd = program.cwd ?? root
      const session = pty.spawn({
        owner: projectId,
        file: program.file,
        args: program.args,
        cwd,
        env: terminalEnvironment(user.env, appVersion, program.env),
        size: entry.size,
        graceMs: program.graceMs,
      })
      entry.running = {
        session,
        output: connect(id, session),
        claude: program.claudeSession,
        cwd,
        script: program.isScript ? `${program.file} ${program.title}` : null,
      }
      return session
    } catch (error) {
      if (entries.get(id) === entry) entries.delete(id)
      throw error
    }
  }

  async function close(id: string): Promise<boolean> {
    const entry = entries.get(id)
    if (!entry) return true
    const work = await askWork([entry])
    const what = entry.running?.claude ? 'session' : 'terminal'
    if (hasOpenWork(work) && !(await confirm(closeQuestion({ what }, work)))) return false
    // Not waited for: a program that ignores the hangup takes a while.
    if (entries.get(id) === entry) void end(id)
    return true
  }

  /**
   * The one question before a project closes (IDE-192): what runs in its terminals, a git
   * operation under way, and the unsaved files that the UI names. Ends nothing.
   */
  async function confirmCloseProject(
    projectId: string,
    unsaved: readonly string[],
  ): Promise<CloseAnswer> {
    const project = projects.list().find((each) => each.id === projectId)
    if (!project) return 'close'
    const work: OpenWork = {
      ...(await openWork(projectId)),
      git: gitRunning().includes(projectId) ? [project.name] : [],
      unsaved: unsaved.length > 0 ? [{ project: project.name, files: unsaved }] : [],
    }
    if (!hasOpenWork(work)) return 'close'
    return closeAnswerOf(await ask(closeQuestion({ what: 'project', name: project.name }, work)))
  }

  const endAll = (ids: string[]): Promise<unknown> => Promise.all(ids.map(end))

  async function closeAll(): Promise<void> {
    // `killAll` also waits for the programs of terminals that were closed a moment ago.
    await Promise.all([endAll([...entries.keys()]), pty.killAll()])
  }

  projects.onDidClose(({ id: projectId }) => {
    const ids = [...entries].filter(([, entry]) => entry.projectId === projectId).map(([id]) => id)
    void Promise.all([endAll(ids), pty.killOwner(projectId)])
  })

  ipc.handle(
    terminalChannels.openShell,
    [isString, isTerminalId, isTerminalSize],
    async (projectId, id, size): Promise<StartedTerminal> => {
      let title = ''
      await start({ projectId, id, size }, (user) => {
        const shell = shellProgram(user)
        title = shell.title
        return shell
      })
      return { title }
    },
  )
  ipc.handle(
    terminalChannels.runScript,
    [isString, isTerminalId, isTerminalSize, isString, isString],
    async (projectId, id, size, packageJson, script): Promise<StartedTerminal> => {
      let title = ''
      await start({ projectId, id, size }, async () => {
        const program = await packageScriptProgram(projects, projectId, packageJson, script)
        title = program.title
        return { ...program, isScript: true }
      })
      return { title }
    },
  )
  ipc.on(terminalChannels.write, [isTerminalId, isString], (id, data) =>
    entries.get(id)?.running?.session.write(data),
  )
  ipc.on(terminalChannels.resize, [isTerminalId, isTerminalSize], (id, size) => {
    const entry = entries.get(id)
    if (!entry) return
    entry.size = { cols: size.cols, rows: size.rows }
    entry.running?.session.resize(entry.size)
  })
  ipc.on(terminalChannels.acknowledge, [isTerminalId, isCount], (id, length) =>
    entries.get(id)?.running?.output.acknowledge(length),
  )
  ipc.handle(terminalChannels.close, [isTerminalId], close)
  ipc.handle(terminalChannels.confirmCloseProject, [isString, isFileNames], confirmCloseProject)

  return {
    runningTerminals: () =>
      [...entries].flatMap(([id, { projectId, running }]): RunningTerminal[] => {
        if (!running || running.session.exit) return []
        const { session, claude, script } = running
        return [
          {
            id,
            projectId,
            kind: claude ? 'claude' : script === null ? 'shell' : 'script',
            title: claude?.() ?? script ?? '',
            pid: session.pid,
            write: (data) => session.write(data),
          },
        ]
      }),
    start,
    openWork,
    openWorkNow,
    hasPlainTerminals: () => workOf(entriesOf()).plain.length > 0,
    close,
    closeAll,
    shutDown() {
      stopped = true
      return closeAll()
    },
    isBusy: () => entries.size > 0 || pty.running().length > 0,
    folders: () => [
      ...projects.list().map((project) => project.root),
      ...[...entries.values()].flatMap((entry) => entry.running?.cwd ?? []),
    ],
  }
}
