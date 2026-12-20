/** The history (IDE-37). Channel names are `git:log-<name>`. */
import type { GitChangeKind } from './git'
import { isCommitId } from './git-diff'
import type { LocalizedText } from './i18n'

export const gitLogChannels = {
  read: 'git:log-read',
  commit: 'git:log-commit',
} as const

/** How many commits one page has, and the most one request may ask for. */
export const logPageSize = 100
export const maxLogCount = 5000
/** The files of one commit that are listed; `total` counts all of them. */
export const maxCommitFiles = 1000

export interface LogRequest {
  projectId: string
  /** The commit the history starts at. Null for HEAD. A page after the first passes its own. */
  head: string | null
  /** How many commits to leave out at the start. */
  skip: number
  /** How many commits to read, 1 to `maxLogCount`. */
  count: number
}

export function isLogRequest(value: unknown): value is LogRequest {
  if (typeof value !== 'object' || value === null) return false
  const { projectId, head, skip, count } = value as Record<string, unknown>
  return (
    typeof projectId === 'string' &&
    (head === null || (typeof head === 'string' && isCommitId(head))) &&
    Number.isSafeInteger(skip) &&
    (skip as number) >= 0 &&
    Number.isSafeInteger(count) &&
    (count as number) >= 1 &&
    (count as number) <= maxLogCount
  )
}

/**
 * What a ref is, as `git log --decorate` tells it: a tag, a local branch, a branch on a remote
 * ("origin/main"), or HEAD while it points at no branch.
 */
export type LogRefKind = 'tag' | 'branch' | 'remote' | 'detached'

/** One ref that points at a commit. */
export interface LogRef {
  kind: LogRefKind
  /** Without "refs/heads/" and the like: "main", "v1.0.0", "origin/main". "HEAD" if detached. */
  name: string
  /** HEAD is on this branch, which the UI shows as "HEAD → main". True for `detached`, too. */
  head: boolean
}

/** More refs at one commit are dropped. */
export const maxLogRefs = 200

export interface LogCommit {
  /** The full id, in hex digits. */
  id: string
  /** More than one: a merge. None: the first commit. */
  parents: number
  /** The full ids of the parents, the first one being the branch the commit continues. */
  parentIds: string[]
  /** The first line of the message, cut off if it is very long. */
  subject: string
  author: string
  /** Of the author, in seconds since 1970. */
  time: number
  /** Not in the upstream. Only meaningful if `LogPage.marked` is true. */
  unpushed: boolean
  /** The refs that point at this commit: HEAD and its branch first, then tags, branches, remotes. */
  refs: LogRef[]
}

/** What the branch has on the server. */
export type LogUpstream =
  /** No upstream configured, or HEAD is detached. */
  | { kind: 'none' }
  /** The upstream is configured, but its branch does not exist (any more). */
  | { kind: 'gone'; name: string }
  | { kind: 'tracking'; name: string }

export interface LogPage {
  kind: 'commits'
  /** The id of the commit this page's history starts at. */
  head: string
  /** Null while HEAD is detached. */
  branch: string | null
  upstream: LogUpstream
  /**
   * Whether `unpushed` says anything: only with an upstream that exists, and not for too many
   * commits to list.
   */
  marked: boolean
  /** How many commits HEAD has that the upstream has not; null where `marked` is false. */
  ahead: number | null
  commits: LogCommit[]
  /** There are more commits after these. */
  hasMore: boolean
}

export type LogResult =
  | LogPage
  /** A repository without a commit. */
  | { kind: 'empty'; branch: string | null }
  | { kind: 'no-repository' }
  | { kind: 'git-missing' }
  /** `detail` is what git said, or a text of our own. */
  | { kind: 'failed'; detail: LocalizedText }

export interface CommitRequest {
  projectId: string
  /** The commit's id in hex digits. */
  commit: string
}

export const isCommitRequest = (value: unknown): value is CommitRequest =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as CommitRequest).projectId === 'string' &&
  typeof (value as CommitRequest).commit === 'string' &&
  isCommitId((value as CommitRequest).commit)

/** A file that a commit changed, as seen from the project. */
export interface CommitFile {
  /** Absolute and built from `Project.root`, like the paths of the file tree. */
  path: string
  /** Where a renamed file was, in the same spelling. Otherwise null. */
  originalPath: string | null
  kind: Exclude<GitChangeKind, 'conflicted'>
}

export interface CommitDetail {
  kind: 'commit'
  id: string
  parents: string[]
  author: string
  /** In seconds since 1970. */
  time: number
  /** The whole message, cut off after `maxMessageLength` characters. */
  message: string
  /** The files below the project's folder, against the first parent. */
  files: CommitFile[]
  /** How many files the commit changed, below the project's folder or not. */
  total: number
  /** How many of them lie outside the project's folder. */
  outside: number
  /** A parent is not in the repository, as in a shallow clone: the files cannot be listed. */
  parentMissing: boolean
}

export type CommitResult =
  | CommitDetail
  /** There is no such commit (any more). */
  | { kind: 'missing' }
  | { kind: 'failed'; detail: LocalizedText }

export const maxMessageLength = 20_000

export interface GitLogApi {
  /** Reads a page of the history of the branch. It only looks: nothing is written. */
  readLog(request: LogRequest): Promise<LogResult>
  /** Reads a commit's message and the files it changed. It only looks. */
  readCommit(request: CommitRequest): Promise<CommitResult>
}
