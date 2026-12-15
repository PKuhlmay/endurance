import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { gitIgnoreChannels, type GitIgnoreResult } from '../../src/shared/git-ignore'
import { maxScannedFolders } from '../../src/main/git/status'
import type { GitRepositoryStatus } from '../../src/shared/git'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onWindows } from './mac-only'

let sandbox: Sandbox
let app: GitApp
let root: string
let project: Project

beforeEach(async () => {
  sandbox = createSandbox()
  app = createGitApp(sandbox)
  root = sandbox.repository('r', {
    'README.md': 'readme\n',
    'src/a.ts': 'export const a = 1\n',
    'tracked/t.txt': 't\n',
    '.gitignore': 'ignored.log\n',
  })
  sandbox.write(join(root, 'secret.env'), 'KEY=1\n')
  sandbox.write(join(root, 'ignored.log'), 'x\n')
  sandbox.write(join(root, 'dist/bundle.js'), 'x\n')
  sandbox.write(join(root, 'dist/sub/more.js'), 'x\n')
  sandbox.write(join(root, 'tracked/new.txt'), 'new\n')
  project = await app.open(root)
})
afterEach(() => {
  app.dispose()
  sandbox.dispose()
})

const at = (path: string, of: Project = project): string => join(of.root, path)
const add = (path: string, of: Project = project): Promise<GitIgnoreResult> =>
  app.invoke(gitIgnoreChannels.add, of.id, at(path, of)) as Promise<GitIgnoreResult>
const gitignore = (folder = root): string => readFileSync(join(folder, '.gitignore'), 'utf8')
const repositoryStatus = async (of: Project = project): Promise<GitRepositoryStatus> => {
  const status = await app.status(of)
  if (status.kind !== 'repository') throw new Error(`No repository: ${status.kind}`)
  return status
}
const isIgnored = (path: string, folder = root): boolean => {
  try {
    sandbox.git(folder, 'check-ignore', '--quiet', '--', path)
    return true
  } catch {
    return false
  }
}
const notUntracked = { ok: false, reason: 'not-untracked', detail: null }

describe('the untracked paths of the status', () => {
  it('lists files, and folders that hold nothing tracked as one entry', async () => {
    const { untracked } = await repositoryStatus()
    expect(
      untracked.map((path) => path.slice(root.length + 1).replaceAll('\\', '/')).sort(),
    ).toEqual([
      'dist',
      'secret.env',
      'tracked/new.txt',
    ])
  })

  it('leaves out what git ignores and what it tracks', async () => {
    const { untracked } = await repositoryStatus()
    const names = untracked.map((path) => path.slice(root.length + 1))
    expect(names).not.toContain('ignored.log')
    expect(names).not.toContain('README.md')
    expect(names).not.toContain('tracked')
  })
})

describe('adding to .gitignore', () => {
  it('appends the line for an untracked file and keeps the rest of the file', async () => {
    expect(await add('secret.env')).toEqual({ ok: true, added: true })
    expect(gitignore()).toBe('ignored.log\n/secret.env\n')
    expect(isIgnored('secret.env')).toBe(true)

    const status = await repositoryStatus()
    expect(status.ignored).toContain(at('secret.env'))
    expect(status.untracked).not.toContain(at('secret.env'))
    expect(status.changes.map(({ path, kind }) => [path.slice(root.length + 1), kind])).toContainEqual(
      ['.gitignore', 'modified'],
    )
    expect(status.changes.map(({ path }) => path)).not.toContain(at('secret.env'))
  })

  it('writes a slash after a folder', async () => {
    expect(await add('dist')).toEqual({ ok: true, added: true })
    expect(gitignore()).toBe('ignored.log\n/dist/\n')
    expect(isIgnored('dist/bundle.js')).toBe(true)
  })

  it('takes a file in a folder that is untracked as a whole, and a folder in it', async () => {
    expect(await add('dist/bundle.js')).toEqual({ ok: true, added: true })
    expect(await add('dist/sub')).toEqual({ ok: true, added: true })
    expect(gitignore()).toBe('ignored.log\n/dist/bundle.js\n/dist/sub/\n')
  })

  it('takes a new file next to tracked ones, with its path from the top of the repository', async () => {
    expect(await add('tracked/new.txt')).toEqual({ ok: true, added: true })
    expect(gitignore()).toBe('ignored.log\n/tracked/new.txt\n')
  })

  it('creates the .gitignore if there is none, and it shows up as new', async () => {
    const bare = sandbox.repository('bare', { 'a.txt': 'a\n' })
    sandbox.write(join(bare, 'junk.tmp'), 'x\n')
    const other = await app.open(bare)
    expect(await add('junk.tmp', other)).toEqual({ ok: true, added: true })
    expect(gitignore(bare)).toBe('/junk.tmp\n')
    const { changes } = await repositoryStatus(other)
    expect(changes.map(({ path, kind }) => [path.slice(bare.length + 1), kind])).toEqual([
      ['.gitignore', 'added'],
    ])
  })

  it('ends the last line first if the file does not', async () => {
    writeFileSync(join(root, '.gitignore'), 'ignored.log')
    expect(await add('secret.env')).toEqual({ ok: true, added: true })
    expect(gitignore()).toBe('ignored.log\n/secret.env\n')
  })

  it('keeps the line breaks of the file, byte for byte', async () => {
    writeFileSync(join(root, '.gitignore'), '# café\r\nignored.log\r\n\r\n')
    expect(await add('secret.env')).toEqual({ ok: true, added: true })
    expect(gitignore()).toBe('# café\r\nignored.log\r\n\r\n/secret.env\r\n')
  })

  it('writes nothing twice', async () => {
    // The pattern is in the file, a later one lets the file through again.
    writeFileSync(join(root, '.gitignore'), '/secret.env\n!/secret.env\n')
    expect(await add('secret.env')).toEqual({ ok: true, added: false })
    expect(gitignore()).toBe('/secret.env\n!/secret.env\n')
  })

  it.skipIf(onWindows)('masks characters that mean something, so that git ignores exactly that file (not on Windows: names with * and a trailing space cannot be created)', async () => {
    sandbox.write(join(root, '#hash.txt'), 'x\n')
    sandbox.write(join(root, '!bang.txt'), 'x\n')
    sandbox.write(join(root, 'star[1]*.txt'), 'x\n')
    sandbox.write(join(root, 'star[1]x.txt'), 'x\n')
    sandbox.write(join(root, 'trailing '), 'x\n')
    sandbox.write(join(root, 'trailing'), 'x\n')
    for (const name of ['#hash.txt', '!bang.txt', 'star[1]*.txt', 'trailing ']) {
      expect(await add(name)).toEqual({ ok: true, added: true })
    }
    expect(gitignore()).toBe(
      'ignored.log\n/\\#hash.txt\n/\\!bang.txt\n/star\\[1]\\*.txt\n/trailing\\ \n',
    )
    for (const name of ['#hash.txt', '!bang.txt', 'star[1]*.txt', 'trailing ']) {
      expect(isIgnored(name)).toBe(true)
    }
    // Only the named files, not their look-alikes.
    expect(isIgnored('star[1]x.txt')).toBe(false)
    expect(isIgnored('trailing')).toBe(false)
  })

  it.skipIf(onWindows)('refuses a name with a line break, which a line cannot say (not on Windows: such a file name cannot be created)', async () => {
    sandbox.write(join(root, 'two\nlines.txt'), 'x\n')
    expect(await add('two\nlines.txt')).toEqual({
      ok: false,
      reason: 'unusable-name',
      detail: null,
    })
    expect(gitignore()).toBe('ignored.log\n')
  })

  it('refuses what git tracks, what it ignores, and what is not there', async () => {
    expect(await add('README.md')).toEqual(notUntracked)
    expect(await add('src/a.ts')).toEqual(notUntracked)
    expect(await add('src')).toEqual(notUntracked)
    expect(await add('tracked')).toEqual(notUntracked)
    expect(await add('ignored.log')).toEqual(notUntracked)
    expect(await add('missing.txt')).toEqual(notUntracked)
    expect(gitignore()).toBe('ignored.log\n')
  })

  it('refuses a path outside of the project, or of another project', async () => {
    const outside = sandbox.repository('outside', { 'a.txt': 'a\n' })
    sandbox.write(join(outside, 'x.tmp'), 'x\n')
    expect(await app.invoke(gitIgnoreChannels.add, project.id, join(outside, 'x.tmp'))).toEqual(
      notUntracked,
    )
    expect(existsSync(join(outside, '.gitignore'))).toBe(false)
  })

  it('writes into the .gitignore of the repository for a project in a subfolder', async () => {
    const deep = sandbox.repository('deep', { 'app/main.ts': 'x\n', '.gitignore': '*.log\n' })
    sandbox.write(join(deep, 'app/local.cfg'), 'x\n')
    const inner = await app.open(join(deep, 'app'))
    expect(await add('local.cfg', inner)).toEqual({ ok: true, added: true })
    expect(gitignore(deep)).toBe('*.log\n/app/local.cfg\n')
    expect(existsSync(join(deep, 'app/.gitignore'))).toBe(false)
    expect(isIgnored('app/local.cfg', deep)).toBe(true)
  })

  it('does not write through a link, nor into a folder', async () => {
    const linked = sandbox.repository('linked', { 'a.txt': 'a\n' })
    sandbox.write(join(linked, 'junk.tmp'), 'x\n')
    sandbox.write(join(linked, 'real-ignore'), 'keep\n')
    symlinkSync('real-ignore', join(linked, '.gitignore'))
    const other = await app.open(linked)
    expect(await add('junk.tmp', other)).toMatchObject({ ok: false, reason: 'failed' })
    expect(readFileSync(join(linked, 'real-ignore'), 'utf8')).toBe('keep\n')

    const folder = sandbox.repository('folder', { 'a.txt': 'a\n' })
    sandbox.write(join(folder, 'junk.tmp'), 'x\n')
    mkdirSync(join(folder, '.gitignore'))
    const third = await app.open(folder)
    expect(await add('junk.tmp', third)).toMatchObject({ ok: false, reason: 'failed' })
  })

  it('tells the UI to read the status again', async () => {
    app.send.mockClear()
    await add('secret.env')
    expect(app.send).toHaveBeenCalledWith('git:changed', { projectId: project.id, refs: false })
  })
})

describe('a repository inside the project', () => {
  /** A repository of its own at `folder`, with one commit of `tracked.txt`. */
  const initInner = (folder: string): void => {
    sandbox.write(join(folder, 'tracked.txt'), 't\n')
    sandbox.git(folder, 'init', '--quiet', '--initial-branch=main')
    sandbox.git(folder, 'add', '--all')
    sandbox.git(folder, 'commit', '--quiet', '--message=init')
    sandbox.write(join(folder, 'sub/new.txt'), 'x\n')
    sandbox.write(join(folder, 'new.txt'), 'x\n')
  }

  describe('nested, not tracked by the outer one', () => {
    beforeEach(() => {
      initInner(join(root, 'nested'))
    })

    it('writes into the .gitignore of the inner repository for what it does not track', async () => {
      expect(await add('nested/new.txt')).toEqual({ ok: true, added: true })
      expect(await add('nested/sub')).toEqual({ ok: true, added: true })
      expect(gitignore(join(root, 'nested'))).toBe('/new.txt\n/sub/\n')
      expect(gitignore()).toBe('ignored.log\n')
      expect(isIgnored('new.txt', join(root, 'nested'))).toBe(true)
    })

    it('refuses what the inner repository tracks', async () => {
      expect(await add('nested/tracked.txt')).toEqual(notUntracked)
      expect(existsSync(join(root, 'nested/.gitignore'))).toBe(false)
    })

    it('still takes the folder of the inner repository as part of the outer one', async () => {
      expect(await add('nested')).toEqual({ ok: true, added: true })
      expect(gitignore()).toBe('ignored.log\n/nested/\n')
    })

    it('lists what the inner repository does not track, for the file tree', async () => {
      const { nestedUntracked } = await repositoryStatus()
      expect(nestedUntracked).toEqual([
        {
          root: at('nested'),
          untracked: [at('nested/new.txt'), at('nested/sub')],
        },
      ])
    })
  })

  describe('nested inside an untracked folder', () => {
    beforeEach(() => {
      initInner(join(root, 'parent/nested'))
    })

    it('lists what the inner repository does not track, though the outer one lists only the folder', async () => {
      const { untracked, nestedUntracked } = await repositoryStatus()
      expect(untracked).toContain(at('parent'))
      expect(nestedUntracked).toEqual([
        { root: at('parent/nested'), untracked: [at('parent/nested/new.txt'), at('parent/nested/sub')] },
      ])
    })
  })

  describe('with many untracked folders', () => {
    it('looks for inner repositories in a bounded number of folders only', async () => {
      const folders = maxScannedFolders + 20
      for (let index = 0; index < folders; index++) {
        sandbox.write(join(root, `bulk/f${String(index).padStart(4, '0')}/x.txt`), 'x\n')
      }
      initInner(join(root, 'bulk/f0000'))
      initInner(join(root, `bulk/f${String(folders - 1).padStart(4, '0')}`))
      const { nestedUntracked } = await repositoryStatus()
      expect((nestedUntracked ?? []).map(({ root: inner }) => inner)).toEqual([at('bulk/f0000')])
    })
  })

  describe('a submodule', () => {
    beforeEach(() => {
      const source = sandbox.folder('submodule-source')
      initInner(source)
      sandbox.git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', source, 'sub')
      sandbox.git(root, 'commit', '--quiet', '--message=add submodule')
      sandbox.write(join(root, 'sub/local.txt'), 'x\n')
    })

    it('writes into the .gitignore of the submodule', async () => {
      expect(await add('sub/local.txt')).toEqual({ ok: true, added: true })
      expect(gitignore(join(root, 'sub'))).toBe('/local.txt\n')
      expect(gitignore()).toBe('ignored.log\n')
      expect(isIgnored('local.txt', join(root, 'sub'))).toBe(true)
    })

    it('refuses what the submodule tracks', async () => {
      expect(await add('sub/tracked.txt')).toEqual(notUntracked)
    })

    it('lists what the submodule does not track, for the file tree', async () => {
      const { nestedUntracked } = await repositoryStatus()
      expect(nestedUntracked).toEqual([
        {
          root: at('sub'),
          untracked: expect.arrayContaining([at('sub/local.txt')]),
        },
      ])
    })
  })
})
