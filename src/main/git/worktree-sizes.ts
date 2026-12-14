/** Disk space per worktree (IDE-93): `du` in the main process, kept in memory per repository. */
import { spawn } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import {
  gitWorktreeSizesChannels,
  ownSizes,
  type WorktreeSize,
  type WorktreeSizes,
  type WorktreeSizesChange,
} from '../../shared/git-worktree-sizes'
import type { Env } from '../environment/shell-env'
import { currentPlatform } from '../platform'
import type { GitContext, RegisterGitPart } from './context'
import { folderSize } from './folder-size'
import { createLimit } from './limit'
import { readWorktrees } from './worktrees'

/** `du` of a very large folder (node_modules in many copies) may take a while, but not forever. */
const duTimeoutMs = 5 * 60 * 1000
/** Two at a time: `du` reads the whole disk, and the app must stay usable. */
const parallelMeasurements = 2

const isString = (value: unknown): value is string => typeof value === 'string'

/** `du -sk` prints "<kilobytes>\t<folder>". */
export function parseDu(stdout: string): number | null {
  const match = /^(\d+)\s/.exec(stdout)
  return match?.[1] === undefined ? null : Number(match[1]) * 1024
}

export interface DuOptions {
  env: Readonly<Env>
  signal: AbortSignal
  timeoutMs?: number
}

/**
 * The disk space of one folder, with everything inside of it. Null if it was aborted. A folder
 * that is not there or not readable is `missing`. `du` ends with an error for a single folder
 * inside that it cannot read; what it counted is still the answer then.
 */
export async function measureFolder(
  folder: string,
  { env, signal, timeoutMs = duTimeoutMs }: DuOptions,
): Promise<WorktreeSize | null> {
  if (signal.aborted) return null
  try {
    await access(folder, constants.R_OK | constants.X_OK)
  } catch {
    return 'missing'
  }
  // There is no du on Windows (IDE-119).
  if (currentPlatform() === 'win32') return folderSize(folder, { signal, timeoutMs })
  return new Promise((resolve) => {
    let stdout = ''
    let timedOut = false
    const child = spawn('du', ['-sk', '--', folder], {
      // Not the project's folder: a relative entry in PATH must not find a "du" in it.
      cwd: '/',
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
      signal,
    })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => (stdout += chunk))
    child.on('error', () => {
      clearTimeout(timer)
      // Aborting reports as an error, too.
      resolve(signal.aborted ? null : 'missing')
    })
    child.on('close', () => {
      clearTimeout(timer)
      if (signal.aborted) resolve(null)
      else if (timedOut) resolve('timeout')
      else resolve(parseDu(stdout) ?? 'missing')
    })
  })
}

interface RepositoryEntry {
  own: Record<string, WorktreeSize>
  measuring: boolean
  measuredAt: number | null
}

export interface SizeService {
  read(projectId: string): Promise<WorktreeSizes>
  measure(projectId: string): Promise<WorktreeSizes>
}

export function createSizeService(
  { send, status }: Pick<GitContext, 'send' | 'status'>,
  now: () => number = Date.now,
  measureOne: typeof measureFolder = measureFolder,
): SizeService {
  /** By the git folder that all worktrees of a repository share. */
  const entries = new Map<string, RepositoryEntry>()
  const limit = createLimit(parallelMeasurements)

  const snapshot = (entry: RepositoryEntry | undefined): WorktreeSizes =>
    entry
      ? { sizes: { ...entry.own }, measuring: entry.measuring, measuredAt: entry.measuredAt }
      : { sizes: {}, measuring: false, measuredAt: null }

  async function read(projectId: string): Promise<WorktreeSizes> {
    const found = await status.lookup(projectId)
    if (found.kind !== 'repository') return snapshot(undefined)
    return snapshot(entries.get(found.repository.commonDir))
  }

  async function measure(projectId: string): Promise<WorktreeSizes> {
    const found = await status.lookup(projectId)
    if (found.kind !== 'repository') return snapshot(undefined)
    const { repository } = found
    const key = repository.commonDir
    const existing = entries.get(key)
    if (existing?.measuring) return snapshot(existing)
    const listing = await readWorktrees(repository)
    if (listing.kind !== 'worktrees') return snapshot(existing)

    // What the last time found stays in view until the new value is there.
    const entry: RepositoryEntry = existing ?? { own: {}, measuring: false, measuredAt: null }
    entries.set(key, entry)
    entry.measuring = true

    const folders = listing.worktrees.map((worktree) => worktree.folder)
    entry.own = Object.fromEntries(
      Object.entries(entry.own).filter(([folder]) => folders.includes(folder)),
    )
    const raw: Record<string, WorktreeSize> = {}
    const publish = (): void => {
      Object.assign(entry.own, ownSizes(folders, raw))
      const change: WorktreeSizesChange = { projectId, snapshot: snapshot(entry) }
      send(gitWorktreeSizesChannels.changed, change)
    }

    // In the background: the caller has its answer already.
    void Promise.all(
      listing.worktrees.map(async (worktree) => {
        if (worktree.missing) {
          raw[worktree.folder] = 'missing'
          return
        }
        const size = await limit(() =>
          measureOne(worktree.folder, { env: repository.readEnv, signal: repository.signal }),
        )
        if (size === null) return
        raw[worktree.folder] = size
        publish()
      }),
    )
      .then(() => {
        entry.measuring = false
        // An aborted measurement leaves no new time: the project is gone or the app ends.
        if (repository.signal.aborted) return
        entry.measuredAt = now()
        publish()
      })
      .catch((cause: unknown) => {
        entry.measuring = false
        console.error(cause)
      })
    return snapshot(entry)
  }

  return { read, measure }
}

export const registerGitWorktreeSizes: RegisterGitPart = (git: GitContext) => {
  const service = createSizeService(git)
  git.ipc.handle(gitWorktreeSizesChannels.read, [isString], (projectId) => service.read(projectId))
  git.ipc.handle(gitWorktreeSizesChannels.measure, [isString], (projectId) =>
    service.measure(projectId),
  )
}
