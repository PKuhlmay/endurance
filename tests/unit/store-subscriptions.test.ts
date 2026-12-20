import { createPinia, setActivePinia } from 'pinia'
import type { Store } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useClaudeStore } from '../../src/renderer/src/stores/claude'
import { useFilesStore } from '../../src/renderer/src/stores/files'
import { useGitBlameStore } from '../../src/renderer/src/stores/git-blame'
import { useGitDiffStore } from '../../src/renderer/src/stores/git-diff'
import { useGitWorktreeSizesStore } from '../../src/renderer/src/stores/git-worktree-sizes'
import { useGitWorktreesStore } from '../../src/renderer/src/stores/git-worktrees'
import { useGitStore } from '../../src/renderer/src/stores/git'
import { useLanguageStore } from '../../src/renderer/src/stores/language'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import { useTerminalStore } from '../../src/renderer/src/stores/terminal'
import { fakeBridge } from './fake-bridge'

/**
 * Every store that listens to the main process lets go when it is disposed (IDE-197): after a
 * hot reload and in tests, the handlers of the old store would otherwise go on running.
 */
// One entry per `on…` call, in the order they were made.
let unsubscribes: { name: string; unsubscribe: () => void }[]

beforeEach(() => {
  setActivePinia(createPinia())
  unsubscribes = []
  vi.stubGlobal('document', { hidden: false, querySelector: () => null })
  vi.stubGlobal('window', {
    endurance: fakeBridge((name, unsubscribe) => unsubscribes.push({ name, unsubscribe })),
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The names that have been let go of. A store that another one makes stays listening. */
const letGo = (): string[] =>
  unsubscribes.filter(({ unsubscribe }) => vi.mocked(unsubscribe).mock.calls.length > 0).map(({ name }) => name)

type Disposable = Pick<Store, '$dispose'>

const stores: [string, () => Disposable, string[]][] = [
  ['files', () => useFilesStore(), ['files.onChanged']],
  ['claude', () => useClaudeStore(), ['claude.onStatusChanged', 'claude.onCopyNotice', 'claude.onRevealRequested']],
  ['terminal', () => useTerminalStore(), ['terminal.onData', 'terminal.onExit']],
  ['git worktrees', () => useGitWorktreesStore(), ['git.onChanged']],
  ['git worktree sizes', () => useGitWorktreeSizesStore(), ['git.onWorktreeSizesChanged']],
  ['git blame', () => useGitBlameStore(), ['git.onToggleBlame']],
  ['language', () => useLanguageStore(), ['language.onMessage', 'language.onStatus']],
  ['git (already did)', () => useGitStore(), ['git.onChanged']],
  ['git diff (already did)', () => useGitDiffStore(), ['git.onChanged']],
]

describe('stores that listen to the main process', () => {
  it.each(stores)('%s lets go of what it listens to when it is disposed', (_name, make, names) => {
    const store = make()
    expect(unsubscribes.map(({ name }) => name)).toEqual(expect.arrayContaining(names))
    expect(letGo()).toEqual([])
    store.$dispose()
    expect(letGo().sort()).toEqual([...names].sort())
  })

  it('projects lets go of the trust it listens to when it is disposed', async () => {
    const store = useProjectsStore()
    await store.load()
    expect(unsubscribes.map(({ name }) => name)).toEqual(['projects.onTrustChanged'])
    expect(letGo()).toEqual([])
    store.$dispose()
    expect(letGo()).toEqual(['projects.onTrustChanged'])
  })
})
