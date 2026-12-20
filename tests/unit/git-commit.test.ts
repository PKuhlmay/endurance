import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommitRequest, CommitResult } from '../../src/shared/git-commit'
import { gitCommitChannels } from '../../src/shared/git-commit'
import type { GitStatus } from '../../src/shared/git'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onWindows } from './mac-only'

vi.mock('electron', () => ({ dialog: {} }))

/** Makes the folder for a commit's temporary index fail, or its removal (IDE-151). */
const failing = vi.hoisted(() => ({ mkdtemp: false, rm: false }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...original,
    mkdtemp: (prefix: string) =>
      failing.mkdtemp
        ? Promise.reject(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }))
        : original.mkdtemp(prefix),
    rm: (path: string, options?: Parameters<typeof original.rm>[1]) =>
      failing.rm && path.includes('endurance-commit-')
        ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' }))
        : original.rm(path, options),
  }
})

let sandbox: Sandbox
let app: GitApp
let root: string
let project: Project

const base = {
  'a.txt': 'a: committed\n',
  'b.txt': 'b: committed\n',
  'sub/c.txt': 'c: committed\n',
  'sub/d.txt': 'd: committed\n',
}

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

const at = (path: string, folder = root): string => join(folder, path)
const write = (path: string, content: string, folder = root): string =>
  sandbox.write(at(path, folder), content)
const git = (...args: string[]): string => sandbox.git(root, ...args)
const rel = (path: string, of: Project = project): string =>
  path.slice(of.root.length + 1).replaceAll('\\', '/')

async function repositoryStatus(of: Project = project) {
  const status: GitStatus = await app.status(of)
  if (status.kind !== 'repository') throw new Error(`No repository: ${status.kind}`)
  return status
}

/** The request of a user who has checked exactly these files, as the form would send it. */
async function requestFor(
  checked: string[],
  message = '[TASK] Message',
  of: Project = project,
): Promise<CommitRequest> {
  const status = await repositoryStatus(of)
  const changes = status.changes.filter((change) => checked.includes(rel(change.path, of)))
  expect(changes.map((change) => rel(change.path, of)).sort(), 'test setup').toEqual(
    [...checked].sort(),
  )
  return {
    projectId: of.id,
    message,
    head: status.head,
    changes: changes.map(({ path, kind, originalPath }) => ({ path, kind, originalPath })),
  }
}

const send = (request: CommitRequest): Promise<CommitResult> =>
  app.invoke(gitCommitChannels.commit, request) as Promise<CommitResult>

async function commit(
  checked: string[],
  message?: string,
  of: Project = project,
): Promise<CommitResult> {
  return send(await requestFor(checked, message, of))
}

const headOf = (folder: string): string | null => {
  try {
    return sandbox.git(folder, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}')
  } catch {
    return null
  }
}

/** Everything of a repository that a failed commit may not change. */
function repositoryState(folder = root) {
  const index = join(folder, '.git', 'index')
  return {
    index: existsSync(index) ? readFileSync(index).toString('hex') : null,
    stage: sandbox.git(folder, 'ls-files', '--stage'),
    status: sandbox.git(folder, 'status', '--porcelain=v1', '--untracked-files=all'),
    head: headOf(folder),
  }
}

/** Nothing of Endurance is left in the git folder, and nothing is locked. */
function expectNoLeftovers(folder = root): void {
  const names = readdirSync(join(folder, '.git'))
  expect(names.filter((name) => name.startsWith('endurance') || name.endsWith('.lock'))).toEqual([])
}

const hook = (script: string, name = 'pre-commit'): void => {
  const path = at(`.git/hooks/${name}`)
  write(`.git/hooks/${name}`, `#!/bin/sh\n${script}\n`)
  chmodSync(path, 0o755)
}

/** The message exactly as stored, with its last line break. */
const storedMessage = (folder = root): string => {
  const raw = execFileSync('git', ['-C', folder, 'cat-file', 'commit', 'HEAD'], {
    env: sandbox.env,
    encoding: 'utf8',
  })
  return raw.slice(raw.indexOf('\n\n') + 2)
}

const lastCommit = () => ({
  files: git('-c', 'core.quotepath=false', 'diff-tree', '-r', '--no-commit-id', '--name-status', '--root', 'HEAD')
    .split('\n')
    .filter(Boolean),
  message: storedMessage(),
})
/** A file as the last commit has it, without its last line break; null if it has none. */
const committed = (path: string): string | null => {
  try {
    return git('show', `HEAD:${path}`)
  } catch {
    return null
  }
}
/** A file that a hook wrote, null if it never ran. */
const readSeen = (folder: string, name: string): string | null =>
  existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : null
const porcelain = (): string[] =>
  git('status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean)

describe('commit: only the checked files', () => {
  it('commits checked files and leaves staged and unstaged changes of others as they were', async () => {
    write('a.txt', 'a: edited\n')
    write('b.txt', 'b: staged\n')
    git('add', 'b.txt')
    write('sub/c.txt', 'c: staged\n')
    git('add', 'sub/c.txt')
    write('sub/c.txt', 'c: staged, then edited\n')
    write('sub/d.txt', 'd: edited\n')
    const stagedBlob = git('rev-parse', ':b.txt')
    const stagedBlobC = git('rev-parse', ':sub/c.txt')

    const result = await commit(['a.txt', 'sub/d.txt'], '[FEATURE] IDE-1 - Two files')

    expect(result.ok).toBe(true)
    expect(lastCommit().files).toEqual(['M\ta.txt', 'M\tsub/d.txt'])
    expect(lastCommit().message).toBe('[FEATURE] IDE-1 - Two files\n')
    // Still staged, with the content that was staged, and the later edit still unstaged.
    expect(git('rev-parse', ':b.txt')).toBe(stagedBlob)
    expect(git('rev-parse', ':sub/c.txt')).toBe(stagedBlobC)
    expect(porcelain()).toEqual(['M  b.txt', 'MM sub/c.txt'])
    expect(readFileSync(at('sub/c.txt'), 'utf8')).toBe('c: staged, then edited\n')
    expectNoLeftovers()
  })

  it('brings the index up to date, so that nothing of the commit looks changed afterwards', async () => {
    write('a.txt', 'a: edited\n')
    write('new.txt', 'new\n')
    write('b.txt', 'b: edited\n')
    await commit(['a.txt', 'new.txt'])
    expect(porcelain()).toEqual([' M b.txt'])
    expect(git('diff-files', '--name-only')).toBe('b.txt')
    // git has the stat data of the files again: nothing is read twice.
    expect(git('ls-files', '--debug', '--', 'a.txt', 'new.txt')).not.toMatch(/ctime: 0:0/)
  })

  it('takes a new, untracked file, and leaves other untracked files alone', async () => {
    write('new.txt', 'new\n')
    write('other.txt', 'other\n')
    write('sub/deep/more.txt', 'more\n')

    const result = await commit(['new.txt'])

    expect(result.ok).toBe(true)
    expect(lastCommit().files).toEqual(['A\tnew.txt'])
    expect(porcelain()).toEqual(['?? other.txt', '?? sub/deep/more.txt'])
  })

  it('takes a file that was added to the index, and one that was added with -N', async () => {
    write('staged.txt', 'staged\n')
    git('add', 'staged.txt')
    write('intent.txt', 'intent\n')
    git('add', '-N', 'intent.txt')
    write('left.txt', 'left\n')
    git('add', 'left.txt')

    await commit(['staged.txt', 'intent.txt'])

    expect(lastCommit().files).toEqual(['A\tintent.txt', 'A\tstaged.txt'])
    expect(porcelain()).toEqual(['A  left.txt'])
  })

  // IDE-190: after `git add -p`, the commit must not take the lines that were left out.
  describe('a file that is staged in part', () => {
    const partlyStaged = (): void => {
      write('a.txt', 'a: committed\nwanted\n')
      git('add', 'a.txt')
      write('a.txt', 'a: committed\nwanted\nnot wanted\n')
    }

    it('is marked in the status, and only then', async () => {
      partlyStaged()
      write('b.txt', 'b: staged\n')
      git('add', 'b.txt')
      write('sub/c.txt', 'c: edited\n')
      write('sub/d.txt', 'd: staged\n')
      git('add', 'sub/d.txt')
      unlinkSync(at('sub/d.txt'))

      const { changes } = await repositoryStatus()

      expect(changes.map((change) => [rel(change.path), change.partlyStaged === true])).toEqual([
        ['a.txt', true],
        ['b.txt', false],
        ['sub/c.txt', false],
        // Staged, and gone from disk: a deletion, as the list says.
        ['sub/d.txt', false],
      ])
    })

    it('commits what is staged, and leaves the rest in the file', async () => {
      partlyStaged()
      write('b.txt', 'b: edited\n')

      const result = await commit(['a.txt', 'b.txt'])

      expect(result).toMatchObject({ ok: true, partlyStaged: ['a.txt'] })
      expect(committed('a.txt')).toBe('a: committed\nwanted')
      expect(committed('b.txt')).toBe('b: edited')
      // The index is the commit, the line that was left out is still a change on disk.
      expect(porcelain()).toEqual([' M a.txt'])
      expect(readFileSync(at('a.txt'), 'utf8')).toBe('a: committed\nwanted\nnot wanted\n')
      expect(git('diff', '--', 'a.txt')).toContain('+not wanted')
      expectNoLeftovers()
    })

    it('leaves the index as it was, down to its bytes, when the commit fails', async () => {
      partlyStaged()
      hook('echo "no"; exit 1')
      const before = repositoryState()

      const result = await commit(['a.txt'])

      expect(result.ok).toBe(false)
      expect(repositoryState()).toEqual(before)
      expectNoLeftovers()
    })

    it('commits a rename with its staged content, and leaves a later edit', async () => {
      git('mv', 'a.txt', 'renamed.txt')
      write('renamed.txt', 'a: committed\nmore\n')

      await commit(['renamed.txt'])

      expect(lastCommit().files).toEqual(['D\ta.txt', 'A\trenamed.txt'])
      expect(committed('renamed.txt')).toBe('a: committed')
      expect(porcelain()).toEqual([' M renamed.txt'])
    })

    it('does not change what a file that is staged completely, or not at all, is committed as', async () => {
      write('a.txt', 'a: edited\n')
      write('b.txt', 'b: staged\n')
      git('add', 'b.txt')

      await commit(['a.txt', 'b.txt'])

      expect(committed('a.txt')).toBe('a: edited')
      expect(committed('b.txt')).toBe('b: staged')
      expect(porcelain()).toEqual([])
    })
  })

  it('commits deletions, from disk and from the index', async () => {
    unlinkSync(at('a.txt'))
    git('rm', '--quiet', 'b.txt')
    write('sub/c.txt', 'c: edited\n')

    await commit(['a.txt', 'b.txt'])

    expect(lastCommit().files).toEqual(['D\ta.txt', 'D\tb.txt'])
    expect(porcelain()).toEqual([' M sub/c.txt'])
  })

  it.skipIf(onWindows)('commits a file mode and a link (not on Windows: no permission bits, no links without privilege)', async () => {
    chmodSync(at('a.txt'), 0o755)
    symlinkSync('a.txt', at('link'))
    await commit(['a.txt', 'link'])
    expect(git('ls-tree', 'HEAD', 'a.txt', 'link')).toMatch(/^100755 blob .*\ta\.txt\n120000 blob .*\tlink$/)
    expect(porcelain()).toEqual([])
  })

  it.skipIf(onWindows)('takes names that are not patterns, with spaces, dashes and umlauts (not on Windows: names with * and : cannot be created)', async () => {
    const names = ['a b.txt', '-dash.txt', 'weird[1]*.txt', 'ümlaut.txt', "quo'te.txt", ':(top)x.txt']
    for (const name of names) write(name, `${name}\n`)
    write('weird1.txt', 'must stay out\n')

    await commit(names)

    expect(lastCommit().files.map((line) => line.slice(2)).sort()).toEqual([...names].sort())
    expect(porcelain()).toEqual(['?? weird1.txt'])
  })

  it('runs the clean filters of git, as git add does', async () => {
    git('config', 'core.autocrlf', 'input')
    write('crlf.txt', 'one\r\ntwo\r\n')
    await commit(['crlf.txt'])
    expect(committed('crlf.txt')).toBe('one\ntwo')
  })

  it('commits what is staged as a new file but gone from disk as nothing at all', async () => {
    write('gone.txt', 'x\n')
    git('add', 'gone.txt')
    unlinkSync(at('gone.txt'))
    write('a.txt', 'a: edited\n')

    const alone = await commit(['gone.txt'])
    expect(alone).toEqual({ ok: false, reason: 'nothing-to-commit' })

    const together = await commit(['gone.txt', 'a.txt'])
    expect(together.ok).toBe(true)
    expect(lastCommit().files).toEqual(['M\ta.txt'])
    expect(git('ls-files', '--', 'gone.txt')).toBe('')
  })
})

describe('commit: renames and removals from the index', () => {
  it('commits a rename, both names', async () => {
    git('mv', 'a.txt', 'renamed.txt')
    write('b.txt', 'b: edited\n')
    await commit(['renamed.txt'])
    expect(lastCommit().files).toEqual(['D\ta.txt', 'A\trenamed.txt'])
    expect(porcelain()).toEqual([' M b.txt'])
  })

  it('commits a rename that was edited before it was staged', async () => {
    write('a.txt', 'a: committed\nmore\n')
    git('add', 'a.txt')
    git('mv', 'a.txt', 'renamed.txt')
    await commit(['renamed.txt'])
    expect(committed('renamed.txt')).toBe('a: committed\nmore')
    expect(git('ls-files', '--', 'a.txt')).toBe('')
    expect(porcelain()).toEqual([])
  })

  it('does not take a new file at the old name of a rename that is not checked', async () => {
    git('mv', 'a.txt', 'renamed.txt')
    write('a.txt', 'a: something new\n')

    await commit(['renamed.txt'])

    expect(lastCommit().files).toEqual(['D\ta.txt', 'A\trenamed.txt'])
    expect(porcelain()).toEqual(['?? a.txt'])
  })

  it('takes the new file at the old name when it is checked too', async () => {
    git('mv', 'a.txt', 'renamed.txt')
    write('a.txt', 'a: something new\n')
    await commit(['renamed.txt', 'a.txt'])
    expect(committed('a.txt')).toBe('a: something new')
    expect(committed('renamed.txt')).toBe('a: committed')
    expect(porcelain()).toEqual([])
  })

  it('commits a change of case only, which the disk cannot tell apart', async () => {
    write('Foo.txt', 'foo\n')
    git('add', 'Foo.txt')
    git('commit', '--quiet', '--message=foo')
    git('mv', 'Foo.txt', 'foo.txt')

    const result = await commit(['foo.txt'])

    expect(result.ok).toBe(true)
    expect(git('ls-tree', '--name-only', 'HEAD')).toContain('foo.txt')
    expect(git('ls-tree', '--name-only', 'HEAD')).not.toContain('Foo.txt')
    expect(porcelain()).toEqual([])
  })

  it('commits a file that git was told to forget, if it is ignored, and leaves it on disk', async () => {
    write('.env', 'secret one\n')
    git('add', '--force', '.env')
    git('commit', '--quiet', '--message=env')
    git('rm', '--quiet', '--cached', '.env')
    write('.gitignore', '.env\n')
    write('.env', 'secret two\n')

    const result = await commit(['.env', '.gitignore'])

    expect(result.ok).toBe(true)
    expect(lastCommit().files).toEqual(['D\t.env', 'A\t.gitignore'])
    expect(git('ls-tree', '--name-only', 'HEAD')).not.toContain('.env')
    expect(readFileSync(at('.env'), 'utf8')).toBe('secret two\n')
    expect(porcelain()).toEqual([])
  })

  it('commits what git rm --cached did, if the file is still listed as a change, and says so', async () => {
    git('rm', '--quiet', '--cached', 'a.txt')
    expect(porcelain()).toEqual(['D  a.txt', '?? a.txt'])

    const result = await commit(['a.txt'])

    expect(result).toMatchObject({ ok: true, keptOnDisk: ['a.txt'] })
    expect(lastCommit().files).toEqual(['D\ta.txt'])
    expect(porcelain()).toEqual(['?? a.txt'])
  })
})

describe('commit: fails without a trace', () => {
  it('shows what a hook said, and leaves the index as it was, down to its bytes', async () => {
    write('a.txt', 'a: edited\n')
    write('new.txt', 'new\n')
    write('b.txt', 'b: staged\n')
    git('add', 'b.txt')
    hook('echo "lint: a.txt is wrong"; echo "and more" >&2; exit 1')
    const before = repositoryState()

    const result = await commit(['a.txt', 'new.txt'])

    expect(result.ok).toBe(false)
    if (result.ok || result.reason !== 'failed') throw new Error(JSON.stringify(result))
    expect(result.detail).toContain('lint: a.txt is wrong')
    expect(result.detail).toContain('and more')
    expect(repositoryState()).toEqual(before)
    expect(porcelain()).toContain('?? new.txt')
    expectNoLeftovers()
  })

  it('says something when git says nothing, and takes colors out of what a hook said', async () => {
    write('a.txt', 'a: edited\n')
    hook('printf "\\033[31mred\\033[0m text\\n" >&2; exit 3')
    const result = await commit(['a.txt'])
    expect(result).toMatchObject({ ok: false, reason: 'failed', detail: 'red text' })

    hook('exit 1')
    const silent = await commit(['a.txt'])
    expect(silent).toMatchObject({ ok: false, reason: 'failed' })
    if (silent.ok || silent.reason !== 'failed') throw new Error('unexpected')
    expect(silent.detail).toBeNull()
  })

  it('lets go of the index when the folder for the temporary index cannot be made', async () => {
    write('a.txt', 'a: edited\n')
    const before = repositoryState()
    failing.mkdtemp = true
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await commit(['a.txt'])

      expect(result).toMatchObject({ ok: false, reason: 'failed' })
    } finally {
      failing.mkdtemp = false
      logged.mockRestore()
    }
    expect(repositoryState()).toEqual(before)
    expectNoLeftovers()

    // Git is not locked out: the same commit works as soon as there is room.
    expect((await commit(['a.txt'])).ok).toBe(true)
  })

  it('reports a commit that is made as made, also when the temporary folder cannot be removed', async () => {
    write('a.txt', 'a: edited\n')
    failing.rm = true
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect((await commit(['a.txt'])).ok).toBe(true)
      expect(logged).toHaveBeenCalledTimes(1)
    } finally {
      failing.rm = false
      logged.mockRestore()
    }
    expect(committed('a.txt')).toBe('a: edited')
    expect(existsSync(at('.git/index.lock'))).toBe(false)
  })

  it('leaves a repository without commits as it was', async () => {
    const fresh = sandbox.repository('fresh')
    const other = await app.open(fresh)
    write('x.txt', 'x\n', fresh)
    write('y.txt', 'y\n', fresh)
    sandbox.git(fresh, 'add', 'y.txt')
    write('.git/hooks/pre-commit', '#!/bin/sh\necho no >&2\nexit 1\n', fresh)
    chmodSync(at('.git/hooks/pre-commit', fresh), 0o755)
    const before = repositoryState(fresh)

    const result = await commit(['x.txt'], '[TASK] First', other)

    expect(result).toMatchObject({ ok: false, reason: 'failed', detail: 'no' })
    expect(repositoryState(fresh)).toEqual(before)
    expectNoLeftovers(fresh)
  })

  it('stays out of the way of git while it works, and lets go afterwards', async () => {
    write('a.txt', 'a: edited\n')
    const seen = sandbox.folder('seen')
    hook(`test -f "$GIT_DIR/index.lock" || test -f .git/index.lock && touch '${seen}/locked'; git diff --cached --name-only > '${seen}/staged'; echo "$GIT_INDEX_FILE" > '${seen}/index'; exit 0`)
    write('b.txt', 'b: staged, not checked\n')
    git('add', 'b.txt')

    const result = await commit(['a.txt'])

    expect(result.ok).toBe(true)
    expect(existsSync(join(seen, 'locked'))).toBe(true)
    // The hook sees what will be committed, as it would in a partial commit by git itself.
    expect(readSeen(seen, 'staged')).toBe('a.txt\n')
    expect(readSeen(seen, 'index')).toMatch(/endurance/)
    expectNoLeftovers()
  })

  it('refuses while another git process holds the index, and does not touch its lock', async () => {
    write('a.txt', 'a: edited\n')
    write('.git/index.lock', '')
    const result = await commit(['a.txt'])
    expect(result).toEqual({ ok: false, reason: 'locked', lockFile: at('.git/index.lock') })
    expect(existsSync(at('.git/index.lock'))).toBe(true)
    expect(git('rev-list', '--count', 'HEAD')).toBe('1')
  })

  it('lets go of everything when the project closes while a hook still runs', async () => {
    write('a.txt', 'a: edited\n')
    hook('sleep 30')
    const before = repositoryState()
    const pending = commit(['a.txt'])
    await vi.waitFor(() => expect(existsSync(at('.git/index.lock'))).toBe(true))

    app.projects.close(project.id)
    const result = await pending

    expect(result.ok).toBe(false)
    expect(existsSync(at('.git/index.lock'))).toBe(false)
    expect(repositoryState()).toEqual(before)
  })
})

describe('commit: what is going on in the repository', () => {
  it('refuses during a merge and says what to do', async () => {
    git('switch', '--quiet', '--create', 'side')
    write('b.txt', 'b: on side\n')
    git('commit', '--quiet', '--all', '--message=side')
    git('switch', '--quiet', 'main')
    write('a.txt', 'a: on main\n')
    git('commit', '--quiet', '--all', '--message=main')
    git('merge', '--quiet', '--no-ff', '--no-commit', 'side')
    write('sub/c.txt', 'c: edited\n')
    const before = repositoryState()

    const result = await commit(['sub/c.txt'])

    expect(result).toEqual({ ok: false, reason: 'in-progress', activity: 'merge' })
    expect(repositoryState()).toEqual(before)
    expect(existsSync(at('.git/MERGE_HEAD'))).toBe(true)
    expectNoLeftovers()
  })

  /** `side` and `main` have changed the same line of a.txt. Checked out: main. */
  function divergedBranches(): void {
    git('switch', '--quiet', '--create', 'side')
    write('a.txt', 'a: on side\n')
    git('commit', '--quiet', '--all', '--message=side')
    git('switch', '--quiet', 'main')
    write('a.txt', 'a: on main\n')
    git('commit', '--quiet', '--all', '--message=main')
  }

  const refusedFor = async (activity: string): Promise<void> => {
    write('sub/c.txt', 'c: edited\n')
    const before = repositoryState()
    expect(await commit(['sub/c.txt'])).toEqual({ ok: false, reason: 'in-progress', activity })
    expect(repositoryState()).toEqual(before)
    expectNoLeftovers()
  }

  it('refuses during a cherry-pick', async () => {
    divergedBranches()
    expect(() => git('cherry-pick', 'side')).toThrow()
    await refusedFor('cherry-pick')
  })

  it('refuses during a rebase', async () => {
    divergedBranches()
    git('switch', '--quiet', 'side')
    expect(() => git('rebase', 'main')).toThrow()
    expect(existsSync(at('.git/rebase-merge'))).toBe(true)
    await refusedFor('rebase')
  })

  it('refuses during a revert', async () => {
    divergedBranches()
    write('a.txt', 'a: third\n')
    git('commit', '--quiet', '--all', '--message=third')
    expect(() => git('revert', '--no-edit', 'HEAD~1')).toThrow()
    await refusedFor('revert')
  })

  it('refuses with conflicts that nothing has started, such as after a stash', async () => {
    write('a.txt', 'a: stashed\n')
    git('stash', 'push', '--quiet')
    write('a.txt', 'a: other\n')
    git('commit', '--quiet', '--all', '--message=other')
    expect(() => git('stash', 'pop', '--quiet')).toThrow()
    write('sub/c.txt', 'c: edited\n')
    const before = repositoryState()

    const result = await commit(['sub/c.txt'])

    expect(result).toEqual({ ok: false, reason: 'conflicts' })
    expect(repositoryState()).toEqual(before)
  })

  it('commits on a detached HEAD', async () => {
    git('switch', '--quiet', '--detach')
    write('a.txt', 'a: edited\n')
    const result = await commit(['a.txt'])
    expect(result.ok).toBe(true)
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD')
    expect(lastCommit().files).toEqual(['M\ta.txt'])
  })

  it('commits the first commit of a repository, and leaves other new files staged', async () => {
    const fresh = sandbox.repository('fresh')
    const other = await app.open(fresh)
    write('x.txt', 'x\n', fresh)
    write('y.txt', 'y\n', fresh)
    write('z.txt', 'z\n', fresh)
    sandbox.git(fresh, 'add', 'y.txt')

    const result = await commit(['x.txt'], '[TASK] First', other)

    expect(result.ok).toBe(true)
    expect(sandbox.git(fresh, 'ls-tree', '-r', '--name-only', 'HEAD')).toBe('x.txt')
    expect(sandbox.git(fresh, 'status', '--porcelain')).toBe('A  y.txt\n?? z.txt')
  })

  it('commits below a subfolder only, and leaves what is staged elsewhere staged', async () => {
    write('a.txt', 'a: staged\n')
    git('add', 'a.txt')
    write('sub/c.txt', 'c: edited\n')
    write('sub/new.txt', 'new\n')
    const inner = await app.open(at('sub'))

    const result = await commit(['c.txt', 'new.txt'], '[TASK] Inner', inner)

    expect(result.ok).toBe(true)
    expect(lastCommit().files).toEqual(['M\tsub/c.txt', 'A\tsub/new.txt'])
    expect(porcelain()).toEqual(['M  a.txt'])
  })
})

describe('commit: other shapes of repositories', () => {
  it('commits in a linked worktree, and leaves the main one alone', async () => {
    const linked = sandbox.folder('linked')
    rmSync(linked, { recursive: true })
    git('worktree', 'add', '--quiet', '-b', 'topic', linked)
    write('a.txt', 'a: in main, staged\n')
    git('add', 'a.txt')
    write('b.txt', 'b: in linked\n', linked)
    const inLinked = await app.open(linked)

    const result = await commit(['b.txt'], '[TASK] Linked', inLinked)

    expect(result.ok).toBe(true)
    expect(sandbox.git(linked, 'log', '-1', '--format=%s')).toBe('[TASK] Linked')
    expect(sandbox.git(linked, 'status', '--porcelain')).toBe('')
    expect(git('status', '--porcelain')).toBe('M  a.txt')
    expect(existsSync(join(linked, '.git'))).toBe(true)
    const linkedGitDir = sandbox.git(linked, 'rev-parse', '--absolute-git-dir')
    expect(readdirSync(linkedGitDir).filter((name) => /^endurance|\.lock$/.test(name))).toEqual([])
  })

  // Git trusts the size and time the index holds for a file only if the file is older than the
  // index. A change of the same size in the same second as the checkout is such a case.
  it('sees a change that only the age of the index gives away', async () => {
    const then = new Date('2026-01-01T12:00:00Z')
    git('config', 'core.trustctime', 'false')
    utimesSync(at('b.txt'), then, then)
    git('update-index', '--refresh')
    write('b.txt', 'b: rewritten\n')
    utimesSync(at('b.txt'), then, then)
    utimesSync(at('.git/index'), then, then)

    const result = await commit(['b.txt'], '[TASK] Same size')

    expect(result).toMatchObject({ ok: true })
    expect(git('show', 'HEAD:b.txt')).toBe('b: rewritten')
  })

  it('commits with a split index', async () => {
    git('update-index', '--split-index')
    write('a.txt', 'a: edited\n')
    write('b.txt', 'b: edited\n')
    expect((await commit(['a.txt'])).ok).toBe(true)
    expect(porcelain()).toEqual([' M b.txt'])
    expect(() => git('fsck', '--strict')).not.toThrow()
  })

  it('commits in a repository whose index does not exist yet', async () => {
    const fresh = sandbox.repository('fresh')
    const other = await app.open(fresh)
    write('x.txt', 'x\n', fresh)
    expect(existsSync(join(fresh, '.git', 'index'))).toBe(false)
    expect((await commit(['x.txt'], '[TASK] First', other)).ok).toBe(true)
    expect(sandbox.git(fresh, 'status', '--porcelain')).toBe('')
  })
})

describe('commit: what the user saw', () => {
  it('refuses nothing checked and an empty message, and does nothing', async () => {
    write('a.txt', 'a: edited\n')
    const before = repositoryState()
    const status = await repositoryStatus()
    const request: CommitRequest = { projectId: project.id, message: 'x', head: status.head, changes: [] }
    expect(await send(request)).toEqual({ ok: false, reason: 'nothing-checked' })
    for (const message of ['', ' \n\t\n']) {
      expect(await send({ ...(await requestFor(['a.txt'])), message })).toEqual({
        ok: false,
        reason: 'empty-message',
      })
    }
    expect(repositoryState()).toEqual(before)
  })

  it('refuses a file that is not a change any more', async () => {
    write('a.txt', 'a: edited\n')
    write('b.txt', 'b: edited\n')
    const request = await requestFor(['a.txt', 'b.txt'])
    git('checkout', '--', 'b.txt')
    const before = repositoryState()

    const result = await send(request)

    expect(result).toEqual({ ok: false, reason: 'changed', paths: [at('b.txt')] })
    expect(repositoryState()).toEqual(before)
  })

  it('refuses a file that has become another kind of change', async () => {
    write('a.txt', 'a: edited\n')
    const request = await requestFor(['a.txt'])
    unlinkSync(at('a.txt'))
    const before = repositoryState()

    expect(await send(request)).toEqual({ ok: false, reason: 'changed', paths: [at('a.txt')] })
    expect(repositoryState()).toEqual(before)
  })

  it('takes the content of a file as it is when the commit happens', async () => {
    write('a.txt', 'a: edited\n')
    const request = await requestFor(['a.txt'])
    write('a.txt', 'a: edited again\n')
    expect((await send(request)).ok).toBe(true)
    expect(committed('a.txt')).toBe('a: edited again')
  })

  it('refuses if the branch is another one now, and a path that git does not list', async () => {
    write('a.txt', 'a: edited\n')
    const request = await requestFor(['a.txt'])
    git('switch', '--quiet', '--create', 'other')
    const before = repositoryState()

    expect(await send(request)).toEqual({ ok: false, reason: 'head-moved' })
    expect(repositoryState()).toEqual(before)

    const fresh = await requestFor(['a.txt'])
    const unknown = { path: at('b.txt'), kind: 'modified' as const, originalPath: null }
    expect(await send({ ...fresh, changes: [unknown] })).toEqual({
      ok: false,
      reason: 'changed',
      paths: [at('b.txt')],
    })
    // Not a path of the project at all.
    const outside = { path: '/etc/passwd', kind: 'modified' as const, originalPath: null }
    expect(await send({ ...fresh, changes: [outside] })).toMatchObject({ ok: false })
    expect(repositoryState()).toEqual(before)
  })

  it('refuses an unknown project and arguments of the wrong shape', async () => {
    write('a.txt', 'a: edited\n')
    await expect(send({ ...(await requestFor(['a.txt'])), projectId: 'nope' })).rejects.toThrow()
    await expect(app.invoke(gitCommitChannels.commit, { message: 'x' })).rejects.toThrow()
    await expect(app.invoke(gitCommitChannels.commit, 'x')).rejects.toThrow()
  })
})

describe('commit: the message', () => {
  const messages = [
    '[TASK] IDE-1 - Plain',
    '# looks like a comment\n[TASK] second line',
    '[TASK] Subject\n\nBody line one\n# not a comment\n\n\nBody after two blank lines\n  indented\ntrailing  ',
    '[TASK] Ünïcödé ✓ "quotes" \'single\' $HOME `tick` \\n',
  ]
  it.each(messages)('arrives unchanged: %j', async (message) => {
    write('a.txt', 'a: edited\n')
    // The user's setting that strips comment lines must not matter.
    git('config', 'commit.cleanup', 'strip')
    await commit(['a.txt'], message)
    expect(storedMessage()).toBe(`${message.replace(/\s+$/, '')}\n`)
  })

  it('makes a line break at the end and no more, and drops blank lines in front', async () => {
    write('a.txt', 'a: edited\n')
    await commit(['a.txt'], '\n\n  [TASK] Subject\r\nsecond\r\n\r\n\r\n')
    expect(lastCommit().message).toBe('  [TASK] Subject\nsecond\n')
  })

  it('does not let the subject start with a comment sign for git to eat', async () => {
    write('a.txt', 'a: edited\n')
    await commit(['a.txt'], '#123 fix')
    expect(lastCommit().message).toBe('#123 fix\n')
  })
})

describe('commit: hooks that change files', () => {
  it('commits what a hook formatted and added, and leaves the index clean', async () => {
    write('a.txt', 'a: edited\n')
    hook('echo formatted >> a.txt\ngit add a.txt')

    const result = await commit(['a.txt'])

    expect(result.ok).toBe(true)
    expect(committed('a.txt')).toBe('a: edited\nformatted')
    expect(porcelain()).toEqual([])
  })

  it('leaves a change that a hook did not add as a change', async () => {
    write('a.txt', 'a: edited\n')
    hook('echo more >> a.txt')
    await commit(['a.txt'])
    expect(committed('a.txt')).toBe('a: edited')
    expect(porcelain()).toEqual([' M a.txt'])
  })

  it('tells which files a hook has put into the commit that were not checked', async () => {
    write('a.txt', 'a: edited\n')
    write('b.txt', 'b: edited\n')
    hook('git add b.txt')

    const result = await commit(['a.txt'])

    expect(result).toMatchObject({ ok: true, addedByHooks: ['b.txt'] })
    expect(lastCommit().files).toEqual(['M\ta.txt', 'M\tb.txt'])
    expect(porcelain()).toEqual([])
  })

  it('survives a hook that sets the unstaged work aside and puts it back, as pre-commit does', async () => {
    write('a.txt', 'a: edited\n')
    write('b.txt', 'b: edited, not checked\n')
    write('new.txt', 'untracked, not checked\n')
    // What is not in the index is saved as a patch, taken away, and applied again afterwards.
    hook(
      [
        'patch="$(mktemp)"',
        'git diff --binary --no-color --no-ext-diff > "$patch"',
        'git checkout -- .',
        'echo linted >> a.txt',
        'git add a.txt',
        'git apply "$patch"',
      ].join('\n'),
    )

    const result = await commit(['a.txt'])

    expect(result).toMatchObject({ ok: true })
    expect(git('show', 'HEAD:a.txt')).toBe('a: edited\nlinted')
    expect(readFileSync(at('b.txt'), 'utf8')).toBe('b: edited, not checked\n')
    expect(porcelain()).toEqual([' M b.txt', '?? new.txt'])
    expectNoLeftovers()
  })

  it('is not confused by a post-commit hook, which sees a finished commit', async () => {
    write('a.txt', 'a: edited\n')
    const seen = sandbox.folder('seen')
    hook(`git log -1 --format=%s > '${seen}/subject'; git diff --cached --name-only > '${seen}/staged'`, 'post-commit')
    await commit(['a.txt'], '[TASK] Hooked')
    expect(readSeen(seen, 'subject')).toBe('[TASK] Hooked\n')
    expect(readSeen(seen, 'staged')).toBe('')
  })

  it('keeps what a commit-msg hook did to the message, and fails with what it said', async () => {
    write('a.txt', 'a: edited\n')
    hook('echo "Change-Id: I1" >> "$1"', 'commit-msg')
    await commit(['a.txt'], '[TASK] Hooked')
    expect(lastCommit().message).toBe('[TASK] Hooked\nChange-Id: I1\n')

    write('b.txt', 'b: edited\n')
    hook('echo "message is wrong" >&2; exit 1', 'commit-msg')
    const result = await commit(['b.txt'])
    expect(result).toMatchObject({ ok: false, reason: 'failed' })
    if (result.ok || result.reason !== 'failed') throw new Error('unexpected')
    expect(result.detail).toContain('message is wrong')
    expect(porcelain()).toEqual([' M b.txt'])
  })
})

describe('commit: a submodule', () => {
  it('commits a new commit of a submodule as a link, and nothing inside it', async () => {
    const inner = sandbox.repository('inner', { 'i.txt': 'i\n' })
    git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', inner, 'mod')
    git('commit', '--quiet', '--message=with submodule')
    sandbox.write(join(root, 'mod/i.txt'), 'i: edited\n')
    sandbox.git(join(root, 'mod'), 'commit', '--quiet', '--all', '--message=inner')
    expect(porcelain()).toEqual([' M mod'])

    const result = await commit(['mod'])

    expect(result.ok).toBe(true)
    expect(lastCommit().files).toEqual(['M\tmod'])
    expect(porcelain()).toEqual([])
  })
})

describe('commit: more files than a command line holds', () => {
  // Windows holds 32 thousand characters in a command line, a Mac far more: 700 names of this
  // kind are already past it, and git there takes over a minute for 3000 files.
  const count = onWindows ? 700 : 3000
  it('commits thousands of files', async () => {
    mkdirSync(at('many'))
    const names: string[] = []
    for (let index = 0; index < count; index++) {
      const name = `many/file-with-a-rather-long-name-to-fill-the-line-${index}.txt`
      writeFileSync(at(name), `${index}\n`)
      names.push(name)
    }
    write('other.txt', 'stays\n')
    const result = await commit(names)
    // IDE-155: this failed once in a full run on a loaded machine, with nothing to say why. If
    // the commit is refused (a git read that ran into its limit, a full disk), the answer is the message.
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    expect(git('rev-list', '--count', 'HEAD')).toBe('2')
    expect(git('show', '--stat', '--format=', 'HEAD').split('\n').at(-1)).toContain(`${count} files changed`)
    expect(porcelain()).toEqual(['?? other.txt'])
    rmSync(at('many'), { recursive: true })
    // Alone this takes 3 s, with the machine oversubscribed five times over 12 s (measured):
    // the limit is for a full run with other suites and other sessions next to it.
  }, 180_000)
})
