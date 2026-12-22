/**
 * Merging the branch of a session's copy back (IDE-194). It runs as a git operation of the
 * project, in its top folder, like a pull: hooks and the user's configuration decide as in a
 * terminal. A conflict is left in the project, where the change list shows it and ends it
 * (IDE-193); nothing is resolved or aborted here.
 */
import { join } from 'node:path'
import { copiesFolderOf, copyBranchOf, copyNameProblem } from '../../shared/claude'
import { gitCopyMergeChannels, type CopyMergeResult } from '../../shared/git-copy-merge'
import { message, type LocalizedText } from '../../shared/i18n'
import { readCopy } from '../claude/worktree'
import { activityOf, plainText } from './commit'
import type { RegisterGitPart } from './context'

const isString = (value: unknown): value is string => typeof value === 'string'

const refused = (text: LocalizedText): CopyMergeResult => ({ status: 'refused', message: text })

export const registerGitCopyMerge: RegisterGitPart = ({ ipc, status, operations }) => {
  ipc.handle(
    gitCopyMergeChannels.merge,
    [isString, isString],
    async (projectId, name): Promise<CopyMergeResult> => {
      const found = await status.lookup(projectId)
      if (found.kind !== 'repository') return refused(message('git.main.copyMerge.noRepository'))
      const problem = copyNameProblem(name)
      if (problem !== null) return refused(problem)

      // The folder is worked out from the name, and counts only if Endurance made it from
      // the repository of this very project: a copy that is a project itself has no copies.
      const copy = await readCopy(join(copiesFolderOf(found.repository.uiRoot), name))
      if (!copy || copy.repository !== found.repository.uiRoot) {
        return refused(message('git.main.copyMerge.unknownCopy', { name }))
      }
      const target = copy.base
      if (target === null) return refused(message('git.main.copyMerge.noTarget', { name }))
      const branch = copyBranchOf(name)

      const outcome = await operations.run(projectId, async ({ repository, git }) => {
        // Looked at again inside the operation: nothing else runs on the repository now.
        const activity = await activityOf(repository.gitDir)
        if (activity !== null) return refused(message('git.main.copyMerge.inProgress'))
        const head = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'])
        if (head.failure !== null || head.code !== 0 || head.stdout.trim() !== target) {
          return refused(message('git.main.copyMerge.wrongBranch', { branch, target }))
        }
        // Code 0: all commits are in the target; 1: not all; anything else: a branch is gone.
        const merged = await git([
          'merge-base',
          '--is-ancestor',
          `refs/heads/${branch}`,
          `refs/heads/${target}`,
        ])
        if (merged.failure === null && merged.code === 0) {
          return refused(message('git.main.copyMerge.alreadyMerged', { branch, target }))
        }
        if (merged.failure !== null || merged.code !== 1) {
          return refused(message('git.main.copyMerge.branchGone', { branch, target }))
        }

        const result = await git(['merge', '--no-edit', branch], { env: { LC_ALL: 'C' } })
        if (result.failure === null && result.code === 0) {
          return { status: 'merged', branch, target } as const
        }
        // A merge that stopped for conflicts is going on; one that git refused is not.
        if ((await activityOf(repository.gitDir)) === 'merge') {
          return { status: 'conflict', branch, target } as const
        }
        return refused(
          message('git.main.copyMerge.failed', {
            branch,
            target,
            detail: plainText(result.stdout, result.stderr) ?? '',
          }),
        )
      })
      return outcome.status === 'done'
        ? outcome.value
        : refused(message('git.main.copyMerge.unavailable'))
    },
  )
}
