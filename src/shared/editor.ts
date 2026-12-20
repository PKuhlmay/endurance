/** Interface of the "editor" domain: reading and writing the files of the editor. */
export const editorChannels = {
  read: 'editor:read',
  write: 'editor:write',
  watch: 'editor:watch',
  /** UI to main: the project whose files are looked at, or null while the window is hidden. */
  focus: 'editor:focus',
  /** Event: a watched file may be different on disk now. */
  changed: 'editor:changed',
  /** Event: the user asked to close the active file tab (⌘W). */
  closeTab: 'editor:close-tab',
  /**
   * The page says which files hold text that is not saved, whenever that changes (IDE-192), so
   * that the question before quitting can name them.
   */
  reportUnsaved: 'editor:report-unsaved',
  /** Event: save every unsaved file, then say how it went (`savedAll`). The payload is an id. */
  saveAll: 'editor:save-all',
  /** The answer to `saveAll`: the id and whether nothing is left unsaved. */
  savedAll: 'editor:saved-all',
  /** An image file as a `data:` URL, for the image view and the images of a preview. */
  readImage: 'editor:read-image',
  /** Opens an http(s) link of a Markdown preview in the default browser. */
  openExternal: 'editor:open-external',
} as const

/** The editor refuses to open files larger than this. */
export const maxOpenBytes = 5 * 1024 * 1024

/** `mixed`: the file has more than one kind of line break. */
export type LineEnding = 'lf' | 'crlf' | 'cr' | 'mixed'

/** What the bytes of a text file need besides its text, to be written back as they were. */
export interface TextFormat {
  eol: LineEnding
  /** Whether the file starts with a UTF-8 byte order mark. */
  bom: boolean
}

export interface FileText extends TextFormat {
  /** Lines are separated by "\n". With `mixed`, every "\r" of the file is still in it. */
  text: string
}

export type RefusalReason = 'binary' | 'not-utf8' | 'too-large' | 'not-a-file' | 'no-access'

/**
 * A file as it is on disk. A `version` stands for the exact bytes: it only changes with them.
 * It is null if the bytes cannot be told.
 */
export type DiskFile =
  | ({ kind: 'text'; version: string } & FileText)
  | { kind: 'missing' }
  | { kind: 'refused'; reason: RefusalReason; version: string | null }

export type SaveFailure =
  | 'read-only'
  | 'no-access'
  | 'not-a-file'
  | 'disk-full'
  /** Windows: another program holds the file open, so it cannot be replaced. */
  | 'busy'
  | 'too-large'
  | 'invalid-text'
  | 'unknown'

export type SaveResult =
  | { kind: 'saved'; version: string }
  /** The file is not what the caller expected. Nothing was written. */
  | { kind: 'conflict' }
  | { kind: 'failed'; reason: SaveFailure }

/**
 * An image file as it is on disk. The main process reads it, because the page only loads
 * `'self'` and `data:`. A `version` stands for the exact bytes.
 */
export type ImageFile =
  | {
      kind: 'image'
      version: string
      /** Size of the file in bytes. */
      bytes: number
      /** `data:<mime>;base64,<bytes>` */
      url: string
    }
  | { kind: 'missing' }
  | { kind: 'refused'; reason: 'not-an-image' | 'too-large' | 'not-a-file' | 'no-access' }

export interface WatchedFile {
  projectId: string
  path: string
}

/** The unsaved files of one project, by their names. */
export interface UnsavedFiles {
  projectId: string
  files: string[]
}

export interface EditorApi {
  read(projectId: string, path: string): Promise<DiskFile>
  /**
   * Writes the file, but only if it is still the `expected` version; null means that there must
   * be no file. There is no way to write without saying what gets replaced.
   */
  write(
    projectId: string,
    path: string,
    content: FileText,
    expected: string | null,
  ): Promise<SaveResult>
  /**
   * Reads an image file (by its extension, see `shared/images.ts`) up to 20 MB. The path is
   * checked against the project like every other.
   */
  readImage(projectId: string, path: string): Promise<ImageFile>
  /** Opens the address in the default browser. Resolves to false for anything but http(s). */
  openExternal(url: string): Promise<boolean>
  /** The files to watch from now on. Replaces the list given before. */
  watch(files: WatchedFile[]): Promise<void>
  /**
   * Which project's files are looked at: the one in front, or null while the window is hidden.
   * The files of a project that comes into view are looked at at once, so that a change that
   * went unseen meanwhile is reported (IDE-181).
   */
  focus(projectId: string | null): void
  /**
   * A watched file may have changed; read it to find out. Also sent once soon after a file
   * was added to the list, so that no change before that gets lost.
   */
  onChanged(listener: (file: WatchedFile) => void): () => void
  onCloseTab(listener: () => void): () => void
  /** Tells the main process which files are not saved (IDE-192). Replaces the list before. */
  reportUnsaved(list: UnsavedFiles[]): void
  /** The main process asks to save everything; answer with `answerSaveAll`. */
  onSaveAll(listener: (id: number) => void): () => void
  answerSaveAll(id: number, saved: boolean): void
}
