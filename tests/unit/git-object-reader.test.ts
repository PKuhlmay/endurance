import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createObjectReader, parseTree, type ObjectReader } from '../../src/main/git/object-reader'
import { gitMarkersChannels } from '../../src/shared/git-markers'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onWindows } from './mac-only'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function endsSoon(pid: number): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    if (!isAlive(pid)) return true
    await sleep(20)
  }
  return false
}

describe('the process that reads objects', () => {
  let sandbox: Sandbox
  let root: string
  let abort: AbortController
  let reader: ObjectReader
  /** Where the stand-in for git writes the process id of each `cat-file` it starts. */
  let pids: string

  /** The processes that were started, oldest first. */
  const started = (): number[] =>
    readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number)

  beforeEach(() => {
    sandbox = createSandbox()
    root = sandbox.repository('r', { 'a.txt': 'a\n', 'dir/b.txt': 'b\n' })
    abort = new AbortController()
    pids = join(sandbox.base, 'pids.log')
    writeFileSync(pids, '')
    if (!onWindows) {
      const bin = sandbox.folder('reader-bin')
      const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
      writeFileSync(
        join(bin, 'git'),
        `#!/bin/sh\ncase " $* " in *" cat-file --batch"*) echo $$ >> '${pids}';; esac\nexec '${real}' "$@"\n`,
      )
      chmodSync(join(bin, 'git'), 0o755)
      sandbox.env.PATH = `${bin}:${sandbox.env.PATH}`
    }
    reader = createObjectReader({
      args: ['-C', root],
      env: sandbox.env,
      signal: abort.signal,
    })
  })
  afterEach(() => {
    abort.abort()
    sandbox.dispose()
  })

  it('reads a blob, a tree and a commit, and says null for what is not there', async () => {
    const blob = await reader.read('HEAD:a.txt')
    expect(blob).toMatchObject({ type: 'blob', size: 2 })
    expect(blob?.content?.toString()).toBe('a\n')
    const tree = await reader.read('HEAD^{tree}')
    expect(tree?.type).toBe('tree')
    expect(parseTree(tree?.content ?? Buffer.alloc(0), 20).map((item) => item.name)).toEqual([
      'a.txt',
      'dir',
    ])
    expect((await reader.read('HEAD^{commit}'))?.oid).toBe(sandbox.git(root, 'rev-parse', 'HEAD'))
    expect(await reader.read('HEAD:nothing')).toBeNull()
    expect(await reader.read('0123456789abcdef0123456789abcdef01234567')).toBeNull()
    // One process for all of it.
    expect(started()).toHaveLength(onWindows ? 0 : 1)
  })

  it('never takes a line break as part of a name: that would be a second request', async () => {
    await expect(reader.read('HEAD:a.txt\nHEAD:dir/b.txt')).rejects.toThrow(TypeError)
    await expect(reader.read('HEAD:a\0')).rejects.toThrow(TypeError)
    expect((await reader.read('HEAD:a.txt'))?.content?.toString()).toBe('a\n')
  })

  it('finds entries whatever the names are: a line break, spaces, a dash, a colon, either Unicode form', async () => {
    // Windows cannot have a file with a line break or a colon in its name, so there the working
    // tree gets none of those. The reader takes names as bytes on a pipe, the same on every system.
    const names = [
      'two\nlines.txt',
      'with space.txt',
      '-dash.txt',
      'a:b.txt',
      'HEAD:x',
      'ä-composed.txt',
    ].filter((name) => !onWindows || !/[\n:]/.test(name))
    const files: Record<string, string> = {}
    for (const name of names) files[name] = `content of ${name}\n`
    files[onWindows ? 'dir with space/inner file.txt' : 'dir\nwith break/inner file.txt'] = 'inner\n'
    const folder = onWindows ? 'dir with space' : 'dir\nwith break'
    const repo = sandbox.repository('odd', files)
    const odd = createObjectReader({ args: ['-C', repo], env: sandbox.env, signal: abort.signal })

    for (const [name, content] of Object.entries(files)) {
      const item = await odd.entryAt('HEAD^{tree}', name)
      expect(item, name).toMatchObject({ mode: '100644' })
      const blob = await odd.read(item?.oid ?? '')
      expect(blob?.content?.toString(), name).toBe(content)
    }
    // The decomposed form of "ä" names the same entry as the composed one.
    expect(await odd.entryAt('HEAD^{tree}', 'a\u0308-composed.txt')).not.toBeNull()
    expect(await odd.entryAt('HEAD^{tree}', `${onWindows ? 'with space.txt' : 'two\nlines.txt'}/more`)).toBeNull()
    expect(await odd.entryAt('HEAD^{tree}', folder)).toMatchObject({ mode: '40000' })
    expect(await odd.entryAt('HEAD^{tree}', 'missing/inner')).toBeNull()
    expect(await odd.entryAt('0000000000000000000000000000000000000001^{tree}', 'x')).toBeUndefined()
  })

  it('leaves a content that is larger than wanted unread, and stays in step', async () => {
    const big = 'x'.repeat(300_000)
    sandbox.write(join(root, 'big.txt'), `${big}\n`)
    sandbox.git(root, 'add', 'big.txt')
    sandbox.git(root, 'commit', '--quiet', '--message=big')

    const skipped = await reader.read('HEAD:big.txt', 1000)
    expect(skipped).toMatchObject({ type: 'blob', size: 300_001, content: null })
    // The next answer is not the end of the last one.
    expect((await reader.read('HEAD:a.txt'))?.content?.toString()).toBe('a\n')
    const whole = await reader.read('HEAD:big.txt')
    expect(whole?.content?.length).toBe(300_001)
    const [first, second] = await Promise.all([reader.read('HEAD:a.txt'), reader.read('HEAD:dir/b.txt')])
    expect([first?.content?.toString(), second?.content?.toString()]).toEqual(['a\n', 'b\n'])
  })

  it('sees a new commit and a changed HEAD without being started again', async () => {
    expect((await reader.read('HEAD:a.txt'))?.content?.toString()).toBe('a\n')
    sandbox.write(join(root, 'a.txt'), 'second\n')
    sandbox.git(root, 'commit', '--quiet', '--all', '--message=second')
    expect((await reader.read('HEAD:a.txt'))?.content?.toString()).toBe('second\n')

    sandbox.git(root, 'switch', '--quiet', '--create', 'side', 'HEAD~1')
    expect((await reader.read('HEAD:a.txt'))?.content?.toString()).toBe('a\n')
    sandbox.write(join(root, 'a.txt'), 'side\n')
    sandbox.git(root, 'commit', '--quiet', '--all', '--amend', '--message=side')
    expect((await reader.read('HEAD:a.txt'))?.content?.toString()).toBe('side\n')
    sandbox.git(root, 'switch', '--quiet', 'main')
    expect((await reader.read('HEAD:a.txt'))?.content?.toString()).toBe('second\n')
    // After a repack that moves every object into a pack.
    sandbox.git(root, 'gc', '--quiet', '--prune=now')
    expect((await reader.read('HEAD:dir/b.txt'))?.content?.toString()).toBe('b\n')

    expect(started()).toHaveLength(onWindows ? 0 : 1)
  })

  it.skipIf(onWindows)('starts once more after its process was killed, also while it answers', async () => {
    expect((await reader.read('HEAD:a.txt'))?.content?.toString()).toBe('a\n')
    const [first] = started()
    if (first === undefined) throw new Error('not started')
    process.kill(first, 'SIGKILL')
    await endsSoon(first)

    // Killed between two requests: the next one starts a new process.
    expect((await reader.read('HEAD:a.txt'))?.content?.toString()).toBe('a\n')
    expect(started()).toHaveLength(2)

    // Killed while a request is under way: it is asked again, once.
    const [, second] = started()
    if (second === undefined) throw new Error('not started')
    const asked = reader.read('HEAD:dir/b.txt')
    process.kill(second, 'SIGKILL')
    expect((await asked)?.content?.toString()).toBe('b\n')
    expect(started().length).toBeGreaterThanOrEqual(2)
  })

  it.skipIf(onWindows)('ends with its signal, and not later than when its requests are done after close', async () => {
    await reader.read('HEAD:a.txt')
    const [pid] = started()
    if (pid === undefined) throw new Error('not started')
    expect(isAlive(pid)).toBe(true)

    // Closed while requests are queued: they are answered first.
    const answers = Promise.all([reader.read('HEAD:a.txt'), reader.read('HEAD:dir/b.txt')])
    reader.close()
    const [a, b] = await answers
    expect([a?.content?.toString(), b?.content?.toString()]).toEqual(['a\n', 'b\n'])
    expect(await endsSoon(pid)).toBe(true)

    // A request after the close still works, and leaves no process behind.
    expect((await reader.read('HEAD:a.txt'))?.content?.toString()).toBe('a\n')
    const later = started().at(-1)
    if (later === undefined) throw new Error('not started')
    expect(await endsSoon(later)).toBe(true)

    // The signal is the end of the project: the process goes, and nothing starts again.
    const open = createObjectReader({ args: ['-C', root], env: sandbox.env, signal: abort.signal })
    await open.read('HEAD:a.txt')
    const last = started().at(-1)
    if (last === undefined) throw new Error('not started')
    expect(isAlive(last)).toBe(true)
    abort.abort()
    expect(await endsSoon(last)).toBe(true)
    await expect(open.read('HEAD:a.txt')).rejects.toThrow()
    expect(started().at(-1)).toBe(last)
  })

  it('fails with what git said if there is no repository, after one more try', async () => {
    const none = createObjectReader({
      args: ['-C', sandbox.folder('plain')],
      env: sandbox.env,
      signal: abort.signal,
    })
    await expect(none.read('HEAD:a.txt')).rejects.toThrow(/not a git repository/i)
    expect(started().length).toBeGreaterThanOrEqual(onWindows ? 0 : 2)
  })
})

describe.skipIf(onWindows)('the process of a project in the app (not on Windows: a shell script finds the process id)', () => {
  let sandbox: Sandbox
  let app: GitApp
  let pids: string

  beforeEach(() => {
    sandbox = createSandbox()
    pids = join(sandbox.base, 'pids.log')
    writeFileSync(pids, '')
    const bin = sandbox.folder('reader-bin')
    const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
    writeFileSync(
      join(bin, 'git'),
      `#!/bin/sh\ncase " $* " in *" cat-file --batch"*) echo $$ >> '${pids}';; esac\nexec '${real}' "$@"\n`,
    )
    chmodSync(join(bin, 'git'), 0o755)
    sandbox.env.PATH = `${bin}:${sandbox.env.PATH}`
    app = createGitApp(sandbox)
  })
  afterEach(() => {
    app.dispose()
    sandbox.dispose()
  })

  const started = (): number[] =>
    readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number)
  const committedText = (project: { id: string }, file: string) =>
    app.invoke(gitMarkersChannels.committedText, project.id, file, null)

  it('ends when the project closes, and the other project keeps its own', async () => {
    const one = await app.open(sandbox.repository('one', { 'a.txt': 'one\n' }))
    const two = await app.open(sandbox.repository('two', { 'a.txt': 'two\n' }))
    await sleep(1100)
    expect(await committedText(one, join(one.root, 'a.txt'))).toBe('one\n')
    expect(await committedText(two, join(two.root, 'a.txt'))).toBe('two\n')
    const [first, second] = started()
    if (first === undefined || second === undefined) throw new Error('not started')

    app.projects.close(one.id)

    expect(await endsSoon(first)).toBe(true)
    expect(isAlive(second)).toBe(true)
    expect(await committedText(two, join(two.root, 'a.txt'))).toBe('two\n')
    expect(started()).toHaveLength(2)
  })

  it('leaves at most one process while a repository is too young to be kept, and none after the project', async () => {
    const project = await app.open(sandbox.repository('young', { 'a.txt': 'a\n' }))
    for (let index = 0; index < 5; index++) {
      expect(await committedText(project, join(project.root, 'a.txt'))).toBe('a\n')
    }
    await sleep(200)
    const all = started()
    expect(all.length).toBeGreaterThan(1)
    expect(all.filter(isAlive).length).toBeLessThanOrEqual(1)

    app.projects.close(project.id)

    for (const pid of all) expect(await endsSoon(pid)).toBe(true)
  })

  it('ends when the app ends', async () => {
    const project = await app.open(sandbox.repository('one', { 'a.txt': 'one\n' }))
    await committedText(project, join(project.root, 'a.txt'))
    const [pid] = started()
    if (pid === undefined) throw new Error('not started')
    expect(isAlive(pid)).toBe(true)

    app.dispose()

    expect(await endsSoon(pid)).toBe(true)
  })

  it('reads a file whose name has a line break, and sees the commit that follows', async () => {
    const root = sandbox.repository('odd', { 'two\nlines.txt': 'first\n', 'x/y\nz/inner.txt': 'deep\n' })
    const project = await app.open(root)
    await sleep(1100)
    expect(await committedText(project, join(root, 'two\nlines.txt'))).toBe('first\n')
    expect(await committedText(project, join(root, 'x/y\nz/inner.txt'))).toBe('deep\n')

    sandbox.write(join(root, 'two\nlines.txt'), 'second\n')
    sandbox.git(root, 'commit', '--quiet', '--all', '--message=second')

    expect(await committedText(project, join(root, 'two\nlines.txt'))).toBe('second\n')
    expect(started()).toHaveLength(1)
  })
})
