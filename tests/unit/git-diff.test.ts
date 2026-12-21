import {
  chmodSync,
  existsSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { Chunk } from '@codemirror/merge'
import { Text } from '@codemirror/state'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { diffByLines } from '../../src/renderer/src/git/diff-lines'
import {
  gitDiffChannels,
  maxDiffBytes,
  maxDiffLines,
  type DiffResult,
} from '../../src/shared/git-diff'
import { resolve as writeOut } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onMac, onWindows } from './mac-only'

describe('comparing both sides of a change', () => {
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

  /** The result as the German UI shows it: the text of a failure written out in words. */
  const read = async (request: unknown): Promise<DiffResult> => {
    const result = (await app.invoke(gitDiffChannels.read, request)) as DiffResult
    return result.kind === 'failed' ? { ...result, detail: writeOut('de', result.detail) } : result
  }

  /** The file on disk against the last commit. Paths are below the project. */
  const working = (project: Project, path: string, original: string | null = null) =>
    read({
      kind: 'working-tree',
      projectId: project.id,
      path: join(project.root, path),
      originalPath: original === null ? null : join(project.root, original),
    })

  /** A file as a commit changed it. */
  const inCommit = (
    project: Project,
    commit: string,
    path: string,
    original: string | null = null,
  ) =>
    read({
      kind: 'commit',
      projectId: project.id,
      commit,
      path: join(project.root, path),
      originalPath: original === null ? null : join(project.root, original),
    })

  const compared = (
    before: string | null,
    after: string | null,
    notes: unknown[] = [],
    onDisk = after !== null,
  ) => ({ kind: 'compared', before, after, notes, onDisk })

  const commitAll = (root: string, message = 'next'): string => {
    sandbox.git(root, 'add', '--all')
    sandbox.git(root, 'commit', '--quiet', `--message=${message}`)
    return sandbox.git(root, 'rev-parse', 'HEAD')
  }

  const sample = { 'a.txt': 'one\ntwo\nthree\nfour\nfive\n', 'src/b.txt': 'b\n' }

  describe('of the file on disk', () => {
    it('gives the committed and the current text of a changed file, staged or not', async () => {
      const root = sandbox.repository('r', sample)
      sandbox.write(join(root, 'a.txt'), 'one\n2\n')
      sandbox.write(join(root, 'src/b.txt'), 'staged\n')
      sandbox.git(root, 'add', 'src/b.txt')
      sandbox.write(join(root, 'src/b.txt'), 'disk\n')
      const project = await app.open(root)

      expect(await working(project, 'a.txt')).toEqual(compared(sample['a.txt'], 'one\n2\n'))
      expect(await working(project, 'src/b.txt')).toEqual(compared('b\n', 'disk\n'))
    })

    it('has no left side for a new file, and no right side for a deleted one', async () => {
      const root = sandbox.repository('r', sample)
      sandbox.write(join(root, 'new/untracked.txt'), 'u\n')
      sandbox.write(join(root, 'staged.txt'), 's\n')
      sandbox.git(root, 'add', 'staged.txt')
      rmSync(join(root, 'a.txt'))
      rmSync(join(root, 'src'), { recursive: true })
      const project = await app.open(root)

      expect(await working(project, 'new/untracked.txt')).toEqual(compared(null, 'u\n'))
      expect(await working(project, 'staged.txt')).toEqual(compared(null, 's\n'))
      expect(await working(project, 'a.txt')).toEqual(compared(sample['a.txt'], null))
      expect(await working(project, 'src/b.txt')).toEqual(compared('b\n', null))
    })

    it('compares a renamed file with what it was under its old name', async () => {
      const root = sandbox.repository('r', sample)
      sandbox.git(root, 'mv', 'a.txt', 'moved.txt')
      const project = await app.open(root)

      expect(await working(project, 'moved.txt', 'a.txt')).toEqual(
        compared(sample['a.txt'], sample['a.txt']),
      )

      sandbox.write(join(root, 'moved.txt'), `${sample['a.txt']}six\n`)
      expect(await working(project, 'moved.txt', 'a.txt')).toEqual(
        compared(sample['a.txt'], `${sample['a.txt']}six\n`),
      )
    })

    it('finds the old content of a file that was renamed and then deleted', async () => {
      const root = sandbox.repository('r', sample)
      sandbox.git(root, 'mv', 'a.txt', 'moved.txt')
      rmSync(join(root, 'moved.txt'))
      const project = await app.open(root)

      // The list calls it deleted, and names no old path.
      expect(await working(project, 'moved.txt')).toEqual(compared(sample['a.txt'], null))
    })

    it('shows a conflict as the last commit against the file with its markers', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'base\n' })
      sandbox.git(root, 'switch', '--quiet', '--create', 'other')
      sandbox.write(join(root, 'a.txt'), 'theirs\n')
      commitAll(root)
      sandbox.git(root, 'switch', '--quiet', 'main')
      sandbox.write(join(root, 'a.txt'), 'ours\n')
      commitAll(root)
      expect(() => sandbox.git(root, 'merge', '--quiet', 'other')).toThrow()
      const project = await app.open(root)

      const result = await working(project, 'a.txt')
      expect(result).toMatchObject({
        kind: 'compared',
        before: 'ours\n',
        notes: [{ kind: 'conflict' }],
      })
      expect(result.kind === 'compared' && result.after).toMatch(/^<<<<<<< HEAD\nours\n=======/)

      // Solved in favor of our side, but not marked as solved yet: still a conflict.
      sandbox.write(join(root, 'a.txt'), 'ours\n')
      expect(await working(project, 'a.txt')).toEqual(
        compared('ours\n', 'ours\n', [{ kind: 'conflict' }]),
      )
    })

    it('says that there is no change once it is committed or discarded', async () => {
      const root = sandbox.repository('r', sample)
      sandbox.write(join(root, 'a.txt'), 'changed\n')
      sandbox.write(join(root, 'new.txt'), 'n\n')
      const project = await app.open(root)
      expect(await working(project, 'a.txt')).toMatchObject({ kind: 'compared' })

      sandbox.git(root, 'restore', 'a.txt')
      expect(await working(project, 'a.txt')).toEqual({ kind: 'unchanged', onDisk: true })
      rmSync(join(root, 'new.txt'))
      expect(await working(project, 'new.txt')).toEqual({ kind: 'unchanged', onDisk: false })

      sandbox.git(root, 'mv', 'a.txt', 'moved.txt')
      commitAll(root)
      expect(await working(project, 'moved.txt', 'a.txt')).toEqual({
        kind: 'unchanged',
        onDisk: true,
      })
    })

    it('only reads what git lists as changed, never by the pattern or folder of a path', async () => {
      const root = sandbox.repository('r', { ...sample, '.gitignore': 'secret\n' })
      sandbox.write(join(root, 'secret'), 'token\n')
      sandbox.write(join(root, 'src/b.txt'), 'changed\n')
      const project = await app.open(root)

      expect(await working(project, 'secret')).toEqual({ kind: 'unchanged', onDisk: true })
      expect(await working(project, '.git/config')).toEqual({ kind: 'unchanged', onDisk: true })
      // A wildcard is no name on Windows, where it is refused before any look at the disk.
      expect(await working(project, '*.txt')).toMatchObject(
        onWindows ? { kind: 'refused', reason: 'no-access' } : { kind: 'unchanged', onDisk: false },
      )
      expect(await working(project, 'src/[ab].txt')).toEqual({ kind: 'unchanged', onDisk: false })
      // A folder is not a file, whatever lies below it.
      expect(await working(project, 'src')).toEqual({ kind: 'unchanged', onDisk: false })
    })

    it.skipIf(onWindows)('tells a file mode apart (not on Windows: no permission bits)', async () => {
      const root = sandbox.repository('r', { 'run.sh': 'echo\n' })
      chmodSync(join(root, 'run.sh'), 0o755)
      const project = await app.open(root)

      expect(await working(project, 'run.sh')).toEqual(
        compared('echo\n', 'echo\n', [{ kind: 'mode', executable: true }]),
      )
    })

    it.skipIf(onWindows)('says nothing of a mode that git is told to leave alone (IDE-151; not on Windows: no permission bits)', async () => {
      const root = sandbox.repository('r', { 'run.sh': 'echo\n' })
      sandbox.git(root, 'update-index', '--chmod=+x', 'run.sh')
      sandbox.git(root, 'commit', '--quiet', '--message=executable')
      // As on a disk without permission bits: the file looks like a plain one, and git does not mind.
      sandbox.git(root, 'config', 'core.fileMode', 'false')
      chmodSync(join(root, 'run.sh'), 0o644)
      sandbox.write(join(root, 'run.sh'), 'echo changed\n')
      const project = await app.open(root)

      expect(await working(project, 'run.sh')).toEqual(compared('echo\n', 'echo changed\n'))
    })

    it.skipIf(!onMac)('finds a file whose name the disk gives in another Unicode form than git (IDE-151; a Mac does that)', async () => {
      const nfc = 'Ä.txt'
      const nfd = nfc.normalize('NFD')
      const root = sandbox.repository('r', { [nfc]: 'a\n' })
      sandbox.write(join(root, nfc), 'b\n')
      const project = await app.open(root)

      expect(await working(project, nfd)).toEqual(compared('a\n', 'b\n'))
    })

    it('tells apart what only differs in line endings or byte order mark', async () => {
      const root = sandbox.repository('r', {
        'eol.txt': 'a\nb\n',
        'bom.txt': 'a\n',
        'both.txt': 'a\nb\n',
      })
      sandbox.write(join(root, 'eol.txt'), 'a\r\nb\r\n')
      sandbox.write(join(root, 'bom.txt'), '﻿a\n')
      sandbox.write(join(root, 'both.txt'), 'a\r\nc\r\n')
      const project = await app.open(root)
      const endings = { kind: 'line-endings', before: 'lf', after: 'crlf' }

      expect(await working(project, 'eol.txt')).toEqual(compared('a\nb\n', 'a\nb\n', [endings]))
      expect(await working(project, 'bom.txt')).toEqual(
        compared('a\n', 'a\n', [{ kind: 'byte-order-mark', added: true }]),
      )
      expect(await working(project, 'both.txt')).toEqual(compared('a\nb\n', 'a\nc\n', [endings]))
    })

    it('says nothing about line endings where a side has no line break', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'a' })
      sandbox.write(join(root, 'a.txt'), 'a\r\nb')
      const project = await app.open(root)

      expect(await working(project, 'a.txt')).toEqual(compared('a', 'a\nb'))
    })

    it.each([
      ['binary', Buffer.from([1, 0, 2])],
      ['not-utf8', Buffer.from([0x67, 0xfc, 0x6e])],
    ])('refuses a %s file on either side', async (reason, bytes) => {
      const root = sandbox.repository('r', { 'old.dat': 'text\n', 'new.dat': 'x\n' })
      writeFileSync(join(root, 'new.dat'), bytes)
      writeFileSync(join(root, 'old.dat'), bytes)
      const first = commitAll(root)
      writeFileSync(join(root, 'old.dat'), 'text again\n')
      sandbox.write(join(root, 'new.dat'), 'x\n')
      writeFileSync(join(root, 'untracked.dat'), bytes)
      const project = await app.open(root)

      const refused = { kind: 'refused', reason, notes: [], onDisk: true }
      expect(await working(project, 'old.dat')).toEqual(refused)
      expect(await working(project, 'new.dat')).toEqual(refused)
      expect(await working(project, 'untracked.dat')).toEqual(refused)
      expect(await inCommit(project, first, 'old.dat')).toEqual(refused)
    })

    it('keeps the bytes of committed text, also beyond ASCII', async () => {
      const text = 'Grüße — 漢字 🚀\n'
      const root = sandbox.repository('r', { 'ä ö.txt': text })
      sandbox.write(join(root, 'ä ö.txt'), `${text}neu\n`)
      const project = await app.open(root)

      expect(await working(project, 'ä ö.txt')).toEqual(compared(text, `${text}neu\n`))
    })

    it('refuses a side with too many bytes or lines, wherever it is', async () => {
      const big = 'x'.repeat(maxDiffBytes + 1)
      const long = 'x\n'.repeat(maxDiffLines + 1)
      const exact = 'x'.repeat(maxDiffBytes)
      const lines = 'x\n'.repeat(maxDiffLines - 1)
      const root = sandbox.repository('r', { 'big.txt': big, 'long.txt': long, 'ok.txt': 'a\n' })
      sandbox.write(join(root, 'big.txt'), 'small\n')
      sandbox.write(join(root, 'long.txt'), 'short\n')
      sandbox.write(join(root, 'ok.txt'), exact)
      sandbox.write(join(root, 'new-big.txt'), big)
      sandbox.write(join(root, 'new-long.txt'), long)
      sandbox.write(join(root, 'new-ok.txt'), lines)
      const project = await app.open(root)

      const refused = { kind: 'refused', reason: 'too-large', notes: [], onDisk: true }
      for (const path of ['big.txt', 'long.txt', 'new-big.txt', 'new-long.txt']) {
        expect(await working(project, path), path).toEqual(refused)
      }
      expect(await working(project, 'ok.txt')).toMatchObject({ kind: 'compared', after: exact })
      expect(await working(project, 'new-ok.txt')).toMatchObject({ kind: 'compared' })
    }, 20_000)

    it.skipIf(onWindows)('compares a link by where it points, and never follows it (not on Windows: a link target is spelled with backslashes there)', async () => {
      const outside = sandbox.write(join(sandbox.base, 'outside.txt'), 'private\n')
      const root = sandbox.repository('r', sample)
      symlinkSync(outside, join(root, 'link'))
      rmSync(join(root, 'a.txt'))
      symlinkSync('src/b.txt', join(root, 'a.txt'))
      const project = await app.open(root)

      expect(await working(project, 'link')).toEqual(compared(null, outside, [{ kind: 'link' }]))
      expect(await working(project, 'a.txt')).toEqual(
        compared(sample['a.txt'], 'src/b.txt', [{ kind: 'link' }]),
      )
    })

    it('does not read through a folder that has become a link or a file', async () => {
      const outside = sandbox.folder('elsewhere')
      sandbox.write(join(outside, 'b.txt'), 'private\n')
      const root = sandbox.repository('r', sample)
      rmSync(join(root, 'src'), { recursive: true })
      symlinkSync(outside, join(root, 'src'))
      const project = await app.open(root)

      expect(await working(project, 'src/b.txt')).toEqual(compared('b\n', null))

      rmSync(join(root, 'src'))
      sandbox.write(join(root, 'src'), 'a file now\n')
      expect(await working(project, 'src/b.txt')).toEqual(compared('b\n', null))
      expect(await working(project, 'src')).toEqual(compared(null, 'a file now\n'))
    })

    it('does not compare submodules and nested repositories', async () => {
      const library = sandbox.repository('library', { 'l.txt': 'l\n' })
      const root = sandbox.repository('r', sample)
      sandbox.git(
        root,
        '-c',
        'protocol.file.allow=always',
        'submodule',
        'add',
        '--quiet',
        library,
        'lib',
      )
      const added = commitAll(root)
      sandbox.git(join(root, 'lib'), 'commit', '--quiet', '--allow-empty', '--message=moved')
      sandbox.repository('r/nested', { 'n.txt': 'n' })
      const project = await app.open(root)

      expect(await working(project, 'lib')).toMatchObject({ kind: 'refused', reason: 'submodule' })
      expect(await working(project, 'nested')).toMatchObject({ kind: 'refused', reason: 'nested' })
      expect(await inCommit(project, added, 'lib')).toMatchObject({
        kind: 'refused',
        reason: 'submodule',
      })
    })

    it('says that a file is in Git LFS instead of showing the pointer', async () => {
      const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 12\n`
      const root = sandbox.repository('r', { 'data.csv': pointer })
      sandbox.write(join(root, 'data.csv'), 'real,content\n')
      const project = await app.open(root)

      expect(await working(project, 'data.csv')).toMatchObject({ kind: 'refused', reason: 'lfs' })
    })

    it('works in a repository without a commit, and says when there is no repository', async () => {
      const unborn = sandbox.repository('unborn')
      sandbox.write(join(unborn, 'a.txt'), 'a\n')
      const plain = sandbox.folder('plain')
      sandbox.write(join(plain, 'a.txt'), 'a\n')

      expect(await working(await app.open(unborn), 'a.txt')).toEqual(compared(null, 'a\n'))
      expect(await working(await app.open(plain), 'a.txt')).toEqual({
        kind: 'failed',
        detail: 'Kein Git-Repository.',
        onDisk: false,
      })
    })

    it('works for a project below the top of the repository, and in a linked worktree', async () => {
      const root = sandbox.repository('r', { 'packages/web/a.txt': 'a\n', 'top.txt': 't\n' })
      sandbox.write(join(root, 'packages/web/a.txt'), 'changed\n')
      const project = await app.open(join(root, 'packages/web'))
      expect(await working(project, 'a.txt')).toEqual(compared('a\n', 'changed\n'))

      const linked = join(sandbox.base, 'linked')
      sandbox.git(root, 'worktree', 'add', '--quiet', linked, '-b', 'side')
      sandbox.write(join(linked, 'top.txt'), 'in the worktree\n')
      expect(await working(await app.open(linked), 'top.txt')).toEqual(
        compared('t\n', 'in the worktree\n'),
      )
    })
  })

  describe('of a file in a commit', () => {
    it('compares with the parent: changed, added, deleted and renamed', async () => {
      const root = sandbox.repository('r', sample)
      sandbox.write(join(root, 'src/b.txt'), 'second\n')
      sandbox.write(join(root, 'added.txt'), 'added\n')
      sandbox.git(root, 'mv', 'a.txt', 'moved.txt')
      const second = commitAll(root)
      rmSync(join(root, 'added.txt'))
      const third = commitAll(root)
      sandbox.write(join(root, 'src/b.txt'), 'on disk\n')
      const project = await app.open(root)

      expect(await inCommit(project, second, 'src/b.txt')).toEqual(
        compared('b\n', 'second\n', [], true),
      )
      expect(await inCommit(project, second, 'added.txt')).toEqual(
        compared(null, 'added\n', [], false),
      )
      expect(await inCommit(project, third, 'added.txt')).toEqual(compared('added\n', null))
      expect(await inCommit(project, second, 'moved.txt', 'a.txt')).toEqual(
        compared(sample['a.txt'], sample['a.txt'], [], true),
      )
      // An abbreviated id, as the history may show it.
      expect(await inCommit(project, second.slice(0, 7), 'src/b.txt')).toMatchObject({
        after: 'second\n',
      })
    })

    it('says so for a file that the commit did not change', async () => {
      const root = sandbox.repository('r', sample)
      sandbox.write(join(root, 'src/b.txt'), 'second\n')
      const second = commitAll(root)
      const project = await app.open(root)

      expect(await inCommit(project, second, 'a.txt')).toEqual({ kind: 'unchanged', onDisk: true })
      expect(await inCommit(project, second, 'nowhere.txt')).toEqual({
        kind: 'unchanged',
        onDisk: false,
      })
    })

    it('shows everything of the first commit as new', async () => {
      const root = sandbox.repository('r', sample)
      const first = sandbox.git(root, 'rev-parse', 'HEAD')
      const project = await app.open(root)

      expect(await inCommit(project, first, 'a.txt')).toEqual(
        compared(null, sample['a.txt'], [{ kind: 'first-commit' }], true),
      )
    })

    it('compares a merge commit with its first parent', async () => {
      const root = sandbox.repository('r', { 'a.txt': 'base\n' })
      sandbox.git(root, 'switch', '--quiet', '--create', 'other')
      sandbox.write(join(root, 'a.txt'), 'theirs\n')
      commitAll(root)
      sandbox.git(root, 'switch', '--quiet', 'main')
      sandbox.write(join(root, 'mine.txt'), 'mine\n')
      commitAll(root)
      sandbox.git(root, 'merge', '--quiet', '--no-ff', '--no-edit', 'other')
      const merge = sandbox.git(root, 'rev-parse', 'HEAD')
      const project = await app.open(root)

      expect(await inCommit(project, merge, 'a.txt')).toEqual(
        compared('base\n', 'theirs\n', [{ kind: 'merge' }], true),
      )
      // Only the second parent differs here, which does not count.
      expect(await inCommit(project, merge, 'mine.txt')).toEqual({
        kind: 'unchanged',
        onDisk: true,
      })
    })

    it('says that a commit is unknown, also if a branch is named like it', async () => {
      const root = sandbox.repository('r', sample)
      // Hex digits, but a name: git would take it for the branch.
      sandbox.git(root, 'branch', 'cafe1234')
      const project = await app.open(root)

      for (const id of ['cafe1234', 'f'.repeat(40)]) {
        expect(await inCommit(project, id, 'a.txt'), id).toEqual({
          kind: 'failed',
          detail: 'Diesen Commit gibt es nicht.',
          onDisk: true,
        })
      }
    })

    it('does not take a file of a shallow clone for a new one', async () => {
      const source = sandbox.repository('source', sample)
      sandbox.write(join(source, 'a.txt'), 'second\n')
      const second = commitAll(source)
      const clone = join(sandbox.base, 'clone')
      sandbox.git(sandbox.base, 'clone', '--quiet', '--depth=1', `file://${source}`, clone)

      const result = await inCommit(await app.open(clone), second, 'a.txt')

      expect(result.kind).toBe('failed')
    })
  })

  describe('what the page may ask for', () => {
    it.each(['HEAD', 'main', 'HEAD~1', '--help', 'abc', 'abcd^', 'abcd:a.txt', '', 'g'.repeat(40)])(
      'rejects %j as a commit id',
      async (commit) => {
        const root = sandbox.repository('r', sample)
        const project = await app.open(root)

        await expect(inCommit(project, commit, 'a.txt')).rejects.toThrow('Invalid arguments')
      },
    )

    it('rejects anything that is not a complete request', async () => {
      const path = '/p/a'
      const base = { projectId: 'id', path, originalPath: null }
      for (const request of [
        null,
        'a',
        [],
        {},
        { ...base },
        { ...base, kind: 'index' },
        { ...base, kind: 'commit' },
        { ...base, kind: 'commit', commit: 1234 },
        { ...base, kind: 'working-tree', path: 1 },
        { ...base, kind: 'working-tree', originalPath: undefined },
        { ...base, kind: 'working-tree', projectId: null },
      ]) {
        await expect(read(request), JSON.stringify(request)).rejects.toThrow('Invalid arguments')
      }
    })

    it('reads nothing outside of the project, whatever path it names', async () => {
      const root = sandbox.repository('r', sample)
      sandbox.write(join(root, 'a.txt'), 'changed\n')
      const other = sandbox.repository('r-other', { 'o.txt': 'o\n' })
      sandbox.write(join(other, 'o.txt'), 'private\n')
      const project = await app.open(root)
      await app.open(other)
      const refused = { kind: 'refused', reason: 'no-access', notes: [], onDisk: false }
      const ask = (path: string, originalPath: string | null = null) =>
        read({ kind: 'working-tree', projectId: project.id, path, originalPath })

      for (const path of [
        join(other, 'o.txt'),
        `${root}/../r-other/o.txt`,
        `${root}/src/../a.txt`,
        `${root}/`,
        root,
        'a.txt',
        `${root}/a.txt\0x`,
      ]) {
        expect(await ask(path), path).toEqual(refused)
        expect(await ask(join(root, 'a.txt'), path), `original ${path}`).toEqual(refused)
        expect(
          await read({
            kind: 'commit',
            projectId: project.id,
            commit: sandbox.git(root, 'rev-parse', 'HEAD'),
            path,
            originalPath: null,
          }),
          `commit ${path}`,
        ).toEqual(refused)
      }
    })

    it('reads nothing outside of a project below the top of its repository', async () => {
      const root = sandbox.repository('r', { 'web/a.txt': 'a\n', 'secret.txt': 'old\n' })
      sandbox.write(join(root, 'secret.txt'), 'private\n')
      const project = await app.open(join(root, 'web'))

      expect(
        await read({
          kind: 'working-tree',
          projectId: project.id,
          path: join(root, 'secret.txt'),
          originalPath: null,
        }),
      ).toMatchObject({ kind: 'refused', reason: 'no-access' })
    })

    it('rejects for a project that is not open', async () => {
      const root = sandbox.repository('r', sample)
      const project = await app.open(root)
      app.projects.close(project.id)

      await expect(working(project, 'a.txt')).rejects.toThrow('Project is not open')
    })
  })

  describe('looking', () => {
    it('runs no program that the repository names, and writes nothing', async () => {
      const root = sandbox.repository('r', sample)
      sandbox.write(join(root, 'a.txt'), 'second\n')
      const second = commitAll(root)
      const proof = join(sandbox.base, 'ran')
      const program = sandbox.write(
        join(sandbox.base, 'program.sh'),
        `#!/bin/sh\necho "$0 $*" >> '${proof}'\ncat\n`,
      )
      chmodSync(program, 0o755)
      sandbox.write(join(root, '.git/info/attributes'), '* diff=evil filter=evil\n')
      for (const [key, value] of [
        ['diff.external', `${program} external`],
        ['diff.evil.textconv', `${program} textconv`],
        ['diff.evil.command', `${program} command`],
        ['filter.evil.clean', `${program} clean`],
        ['filter.evil.smudge', `${program} smudge`],
        ['filter.evil.required', 'true'],
        ['core.fsmonitor', program],
      ]) {
        sandbox.git(root, 'config', key as string, value as string)
      }
      sandbox.write(join(root, 'a.txt'), 'third\n')
      const index = join(root, '.git/index')
      const { mtimeMs, ino } = statSync(index)
      const project = await app.open(root)

      expect(await working(project, 'a.txt')).toEqual(compared('second\n', 'third\n'))
      expect(await inCommit(project, second, 'a.txt')).toMatchObject({
        before: sample['a.txt'],
        after: 'second\n',
      })

      expect(existsSync(proof)).toBe(false)
      expect(statSync(index)).toMatchObject({ mtimeMs, ino })
    })
  })
})

describe('finding the changed lines', () => {
  /** What the comparison view highlights: per block, the changed lines of both sides. */
  const blocks = (before: string[], after: string[]): [string[], string[]][] => {
    const a = Text.of(before)
    const b = Text.of(after)
    const linesOf = (doc: Text, from: number, to: number): string[] =>
      from === to ? [] : doc.sliceString(from, Math.min(to - 1, doc.length)).split('\n')
    return Chunk.build(a, b, { override: diffByLines }).map((chunk) => [
      linesOf(a, chunk.fromA, chunk.toA),
      linesOf(b, chunk.fromB, chunk.toB),
    ])
  }

  /** Applying the changes to one text must give the other, or the view shows nonsense. */
  const apply = (a: string, b: string): string => {
    let result = ''
    let done = 0
    for (const { fromA, toA, fromB, toB } of diffByLines(a, b)) {
      expect(fromA).toBeGreaterThanOrEqual(done)
      result += a.slice(done, fromA) + b.slice(fromB, toB)
      done = toA
    }
    return result + a.slice(done)
  }

  const numbered = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => `  const value${index} = compute(${index % 17})`)

  it('keeps changes apart in a long file with many of them', () => {
    const before = numbered(3000)
    const after = before.map((line, index) => (index % 100 === 50 ? `${line} // new` : line))

    const found = blocks(before, after)

    expect(found).toHaveLength(30)
    expect(found[0]).toEqual([[before[50]], [after[50]]])
  })

  it('keeps thousands of changes apart in the largest file, and stays quick', () => {
    const before = numbered(maxDiffLines)
    const after = before.map((line, index) => (index % 10 === 1 ? `  changed(${index})` : line))
    const start = performance.now()

    expect(blocks(before, after)).toHaveLength(maxDiffLines / 10)
    expect(performance.now() - start).toBeLessThan(2000)
  }, 30_000)

  it('marks one block instead of freezing when there are too many changes to keep apart', () => {
    const before = numbered(maxDiffLines)
    const after = before.map((line, index) => (index % 2 === 1 ? `  changed(${index})` : line))
    const start = performance.now()
    let said = false

    const changes = diffByLines(before.join('\n'), after.join('\n'), () => (said = true))
    const found = blocks(before, after)

    expect(performance.now() - start).toBeLessThan(2000)
    expect(changes).toHaveLength(1)
    expect(found).toHaveLength(1)
    expect(said).toBe(true)
  }, 30_000)

  it('stays quick with two files that have nothing in common', () => {
    const before = numbered(maxDiffLines)
    const after = before.map((_, index) => `other ${index}`)
    const start = performance.now()

    expect(blocks(before, after)).toHaveLength(1)
    expect(performance.now() - start).toBeLessThan(5000)
  }, 30_000)

  it('keeps changes apart where no line is unique', () => {
    const before = Array.from({ length: 300 }, () => ['{', '  x()', '}', '']).flat()
    const after = [...before]
    after[41] = '  y()'
    after[801] = '  z()'

    expect(blocks(before, after)).toEqual([
      [['  x()'], ['  y()']],
      [['  x()'], ['  z()']],
    ])
  })

  it('finds lines added and removed at the start, in the middle and at the end', () => {
    // With a line break at the end, as files usually have.
    const base = ['a', 'b', 'c', 'd', '']

    expect(blocks(base, ['new', ...base])).toEqual([[[], ['new']]])
    expect(blocks(base, ['a', 'b', 'new', 'c', 'd', ''])).toEqual([[[], ['new']]])
    expect(blocks(base, ['a', 'b', 'c', 'd', 'new', ''])).toEqual([[[], ['new']]])
    expect(blocks(base, ['b', 'c', 'd', ''])).toEqual([[['a'], []]])
    expect(blocks(base, ['a', 'b', 'c', ''])).toEqual([[['d'], []]])
    expect(blocks(base, base)).toEqual([])
  })

  it('always gives changes that turn one text into the other', () => {
    let seed = 7
    const random = (limit: number): number => (seed = (seed * 16807) % 2147483647) % limit
    const words = ['', 'a', 'b', '}', 'return x', 'ä 🚀', '  ']
    const text = (): string =>
      Array.from({ length: random(12) }, () => words[random(words.length)]).join('\n') +
      (random(2) ? '\n' : '')

    for (let round = 0; round < 3000; round++) {
      const a = text()
      const b = text()
      expect(apply(a, b), JSON.stringify([a, b])).toBe(b)
    }
  })

  it('marks what differs within a changed line', () => {
    const before = ['const hours = 24', 'keep', '']
    const after = ['const hours = 48', 'keep', '']

    const [chunk, ...rest] = Chunk.build(Text.of(before), Text.of(after), {
      override: diffByLines,
    })

    expect(rest).toEqual([])
    // What gets underlined, as places within the block: only the number.
    const marked = chunk?.changes.map(({ fromA, toA, fromB, toB }) => [
      before[0]?.slice(fromA, toA),
      after[0]?.slice(fromB, toB),
    ])
    expect(marked).toEqual([['24', '48']])
  })
})
