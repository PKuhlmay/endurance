import { execFile } from 'node:child_process'
import type { AppUsage } from '../../shared/usage'
import { readFile } from 'node:fs/promises'
import type { Platform } from '../platform'
import { footprintArguments, parseFootprint, parseSmapsRollup } from './footprint'
import {
  parseProcessTable,
  processTableArguments,
  summarizeTree,
  treeOf,
  type ProcessRow,
} from './processes'
import { windowsSources } from './windows'

/** Where a sample gets its data from; the real one runs `ps` and `footprint`. */
export interface UsageSources {
  /** The process table, and the pid of the `ps` that read it. Null if that failed. */
  readTable(): Promise<{ rows: ProcessRow[]; readerPid: number | undefined } | null>
  /** The physical footprint in bytes of each of these processes. Null if that failed. */
  readFootprints(pids: readonly number[]): Promise<Map<number, number> | null>
}

export interface TreeSamplerOptions {
  rootPid: number
  /** How long a footprint is used before it is read again, while the popover is open. */
  footprintEveryMs: number
  /** The same while it is closed; `footprintEveryMs` if not given (IDE-181). */
  idleFootprintEveryMs?: number
  /** The names of the language servers that run now, by pid (`summarizeTree`). */
  servers?: () => ReadonlyMap<number, string>
  now?: () => number
}

/**
 * Reads the process table for every sample, and the footprints only now and then: `footprint`
 * costs about 15 ms of CPU per process, `ps` reads the whole table at once. In between, the last
 * footprint of a process stands, and a process that came later counts with its resident size
 * until the next reading. A reading that fails leaves the old footprints in place. With the
 * popover closed (`detailed` false) the status bar shows one number and the footprints are read
 * less often; opening it reads them again at once if they are older than the shorter time.
 */
export function createTreeSampler(
  sources: UsageSources,
  options: TreeSamplerOptions,
): (detailed?: boolean) => Promise<AppUsage | null> {
  const now = options.now ?? Date.now
  let footprints = new Map<number, number>()
  let readAt = Number.NEGATIVE_INFINITY

  return async (detailed = true) => {
    const table = await sources.readTable()
    if (table === null) return null
    const tree = treeOf(table.rows, options.rootPid, table.readerPid)
    const readEveryMs = detailed
      ? options.footprintEveryMs
      : (options.idleFootprintEveryMs ?? options.footprintEveryMs)

    if (tree.length > 0 && now() - readAt >= readEveryMs) {
      readAt = now()
      const fresh = await sources.readFootprints(tree.map((row) => row.pid))
      if (fresh !== null) footprints = fresh
    }
    return summarizeTree(table.rows, options.rootPid, table.readerPid, footprints, options.servers?.())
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
        // Not the folder the app was started in, which can be a project: no relative entry of the
        // PATH may lead there (IDE-134).
        cwd: '/',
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

/** The Linux counterpart of `footprint`, one file per process; a process that has ended is left out. */
async function readLinuxFootprints(pids: readonly number[]): Promise<Map<number, number> | null> {
  const read = new Map<number, number>()
  await Promise.all(
    pids.map(async (pid) => {
      try {
        const bytes = parseSmapsRollup(await readFile(`/proc/${pid}/smaps_rollup`, 'utf8'))
        if (bytes !== null) read.set(pid, bytes)
      } catch {
        // Ended since the table was read, or not ours to read.
      }
    }),
  )
  return read.size > 0 ? read : null
}

/**
 * The real sources: `ps` for the table, and for the memory macOS's `footprint`, which is what
 * Activity Monitor shows, or /proc on Linux. Both programs come from the PATH.
 */
export function systemSources(env: NodeJS.ProcessEnv, platform: Platform): UsageSources {
  if (platform === 'win32') return windowsSources()
  return {
    async readTable() {
      const result = await run('ps', processTableArguments, env, 5000)
      if (result === null) return null
      return { rows: parseProcessTable(result.stdout), readerPid: result.pid }
    },
    async readFootprints(pids) {
      if (platform !== 'darwin') return readLinuxFootprints(pids)
      const result = await run('footprint', footprintArguments(pids), env, 10_000)
      if (result === null) return null
      const read = parseFootprint(result.stdout, new Set(pids))
      return read.size > 0 ? read : null
    },
  }
}
