/** Follows what runs in the terminals and ends it on request. Knows nothing about the UI. */
import { randomUUID } from 'node:crypto'
import type { ProcessState, RunningProcess } from '../../shared/processes'
import type { RunningTerminal } from '../terminal/host'
import { findJobs, withDescendants } from './detect'
import type { ProcessRow } from './table'

/** How often the processes are read, in milliseconds. */
export interface Pace {
  idle: number
  /** While the list is open. */
  detail: number
  /** While something has been asked to end. */
  ending: number
}

export interface ProcessesServiceOptions {
  terminals: () => RunningTerminal[]
  /** The ids of the open projects. */
  projects: () => readonly string[]
  /** The process table now; null if it could not be read. */
  readTable: () => Promise<ProcessRow[] | null>
  /** The ports that these processes listen on, by pid. */
  readPorts: (pids: readonly number[]) => Promise<Map<number, number[]>>
  /** A negative target means a process group. */
  signal: (target: number, signal: NodeJS.Signals) => void
  /** Set where there are no signals (Windows): ends a process and all below it at once. */
  endTree?: (pid: number) => void
  publish: (processes: RunningProcess[]) => void
  pace: Pace
  /** The pid of the app itself. */
  ownPid: number
  now?: () => number
}

export interface ProcessesService {
  watch(active: boolean): void
  detail(open: boolean): void
  stop(id: string, force: boolean): Promise<boolean>
  /** What the list shows now. */
  list(): RunningProcess[]
  /** The address of a port of an entry; null if the entry does not listen on it. */
  portUrl(id: string, port: number): string | null
  dispose(): void
}

/** How long something has to run to be listed: `ls` must not flash up in the title bar. */
const listedAfterMs: Record<RunningProcess['source'], number> = {
  shell: 2000,
  script: 0,
  // Claude runs many short commands; one that opens a port is listed at once.
  claude: 15_000,
}
/** How long something may take to end before the hard way is offered. */
const stuckAfterMs = 5000
/** `ps` says the age in whole seconds, so the start of one process varies by about that much. */
const startToleranceMs = 2500

interface Entry {
  id: string
  projectId: string
  terminalId: string
  source: RunningProcess['source']
  session: string | null
  name: string
  pid: number
  pgid: number
  startedAt: number
  ports: number[]
  /** Once listed, it stays so until it has ended. */
  listed: boolean
  /** When it was last asked to end, and what was asked: by pid, with the start of each. */
  asked: { at: number; processes: Map<number, number> } | null
}

export function createProcessesService(options: ProcessesServiceOptions): ProcessesService {
  const { terminals, projects, readTable, readPorts, signal, endTree, publish, pace, ownPid } = options
  const now = options.now ?? Date.now
  const entries = new Map<string, Entry>()
  let watching = false
  let detailed = false
  let disposed = false
  let sampling = false
  let timer: NodeJS.Timeout | undefined
  /** What the UI has been told last. */
  let told: string | null = null

  const startOf = (row: ProcessRow): number => now() - (row.elapsedMs ?? 0)
  /** Whether a row is the process that started then, and not another one with its pid. */
  const isSame = (row: ProcessRow, startedAt: number): boolean =>
    row.elapsedMs === null || Math.abs(startOf(row) - startedAt) <= startToleranceMs

  /** The groups that no signal may reach: the app's, and those of the shells and of claude. */
  function protectedGroups(rows: readonly ProcessRow[]): Set<number> {
    const groups = new Set([0, 1])
    const own = rows.find((row) => row.pid === ownPid)
    if (own) groups.add(own.pgid)
    for (const { kind, pid } of terminals()) if (kind !== 'script') groups.add(pid)
    return groups
  }

  /**
   * The processes of an entry that run now. Its group counts even when the first process has
   * ended: a command of Claude leaves its shell behind that way. What was asked to end counts
   * until it has, wherever it is by then.
   */
  function membersOf(rows: readonly ProcessRow[], entry: Entry): ProcessRow[] {
    const alive = rows.filter((row) => !row.zombie)
    const root = alive.find((row) => row.pid === entry.pid)
    const reused = root !== undefined && !isSame(root, entry.startedAt)
    const guarded = protectedGroups(rows)
    const seeds = alive.filter((row) => {
      const askedStart = entry.asked?.processes.get(row.pid)
      if (askedStart !== undefined && isSame(row, askedStart)) return true
      return !reused && (row === root || (row.pgid === entry.pgid && !guarded.has(row.pgid)))
    })
    return withDescendants(rows, seeds)
  }

  function stateOf({ asked }: Entry): ProcessState {
    if (!asked) return 'running'
    return now() - asked.at >= stuckAfterMs ? 'stuck' : 'ending'
  }

  const list = (): RunningProcess[] =>
    [...entries.values()]
      .filter((entry) => entry.listed)
      .map((entry) => ({
        id: entry.id,
        projectId: entry.projectId,
        terminalId: entry.terminalId,
        source: entry.source,
        session: entry.session,
        name: entry.name,
        startedAt: entry.startedAt,
        ports: entry.ports,
        state: stateOf(entry),
      }))
      .sort((a, b) => a.startedAt - b.startedAt)

  function tell(): void {
    if (!watching) return
    const processes = list()
    const text = JSON.stringify(processes)
    if (text === told) return
    told = text
    publish(processes)
  }

  /** Brings the entries in line with the process table. */
  async function follow(rows: readonly ProcessRow[]): Promise<void> {
    const open = projects()
    for (const [id, entry] of entries) {
      if (!open.includes(entry.projectId) || membersOf(rows, entry).length === 0) entries.delete(id)
    }
    for (const { root, ...job } of findJobs(rows, terminals())) {
      // By its group: the first process of `cat x | less` ends before the job does.
      const known = [...entries.values()].find((entry) => entry.pgid === root.pgid)
      if (known) {
        known.name = job.name
        known.session = job.session
        continue
      }
      const entry: Entry = {
        ...job,
        id: randomUUID(),
        pid: root.pid,
        pgid: root.pgid,
        startedAt: startOf(root),
        ports: [],
        listed: false,
        asked: null,
      }
      entries.set(entry.id, entry)
    }

    const members = new Map([...entries.values()].map((entry) => [entry, membersOf(rows, entry)]))
    const pids = [...members.values()].flat().map((row) => row.pid)
    const ports = pids.length > 0 ? await readPorts([...new Set(pids)]) : new Map<number, number[]>()
    for (const [entry, own] of members) {
      entry.ports = [...new Set(own.flatMap((row) => ports.get(row.pid) ?? []))].sort((a, b) => a - b)
      entry.listed ||=
        entry.ports.length > 0 || now() - entry.startedAt >= listedAfterMs[entry.source]
    }
  }

  async function sample(): Promise<void> {
    if (entries.size === 0 && terminals().length === 0) return
    const rows = await readTable()
    // A reading that failed says nothing: the list stays as it is.
    if (rows !== null) await follow(rows)
  }

  function schedule(): void {
    clearTimeout(timer)
    if (!watching || disposed) return
    const ending = [...entries.values()].some((entry) => stateOf(entry) === 'ending')
    timer = setTimeout(tick, ending ? pace.ending : detailed ? pace.detail : pace.idle)
    // The timer alone must never keep the app alive.
    timer.unref()
  }

  function tick(): void {
    // The one that runs schedules the next.
    if (sampling || !watching || disposed) return
    sampling = true
    clearTimeout(timer)
    sample()
      .then(tell)
      .catch((error: unknown) => console.error('[processes]', error))
      .finally(() => {
        sampling = false
        schedule()
      })
  }

  /** Reaches the group of every process, and one process alone where the group is not its own. */
  function send(rows: readonly ProcessRow[], members: readonly ProcessRow[], name: NodeJS.Signals): void {
    const guarded = protectedGroups(rows)
    const targets = new Set(members.map(({ pid, pgid }) => (guarded.has(pgid) ? pid : -pgid)))
    for (const target of targets) {
      signal(target, name)
      // A stopped job only sees it once it goes on.
      if (name !== 'SIGKILL') signal(target, 'SIGCONT')
    }
  }

  function askToEnd(rows: readonly ProcessRow[], entry: Entry, members: readonly ProcessRow[], force: boolean): void {
    if (endTree) {
      const terminal = terminals().find((each) => each.id === entry.terminalId)
      // Without signals, Ctrl+C is what a terminal understands.
      if (terminal && !force) terminal.write('\x03')
      else endTree(entry.pid)
      return
    }
    // A command in the background, as Claude runs them, ignores an interrupt.
    send(rows, members, force ? 'SIGKILL' : entry.source === 'claude' ? 'SIGTERM' : 'SIGINT')
  }

  return {
    watch(active) {
      watching = active && !disposed
      if (!watching) return clearTimeout(timer)
      // The page may be a new one, which knows nothing yet.
      told = null
      tick()
    },
    detail(open) {
      if (open === detailed) return
      detailed = open
      tick()
    },
    async stop(id, force) {
      if (!entries.has(id)) return false
      const rows = await readTable()
      // It may have ended meanwhile.
      const entry = entries.get(id)
      if (rows === null || !entry) return false
      const members = membersOf(rows, entry)
      if (members.length === 0) {
        entries.delete(id)
        tell()
        return false
      }
      entry.asked = {
        at: now(),
        processes: new Map([
          ...(entry.asked?.processes ?? []),
          ...members.map((row): [number, number] => [row.pid, startOf(row)]),
        ]),
      }
      askToEnd(rows, entry, members, force)
      tell()
      schedule()
      return true
    },
    list,
    portUrl(id, port) {
      const entry = entries.get(id)
      return entry?.ports.includes(port) ? `http://localhost:${port}` : null
    },
    dispose() {
      disposed = true
      watching = false
      clearTimeout(timer)
    },
  }
}
