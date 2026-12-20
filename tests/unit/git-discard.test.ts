import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { discardMessage } from '../../src/main/git/dialog'
import type { DiscardQuestion } from '../../src/main/git/discard'
import { questionMessage } from '../../src/main/git/question-dialog'
import { gitChannels } from '../../src/shared/git'
import { gitDiscardChannels, type DiscardManyResult } from '../../src/shared/git-discard'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onMac, onWindows } from './mac-only'

vi.mock('electron', () => ({ dialog: {} }))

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

const at = (path: string): string => join(root, path)
const write = (path: string, content: string): string => sandbox.write(at(path), content)
const read = (path: string): string => readFileSync(at(path), 'utf8')
const discard = (path: string, of: Project = project) => app.discard(of, join(of.root, path))
const ok = { ok: true }

/** Everything of a working tree and its index, to see what has changed and what has not. */
function snapshot(folder = root): Record<string, string> {
  const result: Record<string, string> = {}
  const walk = (below: string): void => {
    for (const name of readdirSync(join(folder, below))) {
      if (name === '.git') continue
      const path = below ? `${below}/${name}` : name
      const stats = lstatSync(join(folder, path))
      if (stats.isDirectory()) walk(path)
      else if (stats.isSymbolicLink()) result[path] = `-> ${readlinkSync(join(folder, path))}`
      else result[path] = readFileSync(join(folder, path), 'utf8')
    }
  }
  walk('')
  for (const line of sandbox.git(folder, 'ls-files', '--stage', '-z').split('\0')) {
    if (!line) continue
    const [info = '', path = ''] = line.split('\t')
    result[`index:${path}`] = info.split(' ')[1] ?? ''
  }
  return result
}

/** What differs between two snapshots: the paths, and "index:" entries. */
const difference = (before: Record<string, string>, after: Record<string, string>): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => before[key] !== after[key])
    .sort()

/** The status as git itself tells it. */
const porcelain = (folder = root): string[] =>
  sandbox
    .git(folder, 'status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter(Boolean)

/** Several unrelated changes, which no discard of something else may touch. */
function otherChanges(): void {
  write('b.txt', 'b: edited\n')
  write('sub/d.txt', 'd: staged\n')
  sandbox.git(root, 'add', 'sub/d.txt')
  write('sub/d.txt', 'd: edited again\n')
  write('untracked.txt', 'keep me\n')
}
const othersAfter = [' M b.txt', 'MM sub/d.txt', '?? untracked.txt']

describe('discarding a changed file', () => {
  it('restores a modified file and touches nothing else', async () => {
    otherChanges()
    write('a.txt', 'a: edited\n')
    const before = snapshot()

    await expect(discard('a.txt')).resolves.toEqual(ok)

    expect(read('a.txt')).toBe('a: committed\n')
    expect(difference(before, snapshot())).toEqual(['a.txt'])
    expect(porcelain()).toEqual(othersAfter)
    expect(app.asked).toEqual([{ kind: 'restore', path: 'a.txt', originalPath: null }])
    // The edited content is not gone for good (IDE-193).
    expect(app.trashed).toEqual([at('a.txt')])
    expect(readFileSync(app.trashFile(0), 'utf8')).toBe('a: edited\n')
  })

  it('keeps an edited file where it is if the Trash does not take it', async () => {
    write('a.txt', 'a: edited\n')
    app.dispose()
    app = createGitApp(sandbox, {
      trashItem: async () => {
        throw new Error('no Trash here')
      },
    })
    project = await app.open(root)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const before = snapshot()

    await expect(discard('a.txt')).resolves.toMatchObject({
      ok: false,
      reason: 'failed',
      detail: 'no Trash here',
    })

    expect(read('a.txt')).toBe('a: edited\n')
    expect(porcelain()).toEqual([' M a.txt'])
    expect(difference(before, snapshot()).filter((key) => key === 'a.txt')).toEqual([])
  })

  it('puts the edited content of a file that is staged and edited again into the Trash', async () => {
    write('a.txt', 'a: staged\n')
    sandbox.git(root, 'add', 'a.txt')
    write('a.txt', 'a: edited after staging\n')

    await expect(discard('a.txt')).resolves.toEqual(ok)

    expect(readFileSync(app.trashFile(0), 'utf8')).toBe('a: edited after staging\n')
    expect(porcelain()).toEqual([])
  })

  it('also discards what is staged', async () => {
    otherChanges()
    write('a.txt', 'a: staged\n')
    sandbox.git(root, 'add', 'a.txt')
    write('a.txt', 'a: edited after staging\n')

    await expect(discard('a.txt')).resolves.toEqual(ok)

    expect(read('a.txt')).toBe('a: committed\n')
    expect(porcelain()).toEqual(othersAfter)
  })

  it.each([
    ['deleted', () => rmSync(at('sub/c.txt'))],
    ['deleted with git rm', () => void sandbox.git(root, 'rm', '--quiet', 'sub/c.txt')],
    ['deleted together with its folder', () => rmSync(at('sub'), { recursive: true })],
  ])('brings back a file that was %s', async (_how, remove) => {
    remove()
    const before = snapshot()

    await expect(discard('sub/c.txt')).resolves.toEqual(ok)

    expect(read('sub/c.txt')).toBe('c: committed\n')
    const changed = difference(before, snapshot())
    expect(changed).toContain('sub/c.txt')
    expect(changed.filter((key) => !key.endsWith('sub/c.txt'))).toEqual([])
    expect(app.asked.map((question) => question.kind)).toEqual(['undelete'])
  })

  it.each([
    ['untracked', () => {}],
    ['staged', () => void sandbox.git(root, 'add', 'sub/new.txt')],
    [
      'staged and edited again',
      () => {
        sandbox.git(root, 'add', 'sub/new.txt')
        write('sub/new.txt', 'new: edited\n')
      },
    ],
    ['marked with git add -N', () => void sandbox.git(root, 'add', '--intent-to-add', 'sub/new.txt')],
  ])('puts a new file into the Trash: %s', async (_how, stage) => {
    otherChanges()
    write('sub/new.txt', 'new: first\n')
    stage()
    const content = read('sub/new.txt')

    await expect(discard('sub/new.txt')).resolves.toEqual(ok)

    expect(app.trashed).toEqual([at('sub/new.txt')])
    expect(readFileSync(app.trashFile(0), 'utf8'), 'nothing is lost').toBe(content)
    expect(existsSync(at('sub/new.txt'))).toBe(false)
    expect(porcelain()).toEqual(othersAfter)
    expect(app.asked).toEqual([{ kind: 'trash', path: 'sub/new.txt', originalPath: null }])
  })

  it('only unstages a new file that is gone already', async () => {
    otherChanges()
    write('brief.txt', 'x')
    sandbox.git(root, 'add', 'brief.txt')
    rmSync(at('brief.txt'))

    await expect(discard('brief.txt')).resolves.toEqual(ok)

    expect(porcelain()).toEqual(othersAfter)
    expect(app.trashed).toEqual([])
    expect(app.asked.map((question) => question.kind)).toEqual(['unstage'])
  })

  it('takes a rename back: the old file returns, the new one goes to the Trash', async () => {
    otherChanges()
    sandbox.git(root, 'mv', 'a.txt', 'sub/moved.txt')
    write('sub/moved.txt', 'a: committed\nand edited\n')

    await expect(discard('sub/moved.txt')).resolves.toEqual(ok)

    expect(read('a.txt')).toBe('a: committed\n')
    expect(existsSync(at('sub/moved.txt'))).toBe(false)
    expect(app.trashed).toEqual([at('sub/moved.txt')])
    expect(readFileSync(app.trashFile(0), 'utf8')).toBe('a: committed\nand edited\n')
    expect(porcelain()).toEqual(othersAfter)
    expect(app.asked).toEqual([
      { kind: 'rename', path: 'sub/moved.txt', originalPath: 'a.txt' },
    ])
  })

  it('takes back a rename whose new file is gone', async () => {
    sandbox.git(root, 'mv', 'a.txt', 'moved.txt')
    rmSync(at('moved.txt'))

    // git calls this a deleted file; its row is the new name.
    await expect(discard('moved.txt')).resolves.toEqual(ok)

    expect(porcelain()).toEqual([])
    expect(read('a.txt')).toBe('a: committed\n')
    expect(app.trashed).toEqual([])
  })

  it('takes back a rename that only changes upper and lower case', async () => {
    otherChanges()
    sandbox.git(root, 'mv', 'a.txt', 'A.txt')
    write('A.txt', 'a: committed\nedited\n')

    await expect(discard('A.txt')).resolves.toEqual(ok)

    expect(readdirSync(root)).toContain('a.txt')
    expect(readdirSync(root)).not.toContain('A.txt')
    expect(read('a.txt')).toBe('a: committed\n')
    expect(readFileSync(app.trashFile(0), 'utf8')).toBe('a: committed\nedited\n')
    expect(porcelain()).toEqual(othersAfter)
  })

  it.each([
    ['a new file', () => void write('a.txt', 'someone else\n')],
    [
      'an ignored file',
      () => {
        write('a.txt', 'someone else\n')
        write('.git/info/exclude', 'a.txt\n')
      },
    ],
    ['a folder', () => void write('a.txt/inside.txt', 'someone else\n')],
    ['a link', () => symlinkSync('b.txt', at('a.txt'))],
  ])('refuses to take back a rename while %s has the old name', async (_what, occupy) => {
    sandbox.git(root, 'mv', 'a.txt', 'moved.txt')
    occupy()
    const before = snapshot()

    await expect(discard('moved.txt')).resolves.toEqual({ ok: false, reason: 'in-the-way' })

    expect(difference(before, snapshot())).toEqual([])
    expect(app.asked).toEqual([])
  })

  it('only removes the new file if git no longer calls it a rename', async () => {
    sandbox.git(root, 'mv', 'a.txt', 'moved.txt')
    write('a.txt', 'completely different content, with nothing in common\n')
    sandbox.git(root, 'add', 'a.txt')

    await expect(discard('moved.txt')).resolves.toEqual(ok)

    expect(porcelain()).toEqual(['M  a.txt'])
    expect(read('a.txt')).toBe('completely different content, with nothing in common\n')
    expect(app.trashed).toEqual([at('moved.txt')])
  })

  it.each(['plain', 'ignored'])(
    'keeps a file that was only taken out of the index (%s) in the Trash',
    async (how) => {
      sandbox.git(root, 'rm', '--quiet', '--cached', 'a.txt')
      write('a.txt', 'only here\n')
      if (how === 'ignored') write('.git/info/exclude', 'a.txt\n')

      await expect(discard('a.txt')).resolves.toEqual(ok)

      expect(read('a.txt')).toBe('a: committed\n')
      expect(app.trashed).toEqual([at('a.txt')])
      expect(readFileSync(app.trashFile(0), 'utf8')).toBe('only here\n')
      expect(porcelain()).toEqual([])
      expect(app.asked.map((question) => question.kind)).toEqual(['replace'])
    },
  )

  it.skipIf(!onMac)('does not take a file that only differs in upper and lower case for its own (macOS file system)', async () => {
    sandbox.git(root, 'rm', '--quiet', '--cached', 'a.txt')
    renameSync(at('a.txt'), at('A.TXT'))
    const before = snapshot()
    // Both rows are there: the deleted old one and the new file.
    expect(porcelain()).toEqual(['D  a.txt', '?? A.TXT'])

    await expect(discard('a.txt')).resolves.toEqual({ ok: false, reason: 'in-the-way' })

    expect(difference(before, snapshot())).toEqual([])
    expect(app.trashed).toEqual([])
  })

  it.skipIf(onWindows)('takes names literally, never as patterns (not on Windows: names with * ? [ : cannot be created)', async () => {
    const odd = ['*.txt', '?.txt', '[ab].txt', ':(glob)**', ':!a.txt', '-rf']
    for (const name of odd) write(name, 'committed\n')
    sandbox.git(root, 'add', '--all')
    sandbox.git(root, 'commit', '--quiet', '-m', 'odd names')
    for (const name of [...odd, 'a.txt', 'b.txt']) write(name, 'edited\n')

    for (const [index, name] of odd.entries()) {
      const before = snapshot()
      await expect(discard(name), name).resolves.toEqual(ok)
      expect(difference(before, snapshot()), name).toEqual([name])
      expect(porcelain(), name).toHaveLength(odd.length - index + 1)
    }
    expect([read('a.txt'), read('b.txt')]).toEqual(['edited\n', 'edited\n'])
  })

  it.skipIf(onWindows)('takes a new file with such a name literally too (not on Windows: a name with * cannot be created)', async () => {
    write('*', 'new\n')
    write('keep.txt', 'also new\n')
    sandbox.git(root, 'add', '--all')

    await expect(discard('*')).resolves.toEqual(ok)

    expect(porcelain()).toEqual(['A  keep.txt'])
    expect(app.trashed).toEqual([at('*')])
  })

  it('works without any commit', async () => {
    const empty = sandbox.repository('empty')
    const opened = await app.open(empty)
    sandbox.write(join(empty, 'staged.txt'), 's')
    sandbox.write(join(empty, 'also.txt'), 'a')
    sandbox.git(empty, 'add', '--all')
    sandbox.write(join(empty, 'untracked.txt'), 'u')

    await expect(discard('staged.txt', opened)).resolves.toEqual(ok)
    await expect(discard('untracked.txt', opened)).resolves.toEqual(ok)

    expect(porcelain(empty)).toEqual(['A  also.txt'])
    expect(app.trashed).toEqual([join(empty, 'staged.txt'), join(empty, 'untracked.txt')])
  })

  it('works in a project that is a subfolder, and in a linked worktree', async () => {
    const subfolder = await app.open(at('sub'))
    write('sub/c.txt', 'edited')
    write('a.txt', 'edited above the project')

    await expect(discard('c.txt', subfolder)).resolves.toEqual(ok)

    expect(porcelain()).toEqual([' M a.txt'])
    expect(app.asked.map((question) => question.path)).toEqual(['c.txt'])

    const tree = join(sandbox.base, 'linked')
    sandbox.git(root, 'worktree', 'add', '--quiet', '-b', 'side', tree)
    sandbox.write(join(tree, 'a.txt'), 'edited there')
    const linked = await app.open(tree)

    await expect(discard('a.txt', linked)).resolves.toEqual(ok)

    expect(porcelain(tree)).toEqual([])
    expect(read('a.txt')).toBe('edited above the project')
  })

  it('removes only the link, never what it points at', async () => {
    const outside = sandbox.write(join(sandbox.base, 'outside.txt'), 'precious')
    symlinkSync(outside, at('link'))

    await expect(discard('link')).resolves.toEqual(ok)

    expect(readFileSync(outside, 'utf8')).toBe('precious')
    expect(app.trashed).toEqual([at('link')])
  })

  it('tells the UI to read the status again', async () => {
    write('a.txt', 'edited')
    app.send.mockClear()

    await discard('a.txt')

    expect(app.send).toHaveBeenCalledWith(gitChannels.changed, {
      projectId: project.id,
      refs: false,
    })
  })
})

describe('what discarding refuses', () => {
  it('touches nothing if the user cancels', async () => {
    write('a.txt', 'edited')
    write('new.txt', 'new')
    app.answers.confirm = false
    const before = snapshot()

    for (const path of ['a.txt', 'new.txt']) {
      await expect(discard(path)).resolves.toEqual({ ok: false, reason: 'cancelled' })
    }

    expect(difference(before, snapshot())).toEqual([])
    expect(app.asked).toHaveLength(2)
    expect(app.trashed).toEqual([])
  })

  it('only knows the paths of listed changes', async () => {
    write('sub/c.txt', 'edited')
    write('sub/new/deeper.txt', 'new')
    const outside = sandbox.write(join(sandbox.base, 'outside.txt'), 'precious')
    const other = sandbox.repository('other', { 'a.txt': 'a' })
    sandbox.write(join(other, 'a.txt'), 'edited elsewhere')
    const before = snapshot()

    for (const path of [
      at('a.txt'),
      at('missing.txt'),
      at('sub'),
      at('sub/new'),
      root,
      `${root}/sub/../sub/c.txt`,
      `${root}//sub/c.txt`,
      'sub/c.txt',
      outside,
      join(other, 'a.txt'),
      at('.git/config'),
    ]) {
      await expect(app.discard(project, path), path).resolves.toEqual({
        ok: false,
        reason: 'gone',
      })
    }

    expect(difference(before, snapshot())).toEqual([])
    expect(app.asked).toEqual([])
    expect(app.trashed).toEqual([])
  })

  it('takes only a project id and a path', async () => {
    await expect(app.invoke(gitChannels.discard, project.id)).rejects.toThrow('Invalid')
    await expect(app.invoke(gitChannels.discard, project.id, ['a.txt'])).rejects.toThrow('Invalid')
    await expect(app.invoke(gitChannels.discard, project.id, at('a.txt'), true)).rejects.toThrow(
      'Invalid',
    )
    await expect(app.invoke(gitChannels.discard, 'unknown', at('a.txt'))).rejects.toThrow(
      'not open',
    )
  })

  it('leaves conflicts, other repositories and submodules alone', async () => {
    const library = sandbox.repository('library', { 'l.txt': 'l' })
    sandbox.git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', library, 'lib')
    sandbox.git(root, 'commit', '--quiet', '-m', 'submodule')
    sandbox.git(join(root, 'lib'), 'commit', '--quiet', '--allow-empty', '-m', 'moved on')
    sandbox.repository('r/inner', { 'i.txt': 'i' })
    sandbox.git(root, 'checkout', '--quiet', '-b', 'side')
    write('a.txt', 'theirs\n')
    sandbox.git(root, 'commit', '--quiet', '-m', 'theirs', 'a.txt')
    sandbox.git(root, 'checkout', '--quiet', 'main')
    write('a.txt', 'ours\n')
    sandbox.git(root, 'commit', '--quiet', '-m', 'ours', 'a.txt')
    expect(() => sandbox.git(root, 'merge', '--quiet', 'side')).toThrow()
    const before = snapshot()

    for (const path of ['a.txt', 'lib', 'inner']) {
      await expect(discard(path), path).resolves.toEqual({ ok: false, reason: 'not-possible' })
    }

    expect(difference(before, snapshot())).toEqual([])
    expect(app.asked).toEqual([])
  })

  it('does not replace a folder that took the place of a file, with other files in it', async () => {
    rmSync(at('a.txt'))
    write('a.txt/new.txt', 'only here\n')
    const before = snapshot()

    await expect(discard('a.txt')).resolves.toEqual({ ok: false, reason: 'in-the-way' })
    expect(difference(before, snapshot())).toEqual([])

    // What is new in it can go on its own, and then the file can come back.
    await expect(discard('a.txt/new.txt')).resolves.toEqual(ok)
    await expect(discard('a.txt')).resolves.toEqual(ok)
    expect(read('a.txt')).toBe('a: committed\n')
    expect(porcelain()).toEqual([])
  })

  it('does not replace a folder in place of a file that holds ignored files', async () => {
    rmSync(at('a.txt'))
    write('a.txt/secret.env', 'only here\n')
    write('.git/info/exclude', '*.env\n')

    await expect(discard('a.txt')).resolves.toEqual({ ok: false, reason: 'in-the-way' })

    expect(read('a.txt/secret.env')).toBe('only here\n')
  })

  it('does not remove a file that took the place of a folder', async () => {
    rmSync(at('sub'), { recursive: true })
    write('sub', 'only here\n')
    const before = snapshot()

    await expect(discard('sub/c.txt')).resolves.toEqual({ ok: false, reason: 'in-the-way' })

    expect(difference(before, snapshot())).toEqual([])
    expect(app.asked).toEqual([])
  })

  it('does not unstage a file that took the place of a folder', async () => {
    rmSync(at('sub'), { recursive: true })
    write('sub', 'staged\n')
    sandbox.git(root, 'add', '--all')
    rmSync(at('sub'))
    const before = snapshot()

    await expect(discard('sub/c.txt')).resolves.toEqual({ ok: false, reason: 'in-the-way' })

    expect(difference(before, snapshot())).toEqual([])
  })

  it.each(['inside', 'outside'])(
    'does not restore through a link that took the place of a folder (%s the project)',
    async (where) => {
      const target = where === 'inside' ? at('elsewhere') : join(sandbox.base, 'elsewhere')
      mkdirSync(target)
      writeFileSync(join(target, 'c.txt'), 'not yours\n')
      rmSync(at('sub'), { recursive: true })
      symlinkSync(target, at('sub'))
      const before = snapshot()

      await expect(discard('sub/c.txt')).resolves.toEqual({ ok: false, reason: 'in-the-way' })

      expect(difference(before, snapshot())).toEqual([])
      expect(readFileSync(join(target, 'c.txt'), 'utf8')).toBe('not yours\n')
      expect(app.asked).toEqual([])
    },
  )

  // git does not list what is ignored, so only a look at the disk can notice these.
  it.each(['link', 'file'])(
    'does not remove an ignored %s that took the place of a folder',
    async (what) => {
      rmSync(at('sub'), { recursive: true })
      if (what === 'link') {
        write('elsewhere/other.txt', 'not yours\n')
        symlinkSync(at('elsewhere'), at('sub'))
      } else {
        write('sub', 'only here\n')
      }
      write('.git/info/exclude', 'sub\nelsewhere/\n')
      const before = snapshot()

      await expect(discard('sub/c.txt')).resolves.toEqual({ ok: false, reason: 'in-the-way' })

      expect(difference(before, snapshot())).toEqual([])
      expect(app.asked).toEqual([])
    },
  )

  /** Runs `meanwhile` while the question is open, and then agrees. */
  async function agreeAfter(meanwhile: () => void | Promise<void>): Promise<void> {
    app.dispose()
    app = createGitApp(sandbox, {
      confirm: async (question) => {
        app.asked.push(question)
        await meanwhile()
        return true
      },
    })
    project = await app.open(root)
  }

  it.each([
    ['the file was edited again', () => void write('a.txt', 'newer work, and longer\n')],
    ['it was staged and became something else', () => rmSync(at('a.txt'))],
    [
      'it was committed and edited again',
      () => {
        sandbox.git(root, 'commit', '--quiet', '-m', 'x', 'a.txt')
        write('a.txt', 'edited after it\n')
      },
    ],
  ])('discards nothing if, during the question, %s', async (_what, meanwhile) => {
    write('a.txt', 'edited\n')
    let after: Record<string, string> = {}
    await agreeAfter(() => {
      meanwhile()
      after = snapshot()
    })

    await expect(discard('a.txt')).resolves.toEqual({ ok: false, reason: 'changed' })

    expect(difference(after, snapshot())).toEqual([])
  })

  it('discards nothing that is committed during the question', async () => {
    write('a.txt', 'edited\n')
    await agreeAfter(() => void sandbox.git(root, 'commit', '--quiet', '-m', 'x', 'a.txt'))

    await expect(discard('a.txt')).resolves.toEqual({ ok: false, reason: 'gone' })

    expect(read('a.txt')).toBe('edited\n')
  })

  it('discards nothing once the project is closed', async () => {
    write('a.txt', 'edited\n')
    write('new.txt', 'new\n')
    await agreeAfter(() => app.projects.close(project.id))

    await expect(discard('new.txt')).rejects.toThrow('not open')

    expect([read('a.txt'), read('new.txt')]).toEqual(['edited\n', 'new\n'])
    expect(app.trashed).toEqual([])
  })

  it('does not hold up another project while the question of one is open (IDE-151)', async () => {
    write('a.txt', 'edited\n')
    const second = sandbox.repository('second', base)
    sandbox.write(join(second, 'a.txt'), 'edited\n')
    const answers: ((agreed: boolean) => void)[] = []
    app.dispose()
    const confirm = vi.fn(() => new Promise<boolean>((resolve) => answers.push(resolve)))
    app = createGitApp(sandbox, { confirm })
    project = await app.open(root)
    const other = await app.open(second)

    const first = discard('a.txt')
    await expect.poll(() => confirm.mock.calls.length).toBe(1)
    const parallel = discard('a.txt', other)
    // Not "busy": its own question is asked.
    await expect.poll(() => confirm.mock.calls.length).toBe(2)
    for (const answer of answers) answer(true)

    await expect(first).resolves.toEqual(ok)
    await expect(parallel).resolves.toEqual(ok)
  })

  it('asks one question at a time', async () => {
    write('a.txt', 'edited\n')
    write('b.txt', 'edited\n')
    let answer: (agreed: boolean) => void = () => {}
    app.dispose()
    const confirm = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)))
    app = createGitApp(sandbox, { confirm })
    project = await app.open(root)

    const first = discard('a.txt')
    await expect.poll(() => confirm.mock.calls.length).toBe(1)
    await expect(discard('b.txt')).resolves.toEqual({ ok: false, reason: 'busy' })
    answer(false)
    await expect(first).resolves.toEqual({ ok: false, reason: 'cancelled' })

    const third = discard('b.txt')
    await expect.poll(() => confirm.mock.calls.length).toBe(2)
    answer(true)
    await expect(third).resolves.toEqual(ok)
  })

  it.each(['a.txt', 'new.txt', 'moved.txt', 'sub/c.txt'])(
    'changes nothing while another git holds the index: %s',
    async (path) => {
      write('a.txt', 'edited\n')
      write('new.txt', 'new\n')
      sandbox.git(root, 'add', 'new.txt')
      sandbox.git(root, 'mv', 'b.txt', 'moved.txt')
      sandbox.git(root, 'rm', '--quiet', '--cached', 'sub/c.txt')
      write('sub/c.txt', 'only here\n')
      const before = snapshot()
      write('.git/index.lock', '')

      const result = await discard(path)

      expect(result).toMatchObject({ ok: false, reason: 'failed', trashed: false })
      expect(result.ok === false && result.reason === 'failed' && result.detail).toContain(
        'index.lock',
      )
      expect(difference(before, snapshot())).toEqual([])
      expect(app.trashed).toEqual([])
    },
  )

  it('keeps the file if the Trash does not take it', async () => {
    write('new.txt', 'new\n')
    app.dispose()
    app = createGitApp(sandbox, {
      trashItem: async () => {
        throw new Error('no Trash here')
      },
    })
    project = await app.open(root)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(discard('new.txt')).resolves.toEqual({
      ok: false,
      reason: 'failed',
      detail: 'no Trash here',
      trashed: false,
    })

    expect(read('new.txt')).toBe('new\n')
  })

  it('says that the file is in the Trash if restoring fails afterwards', async () => {
    sandbox.git(root, 'mv', 'a.txt', 'sub/moved.txt')
    app.dispose()
    app = createGitApp(sandbox, {
      trashItem: async (path) => {
        renameSync(path, join(sandbox.base, 'taken'))
        // From here on, git cannot write the index.
        write('.git/index.lock', '')
      },
    })
    project = await app.open(root)

    await expect(discard('sub/moved.txt')).resolves.toMatchObject({
      ok: false,
      reason: 'failed',
      trashed: true,
    })
  })

  it.skipIf(onWindows)('does not depend on the program bits: a restored script can still run (not on Windows: no permission bits)', async () => {
    write('run.sh', '#!/bin/sh\n')
    chmodSync(at('run.sh'), 0o755)
    sandbox.git(root, 'add', 'run.sh')
    sandbox.git(root, 'commit', '--quiet', '-m', 'script')
    rmSync(at('run.sh'))

    await expect(discard('run.sh')).resolves.toEqual(ok)

    expect(lstatSync(at('run.sh')).mode & 0o111).not.toBe(0)
  })
})

describe('the question before discarding', () => {
  const kinds: DiscardQuestion['kind'][] = [
    'restore',
    'undelete',
    'replace',
    'trash',
    'unstage',
    'rename',
  ]

  it('has cancelling as its default, and names the file', () => {
    for (const kind of kinds) {
      const question = discardMessage({ kind, path: 'sub/dir/name.ts', originalPath: 'old.ts' })

      expect(question, kind).toMatchObject({
        type: 'warning',
        buttons: ['Verwerfen', 'Abbrechen'],
        defaultId: 1,
        cancelId: 1,
      })
      expect(question.message, kind).toContain('„name.ts“')
      expect(question.detail, kind).toContain('sub/dir/name.ts')
    }
  })

  it('says what goes to the Trash and what is gone for good', () => {
    const detail = (kind: DiscardQuestion['kind']): string =>
      discardMessage({ kind, path: 'a', originalPath: 'b' }).detail ?? ''

    expect(kinds.filter((kind) => detail(kind).includes('Papierkorb'))).toEqual([
      'restore',
      'replace',
      'trash',
      'rename',
    ])
    expect(kinds.filter((kind) => detail(kind).includes('nicht rückgängig'))).toEqual([
      'restore',
      'unstage',
    ])
  })
})

describe('discarding several files with one question (IDE-193)', () => {
  const many = (paths: string[], of: Project = project) =>
    app.invoke(
      gitDiscardChannels.discardMany,
      of.id,
      paths.map((path) => join(of.root, path)),
    ) as Promise<DiscardManyResult>

  it('asks once for a folder, and puts every changed or new file into the Trash', async () => {
    write('a.txt', 'a: edited\n')
    write('sub/c.txt', 'c: edited\n')
    write('sub/new.txt', 'new\n')
    rmSync(at('sub/d.txt'))

    await expect(many(['sub/c.txt', 'sub/d.txt', 'sub/new.txt'])).resolves.toEqual({
      ok: true,
      discarded: 3,
      skipped: [],
    })

    expect(app.questions).toEqual([
      { kind: 'discard-many', paths: ['sub/c.txt', 'sub/d.txt', 'sub/new.txt'], trashed: 2, lost: 0 },
    ])
    expect(app.asked).toEqual([])
    expect(app.trashed.sort()).toEqual([at('sub/c.txt'), at('sub/new.txt')])
    expect([read('sub/c.txt'), read('sub/d.txt')]).toEqual(['c: committed\n', 'd: committed\n'])
    expect(existsSync(at('sub/new.txt'))).toBe(false)
    // What was not asked about is left as it was.
    expect(porcelain()).toEqual([' M a.txt'])
  })

  it('discards nothing if the user says no', async () => {
    write('a.txt', 'a: edited\n')
    write('sub/new.txt', 'new\n')
    app.answers.ask = false
    const before = snapshot()

    await expect(many(['a.txt', 'sub/new.txt'])).resolves.toEqual({ ok: false, reason: 'cancelled' })

    expect(difference(before, snapshot())).toEqual([])
    expect(app.trashed).toEqual([])
  })

  it('says how many files lose a staged state that the Trash does not take', async () => {
    write('a.txt', 'a: staged\n')
    sandbox.git(root, 'add', 'a.txt')
    write('a.txt', 'a: edited after staging\n')
    write('brief.txt', 'x')
    sandbox.git(root, 'add', 'brief.txt')
    rmSync(at('brief.txt'))

    await expect(many(['a.txt', 'brief.txt'])).resolves.toMatchObject({ ok: true, discarded: 2 })

    expect(app.questions).toEqual([
      { kind: 'discard-many', paths: ['a.txt', 'brief.txt'], trashed: 1, lost: 2 },
    ])
  })

  it('leaves out a path that is no change, and tells which', async () => {
    write('a.txt', 'a: edited\n')

    await expect(many(['a.txt', 'b.txt'])).resolves.toEqual({
      ok: true,
      discarded: 1,
      skipped: [at('b.txt')],
    })

    expect(app.questions).toMatchObject([{ paths: ['a.txt'] }])
  })

  it('asks nothing if none of the paths is a change', async () => {
    await expect(many(['a.txt', 'missing.txt'])).resolves.toEqual({ ok: false, reason: 'nothing' })

    expect(app.questions).toEqual([])
  })

  it('discards nothing if a file changed while the user was asked', async () => {
    write('a.txt', 'a: edited\n')
    write('b.txt', 'b: edited\n')
    const changeWhileAsking = createGitApp(sandbox, {
      ask: async () => {
        write('b.txt', 'b: edited, and then some\n')
        return true
      },
    })
    app.dispose()
    app = changeWhileAsking
    project = await app.open(root)

    await expect(many(['a.txt', 'b.txt'])).resolves.toEqual({ ok: false, reason: 'changed' })

    expect([read('a.txt'), read('b.txt')]).toEqual(['a: edited\n', 'b: edited, and then some\n'])
    expect(app.trashed).toEqual([])
  })

  it('stops at the file the Trash does not take, and leaves it and the rest as they are', async () => {
    write('a.txt', 'a: edited\n')
    write('b.txt', 'b: edited\n')
    write('sub/c.txt', 'c: edited\n')
    const taken: string[] = []
    app.dispose()
    app = createGitApp(sandbox, {
      trashItem: async (path) => {
        if (path === at('b.txt')) throw new Error('no Trash here')
        taken.push(path)
        renameSync(path, join(sandbox.base, `taken-${taken.length}`))
      },
    })
    project = await app.open(root)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(many(['a.txt', 'b.txt', 'sub/c.txt'])).resolves.toEqual({
      ok: false,
      reason: 'failed',
      detail: 'no Trash here',
      discarded: 1,
    })

    expect(read('a.txt')).toBe('a: committed\n')
    expect([read('b.txt'), read('sub/c.txt')]).toEqual(['b: edited\n', 'c: edited\n'])
    expect(taken).toEqual([at('a.txt')])
  })

  it('takes a project id and a list of paths, and no empty list', async () => {
    await expect(app.invoke(gitDiscardChannels.discardMany, project.id)).rejects.toThrow('Invalid')
    await expect(app.invoke(gitDiscardChannels.discardMany, project.id, 'a.txt')).rejects.toThrow(
      'Invalid',
    )
    await expect(app.invoke(gitDiscardChannels.discardMany, project.id, [])).rejects.toThrow(
      'Invalid',
    )
    await expect(app.invoke(gitDiscardChannels.discardMany, project.id, [1])).rejects.toThrow(
      'Invalid',
    )
  })

  it('words the question with the count, and cancelling is its default', () => {
    const question = questionMessage({
      kind: 'discard-many',
      paths: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
      trashed: 4,
      lost: 1,
    })

    expect(question).toMatchObject({
      message: '10 Dateien verwerfen?',
      buttons: ['Verwerfen', 'Abbrechen'],
      defaultId: 1,
      cancelId: 1,
    })
    expect(question.detail).toContain('und 2 weitere')
    expect(question.detail).toContain('Papierkorb')
    expect(question.detail).toContain('geht ein Stand verloren')
  })
})
