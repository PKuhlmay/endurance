/** Conflicts: marking a file as resolved, and ending a merge or rebase (IDE-193). */
import type { GitActivity } from './git-commit'
import type { LocalizedText } from './i18n'

export const gitConflictChannels = {
  activity: 'git:conflicts-activity',
  resolve: 'git:conflicts-resolve',
  abort: 'git:conflicts-abort',
} as const

export type ResolveResult =
  | { ok: true }
  | {
      ok: false
      /**
       * `cancelled`: the user said no to the question about the conflict markers. `gone`: the
       * path is not a listed change. `not-conflicted`: it is no conflict (any more).
       */
      reason: 'cancelled' | 'gone' | 'not-conflicted' | 'unavailable'
    }
  | { ok: false; reason: 'failed'; detail: LocalizedText | null }

export type AbortResult =
  | { ok: true }
  | {
      ok: false
      /**
       * `cancelled`: the user said no. `nothing`: nothing is going on. `changed`: something else
       * is going on than the user saw; nothing was ended.
       */
      reason: 'cancelled' | 'nothing' | 'unavailable'
    }
  | { ok: false; reason: 'changed'; activity: GitActivity }
  | { ok: false; reason: 'failed'; detail: LocalizedText | null }

export interface GitConflictsApi {
  /** The merge, rebase, cherry-pick, revert or `am` that is going on in the project; else null. */
  conflictActivity(projectId: string): Promise<GitActivity | null>
  /**
   * Marks a conflicted file as resolved (`git add`), after the main process has asked if conflict
   * markers are still in it.
   */
  markResolved(projectId: string, path: string): Promise<ResolveResult>
  /**
   * Ends what is going on (`git <it> --abort`), after the main process has asked the user: this
   * loses the work of it. `activity` is what the user saw; if another one is going on, nothing
   * is ended.
   */
  abortActivity(projectId: string, activity: GitActivity): Promise<AbortResult>
}
