/** Copying the id of a commit of the history to the clipboard (IDE-193). */

export const gitCopyChannels = {
  copyCommitId: 'git:copy-commit-id',
} as const

export interface GitCopyApi {
  /**
   * Puts the full id of a commit of the project's repository on the clipboard. Resolves to
   * whether it did: false for an id that is no commit of the repository.
   */
  copyCommitId(projectId: string, commit: string): Promise<boolean>
}
