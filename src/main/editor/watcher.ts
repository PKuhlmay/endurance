import { stat } from 'node:fs/promises'
import type { WatchedFile } from '../../shared/editor'
import type { ProjectRegistry } from '../projects/registry'

/**
 * Notices changes to the open files. It asks the file system again and again instead of waiting
 * for its events: that works the same when a file is replaced as a whole, when its folder is
 * renamed, when it comes back after being deleted and when a link points somewhere new. With
 * the few files that are open, the cost does not matter.
 */
export interface FileWatcher {
  /** Replaces the list of watched files. */
  watch(files: readonly WatchedFile[]): void
  /** Reports the file again, whatever it was before. Does nothing for an unwatched one. */
  recheck(file: WatchedFile): void
  forget(projectId: string): void
  /** One round. Runs by itself; exposed for tests. */
  check(): Promise<void>
}

interface Entry {
  file: WatchedFile
  /** What was reported last; undefined before the first report. */
  reported?: string
  /** What the round before saw. */
  seen?: string
  /** Rounds in a row with something new that had not settled yet. */
  unsettled: number
}

/** After this many rounds, a file that never stops changing is reported anyway. */
const maxUnsettledRounds = 4

const keyOf = ({ projectId, path }: WatchedFile): string => `${projectId}\0${path}`

async function signatureOf(projects: ProjectRegistry, file: WatchedFile): Promise<string> {
  try {
    const location = await projects.resolvePath(file.projectId, file.path)
    const stats = await stat(location, { bigint: true })
    const { dev, ino, size, mtimeNs, ctimeNs } = stats
    return [location, dev, ino, size, mtimeNs, ctimeNs].join('|')
  } catch (error) {
    return error instanceof Error && 'code' in error ? String(error.code) : 'unreachable'
  }
}

/** Without `intervalMs`, nothing runs by itself. */
export function createFileWatcher(
  projects: ProjectRegistry,
  report: (file: WatchedFile) => void,
  intervalMs?: number,
): FileWatcher {
  const entries = new Map<string, Entry>()
  let scheduled = false

  async function check(): Promise<void> {
    for (const [key, entry] of [...entries]) {
      const signature = await signatureOf(projects, entry.file)
      // The list may have changed while the file system was answering.
      if (entries.get(key) !== entry) continue
      if (signature === entry.reported) {
        entry.unsettled = 0
      } else if (
        entry.reported === undefined ||
        // The same twice in a row: whoever was writing is probably done.
        signature === entry.seen ||
        ++entry.unsettled >= maxUnsettledRounds
      ) {
        entry.reported = signature
        entry.unsettled = 0
        report({ ...entry.file })
      }
      entry.seen = signature
    }
  }

  function schedule(): void {
    if (intervalMs === undefined || scheduled || entries.size === 0) return
    scheduled = true
    setTimeout(() => {
      void check()
        .catch((error: unknown) => console.error(error))
        .finally(() => {
          scheduled = false
          schedule()
        })
    }, intervalMs)
  }

  return {
    watch(files) {
      const wanted = new Map(files.map((file) => [keyOf(file), file]))
      for (const key of [...entries.keys()]) {
        if (!wanted.has(key)) entries.delete(key)
      }
      for (const [key, { projectId, path }] of wanted) {
        if (!entries.has(key)) entries.set(key, { file: { projectId, path }, unsettled: 0 })
      }
      schedule()
    },
    recheck(file) {
      const key = keyOf(file)
      const entry = entries.get(key)
      // A new entry, so that a round that is running does not report for the old one.
      if (entry) entries.set(key, { file: entry.file, unsettled: 0 })
    },
    forget(projectId) {
      for (const [key, entry] of entries) {
        if (entry.file.projectId === projectId) entries.delete(key)
      }
    },
    check,
  }
}
