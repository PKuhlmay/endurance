import { describe, expect, it } from 'vitest'
import { syncChips, type SyncChipInput } from '../../src/renderer/src/git/sync-chips'

const chipsOf = (input: Partial<SyncChipInput>) =>
  syncChips({ ahead: 0, behind: 0, creates: false, running: null, ...input })

const texts = (input: Partial<SyncChipInput>): string[] => chipsOf(input).map((chip) => chip.text)

describe('syncChips', () => {
  it('shows a plain "Synchron" button that pulls when there is nothing to send or fetch', () => {
    expect(chipsOf({})).toEqual([{ kind: 'synced', action: 'pull', icon: 'check', text: 'Synchron' }])
  })

  it('does not claim "Synchron" when the last fetch failed (IDE-193)', () => {
    expect(chipsOf({ fetchFailed: true })).toEqual([
      { kind: 'unsure', action: 'pull', icon: 'cloud', text: 'Stand unklar' },
    ])
    // A count that is known stays: it is what the last fetch that worked found.
    expect(texts({ behind: 2, fetchFailed: true })).toEqual(['2 zum Holen'])
  })

  it('shows only the chip of the side that has commits', () => {
    expect(chipsOf({ behind: 2 })).toEqual([{ kind: 'pull', action: 'pull', icon: 'down', text: '2 zum Holen' }])
    expect(chipsOf({ ahead: 3 })).toEqual([{ kind: 'push', action: 'push', icon: 'up', text: '3 zum Senden' }])
  })

  it('shows pull before push when both have commits', () => {
    expect(texts({ ahead: 1, behind: 4 })).toEqual(['4 zum Holen', '1 zum Senden'])
  })

  it('offers to create the branch while it has no counterpart on the server', () => {
    expect(chipsOf({ ahead: undefined, behind: undefined, creates: true })).toEqual([
      { kind: 'create', action: 'push', icon: 'cloud', text: 'Auf dem Server anlegen' },
    ])
  })

  it('still offers a push, without a count, when the upstream branch is gone', () => {
    expect(texts({ ahead: null, behind: null })).toEqual(['Push'])
  })

  it('keeps the chip of the running action, with a spinner and no count', () => {
    expect(chipsOf({ ahead: 3, running: 'push' })).toEqual([
      { kind: 'push', action: 'push', icon: 'refresh', text: 'Push …' },
    ])
    expect(chipsOf({ behind: 2, running: 'pull' })).toEqual([
      { kind: 'pull', action: 'pull', icon: 'refresh', text: 'Pull …' },
    ])
    expect(chipsOf({ ahead: undefined, creates: true, running: 'push' })).toEqual([
      { kind: 'create', action: 'push', icon: 'refresh', text: 'Wird angelegt …' },
    ])
  })

  it('shows the running chip even when its side has nothing left to count', () => {
    expect(texts({ running: 'pull' })).toEqual(['Pull …'])
    expect(texts({ ahead: 2, behind: 1, running: 'pull' })).toEqual(['Pull …', '2 zum Senden'])
  })
})
