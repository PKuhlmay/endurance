/** What the user can do with a worktree of the list (IDE-94): open it as a project, show it. */
import { realpath } from 'node:fs/promises'
import {
  gitWorktreesChannels,
  type OpenedWorktree,
  type Worktree,
  type WorktreeReveal,
} from '../../shared/git-worktrees'
import { message, type LocalizedText } from '../../shared/i18n'
import type { GitContext } from './context'
import { readWorktrees } from './worktrees'

const isString = (value: unknown): value is string => typeof value === 'string'

export interface WorktreeActions {
  /** Shows a folder in the Finder. */
  showInFinder: (path: string) => void
}

export function registerGitWorktreeActions(
  { ipc, projects, status }: GitContext,
  { showInFinder }: WorktreeActions,
): void {
  /**
   * The worktree of this project's repository that lies in `folder`, or why there is none. The
   * page names a folder; the list says whether it counts.
   */
  async function listed(
    projectId: string,
    folder: string,
  ): Promise<{ worktree: Worktree; verified: boolean } | { problem: LocalizedText }> {
    const found = await status.lookup(projectId)
    if (found.kind !== 'repository') return { problem: message('git.main.worktree.noRepository') }
    const read = await readWorktrees(found.repository)
    const worktree =
      read.kind === 'worktrees' ? read.worktrees.find((each) => each.folder === folder) : undefined
    return worktree && read.kind === 'worktrees'
      ? { worktree, verified: read.verified.has(folder) }
      : { problem: message('git.main.worktree.notListed') }
  }

  ipc.handle(
    gitWorktreesChannels.open,
    [isString, isString],
    async (projectId, folder): Promise<OpenedWorktree> => {
      const found = await listed(projectId, folder)
      if ('problem' in found) return { status: 'failed', message: found.problem }
      const { worktree, verified } = found
      // A folder that only the git metadata names is no folder to hand to the project registry
      // (IDE-138): it could be the home folder, or another repository.
      if (!verified && !worktree.missing) {
        return {
          status: 'failed',
          message: message('git.main.worktree.notVerified', { folder: worktree.folder }),
        }
      }
      if (worktree.here) {
        return { status: 'failed', message: message('git.main.worktree.alreadyOpen') }
      }
      if (worktree.missing) {
        return {
          status: 'failed',
          message: message('git.main.worktree.folderGone', { folder: worktree.folder }),
        }
      }
      try {
        // As `openCopy` of the Claude domain does: not `open`, which would follow a link that
        // has just taken the folder's place.
        const real = await realpath(worktree.folder)
        projects.allow(real)
        // A worktree of a trusted project is trusted too (IDE-130).
        return { status: 'opened', project: await projects.openAllowed(real, projectId) }
      } catch (error) {
        console.error(error)
        return {
          status: 'failed',
          message: message('git.main.worktree.notOpened', { folder: worktree.folder }),
        }
      }
    },
  )

  ipc.handle(
    gitWorktreesChannels.reveal,
    [isString, isString],
    async (projectId, folder): Promise<WorktreeReveal> => {
      const found = await listed(projectId, folder)
      if ('problem' in found) return { status: 'failed', message: found.problem }
      if (found.worktree.missing) {
        return {
          status: 'failed',
          message: message('git.main.worktree.folderGone', { folder: found.worktree.folder }),
        }
      }
      showInFinder(found.worktree.folder)
      return { status: 'shown' }
    },
  )
}
