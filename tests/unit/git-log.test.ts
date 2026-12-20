import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GitStatus } from '../../src/shared/git'
import {
  gitLogChannels,
  logPageSize,
  maxCommitFiles,
  type CommitResult,
  type LogPage,
  type LogResult,
} from '../../src/shared/git-log'
import { resolve as writeOut } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'

describe('the history of the current branch', () => {
  let sandbox: Sandbox
  let app: GitApp
  beforeEach(() => {
    sandbox = createSandbox()
    app = createGitApp(sandbox)
  })
  afterEach(() => {
    app.dispose()
    sandbox.dispose()
  })

  /** The results as the German UI shows them: the text of a failure written out in words. */
  const readLog = async (
    project: Project,
    options: { head?: string | null; skip?: number; count?: number } = {},
  ): Promise<LogResult> => {
    const result = (await app.invoke(gitLogChannels.read, {
      projectId: project.id,
      head: options.head ?? null,
      skip: options.skip ?? 0,
      count: options.count ?? logPageSize,
    })) as LogResult
    return result.kind === 'failed' ? { ...result, detail: writeOut('de', result.detail) } : result
  }

  const page = async (project: Project, options = {}): Promise<LogPage> => {
    const result = await readLog(project, options)
    if (result.kind !== 'commits') throw new Error(`Not a page: ${JSON.stringify(result)}`)
    return result
  }

  const readCommit = async (project: Project, commit: string): Promise<CommitResult> => {
    const result = (await app.invoke(gitLogChannels.commit, {
      projectId: project.id,
      commit,
    })) as CommitResult
    return result.kind === 'failed' ? { ...result, detail: writeOut('de', result.detail) } : result
  }

  const detail = async (project: Project, commit: string) => {
    const result = await readCommit(project, commit)
    if (result.kind !== 'commit') throw new Error(`Not a commit: ${JSON.stringify(result)}`)
    return result
  }

  const commitAll = (root: string, message: string): string => {
    sandbox.git(root, 'add', '--all')
    sandbox.git(root, 'commit', '--quiet', '--allow-empty', `--message=${message}`)
    return sandbox.git(root, 'rev-parse', 'HEAD')
  }

  /** A bare repository as `origin`, with the branch pushed and tracked. */
  const addRemote = (root: string): string => {
    const bare = sandbox.folder(`${basename(root)}-remote.git`)
    sandbox.git(bare, 'init', '--quiet', '--bare', '--initial-branch=main')
    sandbox.git(root, 'remote', 'add', 'origin', bare)
    sandbox.git(root, 'push', '--quiet', '--set-upstream', 'origin', 'main')
    return bare
  }

  const statusOf = async (project: Project): Promise<GitStatus> => app.status(project)

  describe('the commits', () => {
    it('lists the newest first, with id, subject, author, time and parents', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      const second = commitAll(root, 'Second')
      const project = await app.open(root)

      const { commits, hasMore, head, branch } = await page(project)
      expect(branch).toBe('main')
      expect(head).toBe(second)
      expect(hasMore).toBe(false)
      expect(commits.map(({ id, subject, parents, author }) => [id, subject, parents, author])).toEqual([
        [second, 'Second', 1, 'Test'],
        [sandbox.git(root, 'rev-parse', 'HEAD~1'), 'init', 0, 'Test'],
      ])
      expect(commits[0]?.time).toBe(Number(sandbox.git(root, 'log', '-1', '--format=%at')))
    })

    it('reads pages, and says whether there are more', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      for (let n = 1; n <= 6; n++) commitAll(root, `c${n}`)
      const project = await app.open(root)

      const first = await page(project, { count: 3 })
      expect(first.commits.map((commit) => commit.subject)).toEqual(['c6', 'c5', 'c4'])
      expect(first.hasMore).toBe(true)
      const second = await page(project, { count: 3, skip: 3, head: first.head })
      expect(second.commits.map((commit) => commit.subject)).toEqual(['c3', 'c2', 'c1'])
      expect(second.hasMore).toBe(true)
      const last = await page(project, { count: 3, skip: 6, head: first.head })
      expect(last.commits.map((commit) => commit.subject)).toEqual(['init'])
      expect(last.hasMore).toBe(false)
    })

    it('keeps reading from the commit it was given, also after HEAD has moved on', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      for (let n = 1; n <= 4; n++) commitAll(root, `c${n}`)
      const project = await app.open(root)
      const first = await page(project, { count: 2 })

      commitAll(root, 'newer')
      const next = await page(project, { count: 2, skip: 2, head: first.head })
      expect(next.head).toBe(first.head)
      expect(next.commits.map((commit) => commit.subject)).toEqual(['c2', 'c1'])
      expect((await page(project, { count: 1 })).commits[0]?.subject).toBe('newer')
    })

    it('does not take a branch that is named like hex digits for a commit', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      const first = sandbox.git(root, 'rev-parse', 'HEAD')
      commitAll(root, 'second')
      sandbox.git(root, 'branch', 'dead', first)
      const project = await app.open(root)

      expect(await readLog(project, { head: 'dead' })).toEqual({
        kind: 'failed',
        detail: 'Dieser Commit ist nicht mehr da.',
      })
    })

    it('shows the first line of a long or multi-line message, and cuts a huge one off', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      commitAll(root, 'Subject line\n\nBody line one\nBody line two')
      commitAll(root, 'x'.repeat(3000))
      const project = await app.open(root)

      const { commits } = await page(project)
      expect(commits[0]?.subject).toHaveLength(501)
      expect(commits[0]?.subject.endsWith('…')).toBe(true)
      expect(commits[1]?.subject).toBe('Subject line')
      const full = await detail(project, commits[1]?.id ?? '')
      expect(full.message).toBe('Subject line\n\nBody line one\nBody line two')
    })

    it('keeps a subject that contains separators and unusual characters whole', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      commitAll(root, '[FEATURE] A - b\u001f c \\ "d" 日本 😀')
      const project = await app.open(root)

      expect((await page(project)).commits[0]?.subject).toBe('[FEATURE] A - b\u001f c \\ "d" 日本 😀')
    })

    it('marks a merge by its two parents, and the first commit by none', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      sandbox.git(root, 'switch', '--quiet', '--create', 'side')
      commitAll(root, 'on side')
      sandbox.git(root, 'switch', '--quiet', 'main')
      commitAll(root, 'on main')
      sandbox.git(root, 'merge', '--quiet', '--no-ff', '--message=Merge side', 'side')
      const project = await app.open(root)

      const { commits } = await page(project)
      expect(commits.map((commit) => [commit.subject, commit.parents])).toEqual([
        ['Merge side', 2],
        ['on main', 1],
        ['on side', 1],
        ['init', 0],
      ])
      // The ids of the parents, for the lines of the history: the branch itself first.
      const [merge, onMain, onSide, init] = commits
      expect(merge?.parentIds).toEqual([onMain?.id, onSide?.id])
      expect(onMain?.parentIds).toEqual([init?.id])
      expect(init?.parentIds).toEqual([])
    })

    it('reads a project in a folder of a larger repository, and its whole history', async () => {
      const root = sandbox.repository('r', { 'app/a.txt': 'a\n', 'other/b.txt': 'b\n' })
      commitAll(root, 'in other')
      sandbox.write(join(root, 'other/c.txt'), 'c\n')
      commitAll(root, 'in other again')
      const project = await app.open(join(root, 'app'))

      expect((await page(project)).commits.map((commit) => commit.subject)).toEqual([
        'in other again',
        'in other',
        'init',
      ])
    })
  })

  describe('the refs at the commits (IDE-69)', () => {
    const refsOf = (commits: LogPage['commits']) =>
      commits.map((commit) => commit.refs.map(({ kind, name, head }) => [kind, name, head]))

    it('shows HEAD with its branch, the remote branch, and no origin/HEAD', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      addRemote(root)
      sandbox.git(root, 'remote', 'set-head', 'origin', 'main')
      commitAll(root, 'local one')
      const project = await app.open(root)

      expect(sandbox.git(root, 'branch', '--all')).toContain('remotes/origin/HEAD')
      expect(refsOf((await page(project)).commits)).toEqual([
        [['branch', 'main', true]],
        [['remote', 'origin/main', false]],
      ])
    })

    it('shows light and annotated tags at the commit they point at', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      sandbox.git(root, 'tag', 'v0.1.0')
      commitAll(root, 'second')
      sandbox.git(root, 'tag', '--annotate', '--message=Release', 'v1.0.0')
      const project = await app.open(root)

      expect(refsOf((await page(project)).commits)).toEqual([
        [
          ['branch', 'main', true],
          ['tag', 'v1.0.0', false],
        ],
        [['tag', 'v0.1.0', false]],
      ])
    })

    it('gives a detached HEAD a label of its own, and keeps the branch that is at the commit', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      commitAll(root, 'second')
      sandbox.git(root, 'checkout', '--quiet', '--detach', 'HEAD~1')
      const project = await app.open(root)

      const { commits, branch } = await page(project)
      expect(branch).toBeNull()
      expect(refsOf(commits)).toEqual([[['detached', 'HEAD', true]]])
    })

    it('keeps names with slashes, other branches and a branch named like a remote', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      sandbox.git(root, 'branch', 'feature/IDE-69/labels')
      sandbox.git(root, 'branch', 'origin/main')
      sandbox.git(root, 'tag', 'release/2026,12')
      const project = await app.open(root)

      expect(refsOf((await page(project)).commits)[0]).toEqual([
        ['branch', 'main', true],
        ['tag', 'release/2026,12', false],
        ['branch', 'feature/IDE-69/labels', false],
        ['branch', 'origin/main', false],
      ])
    })

    it('lists refs only at the commits of the branch, not those that point elsewhere', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      sandbox.git(root, 'switch', '--quiet', '--create', 'side')
      commitAll(root, 'on side')
      sandbox.git(root, 'tag', 'on-side')
      sandbox.git(root, 'switch', '--quiet', 'main')
      const project = await app.open(root)

      const { commits } = await page(project)
      expect(commits.map((commit) => commit.subject)).toEqual(['init'])
      expect(refsOf(commits)).toEqual([[['branch', 'main', true]]])
    })

    it('reads the refs on later pages, too, and for many refs at one commit', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      sandbox.git(root, 'tag', 'first')
      for (let n = 1; n <= 3; n++) commitAll(root, `c${n}`)
      for (let n = 1; n <= 12; n++) sandbox.git(root, 'tag', `many-${n}`)
      const project = await app.open(root)

      const first = await page(project, { count: 2 })
      const next = await page(project, { count: 2, skip: 2, head: first.head })
      expect(next.commits.map((commit) => commit.subject)).toEqual(['c1', 'init'])
      expect(next.commits[1]?.refs.map(({ name }) => name)).toEqual(['first'])
      expect(first.commits[0]?.refs).toHaveLength(13)
    })

    it('has no refs for a commit that no ref points at', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      commitAll(root, 'second')
      const project = await app.open(root)

      expect(refsOf((await page(project)).commits)[1]).toEqual([])
    })
  })

  describe('which commits are unpushed', () => {
    it('marks what the upstream does not have, and counts it as the status does', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      addRemote(root)
      commitAll(root, 'local one')
      commitAll(root, 'local two')
      const project = await app.open(root)

      const result = await page(project)
      expect(result.upstream).toEqual({ kind: 'tracking', name: 'origin/main' })
      expect(result.marked).toBe(true)
      expect(result.ahead).toBe(2)
      expect(result.commits.map((commit) => [commit.subject, commit.unpushed])).toEqual([
        ['local two', true],
        ['local one', true],
        ['init', false],
      ])
      const status = await statusOf(project)
      expect(status.kind === 'repository' && status.upstream?.ahead).toBe(result.ahead)
    })

    it('counts nothing as ahead when everything is pushed', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      addRemote(root)
      const project = await app.open(root)

      const result = await page(project)
      expect(result.ahead).toBe(0)
      expect(result.commits.some((commit) => commit.unpushed)).toBe(false)
    })

    it('marks the commits of a merge that the server does not have, but not what it brought in', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      const bare = addRemote(root)
      const clone = join(sandbox.folder('other'), 'clone')
      sandbox.git(sandbox.base, 'clone', '--quiet', bare, clone)
      sandbox.write(join(clone, 'theirs.txt'), 't\n')
      commitAll(clone, 'from the server')
      sandbox.git(clone, 'push', '--quiet', 'origin', 'main')
      sandbox.write(join(root, 'mine.txt'), 'm\n')
      commitAll(root, 'local')
      sandbox.git(root, 'pull', '--quiet', '--no-rebase', '--no-edit')
      const project = await app.open(root)

      const result = await page(project)
      const marks = new Map(result.commits.map((commit) => [commit.subject, commit.unpushed]))
      expect(result.commits).toHaveLength(4)
      expect(marks.get('local')).toBe(true)
      expect(marks.get('from the server')).toBe(false)
      expect(marks.get('init')).toBe(false)
      // The merge itself is new to the server, and has two parents.
      expect(result.commits.filter((commit) => commit.parents === 2 && commit.unpushed)).toHaveLength(1)
      expect(result.ahead).toBe(2)
      const status = await statusOf(project)
      expect(status.kind === 'repository' && status.upstream?.ahead).toBe(2)
    })

    it('agrees with the status after a push, and after a rebase', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      addRemote(root)
      commitAll(root, 'one')
      const project = await app.open(root)
      expect((await page(project)).ahead).toBe(1)

      sandbox.git(root, 'push', '--quiet')
      expect((await page(project)).ahead).toBe(0)
      commitAll(root, 'two')
      sandbox.git(root, 'commit', '--quiet', '--amend', '--allow-empty', '--message=two, amended')
      const result = await page(project)
      expect(result.ahead).toBe(1)
      expect(result.commits[0]?.unpushed).toBe(true)
      const status = await statusOf(project)
      expect(status.kind === 'repository' && status.upstream?.ahead).toBe(1)
    })

    it('marks nothing without an upstream, and says so', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      commitAll(root, 'two')
      const project = await app.open(root)

      const result = await page(project)
      expect(result.upstream).toEqual({ kind: 'none' })
      expect(result.marked).toBe(false)
      expect(result.ahead).toBeNull()
      expect(result.commits.some((commit) => commit.unpushed)).toBe(false)
    })

    it('marks nothing when the upstream is gone, and names it', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      addRemote(root)
      commitAll(root, 'two')
      sandbox.git(root, 'update-ref', '-d', 'refs/remotes/origin/main')
      const project = await app.open(root)

      const result = await page(project)
      expect(result.upstream).toEqual({ kind: 'gone', name: 'origin/main' })
      expect(result.marked).toBe(false)
      expect(result.ahead).toBeNull()
      const status = await statusOf(project)
      expect(status.kind === 'repository' && status.upstream?.ahead).toBeNull()
    })

    it('names the branch right when a tag has the same name, and marks what is unpushed (IDE-151)', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      addRemote(root)
      sandbox.git(root, 'tag', 'main')
      commitAll(root, 'two')
      const project = await app.open(root)

      const result = await page(project)

      // `symbolic-ref --short` prints "heads/main" here, and no upstream is found under that name.
      expect(result.branch).toBe('main')
      expect(result.upstream).toEqual({ kind: 'tracking', name: 'origin/main' })
      expect(result.commits.map((commit) => [commit.subject, commit.unpushed])).toEqual([
        ['two', true],
        ['init', false],
      ])
    })

    it('has no branch and no upstream while HEAD is detached', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      addRemote(root)
      commitAll(root, 'two')
      sandbox.git(root, 'switch', '--quiet', '--detach', 'HEAD~1')
      const project = await app.open(root)

      const result = await page(project)
      expect(result.branch).toBeNull()
      expect(result.upstream).toEqual({ kind: 'none' })
      expect(result.marked).toBe(false)
      expect(result.commits.map((commit) => commit.subject)).toEqual(['init'])
    })
  })

  describe('without a history', () => {
    it('says so for a repository without a commit', async () => {
      const root = sandbox.repository('r')
      const project = await app.open(root)

      expect(await readLog(project)).toEqual({ kind: 'empty', branch: 'main' })
    })

    it('says so for a folder without a repository', async () => {
      const project = await app.open(sandbox.folder('plain'))

      expect(await readLog(project)).toEqual({ kind: 'no-repository' })
      expect(await readCommit(project, 'abcdef0')).toEqual({
        kind: 'failed',
        detail: 'Kein Git-Repository.',
      })
    })
  })

  describe('a commit that is stored in another encoding (IDE-151)', () => {
    it('reads its message and author as the text they are', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      // A commit as an old client stores it: ISO-8859-1 bytes, with an "encoding" header.
      const person = 'J\xfcrgen <j@example.invalid> 1700000000 +0100'
      const stored = Buffer.from(
        [
          `tree ${sandbox.git(root, 'rev-parse', 'HEAD^{tree}')}`,
          `parent ${sandbox.git(root, 'rev-parse', 'HEAD')}`,
          `author ${person}`,
          `committer ${person}`,
          'encoding ISO-8859-1',
          '',
          'Gr\xfc\xdfe aus K\xf6ln',
          '',
        ].join('\n'),
        'latin1',
      )
      const id = execFileSync('git', ['-C', root, 'hash-object', '-t', 'commit', '-w', '--stdin'], {
        env: sandbox.env,
        input: stored,
        encoding: 'utf8',
      }).trim()
      sandbox.git(root, 'update-ref', 'HEAD', id)
      const project = await app.open(root)

      const result = await detail(project, id)

      expect(result.message).toBe('Grüße aus Köln')
      expect(result.author).toBe('Jürgen')
      expect(result.parents).toEqual([sandbox.git(root, 'rev-parse', 'HEAD~1')])
    })
  })

  describe('the files of a commit', () => {
    it('lists what a commit added, changed, deleted and renamed, as paths of the project', async () => {
      const root = sandbox.repository('r', {
        'keep.txt': 'keep\n',
        'change.txt': 'old\n',
        'gone.txt': 'gone\n',
        'old-name.txt': 'a long enough text to be recognised as the same file\nline 2\nline 3\n',
      })
      sandbox.write(join(root, 'change.txt'), 'new\n')
      sandbox.write(join(root, 'dir/added.txt'), 'added\n')
      sandbox.git(root, 'rm', '--quiet', 'gone.txt')
      sandbox.git(root, 'mv', 'old-name.txt', 'new-name.txt')
      const id = commitAll(root, 'Many')
      const project = await app.open(root)

      const result = await detail(project, id)
      expect(result.files).toEqual([
        { path: join(root, 'change.txt'), originalPath: null, kind: 'modified' },
        { path: join(root, 'dir/added.txt'), originalPath: null, kind: 'added' },
        { path: join(root, 'gone.txt'), originalPath: null, kind: 'deleted' },
        { path: join(root, 'new-name.txt'), originalPath: join(root, 'old-name.txt'), kind: 'renamed' },
      ])
      expect([result.total, result.outside, result.parentMissing]).toEqual([5 - 1, 0, false])
    })

    it('lists every file of the first commit as added', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n', 'src/b.txt': 'b\n' })
      const project = await app.open(root)
      const { commits } = await page(project)

      const result = await detail(project, commits[0]?.id ?? '')
      expect(result.parents).toEqual([])
      expect(result.files.map((file) => [file.path, file.kind])).toEqual([
        [join(root, 'a.txt'), 'added'],
        [join(root, 'src/b.txt'), 'added'],
      ])
    })

    it('compares a merge with its first parent', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      sandbox.git(root, 'switch', '--quiet', '--create', 'side')
      sandbox.write(join(root, 'side.txt'), 's\n')
      commitAll(root, 'on side')
      sandbox.git(root, 'switch', '--quiet', 'main')
      sandbox.write(join(root, 'main.txt'), 'm\n')
      commitAll(root, 'on main')
      sandbox.git(root, 'merge', '--quiet', '--no-ff', '--message=Merge side', 'side')
      const project = await app.open(root)
      const { commits } = await page(project)

      const result = await detail(project, commits[0]?.id ?? '')
      expect(result.parents).toHaveLength(2)
      expect(result.files.map((file) => [file.path, file.kind])).toEqual([
        [join(root, 'side.txt'), 'added'],
      ])
    })

    it('says that a commit without changes has no files', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      const id = commitAll(root, 'empty')
      const project = await app.open(root)

      expect(await detail(project, id)).toMatchObject({ files: [], total: 0, outside: 0 })
    })

    it('lists only what is below the project, and counts the rest', async () => {
      const root = sandbox.repository('r', { 'app/a.txt': 'a\n', 'other/b.txt': 'b\n' })
      sandbox.write(join(root, 'app/a.txt'), 'a2\n')
      sandbox.write(join(root, 'other/b.txt'), 'b2\n')
      sandbox.write(join(root, 'top.txt'), 't\n')
      const id = commitAll(root, 'Everywhere')
      const project = await app.open(join(root, 'app'))

      const result = await detail(project, id)
      expect(result.files).toEqual([
        { path: join(root, 'app/a.txt'), originalPath: null, kind: 'modified' },
      ])
      expect([result.total, result.outside]).toEqual([3, 2])
    })

    it('treats a file that moves into the project as new, and one that leaves it as deleted', async () => {
      const text = 'a long enough text to be recognised as the same file\nline 2\nline 3\n'
      const root = sandbox.repository('r', { 'app/in.txt': text, 'other/out.txt': `${text}x\n` })
      sandbox.git(root, 'mv', 'app/in.txt', 'other/in-moved.txt')
      sandbox.git(root, 'mv', 'other/out.txt', 'app/out-moved.txt')
      const id = commitAll(root, 'Swap')
      const project = await app.open(join(root, 'app'))

      const result = await detail(project, id)
      expect(result.files).toHaveLength(2)
      expect(result.files).toContainEqual({
        path: join(root, 'app/in.txt'),
        originalPath: null,
        kind: 'deleted',
      })
      expect(result.files).toContainEqual({
        path: join(root, 'app/out-moved.txt'),
        originalPath: null,
        kind: 'added',
      })
    })

    it('lists no more than the limit, and counts all', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      for (let n = 0; n < maxCommitFiles + 5; n++) sandbox.write(join(root, `f/${n}.txt`), 'x\n')
      const id = commitAll(root, 'Many files')
      const project = await app.open(root)

      const result = await detail(project, id)
      expect(result.files).toHaveLength(maxCommitFiles)
      expect(result.total).toBe(maxCommitFiles + 5)
    })

    it('cannot list the files of a commit whose parent is missing, but has its message', async () => {
      const source = sandbox.repository('source', { 'a.txt': 'a\n' })
      commitAll(source, 'two')
      const shallow = join(sandbox.folder('shallow-base'), 'clone')
      const from = `file://${source}`
      sandbox.git(sandbox.base, 'clone', '--quiet', '--no-local', '--depth=1', from, shallow)
      const project = await app.open(shallow)
      const { commits } = await page(project)
      const id = commits[0]?.id ?? ''
      // The history ends here, as far as `log` knows.
      expect(commits.map((commit) => [commit.subject, commit.parents])).toEqual([['two', 0]])

      const result = await detail(project, id)
      expect(result).toMatchObject({ kind: 'commit', message: 'two', files: [], parentMissing: true })
    })

    it('says that a commit is not there', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      const project = await app.open(root)

      expect(await readCommit(project, 'abcdef0123')).toEqual({ kind: 'missing' })
    })

    it('does not take a branch that is named like hex digits for a commit', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      sandbox.git(root, 'branch', 'dead')
      const project = await app.open(root)

      expect(await readCommit(project, 'dead')).toEqual({ kind: 'missing' })
    })
  })

  describe('what it runs', () => {
    it('only takes hex digits for a commit, and numbers for the page', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      const project = await app.open(root)
      const ask = (channel: string, request: object) =>
        app.invoke(channel, { projectId: project.id, ...request })

      for (const commit of ['--output=/tmp/x', 'HEAD', 'main', 'abc', 'g'.repeat(40), '']) {
        await expect(ask(gitLogChannels.commit, { commit })).rejects.toThrow('Invalid arguments')
        await expect(
          ask(gitLogChannels.read, { head: commit, skip: 0, count: 10 }),
        ).rejects.toThrow('Invalid arguments')
      }
      for (const bad of [{ skip: -1 }, { skip: 1.5 }, { count: 0 }, { count: 1_000_000 }]) {
        await expect(
          ask(gitLogChannels.read, { head: null, skip: 0, count: 10, ...bad }),
        ).rejects.toThrow('Invalid arguments')
      }
    })

    it('runs no program that the repository names: no signature check, no diff program', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a\n' })
      const marker = join(sandbox.base, 'ran')
      const program = join(sandbox.base, 'program.sh')
      writeFileSync(program, `#!/bin/sh\ntouch ${marker}\nexit 1\n`)
      chmodSync(program, 0o755)
      // A commit with a signature header, which `log.showSignature` would have checked.
      const tree = sandbox.git(root, 'rev-parse', 'HEAD^{tree}')
      const parent = sandbox.git(root, 'rev-parse', 'HEAD')
      const object = [
        `tree ${tree}`,
        `parent ${parent}`,
        'author Test <test@example.invalid> 1700000000 +0000',
        'committer Test <test@example.invalid> 1700000000 +0000',
        'gpgsig -----BEGIN PGP SIGNATURE-----',
        ' ',
        ' AAAA',
        ' -----END PGP SIGNATURE-----',
        '',
        'signed',
        '',
      ].join('\n')
      const file = sandbox.write(join(sandbox.base, 'commit-object'), object)
      const id = sandbox.git(root, 'hash-object', '-t', 'commit', '-w', file)
      sandbox.git(root, 'update-ref', 'refs/heads/main', id)
      sandbox.write(join(root, 'a.txt'), 'changed\n')
      for (const [key, value] of [
        ['log.showSignature', 'true'],
        ['gpg.program', program],
        ['gpg.ssh.program', program],
        ['diff.external', program],
        ['diff.a.textconv', program],
        ['core.fsmonitor', program],
        ['core.pager', program],
      ] as const) {
        sandbox.git(root, 'config', key, value)
      }
      sandbox.write(join(root, '.gitattributes'), '* diff=a\n')
      const project = await app.open(root)

      const result = await page(project)
      expect(result.commits[0]?.subject).toBe('signed')
      const files = await detail(project, id)
      expect(files.files).toEqual([])
      expect(existsSync(marker)).toBe(false)
    })
  })

  describe('in a large repository', () => {
    it('reads a page without reading the whole history', { timeout: 120_000 }, async () => {
      const root = sandbox.repository('big')
      const count = 100_000
      const lines: string[] = []
      for (let n = 1; n <= count; n++) {
        lines.push('commit refs/heads/main', `mark :${n}`)
        lines.push('committer Test <test@example.invalid> ' + (1_600_000_000 + n) + ' +0000')
        const message = `commit ${n}`
        lines.push(`data ${message.length}`, message)
        if (n > 1) lines.push(`from :${n - 1}`)
        lines.push('')
      }
      execFileSync('git', ['-C', root, 'fast-import', '--quiet'], {
        env: sandbox.env,
        input: lines.join('\n'),
        maxBuffer: 1 << 28,
      })
      const project = await app.open(root)

      const started = performance.now()
      const first = await page(project)
      const elapsed = performance.now() - started
      expect(first.commits.map((commit) => commit.subject).slice(0, 2)).toEqual([
        `commit ${count}`,
        `commit ${count - 1}`,
      ])
      expect(first.commits).toHaveLength(logPageSize)
      expect(first.hasMore).toBe(true)
      expect(elapsed).toBeLessThan(2000)

      const deep = await page(project, { skip: 90_000, head: first.head })
      expect(deep.commits[0]?.subject).toBe(`commit ${count - 90_000}`)
    })
  })
})
