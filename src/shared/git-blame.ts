/** The blame column of the editor (IDE-84). Channel names are `git:blame-<name>`. */
import type { FileText } from './editor'

export const gitBlameChannels = {
  read: 'git:blame-read',
  /** The UI tells what the "Darstellung" menu item for the column should say. */
  menu: 'git:blame-menu',
  /** Event: the user chose "Blame anzeigen" or "Blame ausblenden" in the menu. */
  toggle: 'git:blame-toggle',
} as const

/** The commit that last changed some lines. */
export interface BlameCommit {
  /** The full id. */
  id: string
  author: string
  /** Seconds since 1970, when the author made the commit. */
  time: number
  /** The first line of the message. */
  summary: string
}

/** Who changed which line last. */
export interface GitBlame {
  commits: BlameCommit[]
  /**
   * One entry per line of the text that was asked about, as git counts them (the empty line
   * after a last line break is none): the index into `commits`, or null for a line that no
   * commit has: changed or new, also unsaved.
   */
  lines: (number | null)[]
}

/** What the menu item for the blame column of the file in front needs to know. */
export interface BlameMenuState {
  /** The file is in a repository and committed: blame can be shown. */
  available: boolean
  /** The column is shown for the file now. */
  shown: boolean
}

export const isBlameMenuState = (value: unknown): value is BlameMenuState =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Record<string, unknown>).available === 'boolean' &&
  typeof (value as Record<string, unknown>).shown === 'boolean'

export interface GitBlameApi {
  /**
   * Who changed each line of the file last, as of the last commit. `content` is the text that
   * the editor holds (also unsaved), so that lines that differ from the last commit come back
   * as null. Null if there is nothing to tell: no repository, a file that no commit has, an
   * ignored file or link, a file in another repository, or a line break that git does not
   * split lines at.
   */
  readBlame(projectId: string, path: string, content: FileText): Promise<GitBlame | null>
  /** Sets the "Darstellung" menu item for the blame column of the file in front. */
  setBlameMenu(state: BlameMenuState): Promise<void>
  /** The user chose that menu item. */
  onToggleBlame(listener: () => void): () => void
}
