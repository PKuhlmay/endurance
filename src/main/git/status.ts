/** The status of the open projects, and the watching for what may change it. */
import { access, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  gitChannels,
  maxListedChanges,
  maxListedIgnored,
  maxListedUntracked,
} from '../../shared/git'
import type {
  GitChange,
  GitChangeKind,
  GitChanged,
  GitNestedUntracked,
  GitStatus,
} from '../../shared/git'
import { message } from '../../shared/i18n'
import { relativePath } from '../../shared/paths'
import type { MainContext } from '../domain'
import type { Env } from '../environment/shell-env'
import type { TreeWatch, WatchTree } from '../files/watcher'
import { watchRecursively } from '../files/watcher'
import { projectPath, readGit, type Repository, type RepositoryLookup } from './repository'
import { createRepositoryCache } from './repository-cache'
import { errorDetail, type GitRunResult } from './run'
import { parseIgnored, parseStatus, type StatusRecord } from './status-parse'
import { createRepositoryWatcher, type WatchedPlace } from './watcher'

/** One listed change, with what git said about it. */
export interface ChangeEntry {
  change: GitChange
  /** See `StatusRecord.xy`. */
  xy: string
  /**
   * Also listed as untracked, next to "D.": removed from the index, with a file still in its
   * place.
   */
  untracked: boolean
  /** Relative to the top of the working tree. */
  path: string
  /** Of a rename or copy, relative to the top of the working tree. */
  originalPath: string | null
}

export interface StatusReading {
  status: GitStatus
  /** Null if the status is not that of a repository. */
  repository: Repository | null
  /** The listed and the cut off changes, by their UI path. */
  entries: ReadonlyMap<string, ChangeEntry>
}

export interface GitStatusService {
  /** The repository of an open project. Rejects if the project is not open. */
  lookup(projectId: string): Promise<RepositoryLookup>
  /**
   * The repository as seen from another working tree's folder, with that folder's own config: the
   * filters that run there are those of its config, not those of the project's (IDE-138). Ends
   * with the project like `lookup`. The caller has to have checked that the folder is a working
   * tree of the project's repository.
   */
  lookupFolder(projectId: string, folder: string): Promise<RepositoryLookup>
  /** Reads the status afresh, and watches for what may change it. */
  read(projectId: string): Promise<StatusReading>
  /**
   * Tells the UI to read the status again. `refs` is what the watcher says: a ref changed, so the
   * history has to be read again, too (a tag, a fetch). Whatever git itself does in a repository
   * reaches the watcher as well, so the other callers leave it out.
   */
  refresh(projectId: string, refs?: boolean): void
  /** Stops all watching and every git that only looks, for good. */
  dispose(): void
}

/**
 * `ls-files` for the ignored or the new files failed: the status goes on without that list, but
 * the reason is in the log and not lost. Not for git that was ended on purpose.
 */
function logFileListFailure(what: string, { code, failure, stderr }: GitRunResult): void {
  if (failure === 'cancelled') return
  console.error(
    `git ls-files for the ${what} files failed (${code ?? failure ?? 'no exit code'}): ${stderr.trim()}`,
  )
}

/** After a watcher fails the status is read again after 1 s, then 2 s, 4 s … and for 5 times. */
const watchRetryMs = 1000
const maxWatchRetries = 5

/** Written by the editor next to a file it saves, for a moment. */
const isTemporary = (path: string): boolean =>
  path.slice(path.lastIndexOf('/') + 1).startsWith('.endurance-save-')

function kindOf({ type, xy }: StatusRecord): GitChangeKind {
  if (type === 'unmerged') return 'conflicted'
  if (type === 'untracked') return 'added'
  const [index = '.', tree = '.'] = xy
  // Compared with the last commit: what is gone from disk is deleted, whatever the index says.
  if (tree === 'D') return 'deleted'
  if (index === 'R' || tree === 'R') return 'renamed'
  if (index === 'A' || index === 'C' || tree === 'A' || tree === 'C') return 'added'
  return index === 'D' ? 'deleted' : 'modified'
}

/**
 * Staged, and changed in the working tree on top of it (`git add -p`): the index differs from
 * HEAD, and the content on disk from the index. A file that is gone from disk is not that: it is
 * a deletion, as the list says. A submodule or another repository is only a link and has no such
 * state.
 */
function isPartlyStaged({ type, xy, submodule }: StatusRecord, isFolder: boolean): boolean {
  if (type !== 'ordinary' && type !== 'renamed') return false
  const [index = '.', tree = '.'] = xy
  return !submodule && !isFolder && index !== '.' && (tree === 'M' || tree === 'T')
}

function entriesOf(repository: Repository, records: StatusRecord[]): Map<string, ChangeEntry> {
  const entries = new Map<string, ChangeEntry>()
  for (const record of records) {
    // Only another repository is listed as a folder.
    const isFolder = record.path.endsWith('/')
    const path = isFolder ? record.path.slice(0, -1) : record.path
    const uiPath = projectPath(repository, path)
    if (uiPath === null || (record.type === 'untracked' && isTemporary(path))) continue

    const existing = entries.get(uiPath)
    if (existing) {
      // Removed from the index, but still there: one row, which differs from the last commit
      // at most in its content.
      existing.untracked = true
      existing.change.kind = 'modified'
      continue
    }
    const kind = kindOf(record)
    const originalPath = kind === 'renamed' || kind === 'deleted' ? record.originalPath : null
    entries.set(uiPath, {
      change: {
        path: uiPath,
        originalPath:
          kind === 'renamed' && originalPath !== null
            ? projectPath(repository, originalPath)
            : null,
        kind,
        repository: isFolder ? 'nested' : record.submodule ? 'submodule' : null,
        ...(isPartlyStaged(record, isFolder) ? { partlyStaged: true as const } : {}),
      },
      xy: record.xy,
      untracked: false,
      path,
      originalPath: record.originalPath,
    })
  }
  return entries
}

const byPath = (a: GitChange, b: GitChange): number =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0

const nothing = (status: GitStatus): StatusReading => ({
  status,
  repository: null,
  entries: new Map(),
})

/**
 * What git ignores below the project's folder. `--directory` lists a folder that is ignored as
 * a whole once, without looking into it, so a big `node_modules` costs nothing. If git fails
 * here, nothing is marked as ignored; the status itself does not depend on it.
 */
async function readIgnored(repository: Repository): Promise<string[]> {
  const result = await readGit(repository, [
    '--literal-pathspecs',
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '-z',
    '--',
    repository.prefix || '.',
  ])
  if (result.code !== 0) {
    logFileListFailure('ignored', result)
    return []
  }
  const ignored: string[] = []
  for (const path of parseIgnored(result.stdout)) {
    const uiPath = projectPath(repository, path)
    if (uiPath !== null) ignored.push(uiPath)
    if (ignored.length >= maxListedIgnored) break
  }
  return ignored
}

/**
 * What git neither tracks nor ignores below the project's folder (IDE-85), the same way as
 * `readIgnored`: a folder with nothing tracked in it is listed once. `--no-empty-directory`
 * leaves out folders without a file, which git does not see at all.
 */
async function readUntracked(
  repository: Repository,
  /** The folder of an inner repository below the top, ending in "/". Empty for the repository itself. */
  dir = '',
  depth = 0,
  budget: { left: number } = { left: maxScannedFolders },
): Promise<{ untracked: string[]; nested: GitNestedUntracked[] }> {
  const none = { untracked: [], nested: [] }
  const here = dir === '' ? repository : { ...repository, top: join(repository.top, dir) }
  const result = await readGit(here, [
    '--literal-pathspecs',
    'ls-files',
    '--others',
    '--exclude-standard',
    '--directory',
    '--no-empty-directory',
    '-z',
    '--',
    (dir === '' && repository.prefix) || '.',
  ])
  if (result.code !== 0) {
    logFileListFailure('untracked', result)
    return none
  }
  const untracked: string[] = []
  // The output has the shape of the ignored paths: a folder that is listed as a whole.
  for (const path of parseIgnored(result.stdout)) {
    const uiPath = projectPath(repository, dir + path)
    if (uiPath !== null) untracked.push(uiPath)
    if (untracked.length >= maxListedUntracked) break
  }

  // Inner repositories (IDE-85): a nested one is listed as a folder, a submodule is named in
  // `.gitmodules`. Their own `.gitignore` decides what is untracked below them.
  if (depth >= maxNestingDepth) return { untracked, nested: [] }
  const folders = result.stdout.split('\0').filter((path) => path.endsWith('/'))
  const submodules = (await submodulePaths(here)).map((path) => `${path}/`)
  // All at once: the folders share one budget, so that a project full of untracked folders
  // costs a bounded number of reads. The budget is spent in listing order.
  const found = await Promise.all([
    ...submodules.map(async (path) => ((await exists(join(here.top, path, '.git'))) ? [path] : [])),
    ...folders.map((path) => findInnerRepositories(here.top, path, budget)),
  ])
  const inners = [...new Set(found.flat())]
  const inside = await Promise.all(
    inners.map(async (inner) => {
      const root = projectPath(repository, (dir + inner).slice(0, -1))
      if (root === null) return null
      return { root, ...(await readUntracked(repository, dir + inner, depth + 1, budget)) }
    }),
  )
  const nested: GitNestedUntracked[] = []
  for (const entry of inside) {
    if (entry === null) continue
    nested.push({ root: entry.root, untracked: entry.untracked }, ...entry.nested)
  }
  return { untracked, nested }
}

/**
 * The folders at or below `folder` (ending in "/", below `top`) that hold a `.git`, as paths
 * below `top`. Git lists a whole untracked folder as one entry, so a repository below the
 * folder's own top level is only found by looking: `maxNestingDepth` levels down, and never in
 * more folders than what is left of `budget`. Does not look into a repository it found.
 */
async function findInnerRepositories(
  top: string,
  folder: string,
  budget: { left: number },
): Promise<string[]> {
  const found: string[] = []
  let level = [folder]
  for (let depth = 0; depth <= maxNestingDepth && level.length > 0; depth++) {
    const visited = level.slice(0, Math.max(budget.left, 0))
    budget.left -= visited.length
    const listings = await Promise.all(
      visited.map((path) =>
        readdir(join(top, path), { withFileTypes: true }).catch(() => null),
      ),
    )
    level = []
    listings.forEach((entries, index) => {
      const path = visited[index]
      if (!entries || path === undefined) return
      if (entries.some((entry) => entry.name === '.git')) {
        found.push(path)
        return
      }
      for (const entry of entries) {
        if (entry.isDirectory()) level.push(`${path}${entry.name}/`)
      }
    })
  }
  return found
}

/** How many repositories may lie inside each other below a project. */
const maxNestingDepth = 3

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  )

/** The folders that the `.gitmodules` of a working tree names, as the file spells them. */
async function submodulePaths(repository: Repository): Promise<string[]> {
  const file = join(repository.top, '.gitmodules')
  if (!(await exists(file))) return []
  const result = await readGit(repository, [
    'config',
    '-z',
    '--file',
    file,
    '--get-regexp',
    '^submodule\\..*\\.path$',
  ])
  if (result.code !== 0) return []
  return result.stdout
    .split('\0')
    .map((record) => record.split('\n').slice(1).join('\n').replace(/\/+$/, ''))
    .filter((path) => path !== '')
}

async function readStatus(repository: Repository): Promise<StatusReading> {
  const [result, ignored, { untracked, nested }] = await Promise.all([
    readGit(repository, [
      '--literal-pathspecs',
      'status',
      '--porcelain=v2',
      '--branch',
      '-z',
      '--untracked-files=all',
      '--find-renames',
      // Looking into a submodule would run git with the submodule's own config.
      '--ignore-submodules=dirty',
      '--',
      repository.prefix || '.',
    ]),
    readIgnored(repository),
    readUntracked(repository),
  ])
  if (result.code !== 0) {
    if (result.failure === 'not-found') return nothing({ kind: 'git-missing' })
    return nothing({ kind: 'error', detail: errorDetail(result) })
  }
  const { head, upstream, records } = parseStatus(result.stdout)
  const entries = entriesOf(repository, records)
  const changes = [...entries.values()].map((entry) => entry.change).sort(byPath)
  return {
    status: {
      kind: 'repository',
      head,
      upstream,
      changes: changes.slice(0, maxListedChanges),
      total: changes.length,
      ignored,
      untracked,
      nestedUntracked: nested,
    },
    repository,
    entries,
  }
}

interface Watch {
  /** What is watched, to notice that a repository came, went or moved. */
  key: string
  watch: TreeWatch
}

export function createStatusService(
  { projects, send }: Pick<MainContext, 'projects' | 'send'>,
  environment: () => Promise<Readonly<Env>>,
  watchTree: WatchTree = watchRecursively,
): GitStatusService {
  /** Aborted when the project closes: ends the git that only looks. */
  const lifetimes = new Map<string, AbortController>()
  /** The repository of each project, kept until its files say that it is another one (IDE-180). */
  const repositories = createRepositoryCache()
  const watches = new Map<string, Watch>()
  /**
   * What git ignored at the last read of each project, below its folder (IDE-178). The watcher
   * does not report what happens there: a build writes into such folders all the time.
   */
  const ignored = new Map<string, Set<string>>()
  /** How many watchers of a project failed in a row, and the wait for the retry that follows. */
  const watchFailures = new Map<string, number>()
  const watchRetries = new Map<string, ReturnType<typeof setTimeout>>()
  let disposed = false

  function lifetimeOf(projectId: string): AbortSignal {
    let lifetime = lifetimes.get(projectId)
    if (!lifetime) {
      lifetime = new AbortController()
      if (disposed) lifetime.abort()
      lifetimes.set(projectId, lifetime)
    }
    return lifetime.signal
  }

  function unwatch(projectId: string): void {
    watches.get(projectId)?.watch.close()
    watches.delete(projectId)
  }

  function end(projectId: string): void {
    unwatch(projectId)
    watchFailures.delete(projectId)
    clearTimeout(watchRetries.get(projectId))
    watchRetries.delete(projectId)
    ignored.delete(projectId)
    lifetimes.get(projectId)?.abort()
    lifetimes.delete(projectId)
    repositories.forget(projectId)
  }
  projects.onDidClose(({ id }) => end(id))

  function refresh(projectId: string, refs = false): void {
    if (disposed || !projects.list().some(({ id }) => id === projectId)) return
    const change: GitChanged = { projectId, refs }
    send(gitChannels.changed, change)
  }

  function retryWatching(projectId: string): void {
    const failures = (watchFailures.get(projectId) ?? 0) + 1
    watchFailures.set(projectId, failures)
    if (failures > maxWatchRetries || watchRetries.has(projectId)) return
    watchRetries.set(
      projectId,
      setTimeout(() => {
        watchRetries.delete(projectId)
        refresh(projectId)
      }, watchRetryMs * 2 ** (failures - 1)),
    )
  }

  function follow(projectId: string, place: WatchedPlace): void {
    const key = JSON.stringify(place)
    if (watches.get(projectId)?.key === key) return
    unwatch(projectId)
    try {
      const watch = createRepositoryWatcher(
        place,
        ({ refs }) => {
          // It works: a later failure starts with the short wait again.
          watchFailures.delete(projectId)
          refresh(projectId, refs)
        },
        (error) => {
          console.error(error)
          // The next read starts a new one, but reads come from reports of the watcher: so the
          // UI is told to read, after a wait that grows, and for a few times only.
          unwatch(projectId)
          retryWatching(projectId)
        },
        watchTree,
        (path) => ignored.get(projectId)?.has(path) ?? false,
      )
      watches.set(projectId, { key, watch })
    } catch (error) {
      // The status can still be read; it just does not update by itself.
      console.error(error)
    }
  }

  async function lookup(projectId: string): Promise<RepositoryLookup> {
    const project = projects.list().find((each) => each.id === projectId)
    if (!project) throw new Error(`Project is not open: ${projectId}`)
    const signal = lifetimeOf(projectId)
    let projectRoot: string
    try {
      projectRoot = await projects.resolvePath(projectId, project.root)
    } catch (error) {
      if (signal.aborted) throw error
      return { kind: 'error', detail: message('git.main.projectUnreachable') }
    }
    const env = await environment()
    return repositories.lookup({ projectId, uiRoot: project.root, projectRoot, env, signal })
  }

  async function lookupFolder(projectId: string, folder: string): Promise<RepositoryLookup> {
    if (!projects.list().some(({ id }) => id === projectId)) {
      throw new Error(`Project is not open: ${projectId}`)
    }
    const env = await environment()
    return repositories.lookup(
      { projectId, uiRoot: folder, projectRoot: folder, env, signal: lifetimeOf(projectId) },
      folder,
    )
  }

  async function readNow(projectId: string): Promise<StatusReading> {
    // Before `lifetimeOf`, which would make a lifetime for a project that is not open.
    if (!projects.list().some(({ id }) => id === projectId)) {
      throw new Error(`Project is not open: ${projectId}`)
    }
    const signal = lifetimeOf(projectId)
    const found = await lookup(projectId)
    // The project may have been closed, and opened again, while git was answering.
    if (signal.aborted) throw new Error(`Project is not open: ${projectId}`)
    // Watching starts before reading, so that no change falls between the two.
    if (found.kind === 'repository') {
      const { projectRoot, gitDir, commonDir } = found.repository
      follow(projectId, { projectRoot, git: { gitDir, commonDir } })
      const reading = await readStatus(found.repository)
      // Closed meanwhile: git was ended, and what it said is a failure of its own making.
      if (signal.aborted) throw new Error(`Project is not open: ${projectId}`)
      if (reading.status.kind === 'repository') {
        const { uiRoot } = found.repository
        ignored.set(
          projectId,
          new Set(
            reading.status.ignored.flatMap((path) => {
              const below = relativePath(uiRoot, path)
              return below === null || below === '' ? [] : [below.normalize('NFC')]
            }),
          ),
        )
      }
      return reading
    }
    ignored.delete(projectId)
    const project = projects.list().find((each) => each.id === projectId)
    if (project) follow(projectId, { projectRoot: project.root, git: null })
    return nothing(found)
  }

  /**
   * The reads of one project: one runs, and one more waits for it. Whoever asks while one waits
   * gets that one, which starts after the question was asked, so every answer is at least as new
   * as the question, and an older read never ends after a newer one has begun. In a big
   * repository a read takes seconds, and the reports do not wait for it.
   */
  const reads = new Map<
    string,
    { running: Promise<StatusReading> | null; waiting: Promise<StatusReading> | null }
  >()

  function read(projectId: string): Promise<StatusReading> {
    let queue = reads.get(projectId)
    if (!queue) {
      queue = { running: null, waiting: null }
      reads.set(projectId, queue)
    }
    const own = queue
    if (own.waiting) return own.waiting
    const start = (): Promise<StatusReading> => {
      const run = readNow(projectId)
      own.running = run
      const done = (): void => {
        if (own.running === run) own.running = null
        if (own.running === null && own.waiting === null && reads.get(projectId) === own) {
          reads.delete(projectId)
        }
      }
      run.then(done, done)
      return run
    }
    if (own.running === null) return start()
    const never = (): void => {}
    own.waiting = own.running.then(never, never).then(() => {
      own.waiting = null
      return start()
    })
    return own.waiting
  }

  return {
    lookup,
    lookupFolder,
    read,
    refresh,
    dispose() {
      disposed = true
      for (const projectId of [...lifetimes.keys(), ...watches.keys()]) end(projectId)
      repositories.forgetAll()
    },
  }
}

/** The entries for paths that the UI names, or null if any of them is not a listed change. */
export function findChanges(
  { entries }: StatusReading,
  uiPaths: readonly string[],
): ChangeEntry[] | null {
  const found: ChangeEntry[] = []
  for (const path of uiPaths) {
    const entry = entries.get(path)
    if (!entry) return null
    found.push(entry)
  }
  return found
}

/** How many folders one status reading looks into for inner repositories (IDE-85). */
export const maxScannedFolders = 200
