import type { LocalizedText } from './i18n'

/** Interface of the "state" domain: what is kept across restarts. */
export const stateChannels = {
  load: 'state:load',
  report: 'state:report',
  setRestoreOnStart: 'state:set-restore-on-start',
} as const

/** How much is kept. What is beyond is left out. */
export const stateLimits = {
  projects: 100,
  files: 500,
  claudeSessions: 50,
  pathLength: 4096,
} as const

/** Of the cursor, both counted from 1. */
export interface CursorPosition {
  line: number
  column: number
}

/** What is at the top of the editor: a line, and the pixels scrolled past its top. */
export interface ScrollPosition {
  line: number
  offset: number
}

/** An open file and where the user was in it; null for what is not known. */
export interface SessionFile {
  path: string
  cursor: CursorPosition | null
  scroll: ScrollPosition | null
  /** The tab shows the rendered view (Markdown preview, SVG image); absent for the text. */
  rendered?: true
}

/** The preferred sizes of the resizable panes. */
export interface SavedPaneSizes {
  left: number
  right: number
  bottom: number
}

/** Which of the terminal and the git log in the bottom pane the user wants to see. */
export interface SavedBottomShown {
  terminal: boolean
  gitLog: boolean
}

export interface ProjectSession {
  projectId: string
  /** In tab order. Absolute paths, built from the project's root. */
  files: SessionFile[]
  activeFile: string | null
  /** The tab sits in the parked group (IDE-127); absent for an active project. */
  parked?: true
}

/** What the UI knows and the next start needs. It names open projects by id only. */
export interface Session {
  activeProjectId: string | null
  /** In tab order. */
  projects: ProjectSession[]
  /** Null: nothing is saved, the defaults apply. */
  panes: SavedPaneSizes | null
  /** Absent: nothing is saved, both are shown. */
  bottomShown?: SavedBottomShown
}

export interface LoadedSession extends Session {
  /** Whether the next start restores. */
  restoreOnStart: boolean
  /** What could not be restored. */
  notices: LocalizedText[]
}

export interface StateApi {
  /**
   * What to show: for the projects that are open, their tabs. The first call of a run restores
   * the projects of the last one first, if the user wants that.
   */
  load(): Promise<LoadedSession>
  /** Takes over what the UI shows now. Ignores projects that are not open. */
  report(session: Session): Promise<void>
  setRestoreOnStart(restore: boolean): Promise<void>
}
