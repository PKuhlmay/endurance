import { existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCopy } from '../../src/main/claude/worktree'
import { createLimit } from '../../src/main/git/limit'
import { displayPathOf, parseWorktreeList } from '../../src/main/git/worktrees'
import {
  gitWorktreesChannels,
  otherWorktrees,
  type OpenedWorktree,
  type Worktree,
  type WorktreeListing,
  type WorktreeReveal,
} from '../../src/shared/git-worktrees'
import { resolve as writeOut } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'

describe('the output of "git worktree list --porcelain -z"', () => {
  const record = (...fields: string[]): string => `${fields.join('\0')}\0\0`

  it('reads the main folder, a branch, a detached head, a lock and a missing folder', () => {
    const output =
      record('worktree /r', 'HEAD aaa111', 'branch refs/heads/main') +
      record('worktree /r-kopien/fix', 'HEAD bbb222', 'branch refs/heads/claude/fix') +
      record('worktree /r/.claude/worktrees/agent-1', 'HEAD ccc333', 'detached', 'locked') +
      record('worktree /gone', 'HEAD ddd444', 'detached', 'prunable gitdir file points to non-existent location')
    expect(parseWorktreeList(output)).toEqual([
      { folder: '/r', head: 'aaa111', branch: 'main', bare: false, locked: false, prunable: false },
      {
        folder: '/r-kopien/fix',
        head: 'bbb222',
        branch: 'claude/fix',
        bare: false,
        locked: false,
        prunable: false,
      },
      {
        folder: '/r/.claude/worktrees/agent-1',
        head: 'ccc333',
        branch: null,
        bare: false,
        locked: true,
        prunable: false,
      },
      { folder: '/gone', head: 'ddd444', branch: null, bare: false, locked: false, prunable: true },
    ])
  })

  it('reads a lock with a reason, a bare repository and a repository without a commit', () => {
    const zeros = '0'.repeat(40)
    const output =
      record('worktree /bare', 'bare') +
      record('worktree /new', `HEAD ${zeros}`, 'branch refs/heads/main', 'locked on a USB stick')
    const [bare, fresh] = parseWorktreeList(output)
    expect(bare?.bare).toBe(true)
    expect(fresh).toMatchObject({ head: null, branch: 'main', locked: true })
  })

  it('keeps a path with a line break in one piece', () => {
    const listed = parseWorktreeList(record('worktree /r/a\nb', 'HEAD abc', 'detached'))
    expect(listed.map((each) => each.folder)).toEqual(['/r/a\nb'])
  })
})

describe('how a folder is shown', () => {
  it('is relative below the project, with "~" below home, and whole elsewhere', () => {
    expect(displayPathOf('/Users/p/IDE/.claude/worktrees/agent-1', '/Users/p/IDE', '/Users/p')).toBe(
      '.claude/worktrees/agent-1',
    )
    expect(displayPathOf('/Users/p/IDE', '/Users/p/IDE', '/Users/p')).toBe('~/IDE')
    expect(displayPathOf('/Users/p/IDE-kopien/fix', '/Users/p/IDE', '/Users/p')).toBe(
      '~/IDE-kopien/fix',
    )
    expect(displayPathOf('/Users/p', '/Users/p/IDE', '/Users/p')).toBe('~')
    expect(displayPathOf('/Volumes/x/fix', '/Users/p/IDE', '/Users/p')).toBe('/Volumes/x/fix')
    // A folder whose name only starts like the project's is not below it.
    expect(displayPathOf('/Users/p/IDE-kopien', '/Users/p/IDE', '/Users/p')).toBe('~/IDE-kopien')
  })
})

describe('the limit', () => {
  it('runs two tasks at a time and the rest after them, in order', async () => {
    const limit = createLimit(2)
    let running = 0
    let most = 0
    const order: number[] = []
    const task = (id: number) => async () => {
      running++
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 10))
      running--
      order.push(id)
      return id
    }
    const results = await Promise.all([1, 2, 3, 4, 5].map((id) => limit(task(id))))
    expect(results).toEqual([1, 2, 3, 4, 5])
    expect(most).toBe(2)
    expect(order).toEqual([1, 2, 3, 4, 5])
  })

  it('goes on after a task that fails', async () => {
    const limit = createLimit(1)
    await expect(limit(() => Promise.reject(new Error('no')))).rejects.toThrow('no')
    await expect(limit(async () => 'yes')).resolves.toBe('yes')
  })
})

describe('the worktrees of a repository, in real git', () => {
  let sandbox: Sandbox
  let app: GitApp
  let root: string
  let project: Project

  beforeEach(async () => {
    sandbox = createSandbox()
    app = createGitApp(sandbox)
    root = sandbox.repository('r', { 'a.txt': 'a\n' })
    project = await app.open(root)
  })
  afterEach(() => {
    app.dispose()
    sandbox.dispose()
  })

  const list = (of: Project = project) =>
    app.invoke(gitWorktreesChannels.list, of.id) as Promise<WorktreeListing>
  const changes = (folder: string, of: Project = project) =>
    app.invoke(gitWorktreesChannels.changes, of.id, folder) as Promise<number | null>
  const worktreesOf = async (of: Project = project): Promise<Worktree[]> => {
    const listing = await list(of)
    if (listing.kind !== 'worktrees') throw new Error(JSON.stringify(listing))
    return listing.worktrees
  }

  it('has the main folder alone in a repository without further worktrees', async () => {
    const worktrees = await worktreesOf()
    expect(worktrees).toEqual([
      {
        folder: root,
        displayPath: expect.stringMatching(/r$/),
        name: 'r',
        branch: 'main',
        commit: sandbox.git(root, 'rev-parse', '--short=7', 'HEAD'),
        isMain: true,
        here: true,
        locked: false,
        missing: false,
        copy: null,
      },
    ])
    expect(otherWorktrees(worktrees)).toBe(0)
  })

  it('lists strangers, locked ones, a detached one and the copies that Endurance made', async () => {
    const stranger = join(root, '.claude', 'worktrees', 'agent-1')
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', stranger)
    const locked = join(sandbox.base, 'elsewhere', 'locked-one')
    sandbox.git(root, 'worktree', 'add', '--quiet', '-b', 'side', locked)
    sandbox.git(root, 'worktree', 'lock', locked)
    const made = await createCopy(root, 'diagramme', sandbox.env)
    expect(made.status).toBe('created')

    const worktrees = await worktreesOf()

    expect(worktrees.map(({ name, branch, isMain, here, locked: lock, copy }) => ({
      name, branch, isMain, here, lock, copy,
    }))).toEqual([
      { name: 'r', branch: 'main', isMain: true, here: true, lock: false, copy: null },
      {
        name: 'diagramme',
        branch: 'claude/diagramme',
        isMain: false,
        here: false,
        lock: false,
        copy: { name: 'diagramme' },
      },
      { name: 'locked-one', branch: 'side', isMain: false, here: false, lock: true, copy: null },
      { name: 'agent-1', branch: null, isMain: false, here: false, lock: false, copy: null },
    ])
    expect(worktrees[3]?.displayPath).toBe('.claude/worktrees/agent-1')
    expect(otherWorktrees(worktrees)).toBe(3)
  })

  it('does not take a worktree for a copy of Endurance that only sits at its place', async () => {
    const lookalike = join(`${root}-kopien`, 'diagramme')
    sandbox.git(root, 'worktree', 'add', '--quiet', '-b', 'claude/diagramme', lookalike)
    const [, other] = await worktreesOf()
    expect(other?.name).toBe('diagramme')
    expect(other?.copy).toBeNull()
  })

  it('marks the worktree the project is open in, also when that is a copy', async () => {
    const made = await createCopy(root, 'diagramme', sandbox.env)
    if (made.status !== 'created') throw new Error(writeOut('de', made.message))
    const inCopy = await app.open(made.folder)

    const worktrees = await worktreesOf(inCopy)

    expect(worktrees.map(({ name, here }) => [name, here])).toEqual([
      ['r', false],
      ['diagramme', true],
    ])
    expect(worktrees[0]?.isMain).toBe(true)
    expect(otherWorktrees(worktrees)).toBe(1)
  })

  it('says that a worktree whose folder is gone is missing', async () => {
    const gone = join(sandbox.base, 'gone')
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', gone)
    const { rmSync } = await import('node:fs')
    rmSync(gone, { recursive: true })
    const [, worktree] = await worktreesOf()
    expect(worktree).toMatchObject({ name: 'gone', missing: true })
    await expect(changes(gone)).resolves.toBeNull()
  })

  it('has no worktrees for a folder without a repository', async () => {
    const plain = await app.open(sandbox.folder('plain'))
    await expect(list(plain)).resolves.toEqual({ kind: 'no-repository' })
  })

  it('counts the changed and new files of a worktree, and only of one that git lists', async () => {
    const copy = join(sandbox.base, 'copy')
    sandbox.git(root, 'worktree', 'add', '--quiet', '-b', 'side', copy)
    await expect(changes(copy)).resolves.toBe(0)
    sandbox.write(join(copy, 'a.txt'), 'changed\n')
    sandbox.write(join(copy, 'new.txt'), 'new\n')
    await expect(changes(copy)).resolves.toBe(2)
    // The main folder is clean: it only holds the copy's files in git, not on disk.
    await expect(changes(root)).resolves.toBe(0)
    // A folder that git does not list is never looked at.
    await expect(changes(sandbox.folder('stranger'))).resolves.toBeNull()
    await expect(changes(join(root, '..'))).resolves.toBeNull()
  })

  it('lists the worktrees once for the counts of all of them, not once for each (IDE-151)', async () => {
    const folders = ['one', 'two', 'three', 'four'].map((name) => join(sandbox.base, name))
    for (const folder of folders) sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', folder)
    const trace = join(sandbox.base, 'trace.json')
    sandbox.env.GIT_TRACE2_EVENT = trace
    const listings = (): number =>
      !existsSync(trace)
        ? 0
        : readFileSync(trace, 'utf8')
            .split('\n')
            .filter((line) => line.includes('"event":"start"') && line.includes('"worktree"')).length

    await Promise.all(folders.map((folder) => changes(folder)))

    expect(listings()).toBe(1)
  })

  it('counts a nested worktree for neither: another repository is not a change', async () => {
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', join(root, '.claude', 'worktrees', 'agent-1'))
    await expect(changes(root)).resolves.toBe(0)
  })

  describe('opening and showing a worktree', () => {
    /** The answer as the German UI shows it: the text of a failure written out in words. */
    const inWords = <R extends OpenedWorktree | WorktreeReveal>(result: R): R =>
      result.status === 'failed' ? { ...result, message: writeOut('de', result.message) } : result
    const open = async (folder: string, of: Project = project) =>
      inWords((await app.invoke(gitWorktreesChannels.open, of.id, folder)) as OpenedWorktree)
    const reveal = async (folder: string, of: Project = project) =>
      inWords((await app.invoke(gitWorktreesChannels.reveal, of.id, folder)) as WorktreeReveal)

    it('opens a worktree of the list as a project of its own', async () => {
      const copy = join(sandbox.base, 'copy')
      sandbox.git(root, 'worktree', 'add', '--quiet', '-b', 'side', copy)

      const result = await open(copy)

      expect(result).toMatchObject({ status: 'opened', project: { root: copy, name: 'copy' } })
      expect(app.projects.list().map(({ root: each }) => each)).toContain(copy)
    })

    it('does not open the worktree that the project is open in, nor one that is gone', async () => {
      const gone = join(sandbox.base, 'gone')
      sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', gone)
      const { rmSync } = await import('node:fs')
      rmSync(gone, { recursive: true })

      await expect(open(root)).resolves.toMatchObject({ status: 'failed', message: expect.stringContaining('schon geöffnet') })
      await expect(open(gone)).resolves.toMatchObject({ status: 'failed', message: expect.stringContaining('nicht mehr da') })
      expect(app.projects.list()).toHaveLength(1)
    })

    it('opens only folders that git lists for this repository', async () => {
      const stranger = sandbox.folder('stranger')

      for (const folder of [stranger, join(root, '..'), join(root, 'nothing'), '/']) {
        await expect(open(folder), folder).resolves.toMatchObject({ status: 'failed' })
      }

      expect(app.projects.list()).toHaveLength(1)
    })

    it('shows listed folders in the Finder, and nothing else', async () => {
      const copy = join(sandbox.base, 'copy')
      sandbox.git(root, 'worktree', 'add', '--quiet', '-b', 'side', copy)

      await expect(reveal(copy)).resolves.toEqual({ status: 'shown' })
      await expect(reveal(root)).resolves.toEqual({ status: 'shown' })
      await expect(reveal(sandbox.folder('stranger'))).resolves.toMatchObject({ status: 'failed' })
      await expect(reveal(join(root, '..'))).resolves.toMatchObject({ status: 'failed' })

      expect(app.shown).toEqual([copy, root])
    })
  })

  describe('a list that the repository itself makes (IDE-138)', () => {
    const marker = () => join(sandbox.base, 'filter-ran')
    // A shell eats the backslashes of a Windows path, and git itself writes and reads its paths
    // with "/" only: the filter and the `gitdir` file are spelled that way.
    const slashes = (path: string): string => path.replaceAll('\\', '/')
    const spy = () => `touch '${slashes(marker())}'; cat`
    /** A repository of its own that git lists as a worktree of `root`, though it is not one. */
    function plant(name: string): string {
      const victim = sandbox.repository(name, { 'a.txt': 'a\n', '.gitattributes': '*.txt filter=spy\n' })
      sandbox.git(victim, 'config', 'filter.spy.clean', spy())
      const admin = join(root, '.git', 'worktrees', name)
      sandbox.write(join(admin, 'gitdir'), `${slashes(join(victim, '.git'))}\n`)
      sandbox.write(join(admin, 'HEAD'), `${sandbox.git(victim, 'rev-parse', 'HEAD')}\n`)
      sandbox.write(join(admin, 'commondir'), '../..\n')
      // Same size, newer time: `git status` has to hash the file, which runs the filter.
      sandbox.write(join(victim, 'a.txt'), 'b\n')
      return victim
    }

    it('lists a folder that does not point back, but neither counts nor opens nor measures it', async () => {
      const victim = plant('victim')
      const worktrees = await worktreesOf()
      expect(worktrees.map((each) => each.folder)).toContain(victim)

      await expect(changes(victim)).resolves.toBeNull()
      expect(existsSync(marker())).toBe(false)
      await expect(app.invoke(gitWorktreesChannels.open, project.id, victim)).resolves.toMatchObject({
        status: 'failed',
      })
      expect(app.projects.list()).toHaveLength(1)
    })

    it('runs the filters of a worktree only as far as its own config allows', async () => {
      const repo = sandbox.repository('filtered', { 'a.txt': 'a\n', '.gitattributes': '*.txt filter=spy\n' })
      const copy = join(sandbox.base, 'filtered-copy')
      sandbox.git(repo, 'worktree', 'add', '--quiet', '--detach', copy)
      sandbox.git(repo, 'config', 'extensions.worktreeConfig', 'true')
      sandbox.git(copy, 'config', '--worktree', 'filter.spy.clean', spy())
      sandbox.write(join(copy, 'a.txt'), 'b\n')
      // The way it is made: git itself does run the filter here.
      sandbox.git(copy, 'status', '--porcelain')
      expect(existsSync(marker())).toBe(true)
      rmSync(marker())
      const opened = await app.open(repo)

      await expect(changes(copy, opened)).resolves.toBe(1)

      expect(existsSync(marker())).toBe(false)
    })

    it('counts, opens and measures worktrees that point back, however the paths are written', async () => {
      const relative = join(sandbox.base, 'relative')
      sandbox.git(root, 'worktree', 'add', '--quiet', '--relative-paths', '--detach', relative)
      // Through a link, as /tmp is one on a Mac.
      const link = join(sandbox.base, 'link')
      symlinkSync(sandbox.folder('real'), link)
      const linked = join(link, 'wt')
      sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', linked)
      sandbox.write(join(relative, 'a.txt'), 'changed\n')

      await expect(changes(relative)).resolves.toBe(1)
      const listed = (await worktreesOf()).map((each) => each.folder)
      expect(listed).toHaveLength(3)
      await expect(changes(root)).resolves.toBe(0)
      for (const folder of listed.filter((each) => each !== root)) {
        await expect(changes(folder), folder).resolves.not.toBeNull()
      }
      await expect(app.invoke(gitWorktreesChannels.open, project.id, relative)).resolves.toMatchObject({
        status: 'opened',
      })
    })

    it('trusts the main folder, also from a project that is a linked worktree itself', async () => {
      const copy = join(sandbox.base, 'copy')
      sandbox.git(root, 'worktree', 'add', '--quiet', '-b', 'side', copy)
      const inCopy = await app.open(copy)
      sandbox.write(join(root, 'a.txt'), 'changed\n')

      await expect(changes(root, inCopy)).resolves.toBe(1)
      await expect(changes(copy, inCopy)).resolves.toBe(0)
      await expect(
        app.invoke(gitWorktreesChannels.open, inCopy.id, root),
      ).resolves.toMatchObject({ status: 'opened' })
    })
  })

  it('takes only strings', async () => {
    for (const channel of Object.values(gitWorktreesChannels)) {
      expect(app.handlers.has(channel), channel).toBe(true)
      await expect(app.invoke(channel, 1)).rejects.toThrow('Invalid arguments')
      await expect(app.invoke(channel), channel).rejects.toThrow('Invalid arguments')
    }
    await expect(app.invoke(gitWorktreesChannels.list, project.id, 'extra')).rejects.toThrow(
      'Invalid arguments',
    )
  })
})
