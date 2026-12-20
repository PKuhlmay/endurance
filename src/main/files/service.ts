import {
  filesChannels,
  isAtOrBelowPath,
  type FileEntry,
  type FilesChanged,
  type NewEntryKind,
  type PathKind,
  type TrashResult,
} from '../../shared/files'
import type { MainContext } from '../domain'
import { isAbsent } from '../projects/paths'
import { readFolder } from './listing'
import { setProjectWatched } from './path-events'
import {
  copyEntryPath,
  createEntry,
  openInBrowser,
  renameEntry,
  revealEntry,
  trashEntry,
  type FileActions,
} from './operations'
import {
  createProjectWatcher,
  watchRecursively,
  type ProjectWatcher,
  type WatchTree,
} from './watcher'

const isString = (value: unknown): value is string => typeof value === 'string'
const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isString)
const isNewEntryKind = (value: unknown): value is NewEntryKind =>
  value === 'file' || value === 'folder'
const isPathKind = (value: unknown): value is PathKind =>
  value === 'relative' || value === 'absolute'

/** Registers the channels of the file tree. Returns the way to stop all watching. */
export function registerFileHandlers(
  { ipc, projects, send }: Pick<MainContext, 'ipc' | 'send' | 'projects'>,
  actions: FileActions,
  watchTree: WatchTree = watchRecursively,
  onPath?: (projectId: string, relative: string | null) => void,
): () => void {
  const watchers = new Map<string, ProjectWatcher>()
  /** The listings on the way, so that a release can stop them from watching their folder. */
  const listing = new Set<{ projectId: string; folder: string; released: boolean }>()
  /**
   * The folders that a failed watcher reported, until the next one takes them over. Without them
   * the tree would only be kept up to date for the folder that is listed next (IDE-149).
   */
  const inherited = new Map<string, [folder: string, location: string][]>()
  let confirming = false

  function stop(projectId: string): void {
    watchers.get(projectId)?.close()
    watchers.delete(projectId)
    setProjectWatched(projectId, false)
  }
  projects.onDidClose((project) => {
    stop(project.id)
    inherited.delete(project.id)
  })

  /** Only call this right after the registry has answered, so the project is still open. */
  function watcherOf(projectId: string, root: string): ProjectWatcher | undefined {
    const existing = watchers.get(projectId)
    if (existing) return existing
    try {
      const watcher = createProjectWatcher(
        root,
        (folders) => {
          const change: FilesChanged = { projectId, folders }
          send(filesChannels.changed, change)
        },
        (error) => {
          console.error(error)
          // The next listing starts a new one, which takes over what was shown.
          const failed = watchers.get(projectId)
          if (failed) inherited.set(projectId, failed.folders())
          stop(projectId)
        },
        watchTree,
        (relative) => onPath?.(projectId, relative),
      )
      watchers.set(projectId, watcher)
      setProjectWatched(projectId, true)
      const known = inherited.get(projectId) ?? []
      inherited.delete(projectId)
      for (const [folder, location] of known) watcher.add(folder, location)
      // Changes between the failure and now went unnoticed: the tree lists these again.
      if (known.length > 0) {
        send(filesChannels.changed, { projectId, folders: known.map(([folder]) => folder) })
      }
      return watcher
    } catch (error) {
      // The folder can still be listed; it just does not update by itself.
      console.error(error)
      return undefined
    }
  }

  async function list(projectId: string, folder: string): Promise<FileEntry[] | null> {
    const pending = { projectId, folder, released: false }
    listing.add(pending)
    try {
      const project = projects.list().find((each) => each.id === projectId)
      if (!project) throw new Error(`Project is not open: ${projectId}`)
      // With the project folder itself gone, the registry would call it "outside" of the project,
      // and the tree asks again when the watcher reports the removal (IDE-109). Only for the
      // project folder: "no folder" for one below it would make the tree forget it was expanded.
      if (folder === project.root && (await isAbsent(project.root))) return null
      const root = await projects.resolvePath(projectId, project.root)
      const location = await projects.resolvePath(projectId, folder)
      // Watching starts before reading, so that no change falls between the two.
      if (!pending.released) watcherOf(projectId, root)?.add(folder, location)
      return await readFolder(projects, projectId, folder, location)
    } finally {
      listing.delete(pending)
    }
  }

  function release(projectId: string, folder: string): void {
    for (const pending of listing) {
      if (pending.projectId === projectId && isAtOrBelowPath(pending.folder, folder)) {
        pending.released = true
      }
    }
    watchers.get(projectId)?.release(folder)
    const kept = inherited.get(projectId)?.filter(([each]) => !isAtOrBelowPath(each, folder))
    if (kept) inherited.set(projectId, kept)
  }

  /** One question at a time. */
  async function trash(
    projectId: string,
    path: string,
    unsaved: string[],
  ): Promise<TrashResult> {
    if (confirming) return { ok: false, reason: 'cancelled' }
    confirming = true
    try {
      return await trashEntry(projects, projectId, path, actions, unsaved)
    } finally {
      confirming = false
    }
  }

  ipc.handle(filesChannels.list, [isString, isString], list)
  ipc.handle(filesChannels.release, [isString, isString], release)
  ipc.handle(
    filesChannels.create,
    [isString, isString, isString, isNewEntryKind],
    (projectId, folder, name, kind) => createEntry(projects, projectId, folder, name, kind),
  )
  ipc.handle(filesChannels.rename, [isString, isString, isString], (projectId, path, name) =>
    renameEntry(projects, projectId, path, name),
  )
  ipc.handle(filesChannels.trash, [isString, isString, isStringList], trash)
  ipc.handle(filesChannels.reveal, [isString, isString], (projectId, path) =>
    revealEntry(projects, projectId, path, actions.showInFinder),
  )
  ipc.handle(filesChannels.copyPath, [isString, isString, isPathKind], (projectId, path, kind) =>
    copyEntryPath(projects, projectId, path, kind, actions.copyText),
  )
  ipc.handle(filesChannels.openInBrowser, [isString, isString], (projectId, path) =>
    openInBrowser(projects, projectId, path, actions.openExternal),
  )

  return () => {
    for (const projectId of [...watchers.keys()]) stop(projectId)
  }
}
