/** "Verwerfen" on a folder or on several files at once, with one question (IDE-193). */
import type { LocalizedText } from './i18n'

export const gitDiscardChannels = {
  discardMany: 'git:discard-many',
} as const

export type DiscardManyResult =
  | {
      ok: true
      /** How many files were discarded. */
      discarded: number
      /** Paths that were not discarded because they are no listed change (any more) or cannot be. */
      skipped: string[]
    }
  | {
      ok: false
      /**
       * `cancelled`: the user said no. `nothing`: none of the paths is a change that can be
       * discarded. `busy`: another question about discarding is open. `changed`: a file changed
       * while the user was asked; nothing was discarded.
       */
      reason: 'cancelled' | 'nothing' | 'busy' | 'changed'
    }
  | {
      ok: false
      reason: 'failed'
      detail: LocalizedText | null
      /** How many files were discarded before it stopped. The rest is untouched. */
      discarded: number
    }

export interface GitDiscardApi {
  /**
   * Discards the changes of several listed files after ONE question from the main process.
   * What is in a changed file goes to the Trash first. If the Trash does not take a file, that
   * file stays as it is, and so do the ones after it.
   */
  discardMany(projectId: string, paths: string[]): Promise<DiscardManyResult>
}
