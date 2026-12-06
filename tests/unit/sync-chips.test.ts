import { describe, expect, it } from 'vitest'
import { syncChips, type SyncChipInput } from '../../src/renderer/src/git/sync-chips'

const chipsOf = (input: Partial<SyncChipInput>) =>
  syncChips({ ahead: 0, behind: 0, creates: false, running: null, ...input })

const texts = (input: Partial<SyncChipInput>): string[] => chipsOf(input).map((chip) => chip.text)

describe('syncChips', () => {
  it('shows a plain "Synchron" button that pulls when there is nothing to send or fetch', () => {
    expect(chipsOf({})).toEqual([{ kind: 'synced', action: 'pull', icon: 'check', text: 'Synchron' }])
  })

  it('shows only the chip of the side that has commits', () => {
    expect(chipsOf({ behind: 2 })).toEqual([{ kind: 'pull', action: 'pull', icon: 'down', text: '2 Pull' }])
    expect(chipsOf({ ahead: 3 })).toEqual([{ kind: 'push', action: 'push', icon: 'up', text: '3 Push' }])
  })

  it('shows pull before push when both have commits', () => {
    expect(texts({ ahead: 1, behind: 4 })).toEqual(['4 Pull', '1 Push'])
  })

  it('offers to create the branch while it has no counterpart on the server', () => {
    expect(chipsOf({ ahead: undefined, behind: undefined, creates: true })).toEqual([
      { kind: 'create', action: 'push', icon: 'cloud', text: 'Anlegen' },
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
    expect(texts({ ahead: 2, behind: 1, running: 'pull' })).toEqual(['Pull …', '2 Push'])
  })
})
