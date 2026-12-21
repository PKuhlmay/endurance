import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLimit } from '../../src/main/git/limit'
import { createSizeService, measureFolder, parseDu } from '../../src/main/git/worktree-sizes'
import {
  emptySizes,
  gitWorktreeSizesChannels,
  needsMeasuring,
  ownSizes,
  staleAfterMs,
  type WorktreeSizes,
} from '../../src/shared/git-worktree-sizes'
import {
  ageText,
  barFraction,
  cellText,
  formatSize,
  largestOf,
  sizeOfRow,
  totalSize,
  totalText,
} from '../../src/renderer/src/git/size-text'
import { worktreeRows } from '../../src/renderer/src/git/worktree-list'
import type { Worktree } from '../../src/shared/git-worktrees'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onWindows } from './mac-only'

function worktree(folder: string, patch: Partial<Worktree> = {}): Worktree {
  return {
    folder,
    displayPath: folder,
    name: folder.slice(folder.lastIndexOf('/') + 1),
    branch: null,
    commit: null,
    isMain: false,
    here: false,
    locked: false,
    missing: false,
    copy: null,
    ...patch,
  }
}

/** The process id the fake `du` wrote down; the file exists a moment before it has content. */
async function pidFrom(pidFile: string): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const text = existsSync(pidFile) ? readFileSync(pidFile, 'utf8').trim() : ''
    if (text !== '') return Number(text)
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('the fake du did not start')
}

describe('the output of du', () => {
  it('reads kilobytes as bytes', () => {
    expect(parseDu('12\t/some/folder\n')).toBe(12 * 1024)
    expect(parseDu('0\t/x\n')).toBe(0)
    expect(parseDu('du: nothing\n')).toBeNull()
  })
})

describe('what a folder takes by itself', () => {
  const folders = ['/r', '/r/.claude/worktrees/a', '/r/.claude/worktrees/a/inner', '/other']

  it('takes the nearest worktrees inside away, once', () => {
    const own = ownSizes(folders, {
      '/r': 1000,
      '/r/.claude/worktrees/a': 300,
      '/r/.claude/worktrees/a/inner': 100,
      '/other': 50,
    })
    expect(own).toEqual({
      '/r': 700,
      '/r/.claude/worktrees/a': 200,
      '/r/.claude/worktrees/a/inner': 100,
      '/other': 50,
    })
    // Every byte of the disk is in one row: the rows add up to the outer folder and the rest.
    const rows = ['/r', '/r/.claude/worktrees/a', '/r/.claude/worktrees/a/inner']
    expect(rows.reduce((sum, folder) => sum + Number(own[folder]), 0)).toBe(1000)
  })

  it('waits for what lies inside before it says a folder\'s own space', () => {
    expect(ownSizes(folders, { '/r': 1000, '/other': 50 })).toEqual({ '/other': 50 })
    // The outer folder only needs the nearest worktree inside, which contains the deeper one.
    expect(
      ownSizes(folders, { '/r': 1000, '/r/.claude/worktrees/a': 300, '/other': 50 }),
    ).toEqual({ '/r': 700, '/other': 50 })
  })

  it('does not take the name of a sibling for a folder inside', () => {
    expect(ownSizes(['/r', '/r-kopien/a'], { '/r': 10, '/r-kopien/a': 4 })).toEqual({
      '/r': 10,
      '/r-kopien/a': 4,
    })
  })

  it('passes on what is missing, and takes nothing away for it', () => {
    expect(
      ownSizes(['/r', '/r/gone'], { '/r': 10, '/r/gone': 'missing' }),
    ).toEqual({ '/r': 10, '/r/gone': 'missing' })
  })
})

describe('when to measure again', () => {
  const snapshot = (patch: Partial<WorktreeSizes>): WorktreeSizes => ({ ...emptySizes, ...patch })

  it('measures without a first time, after ten minutes, and never while it runs', () => {
    const now = 1_000_000_000
    expect(needsMeasuring(snapshot({}), now)).toBe(true)
    expect(needsMeasuring(snapshot({ measuredAt: now - staleAfterMs + 1000 }), now)).toBe(false)
    expect(needsMeasuring(snapshot({ measuredAt: now - staleAfterMs - 1000 }), now)).toBe(true)
    expect(needsMeasuring(snapshot({ measuring: true }), now)).toBe(false)
  })
})

describe('how sizes are written', () => {
  it('uses decimal units and German separators', () => {
    expect(formatSize(0)).toBe('0 KB')
    expect(formatSize(812_000)).toBe('812 KB')
    expect(formatSize(12_400_000)).toBe('12,4 MB')
    expect(formatSize(8_600_000_000)).toBe('8,6 GB')
    expect(formatSize(1_234_000_000_000)).toBe('1,2 TB')
  })

  it('says how long ago', () => {
    const now = 10_000_000
    expect(ageText(now - 20_000, now)).toBe('gerade eben')
    expect(ageText(now - 2 * 60_000 - 5000, now)).toBe('vor 2 Min.')
    expect(ageText(now - 3 * 3_600_000, now)).toBe('vor 3 Std.')
    expect(ageText(now - 49 * 3_600_000, now)).toBe('vor 2 Tg.')
    expect(ageText(now + 5000, now)).toBe('gerade eben')
  })
})

describe('the space of rows and the sum', () => {
  const main = worktree('/work/r', { isMain: true, here: true })
  const loose = (count: number): Worktree[] =>
    Array.from({ length: count }, (_, i) => worktree(`/work/r/.claude/worktrees/a${i}`))

  it('is pending until the value is there, and then the number, or why there is none', () => {
    const rows = worktreeRows([main, ...loose(1)], new Set())
    const [first, second] = rows
    if (!first || !second) throw new Error('rows')
    expect(sizeOfRow(first, {})).toEqual({ kind: 'pending' })
    expect(cellText({ kind: 'pending' })).toBe('wird gemessen …')
    expect(sizeOfRow(first, { '/work/r': 5000 })).toEqual({ kind: 'size', bytes: 5000, without: 0 })
    expect(sizeOfRow(second, { '/work/r/.claude/worktrees/a0': 'missing' })).toEqual({
      kind: 'missing',
    })
    expect(cellText({ kind: 'missing' })).toBe('nicht gefunden')
    expect(sizeOfRow(second, { '/work/r/.claude/worktrees/a0': 'timeout' })).toEqual({
      kind: 'timeout',
    })
  })

  it('shows the sum of a group once all of its members have a value', () => {
    const rows = worktreeRows([main, ...loose(3)], new Set())
    const group = rows[1]
    if (!group) throw new Error('rows')
    expect(group.kind).toBe('group')
    const sizes = {
      '/work/r/.claude/worktrees/a0': 100,
      '/work/r/.claude/worktrees/a1': 200,
    }
    expect(sizeOfRow(group, sizes)).toEqual({ kind: 'pending' })
    expect(sizeOfRow(group, { ...sizes, '/work/r/.claude/worktrees/a2': 300 })).toEqual({
      kind: 'size',
      bytes: 600,
      without: 0,
    })
    expect(sizeOfRow(group, { ...sizes, '/work/r/.claude/worktrees/a2': 'missing' })).toEqual({
      kind: 'size',
      bytes: 300,
      without: 1,
    })
  })

  it('sizes the bar against the biggest row', () => {
    const cells = [
      { kind: 'size', bytes: 2000, without: 0 } as const,
      { kind: 'size', bytes: 500, without: 0 } as const,
      { kind: 'pending' } as const,
    ]
    const largest = largestOf(cells)
    expect(largest).toBe(2000)
    expect(cells.map((cell) => barFraction(cell, largest))).toEqual([1, 0.25, 0])
  })

  it('adds up all worktrees only when each has a value, and says what is left out', () => {
    const all = [main, ...loose(2)]
    expect(totalSize(all, { '/work/r': 1 })).toBeNull()
    const sizes = {
      '/work/r': 8_000_000_000,
      '/work/r/.claude/worktrees/a0': 600_000_000,
      '/work/r/.claude/worktrees/a1': 'missing' as const,
    }
    const total = totalSize(all, sizes)
    expect(total).toEqual({ bytes: 8_600_000_000, without: 1 })
    expect(totalText({ bytes: 8_600_000_000, without: 0 })).toBe('8,6 GB belegt')
    expect(totalText({ bytes: 8_600_000_000, without: 1 })).toBe('8,6 GB belegt (ohne 1 Kopie)')
    expect(totalText({ bytes: 8_600_000_000, without: 3 })).toBe('8,6 GB belegt (ohne 3 Kopien)')
  })
})

describe('measuring with du', () => {
  let sandbox: Sandbox
  beforeEach(() => {
    sandbox = createSandbox()
  })
  afterEach(() => sandbox.dispose())

  const options = () => ({ env: sandbox.env, signal: new AbortController().signal })

  it('measures a folder and says "missing" for one that is not there', async () => {
    const folder = sandbox.folder('data')
    writeFileSync(join(folder, 'big.bin'), Buffer.alloc(3 * 1024 * 1024))
    const size = await measureFolder(folder, options())
    expect(typeof size).toBe('number')
    expect(size).toBeGreaterThanOrEqual(3 * 1024 * 1024)
    expect(size).toBeLessThan(4 * 1024 * 1024)
    await expect(measureFolder(join(sandbox.base, 'nothing'), options())).resolves.toBe('missing')
  })

  it.skipIf(onWindows)('says that du is not there, not that the folder is (IDE-151; not on Windows, which has no du)', async () => {
    const folder = sandbox.folder('data')
    const env = { ...sandbox.env, PATH: sandbox.folder('empty-bin') }

    await expect(
      measureFolder(folder, { env, signal: new AbortController().signal }),
    ).resolves.toBe('unavailable')
  })

  /** A `du` that waits, and writes down its process id. */
  function slowDu(): { env: Record<string, string>; pidFile: string } {
    const bin = sandbox.folder('bin')
    const pidFile = join(bin, 'pid')
    const script = join(bin, 'du')
    writeFileSync(script, `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 30\n`)
    chmodSync(script, 0o755)
    return { env: { ...sandbox.env, PATH: `${bin}:${sandbox.env.PATH}` }, pidFile }
  }
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const pidOf = pidFrom
  const gone = async (pid: number): Promise<boolean> => {
    for (let i = 0; i < 100 && alive(pid); i++) await new Promise((r) => setTimeout(r, 20))
    return !alive(pid)
  }

  it.skipIf(onWindows)('gives up on a folder that takes too long, and leaves no process (not on Windows: a fake du script; Windows measures in-process)', async () => {
    const { env, pidFile } = slowDu()
    const result = await measureFolder(sandbox.folder('slow'), {
      env,
      signal: new AbortController().signal,
      timeoutMs: 200,
    })
    expect(result).toBe('timeout')
    expect(await gone(await pidOf(pidFile))).toBe(true)
  })

  it.skipIf(onWindows)('ends the process when the measurement is aborted (not on Windows: a fake du script; Windows measures in-process)', async () => {
    const { env, pidFile } = slowDu()
    const controller = new AbortController()
    const pending = measureFolder(sandbox.folder('slow'), { env, signal: controller.signal })
    const pid = await pidOf(pidFile)
    expect(alive(pid)).toBe(true)
    controller.abort()
    await expect(pending).resolves.toBeNull()
    expect(await gone(pid)).toBe(true)
  })

  it('runs not more than the limit at a time', async () => {
    const limit = createLimit(2)
    let running = 0
    let most = 0
    await Promise.all(
      Array.from({ length: 6 }, () =>
        limit(async () => {
          running++
          most = Math.max(most, running)
          await new Promise((r) => setTimeout(r, 10))
          running--
        }),
      ),
    )
    expect(most).toBe(2)
  })
})

describe('the sizes of a repository, in real git', () => {
  let sandbox: Sandbox
  let app: GitApp
  let root: string

  beforeEach(() => {
    sandbox = createSandbox()
    root = sandbox.repository('r', { 'a.txt': 'a\n' })
  })
  afterEach(() => {
    app.dispose()
    sandbox.dispose()
  })

  const snapshotOf = async (channel: string, projectId: string): Promise<WorktreeSizes> =>
    (await app.invoke(channel, projectId)) as WorktreeSizes
  const changes = (): WorktreeSizes[] =>
    app.send.mock.calls
      .filter(([channel]) => channel === gitWorktreeSizesChannels.changed)
      .map(([, payload]) => (payload as { snapshot: WorktreeSizes }).snapshot)
  const finished = async (): Promise<WorktreeSizes> => {
    for (let i = 0; i < 200; i++) {
      const last = changes().at(-1)
      if (last && !last.measuring && last.measuredAt !== null) return last
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error('measuring did not end')
  }

  it('measures in the background, keeps the values, and subtracts the worktrees inside', async () => {
    app = createGitApp(sandbox)
    writeFileSync(join(root, 'data.bin'), Buffer.alloc(2 * 1024 * 1024))
    const inner = join(root, '.claude', 'worktrees', 'agent-1')
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', inner)
    writeFileSync(join(inner, 'inner.bin'), Buffer.alloc(5 * 1024 * 1024))
    const project = await app.open(root)

    const first = await snapshotOf(gitWorktreeSizesChannels.read, project.id)
    expect(first).toEqual({ sizes: {}, measuring: false, measuredAt: null, revision: expect.any(Number) })

    const started = await snapshotOf(gitWorktreeSizesChannels.measure, project.id)
    expect(started.measuring).toBe(true)

    const done = await finished()
    const main = done.sizes[root]
    const copy = done.sizes[inner]
    if (typeof main !== 'number' || typeof copy !== 'number') throw new Error('no sizes')
    // The inner worktree's 5 MB are not in the main folder's row.
    expect(copy).toBeGreaterThanOrEqual(5 * 1024 * 1024)
    expect(main).toBeLessThan(5 * 1024 * 1024)
    expect(main).toBeGreaterThanOrEqual(2 * 1024 * 1024)

    // Kept in memory: read again, the values are there and nothing runs.
    const kept = await snapshotOf(gitWorktreeSizesChannels.read, project.id)
    expect({ ...kept, revision: 0 }).toEqual({ ...done, revision: 0 })
    // Each answer is newer than the one before, so that the window can tell which is the last.
    expect(kept.revision).toBeGreaterThan(done.revision)
    expect(done.revision).toBeGreaterThan(first.revision)
    expect(kept.measuring).toBe(false)
    expect(kept.measuredAt).not.toBeNull()
  })

  it('starts nothing new while a measurement runs', async () => {
    app = createGitApp(sandbox)
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', sandbox.folder('other', 'wt'))
    const project = await app.open(root)
    const asked: string[] = []
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const service = createSizeService(
      { send: app.send, status: app.git.status, projects: app.projects },
      undefined,
      async (folder) => {
        asked.push(folder)
        await gate
        return 1024
      },
    )

    const first = await service.measure(project.id)
    const second = await service.measure(project.id)
    expect([first.measuring, second.measuring]).toEqual([true, true])
    release()
    await finished()

    // Once for each of the two worktrees, not twice.
    expect(asked).toHaveLength(2)
    const after = await service.read(project.id)
    expect(after.measuring).toBe(false)
  })

  it('tells every project of the repository, not only the one that started the measurement (IDE-151)', async () => {
    app = createGitApp(sandbox)
    const copy = sandbox.folder('other', 'wt')
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', copy)
    const first = await app.open(root)
    const second = await app.open(copy)
    // The window of the second project is open and asks what is known.
    await snapshotOf(gitWorktreeSizesChannels.read, second.id)

    await snapshotOf(gitWorktreeSizesChannels.measure, first.id)
    await finished()

    const told = app.send.mock.calls
      .filter(([channel]) => channel === gitWorktreeSizesChannels.changed)
      .map(([, payload]) => payload as { projectId: string; snapshot: WorktreeSizes })
      .filter((change) => change.projectId === second.id)
    expect(told.at(-1)?.snapshot).toMatchObject({ measuring: false })
    expect(told.at(-1)?.snapshot.measuredAt).not.toBeNull()
  })

  it('does not keep the sizes of a repository that no project has open (IDE-151)', async () => {
    app = createGitApp(sandbox)
    const copy = sandbox.folder('other', 'wt')
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', copy)
    const project = await app.open(root)
    await snapshotOf(gitWorktreeSizesChannels.measure, project.id)
    await finished()
    app.projects.close(project.id)

    // The same repository, opened through one of its worktrees (a project's id is its folder's).
    const again = await app.open(copy)

    const sizes = await snapshotOf(gitWorktreeSizesChannels.read, again.id)
    expect(sizes.measuredAt).toBeNull()
    expect(sizes.sizes).toEqual({})
  })

  it('keeps "measuring" until the last folder is done, also if one measurement breaks (IDE-151)', async () => {
    app = createGitApp(sandbox)
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', sandbox.folder('other', 'wt'))
    const project = await app.open(root)
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const service = createSizeService(
      { send: app.send, status: app.git.status, projects: app.projects },
      undefined,
      async (folder) => {
        if (folder === root) throw new Error('du broke')
        await gate
        return 1024
      },
    )

    await service.measure(project.id)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect((await service.read(project.id)).measuring).toBe(true)
    release()
    await finished()

    const done = await service.read(project.id)
    expect(done.measuring).toBe(false)
    expect(Object.values(done.sizes)).toContain(1024)
  })

  it('says "missing" for a worktree whose folder is gone', async () => {
    app = createGitApp(sandbox)
    const gone = sandbox.folder('elsewhere', 'gone')
    sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', join(gone, 'wt'))
    const { rmSync } = await import('node:fs')
    rmSync(join(gone, 'wt'), { recursive: true })
    const project = await app.open(root)

    await app.invoke(gitWorktreeSizesChannels.measure, project.id)
    const done = await finished()

    expect(done.sizes[join(gone, 'wt')]).toBe('missing')
    expect(typeof done.sizes[root]).toBe('number')
  })

  it('does not measure a folder that the git metadata names but that does not point back (IDE-138)', async () => {
    app = createGitApp(sandbox)
    const victim = sandbox.repository('victim', { 'a.txt': 'a\n' })
    const admin = join(root, '.git', 'worktrees', 'victim')
    // Git writes and reads these paths with "/" only, also on Windows.
    sandbox.write(join(admin, 'gitdir'), `${join(victim, '.git').replaceAll('\\', '/')}\n`)
    sandbox.write(join(admin, 'HEAD'), `${sandbox.git(victim, 'rev-parse', 'HEAD')}\n`)
    sandbox.write(join(admin, 'commondir'), '../..\n')
    const project = await app.open(root)
    const asked: string[] = []
    const service = createSizeService(
      { send: app.send, status: app.git.status, projects: app.projects },
      undefined,
      async (folder) => {
        asked.push(folder)
        return 1024
      },
    )

    await service.measure(project.id)
    await new Promise((resolve) => setTimeout(resolve, 100))
    const done = await service.read(project.id)

    expect(asked).toEqual([root])
    expect(done.sizes[victim]).toBe('unverified')
    expect(done.sizes[root]).toBe(1024)
  })

  it.skipIf(onWindows)('stops measuring when the project closes, and leaves no du behind (not on Windows: a fake du script; Windows measures in-process)', async () => {
    const bin = sandbox.folder('bin')
    const pidFile = join(bin, 'pid')
    mkdirSync(bin, { recursive: true })
    const script = join(bin, 'du')
    writeFileSync(script, `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 30\n`)
    chmodSync(script, 0o755)
    app = createGitApp(sandbox, {
      environment: async () => ({ ...sandbox.env, PATH: `${bin}:${sandbox.env.PATH}` }),
    })
    const project = await app.open(root)

    await app.invoke(gitWorktreeSizesChannels.measure, project.id)
    const pid = await pidFrom(pidFile)
    expect(() => process.kill(pid, 0)).not.toThrow()

    app.projects.close(project.id)

    for (let i = 0; i < 100; i++) {
      try {
        process.kill(pid, 0)
      } catch {
        return
      }
      await new Promise((r) => setTimeout(r, 20))
    }
    throw new Error('du is still running after the project was closed')
  })
})
