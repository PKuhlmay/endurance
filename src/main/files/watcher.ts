import { existsSync, watch } from 'node:fs'
import { basename, dirname } from 'node:path'
import { childPath, isAtOrBelowPath, parentPath } from '../../shared/files'
import { currentPlatform, type Platform } from '../platform'

export interface TreeWatch {
  close(): void
}

/**
 * Watches everything below `root`. `onEvent` gets the path relative to the root, with "/" on
 * every system, or the name of the root folder when the folder itself is renamed or deleted.
 */
export type WatchTree = (
  root: string,
  onEvent: (filename: string | null) => void,
  onError: (error: Error) => void,
) => TreeWatch

/** Windows names a changed file with "\"; what gets the events reads "/" (IDE-117). */
export const treeName = (name: string | null, platform: Platform): string | null =>
  platform === 'win32' ? (name?.replaceAll('\\', '/') ?? null) : name

/**
 * On macOS a recursive `fs.watch` is one FSEvents stream for the whole tree. It is set up once
 * per project, no matter which folders are expanded, and follows paths, so folders can be
 * deleted, moved and recreated under it. The price is that events from node_modules and .git
 * arrive too; they cost about 2 µs each here, as long as nothing is done with them.
 *
 * Elsewhere the watch belongs to the folder that was there and not to its path, so a second
 * watch on the folder above notices when the root goes or comes back (IDE-116).
 */
const openRecursively: WatchTree = (root, onEvent, onError) => {
  const open = (): TreeWatch => {
    const watcher = watch(root, { recursive: true }, (_event, filename) =>
      onEvent(treeName(filename, currentPlatform())),
    )
    watcher.on('error', onError)
    return watcher
  }
  if (currentPlatform() === 'darwin') return open()

  const name = basename(root)
  let tree: TreeWatch | null = null
  // The watch above goes first: if the second one fails, nothing is left open (IDE-149).
  const above = watch(dirname(root), (event, filename) => {
    // Only a name that comes or goes; a change of the folder's attributes is none of this.
    if (event !== 'rename' || filename !== name) return
    tree?.close()
    tree = null
    try {
      if (existsSync(root)) tree = open()
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)))
    }
    onEvent(name)
  })
  above.on('error', onError)
  try {
    tree = open()
  } catch (error) {
    above.close()
    throw error
  }
  return {
    close() {
      above.close()
      tree?.close()
    },
  }
}

interface Subscriber {
  onEvent: (filename: string | null) => void
  onError: (error: Error) => void
}

interface Shared {
  tree: TreeWatch
  subscribers: Set<Subscriber>
}

/** The recursive watch of each root that is in use. */
const shared = new Map<string, Shared>()

/**
 * `openRecursively`, one per root however many ask: the file tree and the git status of a
 * project both watch its folder, and every watch costs a stream (macOS) or a watch for each
 * folder below the root, `node_modules` included (Linux, IDE-181). The events go to all who
 * asked. A watch that fails is dropped for all of them, and the next one asked for starts anew.
 */
export const watchRecursively: WatchTree = (root, onEvent, onError) => {
  const subscriber: Subscriber = { onEvent, onError }
  let entry = shared.get(root)
  if (!entry) {
    const subscribers = new Set<Subscriber>()
    const created: Shared = {
      subscribers,
      tree: openRecursively(
        root,
        (filename) => {
          // One that throws must not keep the others from the event.
          for (const each of [...subscribers]) {
            try {
              each.onEvent(filename)
            } catch (error) {
              console.error(error)
            }
          }
        },
        (error) => {
          if (shared.get(root) === created) shared.delete(root)
          created.tree.close()
          for (const each of [...subscribers]) {
            try {
              each.onError(error)
            } catch (cause) {
              console.error(cause)
            }
          }
        },
      ),
    }
    shared.set(root, created)
    entry = created
  }
  const mine = entry
  mine.subscribers.add(subscriber)
  return {
    close() {
      if (!mine.subscribers.delete(subscriber) || mine.subscribers.size > 0) return
      if (shared.get(root) === mine) shared.delete(root)
      mine.tree.close()
    },
  }
}

/** A report goes out after this long without a further event ... */
const quietMs = 100
/** ... and, while events keep coming, at least this often. */
const maxWaitMs = 500
/**
 * With this many events within `maxWaitMs`, macOS may have dropped some without saying which.
 * Once it is quiet again, every shown folder is reported. A steady writer (a log, a database
 * journal) stays far below: it is no storm however long it runs (IDE-149).
 */
const stormEvents = 500

export interface ProjectWatcher {
  /**
   * From now on, reports changes to a folder that the tree shows. `folder` is its path in the
   * tree, `location` where it really is (they differ behind a link).
   */
  add(folder: string, location: string): void
  /** Ends the reports for a folder of the tree and everything below it. */
  release(folder: string): void
  /** The folders that are reported now, with the places they are at. */
  folders(): [folder: string, location: string][]
  close(): void
}

/** Which tree folders to report, by the real path that an event can name. */
type Index = Map<string, Set<string>>

function addTo(index: Index, key: string, folder: string): void {
  const folders = index.get(key)
  if (folders) folders.add(folder)
  else index.set(key, new Set([folder]))
}

/** The same name can come in composed and decomposed form. */
const keyOf = (path: string): string => path.normalize('NFC')

/**
 * One watch for a project, turned into reports about the folders that the tree shows. Whatever
 * happens elsewhere ends here: two lookups per event and nothing else.
 */
export function createProjectWatcher(
  root: string,
  onChange: (folders: string[]) => void,
  onError: (error: Error) => void,
  watchTree: WatchTree = watchRecursively,
  /** Gets every event as it comes, for what is not about the tree (see `path-events.ts`). */
  onPath?: (relative: string | null) => void,
): ProjectWatcher {
  const rootKey = keyOf(root)
  const rootName = keyOf(basename(root))
  /** Tree folder to the real location it shows. */
  const shown = new Map<string, string>()
  /** Real folder to the tree folders that show it. */
  let showing: Index = new Map()
  /**
   * Real folder, and every folder above it up to the root, to the tree folders at or below it.
   * Renaming or deleting a folder only names that folder, not what is in it.
   */
  let affectedBy: Index = new Map()
  let stale = false

  function rebuild(): void {
    showing = new Map()
    affectedBy = new Map()
    for (const [folder, location] of shown) {
      addTo(showing, location, folder)
      for (
        let path = location;
        path !== rootKey && isAtOrBelowPath(path, rootKey);
        path = parentPath(path)
      ) {
        addTo(affectedBy, path, folder)
      }
    }
    stale = false
  }

  const changed = new Set<string>()
  /** The events since the last report, or since the window of `maxWaitMs` began. */
  let events = 0
  /** Some window of this burst had a storm's worth of events. */
  let storm = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let reportedAt = 0
  let lastEventAt = 0

  function report(): void {
    if (changed.size === 0) return
    const folders = [...changed]
    changed.clear()
    onChange(folders)
  }

  function onTimer(): void {
    const now = Date.now()
    if (now - lastEventAt < quietMs) {
      // Still busy. During a storm everything is reported at the end anyway.
      if (now - reportedAt >= maxWaitMs) {
        if (events >= stormEvents) storm = true
        else report()
        events = 0
        reportedAt = now
      }
      timer = setTimeout(onTimer, quietMs)
      return
    }
    if (storm || events >= stormEvents) markAll()
    timer = undefined
    events = 0
    storm = false
    report()
  }

  const mark = (folders: Set<string> | undefined): void => {
    for (const folder of folders ?? []) changed.add(folder)
  }
  const markAll = (): void => {
    for (const folder of shown.keys()) changed.add(folder)
  }

  function onEvent(filename: string | null): void {
    onPath?.(filename)
    if (stale) rebuild()
    const name = filename === null ? null : keyOf(filename)
    // The root's own name stands for the root itself. It can also be an entry of that name in
    // the root, so listing everything again covers both.
    if (name === null || name === rootName) {
      markAll()
    } else {
      const path = childPath(rootKey, name)
      mark(showing.get(parentPath(path)))
      mark(affectedBy.get(path))
    }
    events++
    lastEventAt = Date.now()
    // One timer for a whole burst, instead of a new one for each of many thousand events.
    if (timer === undefined) {
      reportedAt = lastEventAt
      timer = setTimeout(onTimer, quietMs)
    }
  }

  const tree = watchTree(root, onEvent, onError)
  let closed = false

  return {
    add(folder, location) {
      if (shown.get(folder) === keyOf(location)) return
      shown.set(folder, keyOf(location))
      stale = true
    },
    release(folder) {
      for (const each of shown.keys()) {
        if (!isAtOrBelowPath(each, folder)) continue
        shown.delete(each)
        changed.delete(each)
        stale = true
      }
    },
    folders: () => [...shown],
    close() {
      if (closed) return
      closed = true
      clearTimeout(timer)
      shown.clear()
      changed.clear()
      tree.close()
    },
  }
}
