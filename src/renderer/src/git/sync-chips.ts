/** The chips of the status bar that stand for pull and push, and what each one says. */
import { t } from '../i18n'
import type { SyncAction } from './sync-text'

export type SyncChipKind = 'pull' | 'push' | 'create' | 'synced' | 'unsure'
export type SyncChipIcon = 'down' | 'up' | 'cloud' | 'check' | 'refresh'

export interface SyncChip {
  kind: SyncChipKind
  /** The action a click starts. The "in sync" button pulls. */
  action: SyncAction
  icon: SyncChipIcon
  text: string
}

export interface SyncChipInput {
  /** Null if git cannot tell, because the upstream branch is gone. */
  ahead: number | null | undefined
  behind: number | null | undefined
  /** The branch has no counterpart on the server yet: a push creates it there. */
  creates: boolean
  running: SyncAction | null
  /** The last quiet fetch failed: with nothing to do, "Synchron" would be a claim without ground. */
  fetchFailed?: boolean
}

function pullChip({ behind, running }: SyncChipInput): SyncChip | null {
  if (running === 'pull') {
    return { kind: 'pull', action: 'pull', icon: 'refresh', text: t('git.chip.pulling') }
  }
  if (!behind) return null
  return { kind: 'pull', action: 'pull', icon: 'down', text: t('git.chip.behind', { count: behind }) }
}

function pushChip({ ahead, creates, running }: SyncChipInput): SyncChip | null {
  if (running === 'push') {
    return {
      kind: creates ? 'create' : 'push',
      action: 'push',
      icon: 'refresh',
      text: creates ? t('git.chip.creating') : t('git.chip.pushing'),
    }
  }
  if (creates) return { kind: 'create', action: 'push', icon: 'cloud', text: t('git.chip.create') }
  // An upstream that is gone has no count: the push is still there to be made.
  if (ahead === null) return { kind: 'push', action: 'push', icon: 'up', text: t('git.chip.push') }
  if (!ahead) return null
  return { kind: 'push', action: 'push', icon: 'up', text: t('git.chip.ahead', { count: ahead }) }
}

/**
 * The chips to show, pull before push. Only what there is to do gets one; with nothing to do,
 * a plain "Synchron" button is left, which still pulls.
 */
export function syncChips(input: SyncChipInput): SyncChip[] {
  const chips = [pullChip(input), pushChip(input)].filter((chip): chip is SyncChip => chip !== null)
  if (chips.length > 0) return chips
  if (input.fetchFailed) {
    return [{ kind: 'unsure', action: 'pull', icon: 'cloud', text: t('git.chip.unsure') }]
  }
  return [{ kind: 'synced', action: 'pull', icon: 'check', text: t('git.chip.synced') }]
}
