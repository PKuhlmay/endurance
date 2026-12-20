import type { LocalizedText } from './i18n'
import type { Project } from './projects'

/** Interface of the "start" domain: the start screen. */
export const startChannels = {
  listRecent: 'start:list-recent',
  recentBranches: 'start:recent-branches',
  removeRecent: 'start:remove-recent',
  chooseCloneFolder: 'start:choose-clone-folder',
  clone: 'start:clone',
  cancelClone: 'start:cancel-clone',
  createProject: 'start:create-project',
  /** Event: `CloneProgress`. */
  cloneProgress: 'start:clone-progress',
} as const

export interface CloneProgress {
  /** What git is doing: our own text as far as the step is known, otherwise git's own words. */
  phase: LocalizedText
  /** Of this step, 0 to 100. */
  percent: number
}

export interface StartFailure {
  status: 'failed'
  /** For the UI. */
  message: LocalizedText
  /** What git or the system said, if anything. */
  detail: string | null
}

/** How a clone or a new project ended. */
export type NewProjectResult =
  | { status: 'opened'; project: Project }
  | { status: 'cancelled' }
  | StartFailure

export interface RecentProject {
  /** `Project.root` as it was when the project was opened; what `projects.openPath` takes. */
  root: string
  /** Name of the folder. */
  name: string
  /** `root` for display, with the home folder as "~". */
  displayPath: string
  /** When the project was last opened, in milliseconds since 1970. */
  openedAt: number
  /** Whether the folder is still there. Only then can it be opened. */
  exists: boolean
}

export interface StartApi {
  /** The recently opened projects, the latest first. All that exist can be opened. */
  listRecent(): Promise<RecentProject[]>
  /**
   * The checked out Git branch of the recent projects, by root: the short commit id for a
   * detached HEAD. A folder without Git has no entry.
   */
  recentBranches(): Promise<Record<string, string>>
  /** Takes a project off the list. There is no way to add one. */
  removeRecent(root: string): Promise<void>
  /**
   * Lets the user choose, in the native dialog, the folder to clone into. The main process
   * keeps the choice for `clone` and returns it for display. Null if cancelled.
   */
  chooseCloneFolder(): Promise<string | null>
  /**
   * Clones into a new folder `folderName` below the chosen folder and opens it. The choice
   * holds until a clone has succeeded. One clone at a time.
   */
  clone(address: string, folderName: string): Promise<NewProjectResult>
  /** Stops the running clone; its `clone` call then resolves to "cancelled". */
  cancelClone(): Promise<void>
  /**
   * Lets the user name a new folder in the native dialog, creates it with `git init` and
   * opens it.
   */
  createProject(): Promise<NewProjectResult>
  /** Reports the progress of the running clone. Returns the way to unsubscribe. */
  onCloneProgress(listener: (progress: CloneProgress) => void): () => void
}
