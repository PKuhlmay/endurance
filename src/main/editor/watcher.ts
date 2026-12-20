import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { WatchedFile } from '../../shared/editor'
import { isNetworkPath, relativePath } from '../../shared/paths'
import type { ProjectRegistry } from '../projects/registry'

/**
 * Notices changes to the open files. It asks the file system instead of waiting for its events
 * alone: that works the same when a file is replaced as a whole, when its folder is renamed,
 * when it comes back after being deleted and when a link points somewhere new.
 *
 * What it asks, and how often, depends on who can see the answer (IDE-181):
 * - Only the files of the project in front are looked at, none while the window is hidden. When
 *   a project comes to the front or the window is shown, every file of it is looked at once.
 * - A file that lies in the project's folder is looked at when the file watcher of the project
 *   reports a change at its place, within a fraction of a second, and otherwise once a second
 *   as a safety net: an event can be lost, and on a network drive there are none.
 * - Where there is no such watcher (it failed or has not started), the folder lies where events
 *   are not to be trusted (a network drive, an attached volume), or the file is gone or not
 *   reachable, it is looked at every round, as before.
 */
export interface FileWatcher {
  /** Replaces the list of watched files. */
  watch(files: readonly WatchedFile[]): void
  /** Reports the file again, whatever it was before. Does nothing for an unwatched one. */
  recheck(file: WatchedFile): void
  forget(projectId: string): void
  /**
   * Which project's files are looked at: the one in front, or null for none (the window is
   * hidden). Before the first call, all are. Looks at the files that come into view at once.
   */
  focus(projectId: string | null): void
  /**
   * The file watcher of the project saw something at this place, relative to the project's real
   * folder, or null if it does not say where. Looks at the files concerned soon.
   */
  changed(projectId: string, relative: string | null): void
  /** One round over everything in view. Runs by itself; exposed for tests. */
  check(): Promise<void>
}

export interface FileWatcherOptions {
  /** How often a round runs. Without it, nothing runs by itself. */
  intervalMs?: number
  /** How often a file that the file watcher covers is looked at as well. */
  safetyMs?: number
  /** Whether the file watcher of the project is running. */
  isWatched?: (projectId: string) => boolean
}

interface Entry {
  file: WatchedFile
  /** What was reported last; undefined before the first report. */
  reported?: string
  /** What the round before saw. */
  seen?: string
  /** Rounds in a row with something new that had not settled yet. */
  unsettled: number
  /** Where the file really is, relative to the project's folder; undefined if not known. */
  relative?: string
  /** Whether the project's folder is somewhere events are not to be trusted. */
  remote: boolean
  /** The root's own name: an event that names it concerns every file. */
  rootName?: string
  /** `relative` and `rootName` as events compare them: the same name in composed form. */
  relativeKey?: string
  rootKey?: string
  /** An event or a change of view asks for a look at once. */
  due: boolean
  lookedAt: number
}

/** After this many rounds, a file that never stops changing is reported anyway. */
const maxUnsettledRounds = 4
/** A file that the file watcher covers is looked at this often anyway. */
const defaultSafetyMs = 1000
/** Events come in bursts: the files concerned are looked at once after this. */
const wakeMs = 50

const keyOf = ({ projectId, path }: WatchedFile): string => `${projectId}\0${path}`

/** Where an event can be wrong or missing: a network share or an attached volume. */
const isRemoteRoot = (root: string): boolean =>
  isNetworkPath(root) || /^\/(?:Volumes|mnt|media)(?:\/|$)/.test(root)

interface Look {
  signature: string
  /** The real location, if the file could be resolved. */
  location?: string
}

async function lookAt(projects: ProjectRegistry, file: WatchedFile): Promise<Look> {
  try {
    const location = await projects.resolvePath(file.projectId, file.path)
    const stats = await stat(location, { bigint: true })
    const { dev, ino, size, mtimeNs, ctimeNs } = stats
    return { signature: [location, dev, ino, size, mtimeNs, ctimeNs].join('|'), location }
  } catch (error) {
    return {
      signature: error instanceof Error && 'code' in error ? String(error.code) : 'unreachable',
    }
  }
}

export function createFileWatcher(
  projects: ProjectRegistry,
  report: (file: WatchedFile) => void,
  options: FileWatcherOptions = {},
): FileWatcher {
  const { intervalMs, safetyMs = defaultSafetyMs, isWatched = () => false } = options
  const entries = new Map<string, Entry>()
  /** The project's real folder, once known. */
  const roots = new Map<string, string>()
  /** Undefined: all projects; null: none. */
  let scope: string | null | undefined
  let scheduled: ReturnType<typeof setTimeout> | undefined
  let woken: ReturnType<typeof setTimeout> | undefined
  let running = false

  const inView = (entry: Entry): boolean =>
    scope === undefined || entry.file.projectId === scope

  /** Whether the file needs looking at in a round that only takes what is due. */
  function isDue(entry: Entry, now: number): boolean {
    if (entry.due || entry.relative === undefined || entry.remote) return true
    if (!isWatched(entry.file.projectId)) return true
    return now - entry.lookedAt >= safetyMs
  }

  async function rootOf(projectId: string): Promise<string | undefined> {
    const known = roots.get(projectId)
    if (known !== undefined) return known
    try {
      const project = projects.list().find(({ id }) => id === projectId)
      if (!project) return undefined
      const root = await projects.resolvePath(projectId, project.root)
      roots.set(projectId, root)
      return root
    } catch {
      return undefined
    }
  }

  async function look(key: string, entry: Entry): Promise<void> {
    entry.due = false
    entry.lookedAt = Date.now()
    const { signature, location } = await lookAt(projects, entry.file)
    // The list may have changed while the file system was answering.
    if (entries.get(key) !== entry) return
    const root = location === undefined ? undefined : await rootOf(entry.file.projectId)
    if (entries.get(key) !== entry) return
    entry.relative = root !== undefined && location !== undefined ? (relativePath(root, location) ?? undefined) : undefined
    entry.remote = root !== undefined && isRemoteRoot(root)
    entry.rootName = root === undefined ? undefined : basename(root)
    // Normalized here, once: `changed` runs for every event of the file watcher, thousands during
    // a build, and compares with each open file (IDE-187).
    entry.relativeKey = entry.relative?.normalize('NFC')
    entry.rootKey = entry.rootName?.normalize('NFC')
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
    } else {
      // Something new that may still be written to: look again next round, not in a second.
      entry.due = true
    }
    entry.seen = signature
  }

  async function round(onlyDue: boolean): Promise<void> {
    const now = Date.now()
    for (const [key, entry] of [...entries]) {
      if (!inView(entry) || (onlyDue && !isDue(entry, now))) continue
      await look(key, entry)
    }
  }

  async function guarded(onlyDue: boolean): Promise<void> {
    if (running) return
    running = true
    try {
      await round(onlyDue)
    } catch (error) {
      console.error(error)
    } finally {
      running = false
    }
  }

  function schedule(): void {
    if (intervalMs === undefined || scheduled !== undefined) return
    // Nothing in view, nothing to look at: a hidden window keeps no timer.
    if (![...entries.values()].some(inView)) return
    scheduled = setTimeout(() => {
      void guarded(true).finally(() => {
        scheduled = undefined
        schedule()
      })
    }, intervalMs)
  }

  /** Looks soon at whatever is due, without waiting for the next round. */
  function wake(): void {
    if (intervalMs === undefined || woken !== undefined) return
    woken = setTimeout(() => {
      woken = undefined
      void guarded(true)
    }, wakeMs)
  }

  return {
    watch(files) {
      const wanted = new Map(files.map((file) => [keyOf(file), file]))
      for (const key of [...entries.keys()]) {
        if (!wanted.has(key)) entries.delete(key)
      }
      for (const [key, { projectId, path }] of wanted) {
        if (!entries.has(key)) {
          entries.set(key, {
            file: { projectId, path },
            unsettled: 0,
            remote: false,
            due: true,
            lookedAt: 0,
          })
        }
      }
      schedule()
      wake()
    },
    recheck(file) {
      const key = keyOf(file)
      const entry = entries.get(key)
      // A new entry, so that a round that is running does not report for the old one.
      if (entry) {
        entries.set(key, { ...entry, unsettled: 0, reported: undefined, seen: undefined, due: true })
        wake()
      }
    },
    forget(projectId) {
      roots.delete(projectId)
      for (const [key, entry] of entries) {
        if (entry.file.projectId === projectId) entries.delete(key)
      }
    },
    focus(projectId) {
      scope = projectId
      for (const entry of entries.values()) if (inView(entry)) entry.due = true
      schedule()
      wake()
    },
    changed(projectId, relative) {
      const name = relative?.normalize('NFC')
      let concerned = false
      for (const entry of entries.values()) {
        if (entry.file.projectId !== projectId || !inView(entry)) continue
        const mine = entry.relativeKey
        if (
          name === undefined ||
          name === entry.rootKey ||
          (mine !== undefined && (mine === name || mine.startsWith(`${name}/`)))
        ) {
          entry.due = true
          concerned = true
        }
      }
      if (concerned) wake()
    },
    check: () => round(false),
  }
}
