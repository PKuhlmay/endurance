/** Interface of the "files" domain: the file tree of a project. */
export const filesChannels = {
  list: 'files:list',
  release: 'files:release',
  create: 'files:create',
  rename: 'files:rename',
  trash: 'files:trash',
  reveal: 'files:reveal',
  copyPath: 'files:copy-path',
  openInBrowser: 'files:open-in-browser',
  changed: 'files:changed',
} as const

/**
 * What a row of the tree leads to. "unavailable" is a link that leads outside of the project or
 * nowhere, and anything that is neither a file nor a folder (sockets, pipes).
 */
export type EntryKind = 'folder' | 'file' | 'unavailable'

export interface FileEntry {
  name: string
  /** For a symbolic link, this describes its target. */
  kind: EntryKind
  /** Whether the entry itself is a symbolic link. */
  link: boolean
}

export type NewEntryKind = 'file' | 'folder'

/** "missing": the entry, or the folder it should go into, is not there any more. */
export type FileFailure = 'exists' | 'invalid-name' | 'missing' | 'denied' | 'failed'

export type FileResult = { ok: true } | { ok: false; reason: FileFailure }

export type TrashResult = FileResult | { ok: false; reason: 'cancelled' }

/** Which spelling of a path goes to the clipboard: from the project folder, or from the root. */
export type PathKind = 'relative' | 'absolute'

export interface FilesChanged {
  projectId: string
  /** Folders that the UI has listed and should list again. */
  folders: string[]
}

/**
 * Every path is absolute and built from `Project.root` and the names below it. The main process
 * checks each one against the project, and rejects what lies outside of it.
 */
export interface FilesApi {
  /**
   * The entries of one folder, folders first. From then on, changes to this folder are reported
   * through `onChanged`. Null if there is no folder at that path.
   */
  list(projectId: string, folder: string): Promise<FileEntry[] | null>
  /** Ends the reports for a folder and everything below it. */
  release(projectId: string, folder: string): Promise<void>
  /** Never overwrites anything. */
  create(projectId: string, folder: string, name: string, kind: NewEntryKind): Promise<FileResult>
  /** Renames within the same folder. Never overwrites anything. */
  rename(projectId: string, path: string, name: string): Promise<FileResult>
  /** Asks the user to confirm, then moves the entry to the Trash. */
  trash(projectId: string, path: string): Promise<TrashResult>
  /** Shows the entry, or the project folder itself, selected in a Finder window. */
  reveal(projectId: string, path: string): Promise<FileResult>
  /**
   * Puts the path of an entry on the clipboard. The project folder itself has no relative path.
   * The entry need not exist, so that the path of a tab whose file is gone can be copied.
   */
  copyPath(projectId: string, path: string, kind: PathKind): Promise<FileResult>
  /**
   * Opens the saved state of an HTML file of the project in the default browser, as a file://
   * address. A link that leads out of the project is rejected; a file that is gone is "missing".
   */
  openInBrowser(projectId: string, path: string): Promise<FileResult>
  onChanged(listener: (change: FilesChanged) => void): () => void
}

const asFolder = (folder: string): string => (folder.endsWith('/') ? folder : `${folder}/`)

export const childPath = (folder: string, name: string): string => asFolder(folder) + name

/** The folder that holds the entry at `path`. */
export const parentPath = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf('/'), 1))

/** Whether a file with this name is a page that the browser can show: `.html` or `.htm`. */
export const isHtmlPath = (path: string): boolean => /[^/]\.html?$/i.test(path)

/**
 * The way from the project folder `root` to `path`, with slashes and without a leading "./".
 * Null for the folder itself and for what is not below it.
 */
export const relativePath = (root: string, path: string): string | null => {
  const prefix = asFolder(root)
  return path.length > prefix.length && path.startsWith(prefix) ? path.slice(prefix.length) : null
}

/** Whether `path` names `folder` or something below it. A comparison of spellings only. */
export const isAtOrBelowPath = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(asFolder(folder))
