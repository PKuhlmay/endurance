/** Interface of the "projects" domain: which folders are open, each as a project tab. */
export const projectChannels = {
  list: 'projects:list',
  openDialog: 'projects:open-dialog',
  openPath: 'projects:open-path',
  close: 'projects:close',
} as const

export interface Project {
  /** Derived from `root`: the same folder gets the same id, also after a restart. */
  id: string
  /** Absolute path of the project folder, with links resolved and in the spelling on disk. */
  root: string
  /** Name of the folder. */
  name: string
}

export interface OpenDialogResult {
  /** The chosen projects, in the order chosen, including ones that were open already. */
  opened: Project[]
  /** Chosen folders that could not be opened. */
  failed: string[]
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
}
