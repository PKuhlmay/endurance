import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  entriesOf,
  failureText,
  filterBranches,
  type BranchEntry,
} from '../../src/renderer/src/git/branch-list'
import { useEditorStore } from '../../src/renderer/src/stores/editor'
import { useGitStore } from '../../src/renderer/src/stores/git'
import { useGitBranchesStore } from '../../src/renderer/src/stores/git-branches'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import {
  maxShownBranches,
  type BranchChangeResult,
  type BranchListing,
  type GitBranchesApi,
} from '../../src/shared/git-branches'
import type { GitStatus } from '../../src/shared/git'
import { resolve } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }
const clean: GitStatus = {
  kind: 'repository',
  head: { branch: 'main', commit: 'c1' },
  upstream: null,
  changes: [],
  total: 0,
  ignored: [],
  untracked: [],
}

type Bridge = GitBranchesApi & { status: ReturnType<typeof vi.fn> }
let bridge: { [K in keyof Bridge]: ReturnType<typeof vi.fn> }

beforeEach(() => {
  setActivePinia(createPinia())
  bridge = {
    listBranches: vi.fn(async (): Promise<BranchListing> => ({
      ok: true,
      current: 'main',
      local: [{ name: 'main', current: true, elsewhere: null }],
      remote: [],
    })),
    uncommittedCount: vi.fn(async () => 0),
    switchBranch: vi.fn(async (): Promise<BranchChangeResult> => ({ ok: true })),
    switchToRemote: vi.fn(async (): Promise<BranchChangeResult> => ({ ok: true })),
    createBranch: vi.fn(async (): Promise<BranchChangeResult> => ({ ok: true })),
    status: vi.fn(async () => clean),
  }
  vi.stubGlobal('document', { querySelector: () => null })
  vi.stubGlobal('window', {
    endurance: {
      git: { ...bridge, onChanged: () => () => {} },
      editor: { watch: async () => {}, read: vi.fn(), write: vi.fn(), onChanged: () => () => {} },
      projects: { close: async () => {} },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('what a switch has to ask about', () => {
  it('asks for nothing when all is saved and committed', async () => {
    await expect(useGitBranchesStore().warningFor(app.id)).resolves.toEqual({
      unsaved: [],
      uncommitted: 0,
    })
  })

  it('puts the unsaved files of the editor and the uncommitted files side by side', async () => {
    vi.spyOn(useEditorStore(), 'unsavedFiles').mockResolvedValue(['/p/app/a.ts', '/p/app/b.ts'])
    bridge.uncommittedCount.mockResolvedValue(3)

    await expect(useGitBranchesStore().warningFor(app.id)).resolves.toEqual({
      unsaved: ['/p/app/a.ts', '/p/app/b.ts'],
      uncommitted: 3,
    })
    expect(bridge.uncommittedCount).toHaveBeenCalledWith(app.id)
  })

  it('does not stop at a count that cannot be read, and says that it is not known', async () => {
    bridge.uncommittedCount.mockRejectedValue(new Error('gone'))

    await expect(useGitBranchesStore().warningFor(app.id)).resolves.toEqual({
      unsaved: [],
      uncommitted: null,
    })
  })
})

describe('switching and creating', () => {
  it('asks the main process for the right kind of branch, then reads the status again', async () => {
    const store = useGitBranchesStore()
    await useGitStore().refresh(app.id)
    bridge.status.mockClear()

    await expect(store.switchTo(app.id, { kind: 'local', name: 'feature' })).resolves.toEqual({
      ok: true,
    })
    await store.switchTo(app.id, { kind: 'remote', remote: 'origin', name: 'topic' })
    await store.create(app.id, 'new')

    expect(bridge.switchBranch).toHaveBeenCalledWith(app.id, 'feature')
    expect(bridge.switchToRemote).toHaveBeenCalledWith(app.id, 'origin', 'topic')
    expect(bridge.createBranch).toHaveBeenCalledWith(app.id, 'new')
    expect(bridge.status).toHaveBeenCalledTimes(3)
  })

  it('hands on what git said, and reads the status also after a refusal', async () => {
    const refusal: BranchChangeResult = {
      ok: false,
      reason: 'git',
      detail: 'error: would be overwritten',
      switched: false,
    }
    bridge.switchBranch.mockResolvedValue(refusal)
    await useGitStore().refresh(app.id)
    bridge.status.mockClear()

    await expect(
      useGitBranchesStore().switchTo(app.id, { kind: 'local', name: 'feature' }),
    ).resolves.toEqual(refusal)
    expect(bridge.status).toHaveBeenCalledTimes(1)
  })

  it('turns a failed call into a failure instead of an error', async () => {
    bridge.createBranch.mockRejectedValue(new Error('boom'))
    bridge.listBranches.mockRejectedValue(new Error('boom'))

    await expect(useGitBranchesStore().create(app.id, 'x')).resolves.toMatchObject({
      ok: false,
      reason: 'git',
      switched: false,
    })
    await expect(useGitBranchesStore().list(app.id)).resolves.toMatchObject({ ok: false })
  })
})

describe('the list as the picker shows it', () => {
  const listing: Extract<BranchListing, { ok: true }> = {
    ok: true,
    current: 'main',
    local: [
      { name: 'claude/fix-login', current: false, elsewhere: '/p/app-copies/fix-login' },
      { name: 'main', current: true, elsewhere: null },
    ],
    remote: [{ remote: 'origin', name: 'feature/login' }],
  }

  it('has local branches first and then remote ones, each with the words it is found by', () => {
    const entries = entriesOf(listing)

    expect(entries.map((entry) => entry.label)).toEqual([
      'claude/fix-login',
      'main',
      'origin/feature/login',
    ])
    expect(entries.map((entry) => entry.choice)).toEqual([
      { kind: 'local', name: 'claude/fix-login' },
      { kind: 'local', name: 'main' },
      { kind: 'remote', remote: 'origin', name: 'feature/login' },
    ])
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(3)
  })

  it('names a row by its branch, so that a branch that appears before it does not move it (IDE-153)', () => {
    const before = entriesOf(listing)
    const focused = before.find((entry) => entry.label === 'main')
    // A copy made in the background adds a branch that sorts before the others.
    const after = entriesOf({
      ...listing,
      local: [{ name: 'a-new', current: false, elsewhere: null }, ...listing.local],
    })

    expect(focused?.id).toBe('local:main')
    expect(after.find((entry) => entry.id === focused?.id)?.choice).toEqual({
      kind: 'local',
      name: 'main',
    })
    expect(before.find((entry) => entry.label === 'origin/feature/login')?.id).toBe(
      'remote:origin/feature/login',
    )
  })

  it('filters by words, in any case and in any order', () => {
    const entries = entriesOf(listing)
    const labels = (query: string): string[] =>
      filterBranches(entries, query).shown.map((entry) => entry.label)

    expect(labels('')).toHaveLength(3)
    expect(labels('LOGIN')).toEqual(['claude/fix-login', 'origin/feature/login'])
    expect(labels('login feature')).toEqual(['origin/feature/login'])
    expect(labels('  ')).toHaveLength(3)
    expect(labels('nothing')).toEqual([])
  })

  it('shows a hundred at most, and counts all that match', () => {
    const many: BranchEntry[] = Array.from({ length: 250 }, (_, index) => ({
      id: `b${index}`,
      choice: { kind: 'local', name: `topic-${index}` },
      label: `topic-${index}`,
      current: false,
      elsewhere: null,
    }))

    const result = filterBranches(many, 'topic')

    expect(result.shown).toHaveLength(maxShownBranches)
    expect(result.total).toBe(250)
    expect(filterBranches(many, 'topic-249').total).toBe(1)
  })

  it('says why something failed, in German, and git in its own words', () => {
    const said = (...args: Parameters<typeof failureText>): string =>
      resolve('de', failureText(...args))
    expect(said({ ok: false, reason: 'gone' }, 'x')).toContain('„x“ gibt es nicht mehr')
    expect(
      said({ ok: false, reason: 'elsewhere', folder: '/p/copies/fix-login' }, 'claude/x'),
    ).toContain('fix-login')
    expect(said({ ok: false, reason: 'invalid', detail: 'Kein Name.' }, 'x')).toBe('Kein Name.')
    // A sentence and the next step first, git's own words below (IDE-193).
    const refused = said({ ok: false, reason: 'git', detail: 'error: refused', switched: false }, 'x')
    expect(refused.startsWith('Zu „x“ wurde nicht gewechselt.')).toBe(true)
    expect(refused).toContain('committe oder verwirf')
    expect(refused.endsWith('\n\ngit meldet:\nerror: refused')).toBe(true)
    const notCreated = resolve(
      'de',
      failureText({ ok: false, reason: 'git', detail: 'fatal: bad name', switched: false }, 'x', 'create'),
    )
    expect(notCreated.startsWith('Der Zweig „x“ wurde nicht angelegt.')).toBe(true)
    expect(notCreated.endsWith('\n\ngit meldet:\nfatal: bad name')).toBe(true)
    expect(
      said({ ok: false, reason: 'git', detail: 'hook says no', switched: true }, 'x'),
    ).toBe('Zu „x“ ist gewechselt, aber git meldet:\nhook says no')
  })
})
