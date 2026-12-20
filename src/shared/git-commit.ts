/** Committing the checked files (IDE-34). Channel names are `git:<concern>-<name>`. */
import type { GitChangeKind, GitHead } from './git'
import type { LocalizedText } from './i18n'

export const gitCommitChannels = {
  commit: 'git:commit-create',
  template: 'git:commit-template',
  setTemplate: 'git:commit-template-set',
} as const

/** In the order of the design: the first one is the default. */
export const commitTypes = ['FEATURE', 'TASK', 'BUGFIX'] as const
export type CommitType = (typeof commitTypes)[number]

/**
 * With the template (IDE-193) `[TYPE] TICKET - Message`, or `[TYPE] Message` without a ticket;
 * without it the message as it is. Ends with a line break.
 */
export function composeCommitMessage(
  template: boolean,
  type: CommitType,
  ticket: string,
  message: string,
): string {
  const key = ticket.trim()
  const text = message.replace(/\r\n?/g, '\n').trim()
  if (!template) return `${text}\n`
  return `[${type}] ${key === '' ? '' : `${key} - `}${text}\n`
}

/** The Jira-like key in a branch name, in capitals, or an empty string if there is none. */
export function ticketFromBranch(branch: string): string {
  // At the start of a name or after "/", "_" or "-". A version such as "vite-8.4.0" is not one.
  const found = /(?:^|[/_-])([a-z][a-z0-9]{1,9}-\d+)(?![a-z0-9]|\.\d)/i.exec(branch)
  return found?.[1]?.toUpperCase() ?? ''
}

/** What the user saw of one change. The main process checks it against the repository. */
export interface CommitChange {
  /** Absolute and built from `Project.root`, as in `GitChange`. */
  path: string
  kind: GitChangeKind
  originalPath: string | null
}

export interface CommitRequest {
  projectId: string
  /** The whole message, see `composeCommitMessage`. */
  message: string
  /** The branch the user saw. The commit goes nowhere else. */
  head: GitHead
  /** What is checked. Nothing else goes into the commit. */
  changes: CommitChange[]
}

/** What was going on in the repository that rules out a commit of single files. */
export type GitActivity = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'am'

export type CommitResult =
  | {
      ok: true
      /** The id of the new commit. */
      commit: string
      /** Files that a hook put into the commit although they were not checked, below the top. */
      addedByHooks: string[]
      /** Files that left the repository, but are still on disk (`git rm --cached`), below the top. */
      keptOnDisk: string[]
      /**
       * Files that were staged in part: what is staged is in the commit, the rest is still in the
       * file and not staged. Below the top.
       */
      partlyStaged: string[]
      /** Set if the commit is made, but the index could not be brought up to date. */
      indexProblem: LocalizedText | null
    }
  | {
      ok: false
      reason:
        | 'empty-message'
        | 'nothing-checked'
        | 'nothing-to-commit'
        | 'conflicts'
        | 'head-moved'
        | 'cancelled'
        | 'unavailable'
    }
  | { ok: false; reason: 'in-progress'; activity: GitActivity }
  /** Paths (UI spelling) that are not what the user saw any more. */
  | { ok: false; reason: 'changed'; paths: string[] }
  | { ok: false; reason: 'locked'; lockFile: string }
  /** `detail` is what git and its hooks said, as plain text (a text of our own if nothing). */
  | { ok: false; reason: 'failed'; detail: LocalizedText | null }

export interface GitCommitApi {
  /** Commits the changes of the request, and nothing else. */
  commit(request: CommitRequest): Promise<CommitResult>
  /**
   * Whether the message of this project's commits gets the template `[TYPE] TICKET - Message`.
   * Off unless the user turned it on, or the project was known before there was a choice.
   */
  commitTemplate(projectId: string): Promise<boolean>
  /** Remembers the choice for the project's folder. */
  setCommitTemplate(projectId: string, on: boolean): Promise<void>
}
