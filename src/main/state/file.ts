import { constants, copyFileSync, existsSync, readFileSync, renameSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { cleanSessionTitle } from '../../shared/claude'
import { message, type LocalizedText } from '../../shared/i18n'
import {
  stateLimits,
  type CursorPosition,
  fontSizeLimits,
  type SavedBottomShown,
  type SavedFoldedColumns,
  type SavedFontSizes,
  type SavedLeftView,
  type SavedPaneSizes,
  type ScrollPosition,
} from '../../shared/state'
import { writeFileAtomically } from '../atomic-write'
import { isCleanPath } from '../projects/paths'

export const stateVersion = 1

export interface SavedFile {
  /** Relative to the project's root, so that it cannot name anything outside of it. */
  path: string
  cursor: CursorPosition | null
  scroll: ScrollPosition | null
  /** Shown as the rendered view, not as text. Missing for the text. */
  rendered?: true
}

/** A Claude session, as far as it takes to continue it. */
export interface SavedClaudeSession {
  /** The key of the session in Endurance. */
  id: string
  /** What claude knows the conversation by: the argument of `claude --resume`. */
  claudeSessionId: string
  title: string
  /** The folder claude works in; not necessarily the project's. */
  folder: string
  /** There only if it is certain that nothing has ever been sent to the conversation. */
  unused?: true
}

export interface SavedClaude {
  /** In tab order, at least one. */
  sessions: SavedClaudeSession[]
  /** The id of the one in front. */
  activeSession: string | null
}

/** What a project shows beside its tabs (IDE-196). */
export interface SavedView {
  /** Unfolded folders, relative to the project's root, parents before their children. */
  folders: string[]
  leftView: SavedLeftView
}

export interface SavedProject {
  /** `Project.root`. */
  root: string
  /** Missing for a file from before, and for a project whose view was never built. */
  view?: SavedView
  /** In tab order. */
  files: SavedFile[]
  activeFile: string | null
  /** Missing without a Claude session. */
  claude?: SavedClaude
  /** The tab is in the parked group (IDE-127). Missing for an active project. */
  parked?: true
}

export interface SavedWindow {
  /** Where and how large the window is while it is neither maximized nor in full screen. */
  x: number
  y: number
  width: number
  height: number
  maximized: boolean
  fullScreen: boolean
}

export interface SavedState {
  restoreOnStart: boolean
  window: SavedWindow | null
  panes: SavedPaneSizes | null
  bottomShown?: SavedBottomShown
  foldedColumns?: SavedFoldedColumns
  fonts?: SavedFontSizes
  /** The root of the project in front. */
  activeProject: string | null
  /** In tab order. */
  projects: SavedProject[]
}

export const emptyState = (): SavedState => ({
  restoreOnStart: true,
  window: null,
  panes: null,
  activeProject: null,
  projects: [],
})

export interface StateFile {
  /** What the file held at the start; the empty state if nothing was usable. */
  readonly initial: SavedState
  /** What went wrong with the file. */
  readonly notice: LocalizedText | null
  write(state: SavedState): void
}

// --- Reading ------------------------------------------------------------------------------
//
// A field that is missing gets its default, and fields that are not known are ignored. That is
// how a later version of the app can add data without a new schema version; the version only
// goes up when an old field changes its meaning. A field that is there but unusable is left
// out, and noted, so that a copy of the file is kept before it is written again.

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 1

/** Names below a folder, joined with "/", with nothing that could lead out of it. */
export const isRelativePath = (path: unknown): path is string =>
  typeof path === 'string' &&
  path.length <= stateLimits.pathLength &&
  !path.includes('\0') &&
  path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')

type Note = () => void

const parseBoolean = (value: unknown): boolean | null =>
  typeof value === 'boolean' ? value : null

/** Absent and null are fine. Anything else has to parse. */
function optional<T>(value: unknown, parse: (value: unknown) => T | null, note: Note): T | null {
  if (value === undefined || value === null) return null
  const parsed = parse(value)
  if (parsed === null) note()
  return parsed
}

/** Each usable item once, by `key`, and at most `limit` of them. */
function list<T>(
  value: unknown,
  parse: (item: unknown) => T | null,
  key: (item: T) => string,
  limit: number,
  note: Note,
): T[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    note()
    return []
  }
  const found = new Map<string, T>()
  for (const item of value as unknown[]) {
    const parsed = parse(item)
    if (parsed === null || found.has(key(parsed)) || found.size >= limit) note()
    else found.set(key(parsed), parsed)
  }
  return [...found.values()]
}

export const parseCursor = (value: unknown): CursorPosition | null =>
  isRecord(value) && isCount(value.line) && isCount(value.column)
    ? { line: value.line, column: value.column }
    : null

export const parseScroll = (value: unknown): ScrollPosition | null =>
  isRecord(value) && isCount(value.line) && isNumber(value.offset)
    ? { line: value.line, offset: value.offset }
    : null

function parseFile(value: unknown, note: Note): SavedFile | null {
  if (!isRecord(value) || !isRelativePath(value.path)) return null
  return {
    path: value.path,
    cursor: optional(value.cursor, parseCursor, note),
    scroll: optional(value.scroll, parseScroll, note),
    ...(value.rendered === true ? { rendered: true as const } : {}),
  }
}

/** Unusable folders are left out; a view that is no record is no view. */
function parseView(value: unknown, note: Note): SavedView | null {
  if (!isRecord(value)) return null
  return {
    folders: list(
      value.folders,
      (item) => (isRelativePath(item) ? item : null),
      (folder) => folder,
      stateLimits.folders,
      note,
    ),
    // Anything but a plain "search" leaves the files, which is where a project starts.
    leftView: value.leftView === 'search' ? 'search' : 'files',
  }
}

const isFolderPath = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= stateLimits.pathLength && isCleanPath(value)

// Both ids are checked strictly: claude's becomes an argument on its command line.
const sessionKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const conversationId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const isId = (value: unknown, pattern: RegExp): value is string =>
  typeof value === 'string' && pattern.test(value)

function parseClaudeSession(value: unknown, note: Note): SavedClaudeSession | null {
  if (!isRecord(value)) return null
  const { id, claudeSessionId, title, folder } = value
  if (!isId(id, sessionKey) || !isId(claudeSessionId, conversationId)) return null
  // Whether the folder is there is asked when claude is to run in it.
  if (typeof title !== 'string' || !isFolderPath(folder)) return null
  const name = cleanSessionTitle(title)
  if (name === '') return null
  const session = { id, claudeSessionId, title: name, folder }
  // Anything but a plain true leaves it unknown, which is the careful side.
  return optional(value.unused, parseBoolean, note) ? { ...session, unused: true } : session
}

function parseClaude(value: unknown, note: Note): SavedClaude | null {
  if (value === undefined || value === null) return null
  if (!isRecord(value)) {
    note()
    return null
  }
  const sessions = list(
    value.sessions,
    (item) => parseClaudeSession(item, note),
    (session) => session.id,
    stateLimits.claudeSessions,
    note,
  )
  if (sessions.length === 0) return null
  const activeSession = optional(
    value.activeSession,
    (id) => sessions.find((session) => session.id === id)?.id ?? null,
    note,
  )
  return { sessions, activeSession }
}

function parseProject(value: unknown, note: Note): SavedProject | null {
  if (!isRecord(value) || !isFolderPath(value.root)) return null
  const claude = parseClaude(value.claude, note)
  const view = optional(value.view, (item) => parseView(item, note), note)
  return {
    root: value.root,
    ...(view ? { view } : {}),
    // Anything but a plain true leaves it active; a file from before has no such field.
    ...(value.parked === true ? { parked: true as const } : {}),
    ...(claude ? { claude } : {}),
    files: list(
      value.files,
      (item) => parseFile(item, note),
      (file) => file.path,
      stateLimits.files,
      note,
    ),
    activeFile: optional(value.activeFile, (path) => (isRelativePath(path) ? path : null), note),
  }
}

function parseWindow(value: unknown): SavedWindow | null {
  if (!isRecord(value)) return null
  const { x, y, width, height, maximized, fullScreen } = value
  if (!isNumber(x) || !isNumber(y) || !isNumber(width) || !isNumber(height)) return null
  if (width <= 0 || height <= 0) return null
  if (typeof maximized !== 'boolean' || typeof fullScreen !== 'boolean') return null
  return { x, y, width, height, maximized, fullScreen }
}

export const parsePanes = (value: unknown): SavedPaneSizes | null =>
  isRecord(value) && isNumber(value.left) && isNumber(value.right) && isNumber(value.bottom)
    ? { left: value.left, right: value.right, bottom: value.bottom }
    : null

export const parseBottomShown = (value: unknown): SavedBottomShown | null =>
  isRecord(value) && typeof value.terminal === 'boolean' && typeof value.gitLog === 'boolean'
    ? { terminal: value.terminal, gitLog: value.gitLog }
    : null

export const parseFoldedColumns = (value: unknown): SavedFoldedColumns | null =>
  isRecord(value) && typeof value.left === 'boolean' && typeof value.right === 'boolean'
    ? { left: value.left, right: value.right }
    : null

const isFontSize = (value: unknown): value is number =>
  Number.isInteger(value) &&
  (value as number) >= fontSizeLimits.min &&
  (value as number) <= fontSizeLimits.max

/** Both sizes within the limits, or nothing: a file edited by hand must not blow up the UI. */
export const parseFontSizes = (value: unknown): SavedFontSizes | null =>
  isRecord(value) && isFontSize(value.editor) && isFontSize(value.terminal)
    ? { editor: value.editor, terminal: value.terminal }
    : null

type Parsed =
  | { kind: 'state'; state: SavedState; complete: boolean }
  | { kind: 'newer' }
  | { kind: 'unreadable' }

function parseState(text: string): Parsed {
  let content: unknown
  try {
    // An editor may have put a byte order mark in front; it is not part of the JSON.
    content = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { kind: 'unreadable' }
  }
  if (!isRecord(content) || !isCount(content.version)) return { kind: 'unreadable' }
  if (content.version > stateVersion) return { kind: 'newer' }

  let complete = true
  const note = (): void => {
    complete = false
  }
  const bottomShown = optional(content.bottomShown, parseBottomShown, note)
  const foldedColumns = optional(content.foldedColumns, parseFoldedColumns, note)
  const fonts = optional(content.fonts, parseFontSizes, note)
  const state: SavedState = {
    restoreOnStart: optional(content.restoreOnStart, parseBoolean, note) ?? true,
    window: optional(content.window, parseWindow, note),
    panes: optional(content.panes, parsePanes, note),
    ...(bottomShown ? { bottomShown } : {}),
    ...(foldedColumns ? { foldedColumns } : {}),
    ...(fonts ? { fonts } : {}),
    activeProject: optional(
      content.activeProject,
      (root) => (isFolderPath(root) ? root : null),
      note,
    ),
    projects: list(
      content.projects,
      (item) => parseProject(item, note),
      (project) => project.root,
      stateLimits.projects,
      note,
    ),
  }
  return { kind: 'state', state, complete }
}

// --- The file -----------------------------------------------------------------------------

type CopyReason = 'unreadable' | 'newer' | 'partly-invalid'

/** What is wrong with the file, and what became of the copy of it that is to be kept. */
function problemText(reason: CopyReason, copy: string | null, file: string): LocalizedText {
  switch (reason) {
    case 'unreadable':
      return copy !== null
        ? message('state.main.unreadable.copy', { copy })
        : message('state.main.unreadable.noCopy', { file })
    case 'newer':
      return copy !== null
        ? message('state.main.newer.copy', { copy })
        : message('state.main.newer.noCopy', { file })
    case 'partly-invalid':
      return copy !== null
        ? message('state.main.partlyInvalid.copy', { copy })
        : message('state.main.partlyInvalid.noCopy', { file })
  }
}

/** A name that is not taken, next to the file: "state.<reason>-<time>.json". */
function copyName(file: string, reason: CopyReason, time: Date): string {
  const extension = extname(file)
  const stem = `${basename(file, extension)}.${reason}-${time.toISOString().replace(/[:.]/g, '-')}`
  for (let attempt = 1; ; attempt++) {
    const suffix = attempt === 1 ? '' : `-${attempt}`
    const name = join(dirname(file), `${stem}${suffix}${extension}`)
    if (!existsSync(name)) return name
  }
}

/** Puts the file aside under another name; null if there is no way to. */
function keepCopy(file: string, reason: CopyReason, time: Date): string | null {
  const copy = copyName(file, reason, time)
  try {
    copyFileSync(file, copy, constants.COPYFILE_EXCL)
    return copy
  } catch (error) {
    console.error(error)
  }
  try {
    // A file that cannot even be read can still be moved.
    renameSync(file, copy)
    return copy
  } catch (error) {
    console.error(error)
    return null
  }
}

function readState(file: string): Parsed | null {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    // No file yet is the normal first start.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    console.error(error)
    return { kind: 'unreadable' }
  }
  return parseState(text)
}

const serialize = (state: SavedState): string =>
  `${JSON.stringify({ version: stateVersion, ...state }, null, 2)}\n`

/**
 * Reads the file once. Whatever it holds that is not taken over stays on disk as a copy,
 * before anything is written over it. If there is no way to keep that copy, nothing is
 * written at all.
 */
export function openStateFile(file: string, now: () => Date = () => new Date()): StateFile {
  const found = readState(file)
  const initial = found?.kind === 'state' ? found.state : emptyState()
  let notice: LocalizedText | null = null
  let writable = true

  const reason: CopyReason | null =
    found === null
      ? null
      : found.kind !== 'state'
        ? found.kind
        : found.complete
          ? null
          : 'partly-invalid'
  if (reason !== null) {
    const copy = keepCopy(file, reason, now())
    writable = copy !== null
    notice = problemText(reason, copy, file)
  }

  /** What the file holds, as far as this run has written it. */
  let written: string | null = null

  return {
    initial,
    notice,
    write(state) {
      const content = serialize(state)
      if (!writable || content === written) return
      try {
        writeFileAtomically(file, content)
        written = content
      } catch (error) {
        console.error(error)
      }
    },
  }
}
