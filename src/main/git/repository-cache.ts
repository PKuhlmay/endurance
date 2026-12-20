/**
 * Remembers the repository of a project (IDE-180). Finding it costs two git processes, and
 * almost every action began with that. What is remembered is checked on each use against what
 * the file system says, without git: so a repository that was created, removed, replaced or
 * moved, or whose config changed, is looked up again, and nothing here has to be told.
 */
import { lstat, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isSamePath } from '../../shared/paths'
import type { Env } from '../environment/shell-env'
import { currentPlatform } from '../platform'
import {
  findRepository,
  homeOf,
  type LookupRequest,
  type Repository,
  type RepositoryLookup,
} from './repository'

/** A file that changed within this time before it was looked at may change again unnoticed. */
const racyMs = 1000

/** What a path is, as far as a change of it could matter: identity, and for files, time and size. */
async function describe(path: string, follow: boolean): Promise<{ text: string; changed: number }> {
  try {
    const stats = await (follow ? stat(path) : lstat(path))
    const identity = `${stats.dev}:${stats.ino}`
    // The time of a folder moves with every file git writes into it: only who it is counts.
    if (stats.isDirectory()) return { text: `d:${identity}`, changed: 0 }
    // /dev/null as the global config: its time is always now, and nothing is read from it.
    if (!stats.isFile() && !stats.isSymbolicLink()) return { text: `s:${identity}`, changed: 0 }
    const kind = stats.isSymbolicLink() ? 'l' : 'f'
    return {
      text: `${kind}:${identity}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`,
      changed: Math.max(stats.mtimeMs, stats.ctimeMs),
    }
  } catch {
    return { text: 'none', changed: 0 }
  }
}

/** The config files that git reads besides the repository's own, as far as the environment names them. */
function userConfigFiles(env: Readonly<Env>): string[] {
  const home = homeOf(env)
  const global =
    env.GIT_CONFIG_GLOBAL !== undefined
      ? [env.GIT_CONFIG_GLOBAL]
      : [join(home, '.gitconfig'), join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'git', 'config')]
  const system =
    env.GIT_CONFIG_NOSYSTEM === undefined || env.GIT_CONFIG_NOSYSTEM === '0'
      ? (env.GIT_CONFIG_SYSTEM ?? (currentPlatform() === 'win32' ? undefined : '/etc/gitconfig'))
      : undefined
  return system === undefined ? global : [...global, system]
}

/**
 * Everything the answer of `findRepository` hangs on: whether a `.git` is where a project's
 * folder and the top of its working tree are, who the git folders are, and the config files
 * that decide on filters and on `core.worktree`.
 */
export async function fingerprintOf(
  repository: Repository,
  env: Readonly<Env>,
): Promise<{ text: string; newest: number }> {
  const places: [string, boolean][] = []
  // A repository started in a folder between the project's and the top would be the new one.
  for (let folder = repository.projectRoot; ; ) {
    places.push([join(folder, '.git'), false])
    const above = dirname(folder)
    if (isSamePath(folder, repository.top) || above === folder) break
    folder = above
  }
  places.push([repository.gitDir, true], [repository.commonDir, true])
  places.push([join(repository.commonDir, 'config'), true], [join(repository.gitDir, 'config.worktree'), true])
  for (const file of userConfigFiles(env)) places.push([file, true])
  for (const file of repository.includes ?? []) places.push([file, true])

  const seen = await Promise.all(places.map(([path, follow]) => describe(path, follow)))
  return {
    text: seen.map(({ text }) => text).join('\n'),
    newest: Math.max(0, ...seen.map(({ changed }) => changed)),
  }
}

interface Entry {
  repository: Repository
  /** Null while a file of it is too young to tell, or if its config includes an unknown place. */
  fingerprint: string | null
  request: LookupRequest
}

export interface RepositoryCache {
  /** Like `findRepository`; the same answer as long as nothing about the repository changed. */
  lookup(request: LookupRequest, place?: string): Promise<RepositoryLookup>
  /** Forgets everything of a project, when it closes. */
  forget(projectId: string): void
  forgetAll(): void
}

export function createRepositoryCache(
  find: (request: LookupRequest) => Promise<RepositoryLookup> = findRepository,
  now: () => number = Date.now,
): RepositoryCache {
  /** By project, and within it by the folder asked about (the project's own is ""). */
  const entries = new Map<string, Map<string, Entry>>()
  const pending = new Map<string, Promise<RepositoryLookup>>()

  const sameRequest = (a: LookupRequest, b: LookupRequest): boolean =>
    a.env === b.env &&
    a.signal === b.signal &&
    a.projectRoot === b.projectRoot &&
    a.uiRoot === b.uiRoot

  function drop(projectId: string, place: string): void {
    const own = entries.get(projectId)
    own?.get(place)?.repository.objects.close()
    own?.delete(place)
  }

  async function lookup(request: LookupRequest, place = ''): Promise<RepositoryLookup> {
    const { projectId } = request
    const known = entries.get(projectId)?.get(place)
    if (known?.fingerprint && sameRequest(known.request, request) && !request.signal.aborted) {
      const current = await fingerprintOf(known.repository, request.env)
      if (current.text === known.fingerprint) return { kind: 'repository', repository: known.repository }
    }
    const key = `${projectId}\0${place}`
    const running = pending.get(key)
    if (running) return running
    const started = now()
    const search = (async (): Promise<RepositoryLookup> => {
      const found = await find(request)
      drop(projectId, place)
      if (found.kind !== 'repository' || request.signal.aborted) return found
      const fingerprint = await fingerprintOf(found.repository, request.env)
      // A file that has just been written may be written again within the same tick of the clock:
      // the entry stays, so that the next lookup ends its process, but it is never taken as it is.
      const racy = fingerprint.newest >= started - racyMs
      let own = entries.get(projectId)
      if (!own) entries.set(projectId, (own = new Map()))
      own.set(place, {
        repository: found.repository,
        fingerprint: racy || found.repository.includes === null ? null : fingerprint.text,
        request,
      })
      return found
    })()
    pending.set(key, search)
    const done = (): void => void (pending.get(key) === search && pending.delete(key))
    search.then(done, done)
    return search
  }

  return {
    lookup,
    forget(projectId) {
      entries.delete(projectId)
      for (const key of pending.keys()) if (key.startsWith(`${projectId}\0`)) pending.delete(key)
    },
    forgetAll() {
      entries.clear()
      pending.clear()
    },
  }
}
