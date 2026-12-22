/** The side-by-side view of a change (IDE-33). Channel names are `git:diff-<name>`. */
import type { LineEnding } from './editor'
import type { LocalizedText } from './i18n'

export const gitDiffChannels = {
  read: 'git:diff-read',
} as const

/** A side with more bytes or lines than this is not compared. */
export const maxDiffBytes = 2 * 1024 * 1024
export const maxDiffLines = 50_000

/**
 * What to compare. Paths are absolute and built from `Project.root`; a file need not exist.
 * `originalPath` is where a renamed file was before, otherwise null. Both come from the UI, so
 * the main process has to check them.
 */
export type GitDiffRequest =
  /** The file on disk against the last commit. */
  | { kind: 'working-tree'; projectId: string; path: string; originalPath: string | null }
  /** A file as a commit changed it, against the commit's first parent (IDE-37). */
  | {
      kind: 'commit'
      projectId: string
      /** The commit's id in hex digits. */
      commit: string
      path: string
      originalPath: string | null
    }

/**
 * What every comparison tab asks for. `unsaved` is answered in the page, from the file on disk
 * and the text in the editor, so it also works without git (IDE-192); it is never sent.
 */
export type DiffRequest =
  | GitDiffRequest
  /** The file as it is on disk now against the text in the editor. */
  | { kind: 'unsaved'; projectId: string; path: string; originalPath: null }

/** A full or abbreviated commit id. Nothing else that git would understand, such as a branch. */
export const isCommitId = (value: string): boolean => /^[0-9a-f]{4,64}$/i.test(value)

/** Why two versions of a file are not shown. */
export type DiffRefusal =
  | 'binary'
  | 'not-utf8'
  | 'too-large'
  | 'lfs'
  | 'submodule'
  /** A folder that holds another repository. */
  | 'nested'
  | 'not-a-file'
  | 'no-access'

/** What the user has to know besides the two texts. */
export type DiffNote =
  | { kind: 'conflict' }
  | { kind: 'line-endings'; before: LineEnding; after: LineEnding }
  /** The UTF-8 byte order mark came or went. */
  | { kind: 'byte-order-mark'; added: boolean }
  /** Whether the file can be run changed. */
  | { kind: 'mode'; executable: boolean }
  /** A side is a symbolic link; its text is where it points. */
  | { kind: 'link' }
  /** The commit is a merge; it is compared with its first parent. */
  | { kind: 'merge' }
  /** The commit has no parent. */
  | { kind: 'first-commit' }

export type DiffResult =
  /**
   * The two versions, with lines separated by "\n". Null: there is no file on that side. The
   * two can be equal, if only something else about the file differs.
   */
  | {
      kind: 'compared'
      before: string | null
      after: string | null
      notes: DiffNote[]
      onDisk: boolean
    }
  /**
   * There is no change at this path (any more); with `commit`, the commit did not change it.
   * `onDisk` says in every case whether there is a file at the path that could be opened.
   */
  | { kind: 'unchanged'; onDisk: boolean }
  | { kind: 'refused'; reason: DiffRefusal; notes: DiffNote[]; onDisk: boolean }
  /** `detail` is what git said, or a text of our own. */
  | { kind: 'failed'; detail: LocalizedText; onDisk: boolean }

export interface GitDiffApi {
  /** Reads both sides of a change. It only looks: nothing is written. */
  readDiff(request: GitDiffRequest): Promise<DiffResult>
}
