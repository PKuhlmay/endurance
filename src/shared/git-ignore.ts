/** "Zu .gitignore hinzufügen" (IDE-85). Channel names are `git:<concern>-<name>`. */
import type { LocalizedText } from './i18n'

export const gitIgnoreChannels = {
  add: 'git:ignore-add',
} as const

export type GitIgnoreResult =
  | {
      ok: true
      /** False if the entry was in `.gitignore` already: nothing was written. */
      added: boolean
    }
  | {
      ok: false
      /**
       * "not-untracked": git tracks the path, ignores it already, or it is gone. "unusable-name":
       * the name holds a line break, which a line of `.gitignore` cannot say. "failed": reading
       * or writing `.gitignore` did not work, `detail` says why.
       */
      reason: 'not-untracked' | 'unusable-name' | 'failed'
      detail: LocalizedText | null
    }

export interface GitIgnoreApi {
  /**
   * Appends a line for a file or folder that git does not track to the `.gitignore` in the top
   * folder of its repository, and creates that file if it is missing.
   */
  addToGitignore(projectId: string, path: string): Promise<GitIgnoreResult>
}
