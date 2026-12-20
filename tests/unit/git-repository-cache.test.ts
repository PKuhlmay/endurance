import { renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  findRepository,
  type LookupRequest,
  type Repository,
  type RepositoryLookup,
} from '../../src/main/git/repository'
import { createRepositoryCache, type RepositoryCache } from '../../src/main/git/repository-cache'
import { createSandbox, type Sandbox } from './git-fixtures'

describe('the repository that is kept for a project (IDE-180)', () => {
  let sandbox: Sandbox
  let abort: AbortController
  let cache: RepositoryCache
  let finds: number

  const counting = (request: LookupRequest): Promise<RepositoryLookup> => {
    finds++
    return findRepository(request)
  }

  beforeEach(() => {
    sandbox = createSandbox()
    abort = new AbortController()
    finds = 0
    // A clock that is always later than the files: the wait for a file that was written a
    // moment ago is `repository-cache.ts`'s own and not what most of these tests are about.
    cache = createRepositoryCache(counting, () => Date.now() + 60_000)
  })
  afterEach(() => {
    abort.abort()
    sandbox.dispose()
  })

  const request = (folder: string, projectId = 'p'): LookupRequest => ({
    projectId,
    uiRoot: folder,
    projectRoot: folder,
    env: sandbox.env,
    signal: abort.signal,
  })
  const repositoryOf = (found: RepositoryLookup): Repository => {
    if (found.kind !== 'repository') throw new Error(JSON.stringify(found))
    return found.repository
  }

  it('looks the repository up once, and hands out the same one until something changes', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })

    const first = repositoryOf(await cache.lookup(request(root)))
    const second = repositoryOf(await cache.lookup(request(root)))

    expect(second).toBe(first)
    expect(finds).toBe(1)
  })

  it('looks up once if many ask at the same time', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })
    const found = await Promise.all(Array.from({ length: 10 }, () => cache.lookup(request(root))))
    expect(new Set(found.map((each) => repositoryOf(each))).size).toBe(1)
    expect(finds).toBe(1)
  })

  it('does not keep a folder without a repository: a git init is seen at once', async () => {
    const folder = sandbox.folder('later')
    expect((await cache.lookup(request(folder))).kind).toBe('no-repository')
    sandbox.git(folder, 'init', '--quiet', '--initial-branch=main')
    expect((await cache.lookup(request(folder))).kind).toBe('repository')
  })

  it('looks again when the .git is removed, and when another one takes its place', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })
    const before = repositoryOf(await cache.lookup(request(root)))

    rmSync(join(root, '.git'), { recursive: true })
    expect((await cache.lookup(request(root))).kind).toBe('no-repository')

    sandbox.git(root, 'init', '--quiet', '--initial-branch=main')
    const after = repositoryOf(await cache.lookup(request(root)))
    // The same paths, but another repository: what the old one knew is gone with it.
    expect(after).not.toBe(before)
    expect(after.memo).not.toBe(before.memo)
    expect(after.objects).not.toBe(before.objects)
  })

  it('looks again when a repository is made in a folder between the project and the top', async () => {
    const root = sandbox.repository('r', { 'sub/a.txt': 'a\n' })
    const sub = join(root, 'sub')
    expect(repositoryOf(await cache.lookup(request(sub))).top).toBe(root)

    sandbox.git(sub, 'init', '--quiet', '--initial-branch=main')

    expect(repositoryOf(await cache.lookup(request(sub))).top).toBe(sub)
  })

  it('looks again when the config changes, for the filters that it names', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })
    const before = repositoryOf(await cache.lookup(request(root)))
    expect(before.readEnv.GIT_CONFIG_COUNT).toBe('0')

    sandbox.git(root, 'config', 'filter.spy.clean', 'touch /x; cat')

    const after = repositoryOf(await cache.lookup(request(root)))
    expect(after).not.toBe(before)
    expect(after.readEnv.GIT_CONFIG_COUNT).toBe('4')
  })

  // A pull can bring such a file: a filter in it would run while the app only looks.
  it('looks again when a file changes that the config includes, also by way of another one', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n', 'shared/one.cfg': '' })
    sandbox.git(root, 'config', 'include.path', '../shared/one.cfg')
    writeFileSync(join(root, 'shared', 'one.cfg'), '[include]\n\tpath = two.cfg\n')
    const before = repositoryOf(await cache.lookup(request(root)))
    expect(before.readEnv.GIT_CONFIG_COUNT).toBe('0')
    expect(repositoryOf(await cache.lookup(request(root)))).toBe(before)

    // It was named, but was not there until now.
    writeFileSync(join(root, 'shared', 'two.cfg'), '[filter "spy"]\n\tclean = touch /x; cat\n')

    expect(repositoryOf(await cache.lookup(request(root))).readEnv.GIT_CONFIG_COUNT).toBe('4')
  })

  it('looks again when a switch of the branch brings in another file', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })
    writeFileSync(join(sandbox.base, 'spy.cfg'), '[filter "spy"]\n\tclean = touch /x; cat\n')
    sandbox.git(root, 'config', 'includeIf.onbranch:other.path', join(sandbox.base, 'spy.cfg'))
    expect(repositoryOf(await cache.lookup(request(root))).readEnv.GIT_CONFIG_COUNT).toBe('0')

    sandbox.git(root, 'checkout', '--quiet', '-b', 'other')

    expect(repositoryOf(await cache.lookup(request(root))).readEnv.GIT_CONFIG_COUNT).toBe('4')
  })

  it('does not keep a repository whose includes it cannot follow', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })
    sandbox.git(root, 'config', 'include.path', '%(prefix)/share/git.cfg')

    await cache.lookup(request(root))
    await cache.lookup(request(root))

    expect(finds).toBe(2)
  })

  it('looks again when a worktree has moved with its repository', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })
    const copy = join(sandbox.base, 'copy')
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', copy)
    const before = repositoryOf(await cache.lookup(request(copy)))
    expect(before.commonDir).toBe(join(root, '.git'))

    const moved = join(sandbox.base, 'moved')
    renameSync(root, moved)
    sandbox.git(moved, 'worktree', 'repair', copy)

    const after = repositoryOf(await cache.lookup(request(copy)))
    expect(after.commonDir).toBe(join(moved, '.git'))
    expect(after.gitDir).toBe(join(moved, '.git', 'worktrees', 'copy'))
  })

  it('looks again when the worktree is made anew in the same place for another repository', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })
    const other = sandbox.repository('other', { 'b.txt': 'b\n' })
    const copy = join(sandbox.base, 'copy')
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', copy)
    expect(repositoryOf(await cache.lookup(request(copy))).commonDir).toBe(join(root, '.git'))

    rmSync(copy, { recursive: true })
    sandbox.git(other, 'worktree', 'add', '--quiet', '--detach', copy)

    expect(repositoryOf(await cache.lookup(request(copy))).commonDir).toBe(join(other, '.git'))
  })

  it('forgets a project when it closes, and keeps each project to itself', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })
    const first = repositoryOf(await cache.lookup(request(root, 'one')))
    const other = repositoryOf(await cache.lookup(request(root, 'two')))
    expect(other).not.toBe(first)
    expect(finds).toBe(2)

    cache.forget('one')

    expect(repositoryOf(await cache.lookup(request(root, 'two')))).toBe(other)
    expect(repositoryOf(await cache.lookup(request(root, 'one')))).not.toBe(first)
    expect(finds).toBe(3)
  })

  it('does not keep a repository whose files were written a moment ago', async () => {
    const racy = createRepositoryCache(counting)
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })

    await racy.lookup(request(root))
    await racy.lookup(request(root))

    expect(finds).toBe(2)
  })
})
