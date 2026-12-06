/** The chips of the status bar that stand for pull and push, and what each one says. */
import type { SyncAction } from './sync-text'

export type SyncChipKind = 'pull' | 'push' | 'create' | 'synced'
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
}

const count = (value: number, word: string): string => `${value} ${word}`

function pullChip({ behind, running }: SyncChipInput): SyncChip | null {
  if (running === 'pull') return { kind: 'pull', action: 'pull', icon: 'refresh', text: 'Pull …' }
  if (!behind) return null
  return { kind: 'pull', action: 'pull', icon: 'down', text: count(behind, 'Pull') }
}

function pushChip({ ahead, creates, running }: SyncChipInput): SyncChip | null {
  if (running === 'push') {
    return { kind: creates ? 'create' : 'push', action: 'push', icon: 'refresh', text: creates ? 'Wird angelegt …' : 'Push …' }
  }
  if (creates) return { kind: 'create', action: 'push', icon: 'cloud', text: 'Anlegen' }
  // An upstream that is gone has no count: the push is still there to be made.
  if (ahead === null) return { kind: 'push', action: 'push', icon: 'up', text: 'Push' }
  if (!ahead) return null
  return { kind: 'push', action: 'push', icon: 'up', text: count(ahead, 'Push') }
}

/**
 * The chips to show, pull before push. Only what there is to do gets one; with nothing to do,
 * a plain "Synchron" button is left, which still pulls.
 */
export function syncChips(input: SyncChipInput): SyncChip[] {
  const chips = [pullChip(input), pushChip(input)].filter((chip): chip is SyncChip => chip !== null)
  if (chips.length > 0) return chips
  return [{ kind: 'synced', action: 'pull', icon: 'check', text: 'Synchron' }]
}
