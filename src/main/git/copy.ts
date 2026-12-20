/**
 * Copying the id of a commit. The clipboard is the main process's, and only an id that is a
 * commit of the project's own repository goes onto it: the page cannot put any text there.
 */
import { gitCopyChannels } from '../../shared/git-copy'
import type { GitContext } from './context'
import { readGit } from './repository'

const isString = (value: unknown): value is string => typeof value === 'string'
const isFullId = (value: string): boolean => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)

export function registerGitCopy(
  { ipc, status }: GitContext,
  writeText: (text: string) => Promise<void> | void,
): void {
  ipc.handle(gitCopyChannels.copyCommitId, [isString, isString], async (projectId, commit) => {
    if (!isFullId(commit)) return false
    const found = await status.lookup(projectId)
    if (found.kind !== 'repository') return false
    const result = await readGit(found.repository, ['cat-file', '-e', `${commit}^{commit}`])
    if (result.code !== 0) return false
    await writeText(commit)
    return true
  })
}
