/** Programs in pseudo-terminals. Knows nothing about the UI. */
import type { IPty, IPtyForkOptions } from 'node-pty'
import type { TerminalSize } from '../../shared/terminal'
import { commandLine, findOnPath, type Platform } from '../platform'
import { foregroundJob, terminalProcesses, type ProcessRow, type SystemProcesses } from './processes'

export interface PtySpec {
  /** Groups terminals for cleanup, for example the id of a project. */
  owner: string
  file: string
  args: readonly string[]
  cwd: string
  /** The whole environment of the program, see `terminalEnvironment`. */
  env: Readonly<Record<string, string>>
  size: TerminalSize
  /** How long it may take to end after the hangup, if not as long as the others. */
  graceMs?: number
}

export interface PtyExit {
  exitCode: number
  /** The signal that ended the program, otherwise null. */
  signal: number | null
}

export interface PtySession {
  readonly owner: string
  /** Of the program; it leads a session and process group of its own. */
  readonly pid: number
  /** Null while the program runs. */
  readonly exit: PtyExit | null
  write(data: string): void
  resize(size: TerminalSize): void
  /** Stops reading, so that the program has to wait. */
  pause(): void
  resume(): void
  /** All output from now on. */
  onData(listener: (data: string) => void): () => void
  /** Once, when the program has ended. At once if it has already. */
  onExit(listener: (exit: PtyExit) => void): () => void
  /** Ends the program and its jobs. Resolves once it has ended. */
  kill(): Promise<void>
}

export interface PtyService {
  /** Throws if the program cannot be started. */
  spawn(spec: PtySpec): PtySession
  /** The running terminals, of one owner or all. */
  running(owner?: string): PtySession[]
  /** For each session with a job in the foreground, the name of that job. Reads the processes. */
  foregroundJobs(sessions: readonly PtySession[]): Promise<string[]>
  /** The same, with the app waiting for the answer: for what cannot go on without it (IDE-179). */
  foregroundJobsNow(sessions: readonly PtySession[]): string[]
  killOwner(owner: string): Promise<void>
  killAll(): Promise<void>
}

/** A string instead of the list is the whole command line (Windows, see `commandLine`). */
export type SpawnPty = (file: string, args: string[] | string, options: IPtyForkOptions) => IPty

export interface PtyServiceOptions {
  spawn: SpawnPty
  processes: SystemProcesses
  /** How long a program may take to end after the hangup before it is killed. */
  graceMs?: number
  platform?: Platform
}

const defaultGraceMs = 2000
/** How long to wait for a program that has been killed, before giving up on it. */
const killedMs = 2000
const pollMs = 20

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Calls each one, whatever the others do. */
function emit<Value>(listeners: Set<(value: Value) => void>, value: Value): void {
  for (const listener of listeners) {
    try {
      listener(value)
    } catch (error) {
      console.error(error)
    }
  }
}

interface Running {
  session: PtySession
  stop(): Promise<void>
}

export function createPtyService({
  spawn,
  processes,
  graceMs = defaultGraceMs,
  platform = 'darwin',
}: PtyServiceOptions): PtyService {
  /**
   * What node-pty is given. A bare name such as `pnpm` (`pnpm.cmd` on Windows) is looked up here,
   * in the absolute folders of the PATH only: node-pty would also take a relative entry, which
   * leads into the folder of the program, where a project could have put one (IDE-134).
   */
  function launch({ file, args, env }: PtySpec): { file: string; args: string[] | string } {
    const bare = !/[\\/]/.test(file)
    const found = bare ? findOnPath(file, env['PATH'], undefined, platform) : file
    if (found === null) throw new Error(`File not found: ${file}`)
    if (platform !== 'win32') return { file: found, args: [...args] }
    return commandLine(found, args, platform, env['ComSpec'] ?? 'C:\\Windows\\System32\\cmd.exe')
  }
  const live = new Map<PtySession, Running>()

  /**
   * The process table for the programs that end now. Those that are asked to end in the same
   * moment (all terminals of a project, all at quit) share one reading: a reading that is under
   * way is joined, not started again.
   */
  let reading: Promise<ProcessRow[]> | null = null
  function readRows(): Promise<ProcessRow[]> {
    reading ??= processes.list().finally(() => {
      reading = null
    })
    return reading
  }

  /** Waits until `done` says so. False if it has not after `ms`. */
  async function until(done: () => boolean, ms: number): Promise<boolean> {
    for (const end = Date.now() + ms; !done(); await delay(pollMs)) {
      if (Date.now() >= end) return false
    }
    return true
  }

  /**
   * Ends a program with all that belongs to its terminal. The shell puts every job into a
   * process group of its own, so there is more than one group to reach. All of them get the
   * hangup that closing a terminal means. Only the group of the program and the one in the
   * foreground are killed if they stay: a background job that ignores the hangup was made to
   * outlive its terminal. What has left the terminal and has no parent in it is not found.
   */
  async function endProcesses(
    leader: number,
    ended: () => boolean,
    ms: number,
    hangUp: () => void,
  ): Promise<void> {
    // Windows: no hangup that a program could act on. The tree goes at once, so that no child is
    // left without its parent; closing the pseudo-console takes what was attached to it.
    if (processes.endTree) {
      processes.endTree(leader)
      if (await until(ended, killedMs)) return
      hangUp()
      if (!(await until(ended, killedMs))) console.error(`Process ${leader} did not end`)
      return
    }
    const rows = await readRows()
    const own = rows.find((row) => row.pid === process.pid)?.pgid
    const reachable = (group: number): boolean => group > 1 && group !== own
    const first = rows.find((row) => row.pid === leader)
    const stubborn = [...new Set([leader, first?.tpgid ?? 0])].filter(reachable)
    const members = terminalProcesses(rows, leader).map((row) => row.pgid)
    for (const group of new Set([leader, ...members].filter(reachable))) {
      processes.signal(-group, 'SIGHUP')
      // A stopped job only sees the hangup once it goes on.
      processes.signal(-group, 'SIGCONT')
    }
    const gone = (): boolean => ended() && !stubborn.some((group) => processes.signal(-group, 0))
    if (await until(gone, ms)) return
    for (const group of stubborn) processes.signal(-group, 'SIGKILL')
    if (!ended()) processes.signal(leader, 'SIGKILL')
    if (!(await until(ended, killedMs))) console.error(`Process ${leader} did not end`)
  }

  function create(spec: PtySpec): Running {
    const program = launch(spec)
    const pty = spawn(program.file, program.args, {
      name: spec.env.TERM,
      cwd: spec.cwd,
      env: { ...spec.env },
      cols: spec.size.cols,
      rows: spec.size.rows,
    })
    const dataListeners = new Set<(data: string) => void>()
    const exitListeners = new Set<(exit: PtyExit) => void>()
    let exit: PtyExit | null = null
    let ending: Promise<void> | null = null

    /** node-pty throws, or logs, if its file descriptor is closed already. */
    function whileRunning(act: () => void): void {
      if (exit) return
      try {
        act()
      } catch (error) {
        console.error(error)
      }
    }

    const session: PtySession = {
      owner: spec.owner,
      pid: pty.pid,
      get exit() {
        return exit
      },
      write: (data) => whileRunning(() => pty.write(data)),
      resize: ({ cols, rows }) => whileRunning(() => pty.resize(cols, rows)),
      pause: () => whileRunning(() => pty.pause()),
      resume: () => whileRunning(() => pty.resume()),
      onData(listener) {
        dataListeners.add(listener)
        return () => dataListeners.delete(listener)
      },
      onExit(listener) {
        if (exit) listener(exit)
        else exitListeners.add(listener)
        return () => exitListeners.delete(listener)
      },
      kill: () => running.stop(),
    }
    const running: Running = {
      session,
      stop() {
        if (exit && !ending) return Promise.resolve()
        // A paused program may be stuck writing, and cannot end before it has been read.
        session.resume()
        // It counts as running until its processes are gone, which `killAll` waits for.
        const ms = spec.graceMs ?? graceMs
        const hangUp = (): void => whileRunning(() => pty.kill())
        ending ??= endProcesses(pty.pid, () => exit !== null, ms, hangUp).finally(() => {
          if (exit) live.delete(session)
        })
        return ending
      },
    }

    pty.onData((data) => emit(dataListeners, data))
    pty.onExit(({ exitCode, signal }) => {
      exit = { exitCode, signal: signal || null }
      if (!ending) live.delete(session)
      emit(exitListeners, exit)
      exitListeners.clear()
      dataListeners.clear()
    })
    return running
  }

  const running = (owner?: string): PtySession[] =>
    [...live.keys()].filter((session) => owner === undefined || session.owner === owner)

  const killOwner = async (owner?: string): Promise<void> => {
    await Promise.all(running(owner).map((session) => session.kill()))
  }

  return {
    spawn(spec) {
      const created = create(spec)
      live.set(created.session, created)
      return created.session
    },
    running,
    async foregroundJobs(sessions) {
      const alive = sessions.filter((session) => !session.exit)
      if (alive.length === 0) return []
      const rows = await processes.list()
      return alive.flatMap((session) => foregroundJob(rows, session.pid) ?? [])
    },
    foregroundJobsNow(sessions) {
      const alive = sessions.filter((session) => !session.exit)
      if (alive.length === 0) return []
      const rows = processes.listNow()
      return alive.flatMap((session) => foregroundJob(rows, session.pid) ?? [])
    },
    killOwner: (owner) => killOwner(owner),
    killAll: () => killOwner(),
  }
}
