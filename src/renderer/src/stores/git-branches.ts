/** Switching and creating branches (IDE-36): the only caller of the bridge for them. */
import { defineStore } from 'pinia'
import type { BranchChangeResult, BranchListing } from '../../../shared/git-branches'
import { message, type LocalizedText } from '../../../shared/i18n'
import type { BranchChoice } from '../git/branch-list'
import { useEditorStore } from './editor'
import { useGitStore } from './git'

/** What a switch may meet, and what the user should know before it. */
export interface SwitchWarning {
  /** Absolute paths of files with text that is not saved. */
  unsaved: string[]
  /**
   * How many files of the whole working tree have changes that are not committed. Null if that
   * is not known: then the question is asked all the same.
   */
  uncommitted: number | null
}

const failed = (detail: LocalizedText): BranchChangeResult => ({
  ok: false,
  reason: 'git',
  detail,
  switched: false,
})

export const useGitBranchesStore = defineStore('git-branches', () => {
  const editor = useEditorStore()
  const git = useGitStore()

  async function list(projectId: string): Promise<BranchListing> {
    try {
      return await window.endurance.git.listBranches(projectId)
    } catch (cause) {
      console.error(cause)
      return { ok: false, detail: message('git.branches.unreadable') }
    }
  }

  /** What is at stake in a switch right now. Both are empty if all is saved and committed. */
  async function warningFor(projectId: string): Promise<SwitchWarning> {
    const uncommitted = window.endurance.git.uncommittedCount(projectId).catch((cause: unknown) => {
      console.error(cause)
      return null
    })
    const [unsaved, count] = await Promise.all([editor.unsavedFiles(projectId), uncommitted])
    return { unsaved, uncommitted: count }
  }

  /** Whatever happened, the status is read again, so that the branch in view is right. */
  async function settle(
    projectId: string,
    call: () => Promise<BranchChangeResult>,
  ): Promise<BranchChangeResult> {
    let result: BranchChangeResult
    try {
      result = await call()
    } catch (cause) {
      console.error(cause)
      result = failed(message('git.branches.requestFailed'))
    }
    await git.refresh(projectId)
    return result
  }

  /**
   * Switches to a branch of the list. git decides whether that is safe; on a refusal nothing
   * has changed. The page never forces, discards or stashes.
   */
  function switchTo(projectId: string, choice: BranchChoice): Promise<BranchChangeResult> {
    const { git: bridge } = window.endurance
    return settle(projectId, () =>
      choice.kind === 'local'
        ? bridge.switchBranch(projectId, choice.name)
        : bridge.switchToRemote(projectId, choice.remote, choice.name),
    )
  }

  /** A new branch at the current HEAD, which becomes the checked out one. */
  function create(projectId: string, name: string): Promise<BranchChangeResult> {
    return settle(projectId, () => window.endurance.git.createBranch(projectId, name))
  }

  return { list, warningFor, switchTo, create }
})
