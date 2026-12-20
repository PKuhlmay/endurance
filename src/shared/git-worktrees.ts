/**
 * The worktrees of a project's repository (IDE-92): all that Git lists, not only the copies that
 * Endurance has made. Channel names are `git:<concern>-<name>`.
 */
import type { LocalizedText } from './i18n'
import type { Project } from './projects'

export const gitWorktreesChannels = {
  list: 'git:worktrees-list',
  changes: 'git:worktrees-changes',
  open: 'git:worktrees-open',
  reveal: 'git:worktrees-reveal',
} as const

/** One worktree of the repository, as the window "Zweige und Kopien" lists it. */
export interface Worktree {
  /** Absolute and real, as Git reports it. Also what the UI sends back to name the worktree. */
  folder: string
  /** For the eye: relative to the project's folder if inside it, otherwise with "~". */
  displayPath: string
  /** The folder's name; for a copy of Endurance, the name of the copy. */
  name: string
  /** What is checked out; null on no branch (detached or bare). */
  branch: string | null
  /** The commit that is checked out, 7 characters; null in a repository without a commit. */
  commit: string | null
  /** The first worktree of Git's list: the one that holds the repository. */
  isMain: boolean
  /** The worktree that the project is open in (the project's folder is in it). */
  here: boolean
  /** "git worktree lock". */
  locked: boolean
  /** Git says the folder is gone ("git worktree prune" would drop it). */
  missing: boolean
  /** Whether Endurance made it as a copy of a Claude session (IDE-30); otherwise a stranger. */
  copy: { name: string } | null
}

export type WorktreeListing =
  | { kind: 'worktrees'; worktrees: Worktree[] }
  | { kind: 'no-repository' }
  /** `detail` is what git said, or a text of our own. */
  | { kind: 'error'; detail: LocalizedText }

export interface GitWorktreesApi {
  /** All worktrees of the project's repository, the main one first. */
  listWorktrees(projectId: string): Promise<WorktreeListing>
  /**
   * How many files are changed or new in a worktree of the list (`git status`), or null if that
   * cannot be said. At most two of these run at a time. The folder has to be in the list.
   */
  worktreeChanges(projectId: string, folder: string): Promise<number | null>
  /**
   * Opens a worktree of the list as a project of its own (IDE-94). Not the one the project is
   * open in, and not one whose folder is gone. Only the main process says which folders count.
   */
  openWorktree(projectId: string, folder: string): Promise<OpenedWorktree>
  /** Shows a worktree of the list in the Finder. */
  revealWorktree(projectId: string, folder: string): Promise<WorktreeReveal>
}

export type OpenedWorktree =
  | { status: 'opened'; project: Project }
  | { status: 'failed'; message: LocalizedText }

export type WorktreeReveal = { status: 'shown' } | { status: 'failed'; message: LocalizedText }

/** How many worktrees there are besides the one that the project is open in. */
export const otherWorktrees = (worktrees: readonly Worktree[]): number =>
  worktrees.filter((worktree) => !worktree.here).length
