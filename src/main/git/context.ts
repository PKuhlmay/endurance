import type { MainContext } from '../domain'
import type { GitOperations } from './operations'
import type { GitStatusService } from './status'

/** What each part of the git domain gets. */
export interface GitContext extends Pick<MainContext, 'ipc' | 'send' | 'projects' | 'window'> {
  /** What a project's repository looks like, and the way to say that it has changed. */
  status: GitStatusService
  /** The only way to run git on something that changes a repository. */
  operations: GitOperations
}

export type RegisterGitPart = (git: GitContext) => void
