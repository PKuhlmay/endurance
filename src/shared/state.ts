import type { LocalizedText } from './i18n'

/** Interface of the "state" domain: what is kept across restarts. */
export const stateChannels = {
  load: 'state:load',
  report: 'state:report',
  setRestoreOnStart: 'state:set-restore-on-start',
  viewOf: 'state:view-of',
} as const

/** How much is kept. What is beyond is left out. */
export const stateLimits = {
  projects: 100,
  files: 500,
  claudeSessions: 50,
  /** Unfolded folders of one project (IDE-196); the shallowest ones are kept. */
  folders: 200,
  /** Projects that were closed in this run and whose view is kept in case they come back. */
  closedProjects: 50,
  pathLength: 4096,
} as const

/**
 * What the left column shows, as far as it is worth bringing back: the usages and the problems
 * belong to a run (a language server, a search for usages), so they come back as the files.
 */
export type SavedLeftView = 'files' | 'search'

/** What a project shows beside its tabs (IDE-196). */
export interface ProjectView {
  /** The unfolded folders of the file tree, absolute, parents before their children. */
  folders: string[]
  leftView: SavedLeftView
}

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

/** Which of the two side columns are folded away (IDE-175). Their widths stay in `panes`. */
export interface SavedFoldedColumns {
  left: boolean
  right: boolean
}

/** The font sizes of the editor and of the terminals, in CSS pixels (IDE-175). */
export interface SavedFontSizes {
  editor: number
  terminal: number
}

/** The sizes the font can take, in whole pixels; a size outside of it is not read (IDE-175). */
export const fontSizeLimits = { min: 8, max: 32, default: 13 } as const

export interface ProjectSession {
  projectId: string
  /** In tab order. Absolute paths, built from the project's root. */
  files: SessionFile[]
  activeFile: string | null
  /** The tab sits in the parked group (IDE-127); absent for an active project. */
  parked?: true
  /**
   * Reported by the UI only for a project whose view it has built and restored; the main process
   * keeps what it has for the others. `load` leaves it out: see `viewOf`.
   */
  view?: ProjectView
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
  /** Absent: neither is folded. */
  foldedColumns?: SavedFoldedColumns
  /** Absent: the default size. */
  fonts?: SavedFontSizes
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
  /**
   * What the project showed in the last run, or before it was closed in this one; null if the
   * main process knows nothing. Asked when a project's view is first built, not for all at start.
   */
  viewOf(projectId: string): Promise<ProjectView | null>
}
