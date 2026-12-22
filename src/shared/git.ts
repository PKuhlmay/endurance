/**
 * Interface of the "git" domain. This file holds what the status of a project is and what can
 * be done with a single change. Each further concern has a file of its own, `git-<concern>.ts`,
 * which `GitApi` puts together.
 */
import type { GitBlameApi } from './git-blame'
import type { GitBranchesApi } from './git-branches'
import type { GitCommitApi } from './git-commit'
import type { GitConflictsApi } from './git-conflicts'
import type { GitCopyApi } from './git-copy'
import type { GitCopyMergeApi } from './git-copy-merge'
import type { GitDiscardApi } from './git-discard'
import type { GitDiffApi } from './git-diff'
import type { GitIgnoreApi } from './git-ignore'
import type { GitLogApi } from './git-log'
import type { GitMarkersApi } from './git-markers'
import type { LocalizedText } from './i18n'
import type { GitSyncApi } from './git-sync'
import type { GitWorktreeSizesApi } from './git-worktree-sizes'
import type { GitWorktreesApi } from './git-worktrees'

export const gitChannels = {
  status: 'git:status',
  discard: 'git:discard',
  /** Event: the status of a project may be different now. */
  changed: 'git:changed',
} as const

/** More changes than this are counted, but not listed. */
export const maxListedChanges = 20_000

/** More ignored paths than this are dropped; a folder that is ignored as a whole counts as one. */
export const maxListedIgnored = 5_000

/** More untracked paths than this are dropped; a folder that is untracked as a whole counts as one. */
export const maxListedUntracked = 5_000

export type GitChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'conflicted'

export interface GitChange {
  /** Absolute and built from `Project.root`, like the paths of the file tree. */
  path: string
  /** Where a renamed file was, in the same spelling. Null for every other kind. */
  originalPath: string | null
  kind: GitChangeKind
  /** A folder that holds another repository ("nested"), or a submodule. Otherwise null. */
  repository: 'nested' | 'submodule' | null
  /**
   * The index differs from HEAD and the working tree from the index (`git add -p`, IDE-190). A
   * commit takes the staged state of such a file, not what lies on the disk. Absent counts as
   * not partly staged.
   */
  partlyStaged?: true
}

export interface GitHead {
  /** Null while HEAD is detached. */
  branch: string | null
  /** The full id of the commit. Null in a repository without commits. */
  commit: string | null
}

export interface GitUpstream {
  /** Such as "origin/main". */
  name: string
  /** Null if git cannot tell, because the upstream branch is gone. */
  ahead: number | null
  behind: number | null
}

export interface GitRepositoryStatus {
  kind: 'repository'
  head: GitHead
  upstream: GitUpstream | null
  /** Only what lies below the project's folder, sorted by path. */
  changes: GitChange[]
  /** How many there are. More than `changes.length` if the list was cut off. */
  total: number
  /**
   * What git ignores below the project's folder, in the spelling of the file tree (IDE-73). A
   * folder that is ignored as a whole is listed once: everything below it is ignored too.
   */
  ignored: string[]
  /**
   * What git does not track and does not ignore, below the project's folder, in the spelling of
   * the file tree (IDE-85). A folder that holds nothing tracked is listed once: everything below
   * it is untracked too. These are the paths that can be added to `.gitignore`.
   */
  untracked: string[]
  /**
   * The same for each repository inside the project (nested, or a submodule), which has its own
   * `.gitignore` (IDE-85). The outer repository lists a nested one's folder as untracked and
   * knows nothing of what is in it; below `root`, these lists decide instead of `untracked`.
   * Absent counts as none.
   */
  nestedUntracked?: GitNestedUntracked[]
  /**
   * A hash of everything above, set by the main process (IDE-178). The UI hands it back with the
   * next read, and the list is not sent again if it is the same.
   */
  version?: string
}

export interface GitNestedUntracked {
  /** The folder of the inner repository, in the spelling of the file tree. */
  root: string
  untracked: string[]
}

export type GitStatus =
  | GitRepositoryStatus
  | { kind: 'no-repository' }
  | { kind: 'git-missing' }
  /** `detail` is what git said, or a text of our own. */
  | { kind: 'error'; detail: LocalizedText }

/** A conflict is solved elsewhere, and committing a nested repository would only add a link. */
export const isCheckable = (change: GitChange): boolean =>
  change.kind !== 'conflicted' && change.repository !== 'nested'

/** What "Verwerfen" works on. Conflicts and other repositories are left alone. */
export const isDiscardable = (change: GitChange): boolean =>
  change.kind !== 'conflicted' && change.repository === null

export type DiscardResult =
  | { ok: true }
  | {
      ok: false
      /**
       * "gone": no change at that path (any more). "changed": it changed while the user was
       * asked. "in-the-way": discarding would touch something else, such as a new file under
       * the old name of a renamed one. "busy": another question about discarding is open.
       */
      reason: 'cancelled' | 'gone' | 'changed' | 'not-possible' | 'in-the-way' | 'busy'
    }
  | {
      ok: false
      reason: 'failed'
      detail: LocalizedText | null
      /** Whether the file already is in the Trash. */
      trashed: boolean
    }

export interface GitChanged {
  projectId: string
  /**
   * A ref (HEAD, a branch, a tag, a remote branch) may have changed. The status can stay the
   * same then, as for a new tag, but the history shows it (IDE-69).
   */
  refs: boolean
}

/** The answer to a read whose `version` is still the current one: the status is not sent again. */
export interface GitStatusUnchanged {
  kind: 'unchanged'
}

export interface GitStatusApi {
  /**
   * Reads the status. From then on, whatever may change it is reported through `onChanged`.
   * `known` is the `version` of the status that the caller holds, or null if it holds none.
   */
  status(projectId: string, known: string | null): Promise<GitStatus | GitStatusUnchanged>
  /**
   * Discards the changes of one listed file, after the main process has asked the user. New
   * files go to the Trash.
   */
  discard(projectId: string, path: string): Promise<DiscardResult>
  onChanged(listener: (change: GitChanged) => void): () => void
}

export interface GitApi
  extends GitStatusApi,
    GitMarkersApi,
    GitDiffApi,
    GitCommitApi,
    GitConflictsApi,
    GitCopyApi,
    GitCopyMergeApi,
    GitDiscardApi,
    GitIgnoreApi,
    GitSyncApi,
    GitBranchesApi,
    GitLogApi,
    GitBlameApi,
    GitWorktreesApi,
    GitWorktreeSizesApi {}
