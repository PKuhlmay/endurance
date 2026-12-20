/** Interface of the "projects" domain: which folders are open, each as a project tab. */
export const projectChannels = {
  list: 'projects:list',
  openDialog: 'projects:open-dialog',
  openPath: 'projects:open-path',
  close: 'projects:close',
  /** Request: shows the native question whether to trust a project's folder (IDE-130). */
  askTrust: 'projects:ask-trust',
  /** Event: `Project`, after the user trusted a folder that is open. */
  trustChanged: 'projects:trust-changed',
} as const

export interface Project {
  /** Derived from `root`: the same folder gets the same id, also after a restart. */
  id: string
  /** Absolute path of the project folder, with links resolved and in the spelling on disk. */
  root: string
  /** Name of the folder. */
  name: string
  /**
   * Whether the user trusts the folder to run its code (IDE-130). The main process sets it on
   * every project it reports; what is not set is not restricted by the UI, which only follows
   * the main process: it is the main process that refuses to start anything.
   */
  trusted?: boolean
}

/** Why a folder could not be opened (IDE-195): what the user can do about it differs. */
export type OpenFailureReason = 'missing' | 'not-a-folder' | 'denied' | 'failed'

export interface OpenFailure {
  path: string
  reason: OpenFailureReason
}

/**
 * `openPath` rejects with a message that starts with this and ends with the reason: the
 * rejection is all that crosses the bridge, and the message is its only text.
 */
export const openFailurePrefix = 'open-failed:'

export interface OpenDialogResult {
  /** The chosen projects, in the order chosen, including ones that were open already. */
  opened: Project[]
  /** Chosen folders that could not be opened, each with the reason. */
  failed: OpenFailure[]
}

export interface ProjectsApi {
  /** The open projects, in the order they were opened. */
  list(): Promise<Project[]>
  /** Lets the user choose folders in the native dialog and opens them. Empty if cancelled. */
  openDialog(): Promise<OpenDialogResult>
  /** Opens a folder that the main process has allowed before. Rejects any other path. */
  openPath(path: string): Promise<Project>
  /** Closes a project and with it the access to its folder. */
  close(id: string): Promise<void>
  /**
   * Makes the main process ask the user, in a native dialog, whether to trust the project's
   * folder. Resolves to whether the folder is trusted afterwards. The UI cannot grant trust
   * itself, only ask for the question.
   */
  askTrust(id: string): Promise<boolean>
  /** Called with the project when the user has trusted its folder. */
  onTrustChanged(listener: (project: Project) => void): () => void
}
