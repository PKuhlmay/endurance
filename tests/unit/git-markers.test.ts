import { EditorState, Text } from '@codemirror/state'
import { chmodSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { maxOpenBytes } from '../../src/shared/editor'
import { gitMarkersChannels } from '../../src/shared/git-markers'
import type { Project } from '../../src/shared/projects'
import {
  changedBlocks,
  gitLineMarkers,
  setGitBase,
  settleGitLines,
} from '../../src/renderer/src/editor/git-lines'
import { changedLines } from '../../src/renderer/src/git/line-diff'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onMac } from './mac-only'

describe('committed text (main process, real git)', () => {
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

  const ask = async (
    project: Project,
    path: string,
    originalPath: string | null = null,
  ): Promise<string | null> =>
    (await app.invoke(
      gitMarkersChannels.committedText,
      project.id,
      join(project.root, path),
      originalPath === null ? null : join(project.root, originalPath),
    )) as string | null

  it('gives the last commit, not the working tree or the index', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'one\ntwo\n', 'b.txt': 'b\n' })
    sandbox.write(join(root, 'a.txt'), 'one\nstaged\n')
    sandbox.git(root, 'add', 'a.txt')
    sandbox.write(join(root, 'a.txt'), 'one\nstaged\nworking\n')
    const project = await app.open(root)

    expect(await ask(project, 'a.txt')).toBe('one\ntwo\n')
    // Also for a file that has no change.
    expect(await ask(project, 'b.txt')).toBe('b\n')
  })

  it('compares with the commit that HEAD is at after a commit and a branch switch', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'one\n' })
    const project = await app.open(root)
    sandbox.write(join(root, 'a.txt'), 'two\n')
    sandbox.git(root, 'commit', '--quiet', '--all', '--message=two')
    expect(await ask(project, 'a.txt')).toBe('two\n')
    sandbox.git(root, 'switch', '--quiet', '--create', 'other', 'HEAD~1')
    expect(await ask(project, 'a.txt')).toBe('one\n')
  })

  it('is empty for a file that git does not have yet, so all its lines are new', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'a\n' })
    sandbox.write(join(root, 'untracked.txt'), 'x\n')
    sandbox.write(join(root, 'staged.txt'), 'y\n')
    sandbox.git(root, 'add', 'staged.txt')
    sandbox.write(join(root, 'intent.txt'), 'z\n')
    sandbox.git(root, 'add', '--intent-to-add', 'intent.txt')
    const project = await app.open(root)

    expect(await ask(project, 'untracked.txt')).toBe('')
    expect(await ask(project, 'staged.txt')).toBe('')
    expect(await ask(project, 'intent.txt')).toBe('')
  })

  it('is empty for every file of a repository without a commit', async () => {
    const root = sandbox.repository('p')
    sandbox.write(join(root, 'a.txt'), 'a\n')
    const project = await app.open(root)

    expect(await ask(project, 'a.txt')).toBe('')
  })

  it('has nothing for ignored files, links and files of other repositories', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'a\n', 'b.txt': 'b\n', '.gitignore': 'ignored.log\nbuild/\n' })
    sandbox.write(join(root, 'ignored.log'), 'x\n')
    sandbox.write(join(root, 'build/out.js'), 'x\n')
    symlinkSync('a.txt', join(root, 'link.txt'))
    sandbox.git(root, 'add', 'link.txt')
    sandbox.git(root, 'commit', '--quiet', '--message=link')
    sandbox.git(root, 'init', '--quiet', join(root, 'nested'))
    sandbox.write(join(root, 'nested/f.txt'), 'n\n')
    // A committed file that was replaced by a link: the editor would show the target.
    rmSync(join(root, 'b.txt'))
    symlinkSync('a.txt', join(root, 'b.txt'))
    const project = await app.open(root)

    expect(await ask(project, 'ignored.log')).toBeNull()
    expect(await ask(project, 'build/out.js')).toBeNull()
    expect(await ask(project, 'link.txt')).toBeNull()
    expect(await ask(project, 'b.txt')).toBeNull()
    expect(await ask(project, 'nested/f.txt')).toBeNull()
    expect(await ask(project, 'missing.txt')).toBeNull()
  })

  it('still has the last version of a file that is gone from disk', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'a\n' })
    rmSync(join(root, 'a.txt'))
    const project = await app.open(root)

    expect(await ask(project, 'a.txt')).toBe('a\n')
  })

  it('has nothing for a file in a submodule', async () => {
    const inner = sandbox.repository('inner', { 's.txt': 's\n' })
    const root = sandbox.repository('p', { 'a.txt': 'a\n' })
    sandbox.git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', inner, 'sub')
    const project = await app.open(root)

    expect(await ask(project, 'sub/s.txt')).toBeNull()
  })

  it('has nothing without a repository, and nothing outside of the project', async () => {
    const plain = sandbox.folder('plain')
    sandbox.write(join(plain, 'a.txt'), 'a\n')
    const root = sandbox.repository('p', { 'a.txt': 'a\n' })
    const project = await app.open(root)
    const loose = await app.open(plain)

    expect(await ask(loose, 'a.txt')).toBeNull()
    expect(
      await app.invoke(gitMarkersChannels.committedText, project.id, join(plain, 'a.txt'), null),
    ).toBeNull()
    expect(
      await app.invoke(gitMarkersChannels.committedText, project.id, join(root, 'a.txt'), join(plain, 'a.txt')),
    ).toBeNull()
  })

  it('finds a renamed file by its old name', async () => {
    const root = sandbox.repository('p', { 'old.txt': 'one\ntwo\nthree\nfour\n' })
    sandbox.git(root, 'mv', 'old.txt', 'new.txt')
    sandbox.write(join(root, 'new.txt'), 'one\nTWO\nthree\nfour\n')
    const project = await app.open(root)

    expect(await ask(project, 'new.txt', 'old.txt')).toBe('one\ntwo\nthree\nfour\n')
    // Without the old name the file is new.
    expect(await ask(project, 'new.txt')).toBe('')
  })

  it.skipIf(!onMac)('works for a project in a subfolder and for names that differ in Unicode form (macOS file system)', async () => {
    const root = sandbox.repository('p', { 'sub/a.txt': 'a\n', 'sub/Übersicht.md': 'u\n' })
    const project = await app.open(join(root, 'sub'))
    const decomposed = 'Übersicht.md'

    expect(await ask(project, 'a.txt')).toBe('a\n')
    expect(await ask(project, decomposed)).toBe('u\n')
  })

  describe('reads the file like the editor does', () => {
    const commit = (root: string, name: string, content: Buffer | string): void => {
      writeFileSync(join(root, name), content)
      sandbox.git(root, 'add', name)
      sandbox.git(root, 'commit', '--quiet', `--message=${name}`)
    }

    it('turns line breaks into "\\n" and drops the byte order mark', async () => {
      const root = sandbox.repository('p')
      commit(root, 'crlf.txt', 'a\r\nb\r\n')
      commit(root, 'bom.txt', '﻿x\ny\n')
      const project = await app.open(root)

      expect(await ask(project, 'crlf.txt')).toBe('a\nb\n')
      expect(await ask(project, 'bom.txt')).toBe('x\ny\n')
    })

    it('keeps the line breaks of a file that mixes them', async () => {
      const root = sandbox.repository('p')
      commit(root, 'mixed.txt', 'a\r\nb\nc\r\n')
      const project = await app.open(root)

      expect(await ask(project, 'mixed.txt')).toBe('a\r\nb\nc\r\n')
    })

    it('refuses binary files, other encodings and files that are too large', async () => {
      const root = sandbox.repository('p')
      commit(root, 'binary.bin', Buffer.from([0x50, 0x00, 0x4e, 0x47]))
      commit(root, 'latin1.txt', Buffer.from('caf\xe9\n', 'latin1'))
      // Three bytes that UTF-8 decoding replaces by one character of three bytes: same size.
      commit(root, 'lossy.txt', Buffer.from([0xf0, 0x90, 0x80, 0x61, 0x0a]))
      commit(root, 'big.txt', Buffer.alloc(maxOpenBytes + 1, 'a'))
      commit(root, 'lfs.txt', 'version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 12\n')
      commit(root, 'ok.txt', Buffer.alloc(maxOpenBytes, 'a'))
      const project = await app.open(root)

      expect(await ask(project, 'binary.bin')).toBeNull()
      expect(await ask(project, 'latin1.txt')).toBeNull()
      expect(await ask(project, 'lossy.txt')).toBeNull()
      expect(await ask(project, 'big.txt')).toBeNull()
      expect(await ask(project, 'lfs.txt')).toBeNull()
      expect((await ask(project, 'ok.txt'))?.length).toBe(maxOpenBytes)
    })
  })

  it('runs nothing that the repository names, and writes nothing', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'raw\n', '.gitattributes': '*.txt diff=spy filter=spy\n' })
    const log = join(sandbox.base, 'spy.log')
    const spy = join(sandbox.base, 'spy.sh')
    writeFileSync(spy, `#!/bin/sh\necho "$0 $*" >> '${log}'\n[ -n "$1" ] && [ -f "$1" ] && cat "$1" || cat\n`)
    chmodSync(spy, 0o755)
    const hooks = sandbox.folder('hooks')
    writeFileSync(join(hooks, 'reference-transaction'), `#!/bin/sh\necho hook >> '${log}'\n`)
    chmodSync(join(hooks, 'reference-transaction'), 0o755)
    for (const [key, value] of [
      ['diff.spy.textconv', spy],
      ['diff.external', spy],
      ['filter.spy.clean', spy],
      ['filter.spy.smudge', spy],
      ['filter.spy.process', spy],
      ['core.fsmonitor', spy],
      ['core.hooksPath', hooks],
      ['core.pager', spy],
    ] as const) {
      sandbox.git(root, 'config', key, value)
    }
    sandbox.write(join(root, 'a.txt'), 'edited\n')
    sandbox.write(join(root, 'new.txt'), 'new\n')
    const project = await app.open(root)
    const before = sandbox.git(root, 'rev-parse', 'HEAD')
    const indexBefore = readFileSync(join(root, '.git/index'))

    expect(await ask(project, 'a.txt')).toBe('raw\n')
    expect(await ask(project, 'new.txt')).toBe('')

    expect(existsSync(log)).toBe(false)
    expect(sandbox.git(root, 'rev-parse', 'HEAD')).toBe(before)
    expect(readFileSync(join(root, '.git/index')).equals(indexBefore)).toBe(true)
  })
})

describe('line diff', () => {
  /** The changed lines of `doc`, counted from 1: "3" or "4-6". */
  const marked = (base: string, doc: string): string =>
    changedLines(base.split('\n'), doc.split('\n'))
      .map(({ from, to }) => (to - from === 1 ? `${from + 1}` : `${from + 1}-${to}`))
      .join(' ')

  it.each([
    ['no change', 'a\nb\n', 'a\nb\n', ''],
    ['a line at the end', 'a\nb\n', 'a\nb\nc\n', '3'],
    ['a line at the end of a file without a final line break', 'a\nb', 'a\nb\nc', '3'],
    ['a line at the start', 'one\ntwo\n', 'zero\none\ntwo\n', '1'],
    ['a changed line', 'one\ntwo\nthree\n', 'one\ntwo!\nthree\n', '2'],
    ['a deleted line, which is not in the document', 'one\ntwo\nthree\n', 'one\nthree\n', ''],
    ['a blank line among blank lines', 'a\n\nb\n', 'a\n\n\nb\n', '3'],
    ['an inserted block, which ends with its brace', 'a {\n  x\n}\nb\n', 'a {\n  x\n}\nc {\n  y\n}\nb\n', '4-6'],
    [
      'a function between two others',
      'f() {\n  a\n}\n\ng() {\n  b\n}\n',
      'f() {\n  a\n}\n\nh() {\n  c\n}\n\ng() {\n  b\n}\n',
      '5-8',
    ],
    ['a line that equals the one before it, at the later place', 'b\n}\nb\n}\na\n}\n', '}\nb\n}\n}\na\n}\n', '4'],
    ['line breaks only', 'a\r\nb\r\n', 'a\nb\n', ''],
    ['line breaks of a file that mixes them', 'a\r\nb\nc\r\n', 'a\nb\r\nc\n', ''],
    ['everything in a new file', '', 'a\nb\n', '1-2'],
    ['nothing in an empty new file', '', '', ''],
    ['two lines swapped', 'a\nb\nc\nd\n', 'a\nc\nb\nd\n', '3'],
    ['a line less among equal ones', 'x\nx\nx\n', 'x\nx\n', ''],
    ['separate changes', '1\n2\n3\n4\n5\n6\n7\n', '1\n2!\n3\n4\n5\n6!\n7\n', '2 6'],
  ])('finds %s', (_name, base, doc, expected) => {
    expect(marked(base, doc)).toBe(expected)
  })

  const numbered = (count: number): string[] =>
    Array.from({ length: count }, (_, i) => `  const value${i} = compute(${i}, "item ${i % 17}")`)

  it('marks exactly the edited lines of a large file, and quickly', () => {
    const base = numbered(100_000)
    const doc = base.map((line, i) => (i % 50 === 25 ? `${line} // edited` : line))
    doc.splice(70_000, 0, 'inserted', 'lines')

    const started = performance.now()
    const ranges = changedLines(base, doc)
    const took = performance.now() - started

    expect(ranges.reduce((sum, { from, to }) => sum + to - from, 0)).toBe(2000 + 2)
    expect(took).toBeLessThan(500)
  })

  it('marks all of a rewritten large file, and quickly', () => {
    const base = numbered(100_000)
    const doc = base.map((line) => `${line} !`)

    const started = performance.now()
    const ranges = changedLines(base, doc)
    const took = performance.now() - started

    expect(ranges).toEqual([{ from: 0, to: 100_000 }])
    expect(took).toBeLessThan(500)
  })

  it('gives up exactness, not time, when almost every line moved', () => {
    const base = numbered(3000)
    const doc = [...base].reverse()

    const started = performance.now()
    const ranges = changedLines(base, doc)
    const took = performance.now() - started

    const count = ranges.reduce((sum, { from, to }) => sum + to - from, 0)
    expect(count).toBeGreaterThanOrEqual(2999)
    expect(took).toBeLessThan(2000)
  })

  it('stays fast on many equal lines', () => {
    const lines = (seed: number): string[] => {
      let state = seed
      return Array.from({ length: 20_000 }, () => {
        state = (state * 1103515245 + 12345) % 2 ** 31
        return `line ${state % 5}`
      })
    }
    const started = performance.now()
    const ranges = changedLines(lines(1), lines(2))
    expect(performance.now() - started).toBeLessThan(2000)
    for (const { to } of ranges) expect(to).toBeLessThanOrEqual(20_000)
  })
})

describe('changed lines in the editor state', () => {
  const stateOf = (text: string, base: string | null): EditorState => {
    const state = EditorState.create({ doc: Text.of(text.split('\n')), extensions: gitLineMarkers })
    return state.update({ effects: setGitBase.of(base) }).state
  }
  /** The text of the lines that the blocks cover. */
  const covered = (state: EditorState): string[] =>
    changedBlocks(state).map(({ from, to }) => state.doc.sliceString(from, to))
  const typeAt = (state: EditorState, pos: number, insert: string): EditorState =>
    state.update({ changes: { from: pos, insert } }).state
  const settled = (state: EditorState): EditorState =>
    state.update({ effects: settleGitLines.of(null) }).state

  it('has the changed lines as soon as the text to compare with is there', () => {
    const state = stateOf('a\nB\nc\nnew\n', 'a\nb\nc\n')

    expect(covered(state)).toEqual(['B', 'new'])
    expect(covered(stateOf('a\n', null))).toEqual([])
  })

  it('moves the blocks along with typing, and finds the exact lines when asked', () => {
    let state = stateOf('a\nB\nc\n', 'a\nb\nc\n')
    // Into a changed line, and a new line above it.
    state = typeAt(state, 3, 'xyz')
    expect(covered(state)).toEqual(['Bxyz'])
    state = typeAt(state, 0, 'top\n')
    expect(covered(state)).toEqual(['Bxyz'])
    state = settled(state)
    expect(covered(state)).toEqual(['top', 'Bxyz'])
  })

  it('counts what is typed at the end of a block, or in a new line, as changed', () => {
    let state = stateOf('a\nB\nc\n', 'a\nb\nc\n')
    state = typeAt(state, 3, '\n')
    expect(covered(state)).toEqual(['B\n'])
  })

  it('drops a block that is deleted, and has none again after undoing a change', () => {
    let state = stateOf('a\nB\nc\n', 'a\nb\nc\n')
    state = state.update({ changes: { from: 2, to: 4 } }).state
    expect(covered(state)).toEqual([])

    state = stateOf('a\nb\nc\n', 'a\nb\nc\n')
    expect(covered(state)).toEqual([])
    state = settled(typeAt(state, 3, 'x'))
    expect(covered(state)).toEqual(['bx'])
    state = settled(state.update({ changes: { from: 3, to: 4 } }).state)
    expect(covered(state)).toEqual([])
  })

  it('keeps up with typing in a large file', () => {
    const lines = Array.from({ length: 100_000 }, (_, i) => `const value${i} = ${i}`)
    const base = lines.join('\n')
    const doc = lines.map((line, i) => (i % 50 === 25 ? `${line}!` : line)).join('\n')
    let state = stateOf(doc, base)
    expect(changedBlocks(state).length).toBe(2000)

    const started = performance.now()
    for (let i = 0; i < 100; i++) state = typeAt(state, 40 + i, 'x')
    const typing = performance.now() - started
    const settleStarted = performance.now()
    state = settled(state)

    expect(typing).toBeLessThan(250)
    expect(performance.now() - settleStarted).toBeLessThan(500)
    expect(changedBlocks(state).length).toBe(2001)
  })
})
