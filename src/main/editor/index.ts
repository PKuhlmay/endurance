import { editorChannels, type FileText, type WatchedFile } from '../../shared/editor'
import { stateLimits } from '../../shared/state'
import type { RegisterDomain } from '../domain'
import { isProjectWatched, onDidChangePath } from '../files/path-events'
import { readProjectFile, writeProjectFile } from './disk'
import { readProjectImage } from './image'
import { openWebAddress } from './link'
import { registerUnsaved, type UnsavedRegistry } from './unsaved'
import { createFileWatcher } from './watcher'

/** A round over the files that need a look every time: those the file watcher does not cover. */
const watchIntervalMs = 300

const isString = (value: unknown): value is string => typeof value === 'string'
const isVersion = (value: unknown): value is string | null => value === null || isString(value)
const isProjectOrNull = isVersion

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isFileText = (value: unknown): value is FileText =>
  isObject(value) &&
  isString(value.text) &&
  typeof value.bom === 'boolean' &&
  ['lf', 'crlf', 'cr', 'mixed'].includes(value.eol as string)

/**
 * Every watched file is looked up and stat-ed every 300 ms, so a list is bounded (IDE-142): well
 * above what a person has open at once, far below what would keep the main process busy.
 */
export const maxWatchedFiles = 5000

const isWatchedFiles = (value: unknown): value is WatchedFile[] =>
  Array.isArray(value) &&
  value.length <= maxWatchedFiles &&
  value.every(
    (file) =>
      isObject(file) &&
      isString(file.projectId) &&
      isString(file.path) &&
      file.path.length <= stateLimits.pathLength,
  )

/** Reading, writing and watching the files of the editor. */
export const registerEditorIpc = (context: Parameters<RegisterDomain>[0]): UnsavedRegistry => {
  const { ipc, projects, send } = context
  const watcher = createFileWatcher(projects, (file) => send(editorChannels.changed, file), {
    intervalMs: watchIntervalMs,
    isWatched: isProjectWatched,
  })
  projects.onDidClose(({ id }) => watcher.forget(id))
  // The events of the file watcher of a project say which open files to look at (IDE-181).
  onDidChangePath((projectId, relative) => watcher.changed(projectId, relative))

  ipc.handle(editorChannels.read, [isString, isString], (projectId, path) =>
    readProjectFile(projects, projectId, path),
  )
  ipc.handle(
    editorChannels.write,
    [isString, isString, isFileText, isVersion],
    async (projectId, path, content, expected) => {
      const result = await writeProjectFile(projects, projectId, path, content, expected)
      // The editor knows the file as it is now, the watcher may not. If it changed back
      // before the watcher looked, the watcher would see nothing new and say nothing.
      watcher.recheck({ projectId, path })
      return result
    },
  )
  ipc.handle(editorChannels.readImage, [isString, isString], (projectId, path) =>
    readProjectImage(projects, projectId, path),
  )
  ipc.handle(editorChannels.openExternal, [isString], (url) => openWebAddress(url))
  ipc.handle(editorChannels.watch, [isWatchedFiles], (files) => watcher.watch(files))
  ipc.on(editorChannels.focus, [isProjectOrNull], (projectId) => watcher.focus(projectId))
  return registerUnsaved(context)
}
