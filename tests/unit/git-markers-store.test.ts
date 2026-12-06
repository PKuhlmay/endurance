import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useGitMarkersStore } from '../../src/renderer/src/stores/git-markers'
import { useGitStore } from '../../src/renderer/src/stores/git'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type {
  GitChange,
  GitChangeKind,
  GitRepositoryStatus,
  GitStatus,
} from '../../src/shared/git'
import type { GitMarkersApi } from '../../src/shared/git-markers'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }

const change = (
  name: string,
  kind: GitChangeKind = 'modified',
  extra: Partial<GitChange> = {},
): GitChange => ({
  path: `/p/app/${name}`,
  originalPath: null,
  kind,
  repository: null,
  ...extra,
})

const repository = (changes: GitChange[], commit: string | null = 'c1'): GitStatus => ({
  kind: 'repository',
  head: { branch: 'main', commit },
  upstream: null,
  changes,
  total: changes.length,
  ignored: [],
  untracked: [],
})

let status: GitStatus
let bridge: { committedText: Mock<GitMarkersApi['committedText']> }
let store: ReturnType<typeof useGitMarkersStore>

beforeEach(async () => {
  setActivePinia(createPinia())
  status = repository([change('a.ts'), change('new.ts', 'added')])
  bridge = { committedText: vi.fn(async () => 'committed\n') }
  const events = new EventTarget()
  vi.stubGlobal('window', {
    endurance: {
      git: {
        ...bridge,
        status: vi.fn(async () => status),
        onChanged: vi.fn(() => () => {}),
      },
      projects: { close: async () => {} },
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app])
  store = useGitMarkersStore()
  // Reading the status is what the app's panes do; the first answer arrives a moment later.
  await useGitStore().refresh(app.id)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Replaces what the main process answers, and reads it. */
async function answer(next: GitStatus): Promise<void> {
  status = next
  await useGitStore().refresh(app.id)
}

describe('isIgnored', () => {
  const ignoring = (...paths: string[]): GitStatus => ({
    ...(repository([]) as GitRepositoryStatus),
    ignored: paths,
  })

  it('knows an ignored file, a folder, and everything below the folder', async () => {
    await answer(ignoring('/p/app/node_modules', '/p/app/.env'))

    expect(store.isIgnored(app.id, '/p/app/.env')).toBe(true)
    expect(store.isIgnored(app.id, '/p/app/node_modules')).toBe(true)
    expect(store.isIgnored(app.id, '/p/app/node_modules/a/b.js')).toBe(true)
    expect(store.isIgnored(app.id, '/p/app/src/a.ts')).toBe(false)
    expect(store.isIgnored('id-unknown', '/p/app/.env')).toBe(false)
  })

  it('finds a name that is written decomposed on disk and composed by git', async () => {
    await answer(ignoring('/p/app/Übersicht.md'))

    expect(store.isIgnored(app.id, '/p/app/Übersicht.md')).toBe(true)
  })

  it('follows the status, and has nothing without a repository', async () => {
    await answer(ignoring('/p/app/out'))
    expect(store.isIgnored(app.id, '/p/app/out/a.js')).toBe(true)

    await answer(ignoring())
    expect(store.isIgnored(app.id, '/p/app/out/a.js')).toBe(false)
    await answer(ignoring('/p/app/out'))
    await answer({ kind: 'no-repository' })
    expect(store.isIgnored(app.id, '/p/app/out/a.js')).toBe(false)
  })
})

describe('changeOf', () => {
  it('finds the change of a file, and nothing for any other path', () => {
    expect(store.changeOf(app.id, '/p/app/a.ts')?.kind).toBe('modified')
    expect(store.changeOf(app.id, '/p/app/new.ts')?.kind).toBe('added')
    expect(store.changeOf(app.id, '/p/app/clean.ts')).toBeUndefined()
    expect(store.changeOf('id-unknown', '/p/app/a.ts')).toBeUndefined()
  })

  it('leaves out nested repositories and submodules, which are folders', async () => {
    await answer(
      repository([change('vendor', 'added', { repository: 'nested' }), change('lib', 'modified', { repository: 'submodule' })]),
    )
    expect(store.changeOf(app.id, '/p/app/vendor')).toBeUndefined()
    expect(store.changeOf(app.id, '/p/app/lib')).toBeUndefined()
  })

  it('finds a name that is written decomposed on disk and composed by git', async () => {
    await answer(repository([change('Übersicht.md')]))
    expect(store.changeOf(app.id, '/p/app/Übersicht.md')?.kind).toBe('modified')
  })

  it('has nothing without a repository, and follows the status', async () => {
    await answer({ kind: 'no-repository' })
    expect(store.changeOf(app.id, '/p/app/a.ts')).toBeUndefined()
    await answer(repository([change('a.ts', 'conflicted')]))
    expect(store.changeOf(app.id, '/p/app/a.ts')?.kind).toBe('conflicted')
  })

  it('goes over the list once per status, not once per row', async () => {
    const changes = Array.from({ length: 20_000 }, (_, i) => change(`file${i}.ts`))
    let walks = 0
    Object.defineProperty(changes, Symbol.iterator, {
      value: function* (this: GitChange[]) {
        walks++
        yield* Array.prototype[Symbol.iterator].call(this) as Iterable<GitChange>
      },
    })
    await answer(repository(changes))
    // The status store goes over it for its own purposes.
    const before = walks

    const started = performance.now()
    for (let i = 0; i < 4000; i++) store.changeOf(app.id, `/p/app/file${i * 5}.ts`)
    const took = performance.now() - started
    expect(walks - before).toBe(1)
    // A scan per row would be 4000 times 20,000 comparisons.
    expect(took).toBeLessThan(250)

    await answer(repository(changes))
    const again = walks
    store.changeOf(app.id, '/p/app/file1.ts')
    store.changeOf(app.id, '/p/app/file2.ts')
    expect(walks - again).toBe(1)
  }, 30_000)
})

describe('baseKeyOf and committedTextOf', () => {
  const file = (path = '/p/app/a.ts') => ({ projectId: app.id, path })

  it('has no key and no text without a repository', async () => {
    await answer({ kind: 'no-repository' })
    const open = file()
    expect(store.baseKeyOf(open)).toBeNull()
    expect(await store.committedTextOf(open)).toBeNull()
    expect(bridge.committedText).not.toHaveBeenCalled()
  })

  it('reads the text once, and again only when the commit or the file changed in git', async () => {
    const open = file()
    expect(await store.committedTextOf(open)).toBe('committed\n')
    expect(await store.committedTextOf(open)).toBe('committed\n')
    expect(bridge.committedText).toHaveBeenCalledTimes(1)
    expect(bridge.committedText).toHaveBeenCalledWith(app.id, '/p/app/a.ts', null)

    // The same file and the same commit, listed again or no longer: nothing new to compare with.
    await answer(repository([change('a.ts'), change('b.ts')]))
    await store.committedTextOf(open)
    await answer(repository([]))
    await store.committedTextOf(open)
    expect(bridge.committedText).toHaveBeenCalledTimes(1)

    // A commit, or a branch switch: another text.
    await answer(repository([], 'c2'))
    await store.committedTextOf(open)
    expect(bridge.committedText).toHaveBeenCalledTimes(2)
  })

  it('reads again when git starts to list the file as new, as with an ignore file that changed', async () => {
    const open = file('/p/app/maybe.log')
    await store.committedTextOf(open)
    await answer(repository([change('maybe.log', 'added')]))
    await store.committedTextOf(open)
    expect(bridge.committedText).toHaveBeenCalledTimes(2)
  })

  it('names the old path of a renamed file, as soon as git lists the rename', async () => {
    const open = file('/p/app/moved.ts')
    await store.committedTextOf(open)
    expect(bridge.committedText).toHaveBeenLastCalledWith(app.id, '/p/app/moved.ts', null)

    await answer(repository([change('moved.ts', 'renamed', { originalPath: '/p/app/old.ts' })]))
    await store.committedTextOf(open)
    expect(bridge.committedText).toHaveBeenLastCalledWith(app.id, '/p/app/moved.ts', '/p/app/old.ts')
  })

  it('keeps a text for each open file, and a new key for a renamed one', async () => {
    const first = file('/p/app/a.ts')
    const second = file('/p/app/b.ts')
    await store.committedTextOf(first)
    await store.committedTextOf(second)
    await store.committedTextOf(first)
    expect(bridge.committedText).toHaveBeenCalledTimes(2)
    expect(store.baseKeyOf(first)).not.toBe(store.baseKeyOf(second))
  })

  it('gives null after a failure, and tries again the next time', async () => {
    bridge.committedText.mockRejectedValueOnce(new Error('gone'))
    const open = file()
    expect(await store.committedTextOf(open)).toBeNull()
    expect(await store.committedTextOf(open)).toBe('committed\n')
    expect(bridge.committedText).toHaveBeenCalledTimes(2)
  })
})
