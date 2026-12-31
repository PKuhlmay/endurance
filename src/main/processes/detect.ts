/** What of the process table is a job of a terminal, a script or a command of Claude. */
import type { RunningProcess } from '../../shared/processes'
import type { RunningTerminal } from '../terminal/host'
import { displayName, programName, shorten, type ProcessRow } from './table'

export interface Job {
  terminalId: string
  projectId: string
  source: RunningProcess['source']
  session: string | null
  name: string
  /** The process that all the others of the job come from. */
  root: ProcessRow
}

const isShell = (command: string): boolean => /^(?:zsh|bash|sh|dash|fish)$/.test(programName(command))

/** `seeds` and all that descends from them. Processes that have ended are left out. */
export function withDescendants(
  rows: readonly ProcessRow[],
  seeds: readonly ProcessRow[],
): ProcessRow[] {
  const children = new Map<number, ProcessRow[]>()
  for (const row of rows) {
    const siblings = children.get(row.ppid)
    if (siblings) siblings.push(row)
    else children.set(row.ppid, [row])
  }
  // A set visits what is added while it is gone through, and nothing twice.
  const found = new Set(seeds)
  for (const row of found) for (const child of children.get(row.pid) ?? []) found.add(child)
  return [...found].filter((row) => !row.zombie)
}

/**
 * The command that Claude Code has given its shell: `… && eval 'pnpm dev' < /dev/null && pwd …`.
 */
function evaluated(command: string): string | null {
  const text = /(?:^|\s)eval '([\s\S]*)'(?=\s*(?:\\?<|&& pwd|$))/.exec(command)?.[1]
  return text?.replaceAll(`'"'"'`, "'").replaceAll("'\\''", "'").trim() || null
}

/** What runs in the shell of a command of Claude, or the text of the command. */
function claudeName(rows: readonly ProcessRow[], root: ProcessRow): string {
  const program = withDescendants(rows, [root]).find((row) => !isShell(row.command))
  if (program) return displayName(program.command)
  const text = evaluated(root.command)
  return text ? shorten(text) : displayName(root.command)
}

/**
 * The commands that a Claude session runs. Claude Code gives each one a shell of its own (`-c`),
 * in a process group of its own and without a terminal, also for a command in the background. Its
 * MCP servers stay in its own group, so they are not among them, nor are its helpers
 * (`caffeinate`), which are no shell. Seen with Claude Code 2.1 on a Mac.
 */
const claudeCommands = (rows: readonly ProcessRow[], leader: ProcessRow): ProcessRow[] =>
  rows.filter(
    (row) =>
      row.ppid === leader.pid &&
      row.pgid !== leader.pgid &&
      !row.hasTerminal &&
      !row.zombie &&
      isShell(row.command) &&
      /\s-\w*c\s/.test(row.command),
  )

/** The job in the foreground of a shell; undefined while the shell itself waits for input. */
function foreground(rows: readonly ProcessRow[], leader: ProcessRow): ProcessRow | undefined {
  if (leader.tpgid <= 0 || leader.tpgid === leader.pgid) return undefined
  const group = rows.filter((row) => row.pgid === leader.tpgid && !row.zombie)
  return group.find((row) => row.pid === leader.tpgid) ?? group[0]
}

export function findJobs(
  rows: readonly ProcessRow[],
  terminals: readonly RunningTerminal[],
): Job[] {
  const byPid = new Map(rows.map((row) => [row.pid, row]))
  return terminals.flatMap(({ id, projectId, kind, title, pid }): Job[] => {
    const leader = byPid.get(pid)
    if (!leader || leader.zombie) return []
    const where = { terminalId: id, projectId, source: kind }
    if (kind === 'script') return [{ ...where, session: null, name: shorten(title), root: leader }]
    if (kind === 'claude') {
      return claudeCommands(rows, leader).map((root) => ({
        ...where,
        session: title,
        name: claudeName(rows, root),
        root,
      }))
    }
    const root = foreground(rows, leader)
    // Claude is not a process to stop from here, whoever has started it.
    if (!root || programName(root.command) === 'claude') return []
    return [{ ...where, session: null, name: displayName(root.command), root }]
  })
}
