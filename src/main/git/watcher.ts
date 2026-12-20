/** Watches for whatever may change the status of a repository: files, index, branches. */
import { childPath, isAtOrBelowPath, relativePath } from '../../shared/paths'
import type { TreeWatch, WatchTree } from '../files/watcher'
import { watchRecursively } from '../files/watcher'

export interface WatchedPlace {
  /** The project's folder. */
  projectRoot: string
  /** Null without a repository: then only a ".git" that appears is of interest. */
  git: { gitDir: string; commonDir: string } | null
}

/** A report goes out after this long without a further event ... */
const quietMs = 250
/** ... and, while events keep coming, this often. It limits how often git runs. */
const maxWaitMs = 2000

/** What is written below a git folder without changing what `status` says. */
const quietFolders = new Set(['objects', 'logs', 'hooks', 'lfs'])

/** What a change is about, as far as the watcher cares: nothing, a ref (IDE-69), or the rest. */
type Interest = 'none' | 'refs' | 'other'

/**
 * Whether a change at this path below a git folder is of interest, and whether it is about refs:
 * HEAD, a branch, a tag or a remote branch (loose below "refs", or packed in "packed-refs").
 */
function inGitFolder(path: string): Interest {
  if (path.endsWith('.lock')) return 'none'
  const [first = '', ...rest] = path.split('/')
  // The other worktrees have their own HEAD and index.
  if (first === 'worktrees') return 'none'
  // A submodule has a git folder of its own below "modules".
  if (first === 'modules') return rest.some((part) => quietFolders.has(part)) ? 'none' : 'other'
  if (quietFolders.has(first)) return 'none'
  return first === 'refs' || path === 'HEAD' || path === 'packed-refs' ? 'refs' : 'other'
}

/** With "/", as `inGitFolder` reads it; empty for the folder itself. */
const below = (path: string, folder: string): string => relativePath(folder, path) ?? ''

/** The same name can come in composed and decomposed form. */
const keyOf = (path: string): string => path.normalize('NFC')

/**
 * Whether git ignores a path below the project's folder: the path itself, or a folder above it.
 * `isIgnored` takes paths below the project's folder, with "/", in composed form.
 */
function isIgnoredBelow(name: string, isIgnored: (path: string) => boolean): boolean {
  const parts = keyOf(name).split('/')
  for (let length = 1; length <= parts.length; length++) {
    if (isIgnored(parts.slice(0, length).join('/'))) return true
  }
  return false
}

function interestIn(
  { projectRoot, git }: WatchedPlace,
  root: string,
  name: string,
  isIgnored: (path: string) => boolean,
): Interest {
  const path = keyOf(childPath(root, name))
  if (git === null) return name === '.git' || name.startsWith('.git/') ? 'other' : 'none'
  const gitDir = keyOf(git.gitDir)
  const commonDir = keyOf(git.commonDir)
  // First: the git folder of a linked worktree lies in "worktrees" of the common one.
  if (isAtOrBelowPath(path, gitDir)) return inGitFolder(below(path, gitDir))
  if (isAtOrBelowPath(path, commonDir)) return inGitFolder(below(path, commonDir))
  if (!isAtOrBelowPath(path, keyOf(projectRoot))) return 'none'
  const parts = name.split('/')
  // Installing packages makes thousands of events. Another repository's git folder says
  // nothing about this one.
  if (parts.includes('node_modules') || parts.includes('.git')) return 'none'
  // What git ignores is not in the status: a build writes there all the time (IDE-178).
  return isIgnoredBelow(name, isIgnored) ? 'none' : 'other'
}

/** The folders to watch, so that each one that matters is below exactly one of them. */
function foldersOf({ projectRoot, git }: WatchedPlace): string[] {
  const folders = [projectRoot]
  for (const folder of git ? [git.commonDir, git.gitDir] : []) {
    if (!folders.some((each) => isAtOrBelowPath(folder, each))) folders.push(folder)
  }
  return folders
}

/**
 * Calls `onChange` after changes that may have changed the status, debounced. Everything else
 * ends here and costs next to nothing. `refs` says whether, since the last report, a ref changed
 * (a commit, a tag, a fetch, a push): the status may not show that, but the history does.
 * `isIgnored` tells what git ignored when the status was last read (a path below the project's
 * folder, "/" and composed): events there are not reported. Anything it does not know yet is
 * reported, and the next read teaches it. Throws if a folder cannot be watched.
 */
export function createRepositoryWatcher(
  place: WatchedPlace,
  onChange: (change: { refs: boolean }) => void,
  onError: (error: Error) => void,
  watchTree: WatchTree = watchRecursively,
  isIgnored: (path: string) => boolean = () => false,
): TreeWatch {
  let timer: ReturnType<typeof setTimeout> | undefined
  let reportedAt = 0
  let lastEventAt = 0
  let pending = false
  let refsPending = false
  let closed = false

  function report(): void {
    const refs = refsPending
    pending = false
    refsPending = false
    reportedAt = Date.now()
    onChange({ refs })
  }

  function onTimer(): void {
    const now = Date.now()
    if (now - lastEventAt >= quietMs) {
      timer = undefined
      if (pending) report()
      return
    }
    if (pending && now - reportedAt >= maxWaitMs) report()
    timer = setTimeout(onTimer, quietMs)
  }

  function onEvent(refs: boolean): void {
    if (closed) return
    pending = true
    if (refs) refsPending = true
    lastEventAt = Date.now()
    // One timer for a whole burst, instead of a new one for each of many thousand events.
    if (timer === undefined) {
      reportedAt = lastEventAt
      timer = setTimeout(onTimer, quietMs)
    }
  }

  const trees: TreeWatch[] = []
  function close(): void {
    if (closed) return
    closed = true
    clearTimeout(timer)
    for (const tree of trees) tree.close()
  }

  try {
    for (const root of foldersOf(place)) {
      trees.push(
        watchTree(
          root,
          // Without a name, anything may have happened.
          (name) => {
            const interest = name === null ? 'refs' : interestIn(place, root, name, isIgnored)
            if (interest !== 'none') onEvent(interest === 'refs')
          },
          onError,
        ),
      )
    }
  } catch (error) {
    close()
    throw error
  }
  return { close }
}
