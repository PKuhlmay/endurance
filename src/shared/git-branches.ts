/** Switching and creating branches (IDE-36). Channel names are `git:<concern>-<name>`. */
import type { LocalizedText } from './i18n'

export const gitBranchesChannels = {
  list: 'git:branches-list',
  uncommitted: 'git:branches-uncommitted',
  switch: 'git:branches-switch',
  switchRemote: 'git:branches-switch-remote',
  create: 'git:branches-create',
} as const

export interface LocalBranch {
  name: string
  /** What the project's working tree has checked out. */
  current: boolean
  /** The folder of the other working tree (a copy of IDE-30, say) that has it checked out. */
  elsewhere: string | null
}

/** A branch of a remote that has no local branch of the same name yet. */
export interface RemoteBranch {
  remote: string
  /** Without the remote, as the local branch will be called. */
  name: string
}

export type BranchListing =
  | {
      ok: true
      /** Null while HEAD is detached. */
      current: string | null
      /** Sorted by name. */
      local: LocalBranch[]
      /** Sorted by remote, then by name. */
      remote: RemoteBranch[]
    }
  | { ok: false; detail: LocalizedText }

export type BranchChangeResult =
  | { ok: true }
  /** The name cannot be a branch name; `detail` says why. */
  | { ok: false; reason: 'invalid'; detail: LocalizedText }
  /** There is no such branch (any more) to switch to. */
  | { ok: false; reason: 'gone' }
  /** Another working tree has it checked out. */
  | { ok: false; reason: 'elsewhere'; folder: string }
  /** No repository, or the work was cancelled. */
  | { ok: false; reason: 'unavailable' }
  | {
      ok: false
      reason: 'git'
      /** What git said, as it said it (a text of our own if it said nothing). */
      detail: LocalizedText
      /** HEAD moved nevertheless, as when a hook fails after the switch. */
      switched: boolean
    }

/** Most that is shown of a list at a time; the filter narrows it down. */
export const maxShownBranches = 100

export interface GitBranchesApi {
  /** The branches of the project's repository. */
  listBranches(projectId: string): Promise<BranchListing>
  /**
   * How many files of the whole working tree (not only the project's folder) are changed, or null
   * if git cannot say.
   */
  uncommittedCount(projectId: string): Promise<number | null>
  /**
   * Switches to a local branch. git decides: if the switch would overwrite changes, it
   * refuses, and nothing changes. Never forces, discards or stashes. The repository's hooks run.
   */
  switchBranch(projectId: string, name: string): Promise<BranchChangeResult>
  /** Creates the local branch `name` that tracks `remote`/`name`, and switches to it. */
  switchToRemote(projectId: string, remote: string, name: string): Promise<BranchChangeResult>
  /** Creates a branch at the current HEAD and switches to it. */
  createBranch(projectId: string, name: string): Promise<BranchChangeResult>
}
