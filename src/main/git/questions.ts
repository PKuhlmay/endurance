import type { GitActivity } from '../../shared/git-commit'

/**
 * What the main process asks the user before it does something that loses work and that is not
 * the discard of one file (that has `DiscardQuestion`). It is asked here and not in the UI, so
 * that no call from the page can do it without the user's answer.
 */
export type GitQuestion =
  /** A file with conflict markers still in it is to be marked as resolved. Below the project. */
  | { kind: 'resolve-markers'; path: string }
  /** What is going on is to be ended, and what it has done so far is lost. */
  | { kind: 'abort'; activity: GitActivity }
  /** Several files or folders are to be discarded at once. */
  | DiscardManyQuestion

/** What "Verwerfen" on a folder or a selection is about, as one question. */
export interface DiscardManyQuestion {
  kind: 'discard-many'
  /** Below the project's folder, in the order of the list; every file that is affected. */
  paths: string[]
  /** How many of them have content that goes to the Trash, and how many lose it for good. */
  trashed: number
  lost: number
}

/** Asks the user. Resolves to whether they said yes. */
export type AskUser = (question: GitQuestion) => Promise<boolean>
