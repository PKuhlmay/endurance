/*
 * The Claude sessions: the unchanged `claude` program, one per session, each in a terminal of
 * the `terminal` domain. The UI names a project or a session, never a program, an argument or a
 * folder. Writing, resizing and acknowledging go through the terminal bridge. For the status of
 * the sessions see `claude-status.ts`.
 */
import type { ClaudeStatusChange } from './claude-status'
import { message, type LocalizedText, type MessageRef } from './i18n'
import type { Project } from './projects'
import type { StartedTerminal, TerminalSize } from './terminal'

export const claudeChannels = {
  create: 'claude:create',
  start: 'claude:start',
  rename: 'claude:rename',
  close: 'claude:close',
  reportProgramStatus: 'claude:report-program-status',
  statusChanged: 'claude:status-changed',
  reportFrontProject: 'claude:report-front-project',
  revealRequested: 'claude:reveal-requested',
  list: 'claude:list',
  activate: 'claude:activate',
  problem: 'claude:problem',
  restart: 'claude:restart',
  createInCopy: 'claude:create-in-copy',
  copies: 'claude:copies',
  openCopy: 'claude:open-copy',
  removeCopy: 'claude:remove-copy',
  copyNotice: 'claude:copy-notice',
} as const

/*
 * A "copy" is a Git worktree that Endurance has made for a session, beside the project folder:
 * `<parent>/<project>-kopien/<name>`, on the branch `claude/<name>`. The UI chooses the name,
 * the main process builds everything else.
 */

/** The longest name a copy can have. */
export const copyNameLimit = 40

/**
 * Why this cannot name a copy, or null. What passes is one folder name, no option of a command
 * and, behind `claude/`, a valid Git branch.
 */
export function copyNameProblem(name: string): MessageRef | null {
  if (name === '') return message('claude.main.name.empty')
  if (name.length > copyNameLimit) {
    return message('claude.main.name.tooLong', { limit: String(copyNameLimit) })
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)) return message('claude.main.name.invalid')
  return null
}

/** The folder beside a project that holds its copies. */
export const copiesFolderOf = (root: string): string => `${root}-kopien`

export const copyBranchOf = (name: string): string => `claude/${name}`

/** A copy, as the UI shows it. The UI never sends any of this back. */
export interface CopyInfo {
  name: string
  folder: string
  /** What is checked out there now; null while it is on no branch. */
  branch: string | null
}

/** Whether the branch of a session's copy can be merged back into the project (IDE-194). */
export type CopyMerge =
  /** Nothing to merge: no commit of its own, merged already, or no branch to merge into. */
  | { state: 'none' }
  /** `target` is the branch checked out in the project: "Zweig … mergen" is offered. */
  | { state: 'ready'; branch: string; target: string }
  /** Commits to merge, but the project is on another branch than `target`. */
  | { state: 'elsewhere'; branch: string; target: string }

/** A copy that a session works in. */
export interface SessionCopy extends CopyInfo {
  merge: CopyMerge
}

/** Where the work of a project's window happens, as far as copies are involved. */
export interface ProjectCopies {
  /** The copy that the project folder itself is, with the name of the folder it is from. */
  own: (CopyInfo & { source: string }) | null
  /** By session id: the sessions of the project that work in a copy elsewhere. */
  sessions: Record<string, SessionCopy>
}

export type CreatedCopySession =
  | CreatedClaudeSession
  /** There is no copy and no session; the message says why. */
  | { status: 'failed'; message: LocalizedText }

export type OpenedCopy =
  | { status: 'opened'; project: Project }
  | { status: 'failed'; message: LocalizedText }

/** What became of the branch `claude/<name>` when its copy was removed. */
export interface RemovedBranch {
  name: string
  /** False: the branch stays, because commits of it are in no other branch. */
  deleted: boolean
}

/** The answer to "remove this copy" from the window of worktrees. */
export type RemovedCopy =
  /**
   * It went to the Trash; `notice` is what is left for the user to know, such as git's words.
   * `branch` says what became of the copy's branch; null if there was none (IDE-194).
   */
  | { status: 'removed'; notice: LocalizedText | null; branch: RemovedBranch | null }
  /** The user answered the question with "Kopie behalten". */
  | { status: 'kept' }
  /** Nothing was done, and why. */
  | { status: 'refused'; message: LocalizedText }

/** Something about the copy of a closed session that the user has to know. */
export interface CopyNotice {
  projectId: string
  message: LocalizedText
}

/** The longest name a session can have, in UTF-16 units. */
export const sessionTitleLimit = 60

/** A name as it is kept: one line, trimmed and not too long. Empty if nothing is left. */
export function cleanSessionTitle(title: string): string {
  return title
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, sessionTitleLimit)
    .trim()
}

/** What the UI knows about a session. */
export interface ClaudeSessionInfo {
  /** Made by the main process; also the `--session-id` that claude got. */
  id: string
  title: string
}

/** The sessions of a project that the main process still has from before. */
export interface KeptClaudeSessions {
  /** In tab order. */
  sessions: ClaudeSessionInfo[]
  /** The one that was in front. Null if there is no session. */
  activeId: string | null
}

/** Why a session that was to be continued does not run. */
export type ResumeProblem =
  /** Its folder is not there any more. Nothing has been started. */
  | { kind: 'folder-gone'; folder: string }
  /** claude was asked to resume and ended before it came up. It says why in the terminal. */
  | { kind: 'not-resumed' }
  /**
   * The same, for a conversation that certainly never got a prompt: there is nothing to lose,
   * so the UI starts a new one (`restart` with `fresh`) without asking.
   */
  | { kind: 'unused' }

/**
 * How to start a session again: to continue its conversation, to begin a new one in the same
 * folder, or to begin a new one in the folder of the project.
 */
export const restartModes = ['resume', 'fresh', 'fresh-in-project'] as const
export type RestartMode = (typeof restartModes)[number]

export type CreatedClaudeSession =
  | { status: 'created'; session: ClaudeSessionInfo }
  /** There is no `claude` in the user's PATH. */
  | { status: 'not-installed' }

/** Which session is meant, for the UI to show it. */
export interface ClaudeSessionLocation {
  sessionId: string
  projectId: string
}

export interface ClaudeApi {
  /** Sets up a session of the project. Nothing runs before `start`. */
  create(projectId: string): Promise<CreatedClaudeSession>
  /**
   * Runs claude for the session in a terminal with the id `terminalId`, a new UUID that the UI
   * makes. A session can be started once.
   */
  start(sessionId: string, terminalId: string, size: TerminalSize): Promise<StartedTerminal>
  /** Resolves to the name as it is kept; unchanged if the new one is empty. */
  rename(sessionId: string, title: string): Promise<string>
  /**
   * Ends the session, after asking the user if claude is still running. Resolves to false if
   * the user keeps it.
   */
  close(sessionId: string): Promise<boolean>
  /**
   * Passes on an OSC 7501 report of the session's terminal: the part after `7501;`, at most
   * `programStatusLimit` long. One-way.
   */
  reportProgramStatus(sessionId: string, data: string): void
  /** Every change of the status of a session, as the main process detects it. */
  onStatusChanged(listener: (change: ClaudeStatusChange) => void): () => void
  /**
   * Tells which project is in front, or null for none. The main process shows no notification
   * about the project that the user sees. One-way.
   */
  reportFrontProject(projectId: string | null): void
  /** The user has clicked the notification of a session: the UI is to show that session. */
  onRevealRequested(listener: (session: ClaudeSessionLocation) => void): () => void
  /**
   * The sessions of the project from before: from the last run, or from the page before this
   * one. `start` continues their conversations.
   */
  list(projectId: string): Promise<KeptClaudeSessions>
  /** Says which session of its project is in front, to be kept. One-way. */
  activate(sessionId: string): void
  /**
   * What kept the session from being continued, once its program has ended or has failed to
   * start. Null if nothing of the kinds that are known did.
   */
  problem(sessionId: string): Promise<ResumeProblem | null>
  /** Makes a session whose claude does not run ready for another `start`. */
  restart(sessionId: string, mode: RestartMode): Promise<void>
  /**
   * Like `create`, in a copy of its own that is made now, from the last commit. Without a
   * copy there is no session.
   */
  createInCopy(projectId: string, name: string): Promise<CreatedCopySession>
  /** Which copies the project and its sessions are in, as they are now. */
  copies(projectId: string): Promise<ProjectCopies>
  /** Opens the copy that a session works in as a project of its own. */
  openCopy(sessionId: string): Promise<OpenedCopy>
  /**
   * Removes the copy called `name` that Endurance made from this project, after the question
   * that follows a session's end. The page names the copy, never a folder.
   */
  removeCopy(projectId: string, name: string): Promise<RemovedCopy>
  onCopyNotice(listener: (notice: CopyNotice) => void): () => void
}
