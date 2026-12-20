import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchRecursively, type WatchTree } from '../../src/main/files/watcher'
import { createRepositoryWatcher, type WatchedPlace } from '../../src/main/git/watcher'
import { gitChannels } from '../../src/shared/git'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'

/** Pretends to watch: `emit` reports a change below one of the watched folders. */
function fakeTrees() {
  const trees = new Map<string, (filename: string | null) => void>()
  const closed: string[] = []
  const watchTree: WatchTree = (root, onEvent) => {
    trees.set(root, onEvent)
    return { close: () => closed.push(root) }
  }
  return {
    watchTree,
    closed,
    roots: () => [...trees.keys()],
    emit: (root: string, filename: string | null) => trees.get(root)?.(filename),
  }
}

describe('what the watcher passes on', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const repository: WatchedPlace = {
    projectRoot: '/p/app',
    git: { gitDir: '/p/app/.git', commonDir: '/p/app/.git' },
  }
  const linked: WatchedPlace = {
    projectRoot: '/w/side',
    git: { gitDir: '/p/app/.git/worktrees/side', commonDir: '/p/app/.git' },
  }

  function watch(place: WatchedPlace) {
    const trees = fakeTrees()
    const onChange = vi.fn()
    const watcher = createRepositoryWatcher(place, onChange, () => {}, trees.watchTree)
    /** Whether this one event leads to a report. */
    const reports = (root: string, filename: string | null): boolean => {
      onChange.mockClear()
      trees.emit(root, filename)
      vi.advanceTimersByTime(5000)
      return onChange.mock.calls.length > 0
    }
    return { ...trees, watcher, onChange, reports }
  }

  it('watches the project folder only, if the git folder is inside it', () => {
    expect(watch(repository).roots()).toEqual(['/p/app'])
  })

  it('also watches a git folder that is somewhere else', () => {
    expect(watch(linked).roots()).toEqual(['/w/side', '/p/app/.git'])
    expect(
      watch({ projectRoot: '/p/app/sub', git: repository.git }).roots(),
      'the project is a subfolder',
    ).toEqual(['/p/app/sub', '/p/app/.git'])
  })

  it('reports files, the index, branches and commits', () => {
    const { reports } = watch(repository)

    for (const path of [
      'src/a.ts',
      '.gitignore',
      '.git',
      '.git/index',
      '.git/HEAD',
      '.git/refs/heads/feature/objects',
      '.git/packed-refs',
      '.git/MERGE_HEAD',
      '.git/config',
      '.git/info/exclude',
      null,
    ]) {
      expect(reports('/p/app', path), String(path)).toBe(true)
    }
  })

  it('stays quiet about what does not change the status', () => {
    const { reports } = watch(repository)

    for (const path of [
      'node_modules/vue/index.js',
      'packages/a/node_modules/b.js',
      'node_modules',
      'inner/.git/index',
      '.git/objects/ab/cdef',
      '.git/logs/HEAD',
      '.git/index.lock',
      '.git/refs/heads/main.lock',
      '.git/hooks/pre-commit',
      '.git/lfs/tmp/1',
      '.git/modules/lib/objects/ab/cd',
      '.git/worktrees/other/index',
    ]) {
      expect(reports('/p/app', path), path).toBe(false)
    }
  })

  describe('what git ignores (IDE-178)', () => {
    /** The watcher of `repository`, told that "dist", "out/app.log" and "dev.log" are ignored. */
    function watchIgnoring(ignored: string[]) {
      const trees = fakeTrees()
      const onChange = vi.fn()
      const set = new Set(ignored)
      createRepositoryWatcher(repository, onChange, () => {}, trees.watchTree, (path) => set.has(path))
      const reports = (filename: string): boolean => {
        onChange.mockClear()
        trees.emit('/p/app', filename)
        vi.advanceTimersByTime(5000)
        return onChange.mock.calls.length > 0
      }
      return { reports }
    }

    it('does not report what is written in a folder that git ignores, or to a file it ignores', () => {
      const { reports } = watchIgnoring(['dist', 'packages/web/.nuxt', 'out/app.log', 'dev.log'])

      for (const path of [
        'dist',
        'dist/main.js',
        'dist/assets/chunk-1.js',
        'packages/web/.nuxt/dev/index.mjs',
        'out/app.log',
        'dev.log',
      ]) {
        expect(reports(path), path).toBe(false)
      }
    })

    it('still reports everything else, also a path that only starts like an ignored one', () => {
      const { reports } = watchIgnoring(['dist', 'out/app.log'])

      for (const path of ['src/a.ts', 'dist2/a.js', 'distant', 'out/app.log2', 'out', 'sub/dist/a.js']) {
        expect(reports(path), path).toBe(true)
      }
    })

    it('reports the git folder and .gitignore, whatever is ignored', () => {
      const { reports } = watchIgnoring(['dist'])

      for (const path of ['.gitignore', '.git/index', '.git/HEAD', 'dist/.gitignore']) {
        expect(reports(path), path).toBe(path !== 'dist/.gitignore')
      }
    })
  })

  describe('saying whether refs changed (IDE-69)', () => {
    /** What the one report that this event leads to says, or null if there is none. */
    function reportOf(watched: ReturnType<typeof watch>, root: string, filename: string | null) {
      watched.onChange.mockClear()
      watched.emit(root, filename)
      vi.advanceTimersByTime(5000)
      return (watched.onChange.mock.calls.at(-1)?.[0] as { refs: boolean } | undefined) ?? null
    }

    it('says so for tags, remote branches, branches, packed-refs and HEAD', () => {
      const watched = watch(repository)

      for (const path of [
        '.git/refs/tags/v1.0.0',
        '.git/refs/tags/release/1',
        '.git/refs/remotes/origin/main',
        '.git/refs/heads/main',
        '.git/packed-refs',
        '.git/HEAD',
        null,
      ]) {
        expect(reportOf(watched, '/p/app', path), String(path)).toEqual({ refs: true })
      }
    })

    it('says no to files, the index and the rest of the git folder', () => {
      const watched = watch(repository)

      for (const path of [
        'src/a.ts',
        'refs/tags/v1.0.0',
        '.git/index',
        '.git/MERGE_HEAD',
        '.git/FETCH_HEAD',
        '.git/config',
      ]) {
        expect(reportOf(watched, '/p/app', path), path).toEqual({ refs: false })
      }
    })

    it('says so if one event of a burst is about refs, and starts afresh with the next burst', () => {
      const watched = watch(repository)

      watched.emit('/p/app', 'src/a.ts')
      watched.emit('/p/app', '.git/refs/tags/v1')
      watched.emit('/p/app', 'src/b.ts')
      vi.advanceTimersByTime(5000)
      expect(watched.onChange.mock.calls).toEqual([[{ refs: true }]])

      expect(reportOf(watched, '/p/app', 'src/c.ts')).toEqual({ refs: false })
    })

    it('for a linked worktree, takes the shared refs and its own HEAD', () => {
      const watched = watch(linked)

      for (const path of ['refs/tags/v1', 'refs/remotes/origin/main', 'worktrees/side/HEAD']) {
        expect(reportOf(watched, '/p/app/.git', path), path).toEqual({ refs: true })
      }
      expect(reportOf(watched, '/p/app/.git', 'worktrees/side/index')).toEqual({ refs: false })
      expect(reportOf(watched, '/w/side', 'src/a.ts')).toEqual({ refs: false })
    })
  })

  it('for a linked worktree, follows its own git folder and the shared branches', () => {
    const { reports } = watch(linked)

    for (const path of ['worktrees/side/index', 'worktrees/side/HEAD', 'refs/heads/side']) {
      expect(reports('/p/app/.git', path), path).toBe(true)
    }
    for (const path of ['worktrees/other/index', 'worktrees/side/index.lock', 'objects/ab/cd']) {
      expect(reports('/p/app/.git', path), path).toBe(false)
    }
    expect(reports('/w/side', 'src/a.ts')).toBe(true)
  })

  it('without a repository, only waits for one to appear', () => {
    const { reports } = watch({ projectRoot: '/p/plain', git: null })

    expect(reports('/p/plain', 'src/a.ts')).toBe(false)
    expect(reports('/p/plain', '.git')).toBe(true)
    expect(reports('/p/plain', '.git/HEAD')).toBe(true)
  })

  it('makes one report of a burst, and keeps reporting while events keep coming', () => {
    const { emit, onChange } = watch(repository)

    for (let index = 0; index < 100; index++) emit('/p/app', `src/${index}`)
    expect(onChange).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(onChange).toHaveBeenCalledTimes(1)

    onChange.mockClear()
    for (let time = 0; time < 10_000; time += 100) {
      emit('/p/app', 'dev.log')
      vi.advanceTimersByTime(100)
    }
    expect(onChange.mock.calls.length).toBeGreaterThanOrEqual(3)
    expect(onChange.mock.calls.length).toBeLessThanOrEqual(6)
  })

  it('reports nothing after it is closed, and closes every watch', () => {
    const { emit, onChange, watcher, closed } = watch(linked)

    emit('/w/side', 'a')
    watcher.close()
    vi.advanceTimersByTime(5000)

    expect(onChange).not.toHaveBeenCalled()
    expect(closed).toEqual(['/w/side', '/p/app/.git'])
  })
})

describe('following a real repository', () => {
  let sandbox: Sandbox
  let app: GitApp
  /** How many watches are running. */
  let watching = 0
  const counted: WatchTree = (root, onEvent, onError) => {
    const watch = watchRecursively(root, onEvent, onError)
    watching++
    return {
      close() {
        watching--
        watch.close()
      },
    }
  }
  beforeEach(() => {
    watching = 0
    sandbox = createSandbox()
    app = createGitApp(sandbox, { watchTree: counted })
  })
  afterEach(() => {
    app.dispose()
    sandbox.dispose()
  })

  const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
  const reportsFor = (id: string): number =>
    app.send.mock.calls.filter(
      ([channel, payload]) =>
        channel === gitChannels.changed && (payload as { projectId: string }).projectId === id,
    ).length

  /** Waits for the events of what happened before, then runs `change` and awaits a report. */
  async function expectReport(id: string, what: string, change: () => void): Promise<void> {
    await pause(600)
    app.send.mockClear()
    change()
    await expect.poll(() => reportsFor(id), { message: what, timeout: 5000 }).toBeGreaterThan(0)
  }

  it('notices edits, staging, commits and branch switches made elsewhere', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a' })
    const project = await app.open(root)
    await app.status(project)

    await expectReport(project.id, 'an edit', () => sandbox.write(join(root, 'a.txt'), 'b'))
    await expectReport(project.id, 'git add', () => sandbox.git(root, 'add', 'a.txt'))
    await expectReport(project.id, 'a commit', () =>
      sandbox.git(root, 'commit', '--quiet', '-m', 'b'),
    )
    await expectReport(project.id, 'a new branch', () =>
      sandbox.git(root, 'checkout', '--quiet', '-b', 'side'),
    )
    await expectReport(project.id, 'an empty commit', () =>
      sandbox.git(root, 'commit', '--quiet', '--allow-empty', '-m', 'c'),
    )
  }, 30_000)

  it('says that refs changed after a new tag, a fetch and a push, but not after an edit', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a' })
    const bare = sandbox.folder('origin.git')
    sandbox.git(bare, 'init', '--quiet', '--bare', '--initial-branch=main')
    sandbox.git(root, 'remote', 'add', 'origin', bare)
    sandbox.git(root, 'push', '--quiet', '--set-upstream', 'origin', 'main')
    const project = await app.open(root)
    await app.status(project)

    const lastRefs = (): boolean | undefined =>
      app.send.mock.calls
        .filter(([channel]) => channel === gitChannels.changed)
        .map(([, payload]) => (payload as { refs?: boolean }).refs)
        .at(-1)
    /** Runs `change`, waits for a report, and returns what its last one said about refs. */
    async function refsAfter(what: string, change: () => void): Promise<boolean | undefined> {
      await expectReport(project.id, what, change)
      // Whatever else the change caused is reported by now.
      await pause(700)
      return lastRefs()
    }

    expect(await refsAfter('an edit', () => sandbox.write(join(root, 'a.txt'), 'b'))).toBe(false)
    expect(await refsAfter('a new tag', () => sandbox.git(root, 'tag', 'v1.0.0'))).toBe(true)

    const other = join(sandbox.base, 'other')
    sandbox.git(sandbox.base, 'clone', '--quiet', bare, other)
    sandbox.git(other, 'commit', '--quiet', '--allow-empty', '-m', 'elsewhere')
    sandbox.git(other, 'tag', 'v2.0.0')
    sandbox.git(other, 'push', '--quiet', 'origin', 'main', 'v2.0.0')
    expect(await refsAfter('a fetch', () => sandbox.git(root, 'fetch', '--quiet', 'origin'))).toBe(
      true,
    )

    sandbox.git(root, 'merge', '--quiet', '--ff-only', 'origin/main')
    sandbox.git(root, 'commit', '--quiet', '--allow-empty', '-m', 'local')
    expect(
      await refsAfter('a push', () => sandbox.git(root, 'push', '--quiet', 'origin', 'main')),
    ).toBe(true)
  }, 30_000)

  it.each(['a linked worktree', 'a subfolder'])(
    'notices a commit made elsewhere in %s',
    async (what) => {
      const root = sandbox.repository('r', { 'sub/a.txt': 'a' })
      const tree = join(sandbox.base, 'linked')
      sandbox.git(root, 'worktree', 'add', '--quiet', '-b', 'side', tree)
      const folder = what === 'a subfolder' ? join(root, 'sub') : tree
      const project = await app.open(folder)
      await app.status(project)

      await expectReport(project.id, 'a commit', () =>
        sandbox.git(folder, 'commit', '--quiet', '--allow-empty', '-m', 'c'),
      )
    },
    30_000,
  )

  it('notices git init in a folder that had no repository', async () => {
    const root = sandbox.folder('plain')
    const project = await app.open(root)
    await app.status(project)

    await expectReport(project.id, 'git init', () => sandbox.git(root, 'init', '--quiet'))
  }, 30_000)

  it('does not answer its own reading with another report', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a', 'b.txt': 'b' })
    sandbox.write(join(root, 'a.txt'), 'changed')
    const project = await app.open(root)
    await app.status(project)
    await pause(800)
    app.send.mockClear()

    for (let index = 0; index < 3; index++) await app.status(project)
    await pause(1200)

    expect(reportsFor(project.id)).toBe(0)
    expect(watching).toBeGreaterThan(0)
  }, 30_000)

  it('stops watching when the project closes, and when the app quits', async () => {
    const first = await app.open(sandbox.repository('one', { a: 'a' }))
    const second = await app.open(sandbox.repository('two', { a: 'a' }))
    await app.status(first)
    await app.status(second)
    expect(watching).toBe(2)

    app.projects.close(first.id)
    expect(watching).toBe(1)

    app.dispose()
    expect(watching).toBe(0)
  })

  it('starts no watch for a project that closes while its status is read', async () => {
    const root = sandbox.repository('r', { a: 'a' })
    app.dispose()
    // Closed while the environment is on its way, after the project has been checked.
    app = createGitApp(sandbox, {
      watchTree: counted,
      environment: async () => {
        for (const { id } of app.projects.list()) app.projects.close(id)
        return sandbox.env
      },
    })
    const project = await app.open(root)

    await expect(app.status(project)).rejects.toThrow('not open')
    expect(watching).toBe(0)
  })

  it('lets go of the watches when the repository is removed', async () => {
    const root = sandbox.repository('r', { a: 'a' })
    const project = await app.open(root)
    await app.status(project)

    await expectReport(project.id, 'rm -rf .git', () =>
      rmSync(join(root, '.git'), { recursive: true }),
    )
    expect((await app.status(project)).kind).toBe('no-repository')
    expect(watching).toBe(1)
  }, 30_000)
})

describe('a watcher that fails (IDE-151)', () => {
  let sandbox: Sandbox
  let app: GitApp
  /** How many watchers were made, and how many of them are open. */
  let made = 0
  const failing: WatchTree = (_root, _onEvent, onError) => {
    made++
    queueMicrotask(() => onError(new Error('EMFILE: too many open files')))
    return { close: () => {} }
  }
  beforeEach(() => {
    made = 0
    sandbox = createSandbox()
    app = createGitApp(sandbox, { watchTree: failing })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    app.dispose()
    sandbox.dispose()
  })

  const reports = (id: string): number =>
    app.send.mock.calls.filter(
      ([channel, payload]) =>
        channel === gitChannels.changed && (payload as { projectId: string }).projectId === id,
    ).length

  it('has the status read again after a growing wait, and gives up after a few tries', async () => {
    const project = await app.open(sandbox.repository('r', { 'a.txt': 'a' }))
    // Only the timers: git itself runs for real.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await app.status(project)
    await vi.advanceTimersByTimeAsync(0)
    app.send.mockClear()

    // The UI reads again whenever it is told, and that starts a new watcher, which fails again.
    const waits: number[] = []
    for (let attempt = 0; attempt < 8; attempt++) {
      const before = reports(project.id)
      let waited = 0
      while (reports(project.id) === before && waited < 120_000) {
        await vi.advanceTimersByTimeAsync(500)
        waited += 500
      }
      if (reports(project.id) === before) break
      waits.push(waited)
      await app.status(project)
      await vi.advanceTimersByTimeAsync(0)
    }

    // 1 s, 2 s, 4 s, 8 s, 16 s: then it stays as it is, and does not try for ever.
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16_000])
    expect(made).toBe(6)
  })
})
