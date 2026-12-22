/**
 * Merging the branch of a session's copy back (IDE-194). The merge runs in the project that the
 * session belongs to, as a git operation. Channel names are `git:<concern>-<name>`.
 */
import type { LocalizedText } from './i18n'

export const gitCopyMergeChannels = {
  merge: 'git:copy-merge',
} as const

export type CopyMergeResult =
  /** The branch of the copy is part of `target` now. */
  | { status: 'merged'; branch: string; target: string }
  /** The merge stopped with conflicts, which stand in the change list of the project. */
  | { status: 'conflict'; branch: string; target: string }
  /** Nothing was merged, and why. */
  | { status: 'refused'; message: LocalizedText }

export interface GitCopyMergeApi {
  /**
   * Merges the branch `claude/<name>` of the copy that Endurance made from this project into
   * the branch the copy was made from, which has to be checked out in the project. The page
   * names the copy, never a branch or a folder.
   */
  mergeCopy(projectId: string, name: string): Promise<CopyMergeResult>
}
