import { createHash } from 'node:crypto'
import { lstatSync, realpathSync, statSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, isAbsolute, relative } from 'node:path'
import { isNetworkPath } from '../../shared/paths'
import type { Project } from '../../shared/projects'
import {
  isCleanPath,
  isSameFile,
  mayReach,
  resolveEntryInside,
  resolveInside,
  type FileIdentity,
} from './paths'
import { createMemoryTrust, type ProjectTrust } from './trust'

/**
 * The open projects, and with them the only folders whose files the UI can reach. Everything a
 * domain reads, writes, watches or runs on behalf of the UI goes through `resolvePath` or
 * `resolveEntry`.
 */
export interface ProjectRegistry {
  /** In the order they were opened. */
  list(): Project[]
  /**
   * Grants access to a folder and opens it. Only for a folder that the user chose, or that the
   * main process created for the user. Never pass a path that came from the UI.
   */
  open(folder: string): Promise<Project>
  /**
   * Lets the UI open this folder later through `openAllowed`. Takes the root of a project as
   * `Project.root` reported it, and does not resolve it again: if a link takes its place, the
   * UI cannot open what the link points to. The same rule as for `open` applies.
   */
  allow(root: string): void
  /**
   * Opens a folder that `allow` was given. The only way for a path from the UI. A folder that
   * the main process made from a trusted project (a worktree, a copy) passes that project's id
   * as `trustedBy`, and inherits its trust; the id of a project that is not trusted adds nothing.
   */
  openAllowed(path: string, trustedBy?: string): Promise<Project>
  /** Whether the user trusts this project's folder to run its code. False for an unknown id. */
  isTrusted(projectId: string): boolean
  /** Like `isTrusted`, for a folder that is not necessarily open. `root` is a real path. */
  isFolderTrusted(root: string): boolean
  /**
   * Trusts a folder for good. Only after the user said yes in the native question, or for a
   * folder that the main process made for the user. Never because the UI says so.
   */
  trust(root: string): void
  /**
   * Takes the trust of a folder back, for a folder that is somebody else's code now although
   * the path was trusted before: a folder deleted and cloned again to the same place. Main
   * process only. Call it before the folder is opened, so that nothing sees it trusted.
   */
  revoke(root: string): void
  /** After the folder of an open project became trusted, or lost its trust. */
  onDidChangeTrust(listener: (project: Project) => void): () => void
  /** Ends the access to the project's folder. Does nothing for an unknown id. */
  close(projectId: string): void
  /**
   * The real location of `path`, to read or write what it leads to. Rejects if the project is
   * not open or the location is outside of it. Use the returned path, not the given one.
   */
  resolvePath(projectId: string, path: string): Promise<string>
  /**
   * Like `resolvePath`, for creating, renaming or deleting the entry at `path`: a link in the
   * last place stays a link. Rejects the project's root itself.
   */
  resolveEntry(projectId: string, path: string): Promise<string>
  /** After a project was opened. Not called again when an open project is opened again. */
  onDidOpen(listener: (project: Project) => void): () => void
  /** After a project was closed: the place to stop its watchers, processes and servers. */
  onDidClose(listener: (project: Project) => void): () => void
}

interface Entry {
  project: Project
  /** What the folder was when it was opened. A replacement at the same path is not it. */
  identity: FileIdentity
}

type Listener = (project: Project) => void

const projectId = (root: string): string =>
  createHash('sha256').update(root).digest('hex').slice(0, 16)

function realpathOrSelf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

function identifyNow(path: string): FileIdentity | null {
  try {
    const { dev, ino } = statSync(path, { bigint: true })
    return { dev, ino }
  } catch {
    return null
  }
}

function subscribe(listeners: Set<Listener>, listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function notify(listeners: Set<Listener>, project: Project): void {
  for (const listener of listeners) {
    try {
      listener({ ...project })
    } catch (error) {
      console.error(error)
    }
  }
}

export interface RegistryOptions {
  /**
   * The data folder of the app. Nothing in it is a project's file, and it is no project: it holds
   * what the next start opens without asking (IDE-142). A project that contains it, a user's
   * home folder say, still opens, without this part.
   */
  dataFolder?: string
}

export function createProjectRegistry(
  trust: ProjectTrust = createMemoryTrust(),
  { dataFolder }: RegistryOptions = {},
): ProjectRegistry {
  const realData = dataFolder === undefined ? null : realpathOrSelf(dataFolder)
  const isData = (path: string): boolean => {
    if (realData === null) return false
    const way = relative(realData, path)
    return way === '' || (!way.startsWith('..') && !isAbsolute(way))
  }
  const entries = new Map<string, Entry>()
  const allowed = new Set<string>()
  const opened = new Set<Listener>()
  const closed = new Set<Listener>()
  const trustChanged = new Set<Listener>()

  /** What the registry reports about a project: the stored fields and whether it is trusted. */
  const reported = ({ project }: Entry): Project => ({
    ...project,
    trusted: trust.isTrusted(project.root),
  })

  /** The open entry for this folder, also if it is reached by a second name (firmlinks). */
  function findOpen(root: string, identity: FileIdentity): Entry | undefined {
    return [...entries.values()].find((entry) => {
      if (entry.project.root === root) return true
      if (!isSameFile(entry.identity, identity)) return false
      // A folder that was renamed is not reachable by its old name any more.
      const still = identifyNow(entry.project.root)
      return still !== null && isSameFile(still, identity)
    })
  }

  /** Synchronous, so that two calls at the same time cannot add the same folder twice. */
  function admit(root: string): Project {
    if (isData(root)) throw new Error('Not a project: the data folder of the app')
    // Without following links: `root` was resolved, so a link here has just taken its place.
    const stats = lstatSync(root, { bigint: true })
    if (!stats.isDirectory()) throw new Error(`Not a folder: ${root}`)
    const identity = { dev: stats.dev, ino: stats.ino }

    const existing = findOpen(root, identity)
    if (existing) {
      // The user opened this place again, even if the folder there is a new one.
      if (existing.project.root === root) existing.identity = identity
      return reported(existing)
    }
    const project: Project = { id: projectId(root), root, name: basename(root) || root }
    const entry = { project, identity }
    entries.set(project.id, entry)
    notify(opened, reported(entry))
    return reported(entry)
  }

  function entryOf(id: string): Entry {
    const entry = entries.get(id)
    if (!entry) throw new Error(`Project is not open: ${id}`)
    return entry
  }

  async function checked(
    id: string,
    path: string,
    resolveIn: (root: FileIdentity, path: string) => Promise<string | null>,
  ): Promise<string> {
    const entry = entryOf(id)
    // Before the file system hears of it: a path over the network would open a connection.
    if (!mayReach(path, entry.project.root)) throw new Error(`Path is outside of the project: ${path}`)
    const location = await resolveIn(entry.identity, path)
    // The project may have been closed while the file system was answering.
    if (entries.get(id) !== entry) throw new Error(`Project is not open: ${id}`)
    if (location === null) throw new Error(`Path is outside of the project: ${path}`)
    if (isData(location)) throw new Error(`Path is in the data folder of the app: ${path}`)
    return location
  }

  function isTrusted(projectId: string): boolean {
    const entry = entries.get(projectId)
    return entry !== undefined && trust.isTrusted(entry.project.root)
  }

  return {
    list: () => [...entries.values()].map(reported),

    open: async (folder) => admit(await realpath(folder)),

    allow(root) {
      if (!isCleanPath(root)) throw new Error(`Cannot allow, not a clean absolute path: ${root}`)
      allowed.add(root)
    },

    async openAllowed(path, trustedBy) {
      // A path over the network is looked at only as the very root that was allowed: `realpath`
      // would open the connection, and the allowlist is not asked before it.
      const reachable = isCleanPath(path) && (!isNetworkPath(path) || allowed.has(path))
      const root = reachable ? await realpath(path).catch(() => null) : null
      if (root === null || !allowed.has(root)) {
        throw new Error(`Opening this folder is not allowed: ${path}`)
      }
      // Before the project is reported, so that nothing sees it restricted for a moment.
      if (trustedBy !== undefined && isTrusted(trustedBy)) trust.grant(root)
      return admit(root)
    },

    close(id) {
      const entry = entries.get(id)
      if (!entry) return
      entries.delete(id)
      notify(closed, reported(entry))
    },

    isTrusted,

    isFolderTrusted: (root) => trust.isTrusted(root),

    trust(root) {
      if (trust.isTrusted(root)) return
      trust.grant(root)
      for (const entry of entries.values()) {
        if (entry.project.root === root) notify(trustChanged, reported(entry))
      }
    },

    revoke(root) {
      if (!trust.isTrusted(root)) return
      trust.revoke(root)
      for (const entry of entries.values()) {
        if (entry.project.root === root) notify(trustChanged, reported(entry))
      }
    },

    onDidChangeTrust: (listener) => subscribe(trustChanged, listener),

    resolvePath: (id, path) => checked(id, path, resolveInside),
    resolveEntry: (id, path) => checked(id, path, resolveEntryInside),

    onDidOpen: (listener) => subscribe(opened, listener),
    onDidClose: (listener) => subscribe(closed, listener),
  }
}
