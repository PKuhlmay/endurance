import { stateChannels, stateLimits, type Session } from '../../shared/state'
import type { IpcRegistrar } from '../ipc/handle'
import type { SessionStore } from './session'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isString = (value: unknown): value is string => typeof value === 'string'
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
/** No path of the file system is longer, and one that is cannot be saved. */
const isPathText = (value: unknown): boolean => isString(value) && value.length <= stateLimits.pathLength
const isPath = (value: unknown): boolean => value === null || isPathText(value)

const hasNumbers = (value: unknown, ...names: string[]): boolean =>
  isRecord(value) && names.every((name) => typeof value[name] === 'number')

/**
 * The session keeps the first `stateLimits.*` of everything. A report far beyond that is no
 * session, and walking through it is work for nothing (IDE-142), so it is turned down
 * at ten times the limit; between the two it is cut by the session as before.
 */
const reportFactor = 10

const isListOf = (value: unknown, isItem: (item: unknown) => boolean, limit: number): boolean =>
  Array.isArray(value) && value.length <= limit * reportFactor && value.every(isItem)

const isFile = (value: unknown): boolean =>
  isRecord(value) &&
  isPathText(value.path) &&
  (value.cursor === null || hasNumbers(value.cursor, 'line', 'column')) &&
  (value.scroll === null || hasNumbers(value.scroll, 'line', 'offset')) &&
  (value.rendered === undefined || value.rendered === true)

const isView = (value: unknown): boolean =>
  isRecord(value) &&
  isListOf(value.folders, isPathText, stateLimits.folders) &&
  (value.leftView === 'files' || value.leftView === 'search')

const isProject = (value: unknown): boolean =>
  isRecord(value) &&
  isString(value.projectId) &&
  isListOf(value.files, isFile, stateLimits.files) &&
  isPath(value.activeFile) &&
  (value.parked === undefined || value.parked === true) &&
  (value.view === undefined || isView(value.view))

/** The shape only: what of it is taken over is for the session to decide. */
const isSession = (value: unknown): value is Session =>
  isRecord(value) &&
  isPath(value.activeProjectId) &&
  isListOf(value.projects, isProject, stateLimits.projects) &&
  (value.panes === null || hasNumbers(value.panes, 'left', 'right', 'bottom')) &&
  (value.bottomShown === undefined ||
    (isRecord(value.bottomShown) &&
      isBoolean(value.bottomShown.terminal) &&
      isBoolean(value.bottomShown.gitLog))) &&
  (value.foldedColumns === undefined ||
    (isRecord(value.foldedColumns) &&
      isBoolean(value.foldedColumns.left) &&
      isBoolean(value.foldedColumns.right))) &&
  (value.fonts === undefined || hasNumbers(value.fonts, 'editor', 'terminal'))

export function registerStateHandlers(ipc: IpcRegistrar, session: SessionStore): void {
  ipc.handle(stateChannels.load, [], () => session.load())
  ipc.handle(stateChannels.report, [isSession], (reported) => session.report(reported))
  ipc.handle(stateChannels.setRestoreOnStart, [isBoolean], (restore) =>
    session.setRestoreOnStart(restore),
  )
  ipc.handle(stateChannels.viewOf, [isString], (projectId) => session.viewOf(projectId))
}
