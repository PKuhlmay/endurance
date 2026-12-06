/** What the user can do with a worktree of the list (IDE-94): open it as a project, show it. */
import { realpath } from 'node:fs/promises'
import {
  gitWorktreesChannels,
  type OpenedWorktree,
  type Worktree,
  type WorktreeReveal,
} from '../../shared/git-worktrees'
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
  ): Promise<{ worktree: Worktree } | { message: string }> {
    const found = await status.lookup(projectId)
    if (found.kind !== 'repository') return { message: 'Das Projekt hat kein Git-Repository.' }
    const read = await readWorktrees(found.repository)
    const worktree =
      read.kind === 'worktrees' ? read.worktrees.find((each) => each.folder === folder) : undefined
    return worktree
      ? { worktree }
      : { message: 'Diese Kopie gehört nicht (mehr) zum Repository des Projekts.' }
  }

  ipc.handle(
    gitWorktreesChannels.open,
    [isString, isString],
    async (projectId, folder): Promise<OpenedWorktree> => {
      const found = await listed(projectId, folder)
      if ('message' in found) return { status: 'failed', message: found.message }
      const { worktree } = found
      if (worktree.here) {
        return { status: 'failed', message: 'In dieser Kopie ist das Projekt schon geöffnet.' }
      }
      if (worktree.missing) {
        return { status: 'failed', message: `Der Ordner ${worktree.folder} ist nicht mehr da.` }
      }
      try {
        // As `openCopy` of the Claude domain does: not `open`, which would follow a link that
        // has just taken the folder's place.
        const real = await realpath(worktree.folder)
        projects.allow(real)
        return { status: 'opened', project: await projects.openAllowed(real) }
      } catch (error) {
        console.error(error)
        return { status: 'failed', message: `Der Ordner ${worktree.folder} ließ sich nicht öffnen.` }
      }
    },
  )

  ipc.handle(
    gitWorktreesChannels.reveal,
    [isString, isString],
    async (projectId, folder): Promise<WorktreeReveal> => {
      const found = await listed(projectId, folder)
      if ('message' in found) return { status: 'failed', message: found.message }
      if (found.worktree.missing) {
        return { status: 'failed', message: `Der Ordner ${found.worktree.folder} ist nicht mehr da.` }
      }
      showInFinder(found.worktree.folder)
      return { status: 'shown' }
    },
  )
}
