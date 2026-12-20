import type { AppUsage, UsagePart, UsageProcess } from '../../shared/usage'
import { t } from '../i18n'
import { isElectronHelper, processName } from './names'

export interface ProcessRow {
  pid: number
  ppid: number
  /** Resident memory in KB, as `ps` prints it. */
  rssKb: number
  cpuPercent: number
  /** The whole command line. Tells Electron's helpers from the rest and names the process. */
  command: string
}

/** The arguments for `ps` that `parseProcessTable` reads; wide, so no command is cut off. */
export const processTableArguments = ['-ww', '-A', '-o', 'pid=,ppid=,rss=,pcpu=,command='] as const

const rowPattern = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+(?:[.,]\d+)?)\s+(\S.*?)\s*$/

/** Reads the output of `ps` with `processTableArguments`. Lines that are not rows are skipped. */
export function parseProcessTable(output: string): ProcessRow[] {
  const rows: ProcessRow[] = []
  for (const line of output.split('\n')) {
    const match = rowPattern.exec(line)
    if (match === null) continue
    const [, pid, ppid, rss, cpu, command] = match
    rows.push({
      pid: Number(pid),
      ppid: Number(ppid),
      rssKb: Number(rss),
      // A locale with a decimal comma would print 3,5.
      cpuPercent: Number(cpu?.replace(',', '.')),
      command: command ?? '',
    })
  }
  return rows
}

const empty = (): UsagePart => ({ processes: 0, memoryBytes: 0, cpuPercent: 0 })

function add(part: UsagePart, entry: Pick<UsageProcess, 'memoryBytes' | 'cpuPercent'>): void {
  part.processes += 1
  part.memoryBytes += entry.memoryBytes
  part.cpuPercent += entry.cpuPercent
}

/** How many of the biggest processes the sample lists by name; the rest is added up. */
export const listedProcesses = 8

/**
 * The process `rootPid` and everything that descends from it. `ignorePid` is left out: the `ps`
 * that read the table is a child of the app and would count itself.
 */
export function treeOf(
  rows: readonly ProcessRow[],
  rootPid: number,
  ignorePid?: number,
): ProcessRow[] {
  const children = new Map<number, ProcessRow[]>()
  const byPid = new Map<number, ProcessRow>()
  for (const row of rows) {
    byPid.set(row.pid, row)
    const siblings = children.get(row.ppid)
    if (siblings) siblings.push(row)
    else children.set(row.ppid, [row])
  }

  const tree: ProcessRow[] = []
  const root = byPid.get(rootPid)
  if (root === undefined) return tree

  // `visited` keeps a table that was read while processes came and went from looping.
  const visited = new Set<number>()
  const queue: ProcessRow[] = [root]
  for (let row = queue.shift(); row !== undefined; row = queue.shift()) {
    if (visited.has(row.pid)) continue
    visited.add(row.pid)
    queue.push(...(children.get(row.pid) ?? []))
    if (row.pid !== ignorePid) tree.push(row)
  }
  return tree
}

/**
 * Adds up the tree of `rootPid`. `footprints` are the physical footprints in bytes that were
 * read, by pid; a process that is not in it (it started after they were read) counts with its
 * resident size. Without the footprint of the main process there are no usable footprints at
 * all, and everything is the resident size, so that the numbers are of one kind. `servers` names
 * the language servers by pid: they run in Electron's utility processes, whose command line does
 * not say which server it is, and they count as programs (IDE-140).
 */
export function summarizeTree(
  rows: readonly ProcessRow[],
  rootPid: number,
  ignorePid?: number,
  footprints: ReadonlyMap<number, number> = new Map(),
  servers: ReadonlyMap<number, string> = new Map(),
): AppUsage {
  const useFootprints = footprints.has(rootPid)
  const result: AppUsage = {
    total: empty(),
    main: empty(),
    electron: empty(),
    programs: empty(),
    processes: [],
    others: empty(),
    memoryBasis: useFootprints ? 'footprint' : 'rss',
  }

  const everything: UsageProcess[] = []
  for (const row of treeOf(rows, rootPid, ignorePid)) {
    const isMain = row.pid === rootPid
    const memoryBytes = (useFootprints ? footprints.get(row.pid) : undefined) ?? row.rssKb * 1024
    const entry = { memoryBytes, cpuPercent: row.cpuPercent }
    const server = servers.get(row.pid)
    const isElectron = server === undefined && isElectronHelper(row.command)
    add(isMain ? result.main : isElectron ? result.electron : result.programs, entry)
    add(result.total, entry)
    const name =
      server === undefined
        ? processName(row.command, isMain)
        : t('usage.name.languageServer', { name: server })
    everything.push({ pid: row.pid, name, ...entry })
  }

  everything.sort((a, b) => b.memoryBytes - a.memoryBytes)
  result.processes = everything.slice(0, listedProcesses)
  for (const rest of everything.slice(listedProcesses)) add(result.others, rest)
  return result
}
