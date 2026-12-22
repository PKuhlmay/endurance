import { createHash } from 'node:crypto'
import { gitChannels } from '../../shared/git'
import type { MainContext } from '../domain'
import type { Env } from '../environment/shell-env'
import type { WatchTree } from '../files/watcher'
import { watchRecursively } from '../files/watcher'
import { registerGitBlame } from './blame'
import { registerGitBranches } from './branches'
import { registerGitCommit } from './commit'
import {
  createMemoryCommitTemplates,
  registerGitCommitTemplate,
  type CommitTemplates,
} from './commit-template'
import { gitDiscardChannels } from '../../shared/git-discard'
import { registerGitConflicts } from './conflicts'
import type { GitContext } from './context'
import { registerGitCopyMerge } from './copy-merge'
import { registerGitCopy } from './copy'
import { registerGitDiff } from './diff'
import { createDiscard, type DiscardActions } from './discard'
import { registerGitIgnore } from './ignore'
import { registerGitLog } from './log'
import { registerGitMarkers } from './markers'
import { createGitOperations } from './operations'
import type { AskUser } from './questions'
import { createStatusService } from './status'
import { registerGitSync } from './sync'
import { registerGitWorktreeActions } from './worktree-actions'
import { registerGitWorktreeSizes } from './worktree-sizes'
import { registerGitWorktrees } from './worktrees'

export interface GitDependencies extends DiscardActions {
  /** The user's environment, which is where git is looked for. */
  environment: () => Promise<Readonly<Env>>
  /** Shows a worktree's folder in the Finder. */
  showInFinder: (path: string) => void
  /** Asks the user before ending a merge or rebase, and before the like (IDE-193). */
  ask: AskUser
  /** Puts text on the system clipboard (the id of a commit, IDE-193). */
  writeClipboard: (text: string) => Promise<void> | void
  /** Which folders have the commit template on (IDE-193). Without it, none has. */
  commitTemplates?: CommitTemplates
  watchTree?: WatchTree
}

const isString = (value: unknown): value is string => typeof value === 'string'
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.every((each) => typeof each === 'string')
const isStringOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string'

/**
 * Registers the channels of all parts of the git domain. Returns what they share, and the way
 * to stop everything for good, for quitting.
 */
export function registerGitHandlers(
  context: Pick<MainContext, 'ipc' | 'send' | 'projects' | 'window'>,
  {
    environment,
    confirm,
    trashItem,
    ask,
    writeClipboard,
    showInFinder,
    commitTemplates = createMemoryCommitTemplates(),
    watchTree = watchRecursively,
  }: GitDependencies,
): { git: GitContext; dispose: () => void; runningProjects: () => string[] } {
  const { ipc, send, projects, window } = context
  const status = createStatusService(context, environment, watchTree)
  const operations = createGitOperations({
    lookup: status.lookup,
    environment,
    refresh: status.refresh,
  })
  projects.onDidClose(({ id }) => operations.cancel(id))
  const git: GitContext = { ipc, send, projects, window, status, operations }

  ipc.handle(gitChannels.status, [isString, isStringOrNull], async (projectId, known) => {
    const { status: current } = await status.read(projectId)
    // The list of a big repository is large: it is only sent if the caller does not hold it.
    if (current.kind !== 'repository') return current
    const version = createHash('sha1').update(JSON.stringify(current)).digest('hex')
    return version === known ? ({ kind: 'unchanged' } as const) : { ...current, version }
  })
  const { discard, discardMany } = createDiscard(git, { confirm, trashItem }, ask)
  ipc.handle(gitChannels.discard, [isString, isString], discard)
  ipc.handle(gitDiscardChannels.discardMany, [isString, isStringArray], discardMany)

  registerGitMarkers(git)
  registerGitDiff(git)
  registerGitCommit(git)
  registerGitCommitTemplate(git, commitTemplates)
  registerGitConflicts(git, ask)
  registerGitCopy(git, writeClipboard)
  registerGitCopyMerge(git)
  registerGitIgnore(git)
  registerGitSync(git)
  registerGitBranches(git)
  registerGitLog(git)
  registerGitBlame(git)
  registerGitWorktrees(git)
  registerGitWorktreeSizes(git)
  registerGitWorktreeActions(git, { showInFinder })

  return {
    git,
    // For the question before closing (IDE-192): the projects with a push, pull or commit under way.
    runningProjects: () => operations.running(),
    dispose: () => {
      operations.dispose()
      status.dispose()
    },
  }
}
