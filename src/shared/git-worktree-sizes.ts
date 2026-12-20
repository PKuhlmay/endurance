/** Disk space per worktree (IDE-93): what the main process measures and how it is told. */
import { isAtOrBelowPath, isSamePath } from './paths'

export const gitWorktreeSizesChannels = {
  /** What is known of the sizes of this project's repository. Starts nothing. */
  read: 'git:worktree-sizes-read',
  /** Starts measuring if it does not already run; answers at once with what is known. */
  measure: 'git:worktree-sizes-measure',
  /** Event: the snapshot changed, for a project. */
  changed: 'git:worktree-sizes-changed',
} as const

/**
 * The space one worktree takes: bytes without the worktrees that lie inside of it, so that
 * adding up the rows counts every byte once. `missing` is a folder that is not there or that
 * could not be read, `timeout` one that took too long to measure, `unavailable` that there is no
 * `du` to measure with, `unverified` that the folder is named in the repository's data but does
 * not point back to it (IDE-138): it is not measured.
 */
export type WorktreeSize = number | 'missing' | 'timeout' | 'unavailable' | 'unverified'

export interface WorktreeSizes {
  /** Per worktree folder; a folder that is not here has not been measured yet. */
  sizes: Record<string, WorktreeSize>
  /** Whether a measurement is running. The sizes of the one before stay in view meanwhile. */
  measuring: boolean
  /** When the last measurement ended, in ms since the epoch; null if there was none yet. */
  measuredAt: number | null
  /**
   * Counts up with every snapshot the main process makes. A window that gets two of them in the
   * wrong order keeps the one with the higher number.
   */
  revision: number
}

export interface WorktreeSizesChange {
  projectId: string
  snapshot: WorktreeSizes
}

export interface GitWorktreeSizesApi {
  readWorktreeSizes(projectId: string): Promise<WorktreeSizes>
  measureWorktreeSizes(projectId: string): Promise<WorktreeSizes>
  onWorktreeSizesChanged(listener: (change: WorktreeSizesChange) => void): () => void
}

/** Older than this, the sizes are measured again when the window opens. */
export const staleAfterMs = 10 * 60 * 1000

export const emptySizes: Readonly<WorktreeSizes> = {
  sizes: {},
  measuring: false,
  measuredAt: null,
  revision: 0,
}

/** Whether opening the window should start a measurement. */
export function needsMeasuring(snapshot: WorktreeSizes, now: number): boolean {
  if (snapshot.measuring) return false
  return snapshot.measuredAt === null || now - snapshot.measuredAt > staleAfterMs
}

const isInside = (folder: string, outer: string): boolean =>
  !isSamePath(folder, outer) && isAtOrBelowPath(folder, outer)

/**
 * What each folder takes by itself. `du` of a folder counts the worktrees inside of it too (a
 * copy of Claude Code lies under `.claude/worktrees` of the project), so from each folder the
 * nearest worktrees inside of it are taken away. A folder is only in the answer when its own
 * measurement and those of everything inside of it that was asked for have come; one that is
 * `missing` or `timeout` is passed on as it is, and takes nothing away.
 */
export function ownSizes(
  folders: readonly string[],
  measured: Readonly<Record<string, WorktreeSize>>,
): Record<string, WorktreeSize> {
  const result: Record<string, WorktreeSize> = {}
  for (const folder of folders) {
    const raw = measured[folder]
    if (raw === undefined) continue
    if (typeof raw !== 'number') {
      result[folder] = raw
      continue
    }
    const inside = folders.filter((other) => isInside(other, folder))
    // Only the nearest ones: they contain what lies deeper.
    const nearest = inside.filter((one) => !inside.some((other) => isInside(one, other)))
    if (nearest.some((each) => measured[each] === undefined)) continue
    const taken = nearest.reduce((sum, each) => {
      const size = measured[each]
      return typeof size === 'number' ? sum + size : sum
    }, 0)
    result[folder] = Math.max(raw - taken, 0)
  }
  return result
}
