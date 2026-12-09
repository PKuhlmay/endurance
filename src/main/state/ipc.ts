import { stateChannels, type Session } from '../../shared/state'
import type { IpcRegistrar } from '../ipc/handle'
import type { SessionStore } from './session'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isString = (value: unknown): value is string => typeof value === 'string'
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isPath = (value: unknown): boolean => value === null || isString(value)

const hasNumbers = (value: unknown, ...names: string[]): boolean =>
  isRecord(value) && names.every((name) => typeof value[name] === 'number')

const isListOf = (value: unknown, isItem: (item: unknown) => boolean): boolean =>
  Array.isArray(value) && value.every(isItem)

const isFile = (value: unknown): boolean =>
  isRecord(value) &&
  isString(value.path) &&
  (value.cursor === null || hasNumbers(value.cursor, 'line', 'column')) &&
  (value.scroll === null || hasNumbers(value.scroll, 'line', 'offset')) &&
  (value.rendered === undefined || value.rendered === true)

const isProject = (value: unknown): boolean =>
  isRecord(value) &&
  isString(value.projectId) &&
  isListOf(value.files, isFile) &&
  isPath(value.activeFile) &&
  (value.parked === undefined || value.parked === true)

/** The shape only: what of it is taken over is for the session to decide. */
const isSession = (value: unknown): value is Session =>
  isRecord(value) &&
  isPath(value.activeProjectId) &&
  isListOf(value.projects, isProject) &&
  (value.panes === null || hasNumbers(value.panes, 'left', 'right', 'bottom')) &&
  (value.bottomShown === undefined ||
    (isRecord(value.bottomShown) &&
      isBoolean(value.bottomShown.terminal) &&
      isBoolean(value.bottomShown.gitLog)))

export function registerStateHandlers(ipc: IpcRegistrar, session: SessionStore): void {
  ipc.handle(stateChannels.load, [], () => session.load())
  ipc.handle(stateChannels.report, [isSession], (reported) => session.report(reported))
  ipc.handle(stateChannels.setRestoreOnStart, [isBoolean], (restore) =>
    session.setRestoreOnStart(restore),
  )
}
