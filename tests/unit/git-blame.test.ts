import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FileText } from '../../src/shared/editor'
import { gitBlameChannels, type GitBlame } from '../../src/shared/git-blame'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'

describe('blame (main process, real git)', () => {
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

  const lf = (text: string): FileText => ({ text, eol: 'lf', bom: false })

  const ask = async (
    project: Project,
    path: string,
    content: FileText,
  ): Promise<GitBlame | null> =>
    (await app.invoke(
      gitBlameChannels.read,
      project.id,
      join(project.root, path),
      content,
    )) as GitBlame | null

  /** "Ada:init" per line, "-" for lines that no commit has. */
  const names = (blame: GitBlame | null): string[] | null =>
    blame === null
      ? null
      : blame.lines.map((index) => {
          const commit = index === null ? undefined : blame.commits[index]
          return commit ? `${commit.author}:${commit.summary}` : '-'
        })

  const commitAs = (root: string, author: string, message: string): string => {
    sandbox.git(root, 'add', '--all')
    sandbox.git(root, 'commit', '--quiet', `--author=${author} <a@example.invalid>`, `--message=${message}`)
    return sandbox.git(root, 'rev-parse', 'HEAD')
  }

  it('names the commit that last changed each line, with its id, author, time and subject', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'one\ntwo\nthree\n' })
    sandbox.write(join(root, 'a.txt'), 'one\nTWO\nthree\n')
    const second = commitAs(root, 'Grace', 'Shout the second line\n\nWith a body.')
    const project = await app.open(root)

    const blame = await ask(project, 'a.txt', lf('one\nTWO\nthree\n'))

    expect(names(blame)).toEqual(['Test:init', 'Grace:Shout the second line', 'Test:init'])
    const commit = blame?.commits.find((each) => each.author === 'Grace')
    expect(commit?.id).toBe(second)
    expect(commit?.time).toBeGreaterThan(1_700_000_000)
  })

  it('leaves lines empty that differ from the last commit, saved or not', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'one\ntwo\nthree\n' })
    // On disk: a third line changed. In the editor: the first one too, and a line is new.
    sandbox.write(join(root, 'a.txt'), 'one\ntwo\nTHREE\n')
    const project = await app.open(root)

    expect(names(await ask(project, 'a.txt', lf('one\ntwo\nTHREE\n')))).toEqual([
      'Test:init',
      'Test:init',
      '-',
    ])
    expect(names(await ask(project, 'a.txt', lf('ONE\nnew\ntwo\nthree\n')))).toEqual([
      '-',
      '-',
      'Test:init',
      'Test:init',
    ])
  })

  it('has no entry for the empty line after the last line break', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'one\ntwo\n' })
    const project = await app.open(root)

    expect((await ask(project, 'a.txt', lf('one\ntwo\n')))?.lines).toHaveLength(2)
    expect((await ask(project, 'a.txt', lf('one\ntwo')))?.lines).toHaveLength(2)
  })

  it('matches a file with CRLF line breaks when the editor says so', async () => {
    const root = sandbox.repository('p')
    writeFileSync(join(root, 'crlf.txt'), 'a\r\nb\r\n')
    commitAs(root, 'Ada', 'crlf')
    const project = await app.open(root)

    expect(names(await ask(project, 'crlf.txt', { text: 'a\nb\n', eol: 'crlf', bom: false }))).toEqual([
      'Ada:crlf',
      'Ada:crlf',
    ])
  })

  it('has nothing for a file that uses "\\r" alone, which git does not split', async () => {
    const root = sandbox.repository('p')
    writeFileSync(join(root, 'cr.txt'), 'a\rb\r')
    commitAs(root, 'Ada', 'cr')
    const project = await app.open(root)

    expect(await ask(project, 'cr.txt', { text: 'a\nb\n', eol: 'cr', bom: false })).toBeNull()
  })

  it('has nothing for a file with line breaks of both kinds that has "\\r" alone, too (IDE-151)', async () => {
    const root = sandbox.repository('p')
    writeFileSync(join(root, 'mixed.txt'), 'a\rb\nc\n')
    commitAs(root, 'Ada', 'mixed')
    const project = await app.open(root)

    // The editor counts three lines, git two.
    expect(await ask(project, 'mixed.txt', { text: 'a\rb\nc\n', eol: 'mixed', bom: false })).toBeNull()
    // "\r\n" and "\n" together are split alike by both.
    writeFileSync(join(root, 'both.txt'), 'a\r\nb\nc\n')
    commitAs(root, 'Ada', 'both')
    expect(
      names(await ask(project, 'both.txt', { text: 'a\r\nb\nc\n', eol: 'mixed', bom: false })),
    ).toEqual(['Ada:both', 'Ada:both', 'Ada:both'])
  })

  it.skipIf(process.platform === 'win32')('runs no blame when it cannot be told which text converters are set up (IDE-151)', async () => {
    const root = sandbox.repository('p')
    writeFileSync(join(root, 'a.txt'), 'a\n')
    commitAs(root, 'Ada', 'init')
    // A git that fails to list the text converters (`config --name-only`), and is git for all else.
    const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
    const bin = sandbox.folder('bin')
    const script = join(bin, 'git')
    writeFileSync(
      script,
      `#!/bin/sh\nfor a in "$@"; do [ "$a" = --name-only ] && exit 3; done\nexec '${real}' "$@"\n`,
    )
    chmodSync(script, 0o755)
    app.dispose()
    app = createGitApp(sandbox, {
      environment: async () => ({ ...sandbox.env, PATH: `${bin}:${sandbox.env.PATH}` }),
    })
    const project = await app.open(root)

    expect(await ask(project, 'a.txt', lf('a\n'))).toBeNull()
  })

  it('follows a commit, a branch switch and a project in a subfolder', async () => {
    const root = sandbox.repository('p', { 'sub/a.txt': 'one\n' })
    const project = await app.open(join(root, 'sub'))
    expect(names(await ask(project, 'a.txt', lf('one\n')))).toEqual(['Test:init'])

    sandbox.write(join(root, 'sub/a.txt'), 'two\n')
    commitAs(root, 'Grace', 'two')
    expect(names(await ask(project, 'a.txt', lf('two\n')))).toEqual(['Grace:two'])

    sandbox.git(root, 'switch', '--quiet', '--create', 'other', 'HEAD~1')
    expect(names(await ask(project, 'a.txt', lf('one\n')))).toEqual(['Test:init'])
  })

  it('has nothing for files that no commit has (a staged one has no line with a commit)', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'a\n', '.gitignore': 'ignored.log\n' })
    sandbox.write(join(root, 'untracked.txt'), 'x\n')
    sandbox.write(join(root, 'staged.txt'), 'y\n')
    sandbox.git(root, 'add', 'staged.txt')
    sandbox.write(join(root, 'ignored.log'), 'z\n')
    const empty = sandbox.repository('empty')
    sandbox.write(join(empty, 'a.txt'), 'a\n')
    const project = await app.open(root)
    const none = await app.open(empty)

    expect(await ask(project, 'untracked.txt', lf('x\n'))).toBeNull()
    expect(names(await ask(project, 'staged.txt', lf('y\n')))).toEqual(['-'])
    expect(await ask(project, 'ignored.log', lf('z\n'))).toBeNull()
    expect(await ask(project, 'missing.txt', lf('m\n'))).toBeNull()
    expect(await ask(none, 'a.txt', lf('a\n'))).toBeNull()
  })

  it('has nothing for links, files of other repositories, no repository or outside of the project', async () => {
    const inner = sandbox.repository('inner', { 's.txt': 's\n' })
    const root = sandbox.repository('p', { 'a.txt': 'a\n' })
    symlinkSync('a.txt', join(root, 'link.txt'))
    commitAs(root, 'Ada', 'link')
    sandbox.git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', inner, 'sub')
    const plain = sandbox.folder('plain')
    sandbox.write(join(plain, 'a.txt'), 'a\n')
    const project = await app.open(root)
    const loose = await app.open(plain)

    expect(await ask(project, 'link.txt', lf('a\n'))).toBeNull()
    expect(await ask(project, 'sub/s.txt', lf('s\n'))).toBeNull()
    expect(await ask(loose, 'a.txt', lf('a\n'))).toBeNull()
    expect(
      await app.invoke(gitBlameChannels.read, project.id, join(plain, 'a.txt'), lf('a\n')),
    ).toBeNull()
  })

  it('still answers for a file that is gone from disk', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'a\n' })
    rmSync(join(root, 'a.txt'))
    const project = await app.open(root)

    expect(names(await ask(project, 'a.txt', lf('a\n')))).toEqual(['Test:init'])
  })

  it('refuses arguments of the wrong kind', async () => {
    const root = sandbox.repository('p', { 'a.txt': 'a\n' })
    const project = await app.open(root)
    await expect(
      app.invoke(gitBlameChannels.read, project.id, join(root, 'a.txt'), { text: 'a' }),
    ).rejects.toThrow('Invalid arguments')
  })

  it('runs nothing that the repository names, and writes nothing', async () => {
    const root = sandbox.repository('p', {
      'a.txt': 'raw\n',
      '.gitattributes': '*.txt diff=spy filter=spy\n',
    })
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
    const project = await app.open(root)
    const before = sandbox.git(root, 'rev-parse', 'HEAD')
    const indexBefore = readFileSync(join(root, '.git/index'))

    // Text that differs from the commit makes git compare the two, which is where it would
    // convert them.
    expect(names(await ask(project, 'a.txt', lf('raw\nedited\n')))).toEqual(['Test:init', '-'])
    expect(names(await ask(project, 'a.txt', lf('edited\nraw\n')))).toEqual(['-', 'Test:init'])

    expect(existsSync(log)).toBe(false)
    expect(sandbox.git(root, 'rev-parse', 'HEAD')).toBe(before)
    expect(readFileSync(join(root, '.git/index')).equals(indexBefore)).toBe(true)
  })

  it.skipIf(process.platform === 'win32')(
    'ends the run that a newer one for the same file has overtaken, and leaves other files alone (IDE-180; not on Windows: a shell script stands in for git)',
    async () => {
      const root = sandbox.repository('p', { 'a.txt': 'one\n', 'b.txt': 'two\n' })
      // The first `blame` is stuck: it only ends if it is ended.
      const bin = sandbox.folder('slow-bin')
      const flag = join(sandbox.base, 'slow-flag')
      const pidFile = join(sandbox.base, 'slow-pid')
      const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
      writeFileSync(
        join(bin, 'git'),
        `#!/bin/sh\ncase " $* " in *" blame "*) if [ ! -e '${flag}' ]; then touch '${flag}'; echo $$ > '${pidFile}'; exec sleep 60; fi;; esac\nexec '${real}' "$@"\n`,
      )
      chmodSync(join(bin, 'git'), 0o755)
      sandbox.env.PATH = `${bin}:${sandbox.env.PATH}`
      const project = await app.open(root)

      const stuck = ask(project, 'a.txt', lf('one\n'))
      while (!existsSync(pidFile)) await new Promise((resolve) => setTimeout(resolve, 20))
      const pid = Number(readFileSync(pidFile, 'utf8'))
      // Another file does not end it, the same file with newer text does.
      expect(names(await ask(project, 'b.txt', lf('two\n')))).toEqual(['Test:init'])
      expect(() => process.kill(pid, 0)).not.toThrow()

      const newer = await ask(project, 'a.txt', lf('one\nmore\n'))

      expect(names(newer)).toEqual(['Test:init', '-'])
      // It ends at once, not when git gives up on its own.
      const settled = await Promise.race([
        stuck,
        new Promise<string>((resolve) => setTimeout(() => resolve('still running'), 2000)),
      ])
      expect(settled).toBeNull()
      for (let i = 0; i < 100; i++) {
        try {
          process.kill(pid, 0)
        } catch {
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      throw new Error('the overtaken blame is still running')
    },
  )
})
