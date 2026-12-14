/** Reading the process table, to find what belongs to a terminal. */
import { execFileSync } from 'node:child_process'
import { baseName } from '../../shared/paths'

export interface ProcessRow {
  pid: number
  ppid: number
  pgid: number
  /** The foreground process group of the controlling terminal; 0 without one. */
  tpgid: number
  /** Name of the controlling terminal, `??` without one. */
  tty: string
  /** Ended, but not yet collected by its parent. */
  zombie: boolean
  command: string
}

// pid, ppid, pgid, tpgid, tty, stat and, last because it can hold spaces, the command.
const processLine = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(\S+)\s+(.+?)\s*$/

export function parseProcessList(output: string): ProcessRow[] {
  return output.split('\n').flatMap((line) => {
    const match = processLine.exec(line)
    if (!match) return []
    const [, pid, ppid, pgid, tpgid, tty = '', stat = '', command = ''] = match
    return {
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      tpgid: Number(tpgid),
      tty,
      zombie: stat.startsWith('Z'),
      command,
    }
  })
}

const noTerminal = '??'

/**
 * The processes of a terminal whose first process is `leader`: those on its controlling
 * terminal and all its descendants. Empty if the leader is not in the list.
 */
export function terminalProcesses(rows: readonly ProcessRow[], leader: number): ProcessRow[] {
  const first = rows.find((row) => row.pid === leader)
  if (!first) return []
  const found = new Set(
    rows.filter((row) => row === first || (first.tty !== noTerminal && row.tty === first.tty)),
  )
  const parents = new Set([...found].map((row) => row.pid))
  for (let grew = true; grew; ) {
    grew = false
    for (const row of rows) {
      if (found.has(row) || !parents.has(row.ppid)) continue
      found.add(row)
      parents.add(row.pid)
      grew = true
    }
  }
  return rows.filter((row) => found.has(row))
}

/** `ps` prints a path or, for a login shell, the name with a dash. */
const nameOf = (command: string): string => baseName(command).replace(/^-/, '')

/** The name of the job in the foreground, unless that is the first process itself. */
export function foregroundJob(rows: readonly ProcessRow[], leader: number): string | null {
  const first = rows.find((row) => row.pid === leader)
  if (!first || first.tpgid <= 0 || first.tpgid === first.pgid) return null
  const group = rows.filter((row) => row.pgid === first.tpgid && !row.zombie)
  const job = group.find((row) => row.pid === first.tpgid) ?? group[0]
  return job ? nameOf(job.command) : null
}

/** What the terminals need from the operating system. */
export interface SystemProcesses {
  /** All processes, read now. Empty if that fails. */
  list(): ProcessRow[]
  /** Sends a signal; a negative target means a process group. False if nothing is there. */
  signal(target: number, signal: NodeJS.Signals | 0): boolean
  /**
   * Set where there are no signals (Windows): ends a process and all below it at once.
   */
  endTree?(pid: number): void
}

const psArguments = ['-axww', '-o', 'pid=,ppid=,pgid=,tpgid=,tty=,stat=,comm=']

export const systemProcesses: SystemProcesses = {
  // Synchronous: it is also needed while the window closes. Takes a few dozen milliseconds.
  list() {
    try {
      const output = execFileSync('/bin/ps', psArguments, {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout: 2000,
        // The format of the numbers and names must not depend on the user's language.
        env: { LC_ALL: 'C' },
      })
      return parseProcessList(output)
    } catch (error) {
      console.error(error)
      return []
    }
  },
  signal(target, signal) {
    // 0 and -1 would reach our own group, or every process of the user.
    if (target === 0 || target === -1 || target === 1) return false
    if (target === process.pid && signal !== 0) return false
    try {
      process.kill(target, signal)
      return true
    } catch {
      return false
    }
  },
}
