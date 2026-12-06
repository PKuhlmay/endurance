import { execFile } from 'node:child_process'
import type { AppUsage } from '../../shared/usage'
import { footprintArguments, parseFootprint } from './footprint'
import {
  parseProcessTable,
  processTableArguments,
  summarizeTree,
  treeOf,
  type ProcessRow,
} from './processes'

/** Where a sample gets its data from; the real one runs `ps` and `footprint`. */
export interface UsageSources {
  /** The process table, and the pid of the `ps` that read it. Null if that failed. */
  readTable(): Promise<{ rows: ProcessRow[]; readerPid: number | undefined } | null>
  /** The physical footprint in bytes of each of these processes. Null if that failed. */
  readFootprints(pids: readonly number[]): Promise<Map<number, number> | null>
}

export interface TreeSamplerOptions {
  rootPid: number
  /** How long a footprint is used before it is read again. */
  footprintEveryMs: number
  now?: () => number
}

/**
 * Reads the process table for every sample, and the footprints only now and then: `footprint`
 * costs about 15 ms of CPU per process, `ps` reads the whole table at once. In between, the last
 * footprint of a process stands, and a process that came later counts with its resident size
 * until the next reading. A reading that fails leaves the old footprints in place.
 */
export function createTreeSampler(
  sources: UsageSources,
  options: TreeSamplerOptions,
): () => Promise<AppUsage | null> {
  const now = options.now ?? Date.now
  let footprints = new Map<number, number>()
  let readAt = Number.NEGATIVE_INFINITY

  return async () => {
    const table = await sources.readTable()
    if (table === null) return null
    const tree = treeOf(table.rows, options.rootPid, table.readerPid)

    if (tree.length > 0 && now() - readAt >= options.footprintEveryMs) {
      readAt = now()
      const fresh = await sources.readFootprints(tree.map((row) => row.pid))
      if (fresh !== null) footprints = fresh
    }
    return summarizeTree(table.rows, options.rootPid, table.readerPid, footprints)
  }
}

const logged = new Set<string>()

function logOnce(what: string, error: unknown): void {
  if (logged.has(what)) return
  logged.add(what)
  console.error(`[usage] ${what} failed:`, error)
}

function run(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeout: number,
): Promise<{ stdout: string; pid: number | undefined } | null> {
  return new Promise((resolve) => {
    const child = execFile(
      file,
      [...args],
      {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout,
        // Numbers must not depend on the user's language.
        env: { ...env, LC_ALL: 'C' },
      },
      (error, stdout) => {
        if (error !== null) {
          // Logged the first time only, since the next sample comes in 2 s.
          logOnce(file, error)
          resolve(null)
          return
        }
        resolve({ stdout, pid: child.pid })
      },
    )
  })
}

/** The real sources: `ps` for the table, and macOS's `footprint` for what Activity Monitor shows. */
export function systemSources(env: NodeJS.ProcessEnv): UsageSources {
  return {
    async readTable() {
      const result = await run('/bin/ps', processTableArguments, env, 5000)
      if (result === null) return null
      return { rows: parseProcessTable(result.stdout), readerPid: result.pid }
    },
    async readFootprints(pids) {
      const result = await run('/usr/bin/footprint', footprintArguments(pids), env, 10_000)
      if (result === null) return null
      const read = parseFootprint(result.stdout, new Set(pids))
      return read.size > 0 ? read : null
    },
  }
}
