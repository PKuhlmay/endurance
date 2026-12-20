import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { branchNameProblem } from '../../src/main/git/branches'
import {
  gitBranchesChannels,
  type BranchChangeResult,
  type BranchListing,
} from '../../src/shared/git-branches'
import { resolve as writeOut } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'

let sandbox: Sandbox
let app: GitApp
let root: string
let project: Project

const base = { 'a.txt': 'a: main\n', 'b.txt': 'b: main\n' }

beforeEach(async () => {
  sandbox = createSandbox()
  app = createGitApp(sandbox)
  root = sandbox.repository('r', base)
  project = await app.open(root)
})
afterEach(() => {
  app.dispose()
  sandbox.dispose()
})

const at = (path: string): string => join(root, path)
const write = (path: string, content: string): string => sandbox.write(at(path), content)
const read = (path: string): string => readFileSync(at(path), 'utf8')
const git = (...args: string[]): string => sandbox.git(root, ...args)
const head = (): string => git('rev-parse', '--abbrev-ref', 'HEAD')
const branches = (): string[] =>
  git('for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean)
const ok = { ok: true }

const list = (of: Project = project) =>
  app.invoke(gitBranchesChannels.list, of.id) as Promise<BranchListing>
const switchTo = (name: string, of: Project = project) =>
  app.invoke(gitBranchesChannels.switch, of.id, name) as Promise<BranchChangeResult>
const switchToRemote = (remote: string, name: string) =>
  app.invoke(gitBranchesChannels.switchRemote, project.id, remote, name) as Promise<BranchChangeResult>
const create = (name: string, of: Project = project) =>
  app.invoke(gitBranchesChannels.create, of.id, name) as Promise<BranchChangeResult>
const uncommitted = (of: Project = project) =>
  app.invoke(gitBranchesChannels.uncommitted, of.id) as Promise<number | null>

/** A branch with its own version of a.txt, and back on main. */
function branchWithOwnA(name: string): void {
  git('switch', '--quiet', '--create', name)
  write('a.txt', `a: ${name}\n`)
  git('commit', '--quiet', '--all', '--message', name)
  git('switch', '--quiet', 'main')
}

/** A bare repository as `origin`, with `names` pushed to it and then removed locally. */
function remoteWith(names: string[], remote = 'origin'): string {
  const bare = sandbox.folder(`${remote.replace(/\//g, '_')}.git`)
  sandbox.git(bare, 'init', '--quiet', '--bare', '--initial-branch=main')
  git('remote', 'add', remote, bare)
  git('push', '--quiet', remote, 'main')
  for (const name of names) {
    branchWithOwnA(name)
    git('push', '--quiet', remote, name)
    git('branch', '--quiet', '--delete', '--force', name)
  }
  git('fetch', '--quiet', remote)
  return bare
}

function hook(name: string, script: string): void {
  const path = join(root, '.git/hooks', name)
  sandbox.write(path, `#!/bin/sh\n${script}\n`)
  chmodSync(path, 0o755)
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('the list of branches', () => {
  it('has the local branches by name, and says which one is checked out', async () => {
    branchWithOwnA('zeta')
    branchWithOwnA('feature/alpha')

    const listing = await list()

    expect(listing).toEqual({
      ok: true,
      current: 'main',
      local: [
        { name: 'feature/alpha', current: false, elsewhere: null },
        { name: 'main', current: true, elsewhere: null },
        { name: 'zeta', current: false, elsewhere: null },
      ],
      remote: [],
    })
  })

  it('adds the branches of remotes that have no local branch yet, and nothing else of them', async () => {
    remoteWith(['from-origin', 'also-local'])
    git('branch', 'also-local', 'origin/also-local')
    remoteWith(['by-fork', 'with/slash'], 'my/fork')

    const listing = await list()

    expect(listing.ok && listing.remote).toEqual([
      { remote: 'my/fork', name: 'by-fork' },
      // `HEAD` of a remote and `main`, which exists locally, are not offered.
      { remote: 'my/fork', name: 'with/slash' },
      { remote: 'origin', name: 'from-origin' },
    ])
    expect(listing.ok && listing.local.map((branch) => branch.name)).toEqual(['also-local', 'main'])
  })

  it('marks what another working tree has checked out, copies of Claude sessions included', async () => {
    const copy = join(sandbox.base, 'copy')
    git('worktree', 'add', '--quiet', copy, '-b', 'claude/fix-login')
    git('branch', 'free')

    const listing = await list()

    expect(listing.ok && listing.local).toEqual([
      { name: 'claude/fix-login', current: false, elsewhere: copy },
      { name: 'free', current: false, elsewhere: null },
      { name: 'main', current: true, elsewhere: null },
    ])
  })

  it('has no current branch while HEAD is detached', async () => {
    git('switch', '--quiet', '--detach')

    const listing = await list()

    expect(listing.ok && listing.current).toBeNull()
    expect(listing.ok && listing.local).toEqual([{ name: 'main', current: false, elsewhere: null }])
  })

  it('says so when the folder is no repository', async () => {
    const plain = await app.open(sandbox.folder('plain'))

    const listing = await list(plain)

    expect(listing.ok).toBe(false)
    expect(listing.ok ? null : writeOut('de', listing.detail)).toContain('Repository')
  })
})

describe('switching to a local branch', () => {
  it('moves HEAD and the files', async () => {
    branchWithOwnA('feature')

    await expect(switchTo('feature')).resolves.toEqual(ok)

    expect(head()).toBe('feature')
    expect(read('a.txt')).toBe('a: feature\n')
  })

  it('takes changes along that nothing in the way conflicts with', async () => {
    branchWithOwnA('feature')
    write('b.txt', 'b: edited\n')
    write('new.txt', 'new\n')

    await expect(switchTo('feature')).resolves.toEqual(ok)

    expect(head()).toBe('feature')
    expect(read('b.txt')).toBe('b: edited\n')
    expect(read('new.txt')).toBe('new\n')
  })

  it('leaves everything as it is when git refuses, and says what git said', async () => {
    branchWithOwnA('feature')
    write('a.txt', 'a: my edit\n')
    write('b.txt', 'b: other edit\n')

    const result = await switchTo('feature')

    expect(result).toMatchObject({ ok: false, reason: 'git', switched: false })
    expect(result.ok === false && result.reason === 'git' && result.detail).toContain(
      'would be overwritten by checkout',
    )
    expect(head()).toBe('main')
    expect(read('a.txt')).toBe('a: my edit\n')
    expect(read('b.txt')).toBe('b: other edit\n')
    // Never stashes, never forces.
    expect(git('stash', 'list')).toBe('')
    expect(git('status', '--porcelain')).toBe(' M a.txt\n M b.txt')
  })

  it('does not replace an ignored file that the other branch has under version control', async () => {
    git('switch', '--quiet', '--create', 'feature')
    write('secret.env', 'tracked on feature\n')
    git('add', 'secret.env')
    git('commit', '--quiet', '--message', 'add')
    git('switch', '--quiet', 'main')
    write('.git/info/exclude', 'secret.env\n')
    write('secret.env', 'my own secret\n')

    const result = await switchTo('feature')

    expect(result).toMatchObject({ ok: false, reason: 'git' })
    expect(head()).toBe('main')
    expect(read('secret.env')).toBe('my own secret\n')
  })

  it('does not let a branch name that starts with "-" become an option', async () => {
    git('update-ref', 'refs/heads/-evil', 'HEAD')
    git('update-ref', 'refs/heads/--orphan', 'HEAD')

    const listing = await list()
    expect(listing.ok && listing.local.map((branch) => branch.name)).toContain('-evil')
    await expect(switchTo('-evil')).resolves.toEqual(ok)
    expect(head()).toBe('-evil')
    await expect(switchTo('--orphan')).resolves.toEqual(ok)
    expect(head()).toBe('--orphan')
  })

  it('refuses a branch that another working tree has checked out, and says where', async () => {
    const copy = join(sandbox.base, 'copy')
    git('worktree', 'add', '--quiet', copy, '-b', 'claude/fix-login')

    await expect(switchTo('claude/fix-login')).resolves.toEqual({
      ok: false,
      reason: 'elsewhere',
      folder: copy,
    })
    expect(head()).toBe('main')
  })

  it('refuses what is not a local branch: a tag, a commit, a name that is gone', async () => {
    git('tag', 'v1')
    const commit = git('rev-parse', 'HEAD')

    for (const name of ['v1', commit, 'HEAD', 'nothing', 'origin/main', '']) {
      await expect(switchTo(name), name).resolves.toEqual({ ok: false, reason: 'gone' })
    }
    expect(head()).toBe('main')
    expect(git('status', '--porcelain')).toBe('')
  })

  it('runs the hooks of the repository, as in a terminal', async () => {
    branchWithOwnA('feature')
    hook('post-checkout', 'echo "$3" > hook-ran')

    await expect(switchTo('feature')).resolves.toEqual(ok)

    expect(existsSync(at('hook-ran'))).toBe(true)
    // The third argument of the hook is 1 for the switch of a branch.
    expect(read('hook-ran').trim()).toBe('1')
  })

  it('says that HEAD has moved when a hook fails after the switch', async () => {
    branchWithOwnA('feature')
    hook('post-checkout', 'echo "hook says no" >&2\nexit 3')

    const result = await switchTo('feature')

    expect(result).toMatchObject({ ok: false, reason: 'git', switched: true })
    expect(result.ok === false && result.reason === 'git' && result.detail).toContain(
      'hook says no',
    )
    expect(head()).toBe('feature')
  })

  it('waits for what runs on the repository, as everything that changes it does', async () => {
    branchWithOwnA('feature')
    let release = (): void => {}
    let started = (): void => {}
    const running = new Promise<void>((resolve) => (started = resolve))
    const gate = new Promise<void>((resolve) => (release = resolve))
    const other = app.git.operations.run(project.id, async () => {
      started()
      await gate
    })
    await running

    const pending = switchTo('feature')
    await pause(300)
    expect(head()).toBe('main')
    release()
    await other

    await expect(pending).resolves.toEqual(ok)
    expect(head()).toBe('feature')
  })

  it('tells the UI that the repository has changed', async () => {
    branchWithOwnA('feature')
    app.send.mockClear()

    await switchTo('feature')

    expect(app.send).toHaveBeenCalledWith('git:changed', { projectId: project.id, refs: false })
  })
})

describe('switching to a branch of a remote', () => {
  it('creates the local branch that tracks it, and switches to it', async () => {
    remoteWith(['feature'])
    expect(branches()).toEqual(['main'])

    await expect(switchToRemote('origin', 'feature')).resolves.toEqual(ok)

    expect(head()).toBe('feature')
    expect(read('a.txt')).toBe('a: feature\n')
    expect(git('rev-parse', '--abbrev-ref', 'feature@{upstream}')).toBe('origin/feature')
  })

  it('works with a remote whose name has a slash, and a branch with one', async () => {
    remoteWith(['with/slash'], 'my/fork')

    await expect(switchToRemote('my/fork', 'with/slash')).resolves.toEqual(ok)

    expect(head()).toBe('with/slash')
    expect(git('rev-parse', '--abbrev-ref', 'with/slash@{upstream}')).toBe('my/fork/with/slash')
  })

  it('refuses, and creates nothing, if git refuses to switch', async () => {
    remoteWith(['feature'])
    write('a.txt', 'a: my edit\n')

    const result = await switchToRemote('origin', 'feature')

    expect(result).toMatchObject({ ok: false, reason: 'git', switched: false })
    expect(head()).toBe('main')
    expect(branches()).toEqual(['main'])
    expect(read('a.txt')).toBe('a: my edit\n')
  })

  it('refuses a branch that is not listed: there is a local one already, or none at all', async () => {
    remoteWith(['feature'])
    git('branch', 'feature', 'origin/feature')

    await expect(switchToRemote('origin', 'feature')).resolves.toEqual({
      ok: false,
      reason: 'gone',
    })
    await expect(switchToRemote('origin', 'nothing')).resolves.toEqual({
      ok: false,
      reason: 'gone',
    })
    await expect(switchToRemote('elsewhere', 'feature')).resolves.toEqual({
      ok: false,
      reason: 'gone',
    })
    expect(head()).toBe('main')
  })
})

describe('creating a branch', () => {
  it('starts at the current HEAD, with every change still there', async () => {
    write('a.txt', 'a: edited\n')
    write('new.txt', 'new\n')
    const commit = git('rev-parse', 'HEAD')

    await expect(create('feature/IDE-36')).resolves.toEqual(ok)

    expect(head()).toBe('feature/IDE-36')
    expect(git('rev-parse', 'HEAD')).toBe(commit)
    expect(git('rev-parse', 'main')).toBe(commit)
    expect(git('status', '--porcelain')).toBe(' M a.txt\n?? new.txt')
  })

  it('starts at a detached HEAD, too', async () => {
    branchWithOwnA('feature')
    git('switch', '--quiet', '--detach', 'feature')
    const commit = git('rev-parse', 'HEAD')

    await expect(create('rescued')).resolves.toEqual(ok)

    expect(head()).toBe('rescued')
    expect(git('rev-parse', 'rescued')).toBe(commit)
  })

  it('accepts what a branch name may be', async () => {
    for (const name of ['a/b/c', 'Ünïcode', 'v1.0', 'x-y_z', 'a@b']) {
      await expect(create(name), name).resolves.toEqual(ok)
      expect(head()).toBe(name)
    }
  })

  it.each([
    '',
    ' ',
    'a b',
    '-x',
    '--orphan',
    '-',
    'HEAD',
    '@',
    '@{-1}',
    'a..b',
    'a~1',
    'a^',
    'a:b',
    'a?',
    'a*',
    'a[',
    'a\\b',
    '/a',
    'a/',
    'a//b',
    '.a',
    'a/.b',
    'a.lock',
    'a.',
    'a\nb',
    'a\tb',
    'a\0b',
    'a\u007fb',
    'refs/heads/x',
  ])('refuses the name %j and changes nothing', async (name) => {
    const before = [head(), branches(), git('status', '--porcelain')]

    const result = await create(name)

    expect(result).toMatchObject({ ok: false, reason: 'invalid' })
    expect([head(), branches(), git('status', '--porcelain')]).toEqual(before)
  })

  it('leaves everything as it is when the branch exists already, with git’s message', async () => {
    branchWithOwnA('taken')

    const result = await create('taken')

    expect(result).toMatchObject({ ok: false, reason: 'git', switched: false })
    expect(result.ok === false && result.reason === 'git' && result.detail).toContain('already')
    expect(head()).toBe('main')
    expect(read('a.txt')).toBe('a: main\n')
  })

  it('says that HEAD has moved when a hook fails after it', async () => {
    hook('post-checkout', 'echo "hook says no" >&2\nexit 3')

    const result = await create('feature')

    expect(result).toMatchObject({ ok: false, reason: 'git', switched: true })
    expect(head()).toBe('feature')
  })
})

describe('what a name has to be', () => {
  it('is checked by git itself, and never begins with "-"', async () => {
    const found = await app.git.status.lookup(project.id)
    if (found.kind !== 'repository') throw new Error('No repository')
    const problem = async (name: string): Promise<string | null> => {
      const reason = await branchNameProblem(found.repository, name)
      return reason === null ? null : writeOut('de', reason)
    }

    await expect(problem('feature/x')).resolves.toBeNull()
    await expect(problem('-x')).resolves.toEqual(expect.stringContaining('„-“'))
    await expect(problem('a..b')).resolves.toEqual(expect.any(String))
    await expect(problem('@{-1}')).resolves.toEqual(expect.any(String))
  })
})

describe('counting what is not committed', () => {
  it('counts changed, staged and new files of the whole working tree', async () => {
    write('sub/c.txt', 'c\n')
    git('add', 'sub/c.txt')
    git('commit', '--quiet', '--message', 'sub')
    const sub = await app.open(join(root, 'sub'))
    await expect(uncommitted(sub)).resolves.toBe(0)

    write('a.txt', 'a: edited\n')
    write('b.txt', 'b: staged\n')
    git('add', 'b.txt')
    write('sub/c.txt', 'c: edited\n')
    write('new.txt', 'new\n')
    write('.endurance-save-0123456789abcdef', 'half a save\n')
    write('nested/x.txt', 'x\n')
    sandbox.git(at('nested'), 'init', '--quiet')

    // Also what lies outside of the project's folder: a switch changes the whole tree.
    await expect(uncommitted(sub)).resolves.toBe(4)
    await expect(uncommitted()).resolves.toBe(4)
  })

  it('is not known, not zero, when git cannot say (IDE-151)', async () => {
    write('a.txt', 'a: edited\n')
    // An index that git cannot read: `git status` stops with "index file corrupt".
    writeFileSync(join(root, '.git', 'index'), 'not an index')

    await expect(uncommitted()).resolves.toBeNull()
  })

  it('is zero for a folder without a repository', async () => {
    const plain = await app.open(sandbox.folder('plain'))

    await expect(uncommitted(plain)).resolves.toBe(0)
  })
})

describe('what the page can ask for', () => {
  it('has five channels that take only strings', async () => {
    const channels = Object.values(gitBranchesChannels)
    expect(channels).toHaveLength(5)
    for (const channel of channels) {
      expect(app.handlers.has(channel), channel).toBe(true)
      await expect(app.invoke(channel, 1)).rejects.toThrow('Invalid arguments')
      await expect(app.invoke(channel), channel).rejects.toThrow('Invalid arguments')
    }
    await expect(app.invoke(gitBranchesChannels.switch, project.id, 'main', 'extra')).rejects.toThrow(
      'Invalid arguments',
    )
  })
})
