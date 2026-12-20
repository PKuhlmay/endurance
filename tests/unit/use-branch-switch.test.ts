import { describe, expect, it, vi } from 'vitest'
import { useBranchSwitch } from '../../src/renderer/src/git/use-branch-switch'
import type { BranchEntry } from '../../src/renderer/src/git/branch-list'
import type { SwitchWarning } from '../../src/renderer/src/stores/git-branches'

const store = vi.hoisted(() => ({
  warningFor: vi.fn(),
  switchTo: vi.fn(),
  create: vi.fn(),
}))
vi.mock('../../src/renderer/src/stores/git-branches', () => ({
  useGitBranchesStore: () => store,
}))

const entry: BranchEntry = {
  id: 'branch-local-1',
  choice: { kind: 'local', name: 'feature' },
  label: 'feature',
  current: false,
  elsewhere: null,
}

const hooks = () => ({
  done: vi.fn(),
  refresh: vi.fn(),
  current: vi.fn(),
  backToList: vi.fn(),
  backToNewName: vi.fn(),
  asking: vi.fn(),
})

describe('use branch switch (IDE-151)', () => {
  it('switches in the project that was asked about, also if another one is in front by the yes', async () => {
    let active = 'id-a'
    const warning: SwitchWarning = { unsaved: ['/p/a/x.ts'], uncommitted: 2 }
    store.warningFor.mockResolvedValue(warning)
    store.switchTo.mockResolvedValue({ ok: true })
    const switching = useBranchSwitch(() => active, hooks())

    await switching.pick(entry)
    expect(switching.pending.value?.warning).toEqual(warning)
    active = 'id-b'
    switching.confirm()
    await vi.waitFor(() => expect(store.switchTo).toHaveBeenCalled())

    expect(store.warningFor).toHaveBeenCalledWith('id-a')
    expect(store.switchTo).toHaveBeenCalledWith('id-a', entry.choice)
  })

  it('asks before a switch when it is not known whether something is uncommitted', async () => {
    store.warningFor.mockResolvedValue({ unsaved: [], uncommitted: null })
    const asked = hooks()
    const switching = useBranchSwitch(() => 'id-a', asked)

    await switching.pick(entry)

    expect(switching.pending.value?.warning.uncommitted).toBeNull()
    expect(asked.asking).toHaveBeenCalled()
  })
})
