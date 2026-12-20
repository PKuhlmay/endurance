/** Push, pull and the quiet fetch (IDE-35). Channel names are `git:<concern>-<name>`. */
import type { GitActivity } from './git-commit'
import type { LocalizedText } from './i18n'

export const gitSyncChannels = {
  push: 'git:sync-push',
  pull: 'git:sync-pull',
  fetch: 'git:sync-fetch',
} as const

/** How often the quiet fetch looks at the project in front. */
export const fetchIntervalMs = 5 * 60_000

/** What git's failure was, as far as it can be told. The wording is the UI's. */
export type SyncProblem =
  /** The server has commits that the branch lacks: pull first. */
  | 'rejected'
  /** The server refused for a rule of its own: a hook, a protected branch. */
  | 'refused'
  /** The branch has nothing on the server to push to or pull from. */
  | 'no-upstream'
  /** The repository has no remote to create the branch on. Only for a push that creates it. */
  | 'no-remote'
  /** The pull left a conflict between the branch and what came in. */
  | 'conflict'
  /** The pull is done, but the parked changes do not fit on top of it. They stay in the stash. */
  | 'stash-conflict'
  /** Credentials, a key or a trusted host are missing, and nothing can ask. */
  | 'authentication'
  | 'network'
  | 'other'

export type SyncResult =
  | {
      ok: true
      /** Push: something was sent. Pull: HEAD moved. */
      changed: boolean
      /** What git said, as plain text. */
      detail: LocalizedText | null
    }
  | {
      ok: false
      /**
       * `head-moved`: the branch is another one than the user saw. `detached`: there is no
       * branch. `unavailable`: no repository, or git cannot read it.
       */
      reason: 'cancelled' | 'unavailable' | 'head-moved' | 'detached'
    }
  /** A merge, rebase or the like is going on, which has to be ended in the terminal first. */
  | { ok: false; reason: 'in-progress'; activity: GitActivity }
  | {
      ok: false
      reason: 'git'
      problem: SyncProblem
      /** What git said, as plain text and in English (see "Push and pull" in the architecture). */
      detail: LocalizedText | null
      /** What is going on in the repository after a conflict, otherwise null. */
      activity: GitActivity | null
    }

/** `skipped`: something else was running, or the project closed. */
export type FetchOutcome = 'done' | 'failed' | 'skipped'

export interface GitSyncApi {
  /**
   * Pushes the checked out branch, if `branch` is still the one. git decides where it goes,
   * unless `createOnServer` is true: then it is `git push --set-upstream <remote> <branch>`, for
   * a branch that the server does not have yet (the remote is `pushRemoteOf`'s choice).
   */
  push(projectId: string, branch: string, createOnServer: boolean): Promise<SyncResult>
  /** Pulls as the user's git configuration says, with uncommitted changes parked meanwhile. */
  pull(projectId: string, branch: string): Promise<SyncResult>
  /** Fetches quietly, so that "behind" is right. A failure is not reported, only returned. */
  fetch(projectId: string): Promise<FetchOutcome>
}
