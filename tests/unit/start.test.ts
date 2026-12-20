import { createPinia, setActivePinia } from 'pinia'
import { execFileSync } from 'node:child_process'
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { createProjectRegistry, type ProjectRegistry } from '../../src/main/projects/registry'
import { readBranch } from '../../src/main/start/git'
import { registerStartHandlers } from '../../src/main/start/ipc'
import { createRecentProjects, maxRecentProjects } from '../../src/main/start/recent'
import {
  formatOpenedAt,
  matchesSearch,
} from '../../src/renderer/src/components/start/recent-list'
import { useStartStore } from '../../src/renderer/src/stores/start'
import { startChannels, type RecentProject, type StartApi } from '../../src/shared/start'
import { onWindows } from './mac-only'

let base: string

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-start-')))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  rmSync(base, { recursive: true, force: true })
})

function folder(...parts: string[]): string {
  const path = join(base, ...parts)
  mkdirSync(path, { recursive: true })
  return path
}

/** An environment without the user's Git configuration. */
function gitEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '',
    HOME: folder('home'),
    // Homebrew's git is translated, and picks the system language even without LANG.
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', stdio: 'pipe' }).trim()
}

describe('recent projects file', () => {
  const file = (): string => join(base, 'data', 'recent-projects.json')
  const roots = (): string[] =>
    createRecentProjects(file())
      .entries()
      .map((entry) => entry.root)

  /** "/p/<name>", which on Windows gets the drive that makes it an absolute path. */
  const p = (name: string): string => resolve('/p', name)

  it('is empty without a file', () => {
    const recent = createRecentProjects(file())

    expect(recent.entries()).toEqual([])
    recent.add(p('weather'), 1000)
    expect(recent.entries()).toEqual([{ root: p('weather'), openedAt: 1000 }])
  })

  it('keeps the list across runs, the latest first and each folder once', () => {
    const recent = createRecentProjects(file())
    recent.add(p('weather'), 1000)
    recent.add(p('cash'), 2000)
    recent.add(p('weather'), 3000)

    expect(createRecentProjects(file()).entries()).toEqual([
      { root: p('weather'), openedAt: 3000 },
      { root: p('cash'), openedAt: 2000 },
    ])
  })

  it('forgets a removed folder, also in the next run', () => {
    const recent = createRecentProjects(file())
    recent.add(p('weather'), 1000)
    recent.add(p('cash'), 2000)

    recent.remove(p('cash'))
    recent.remove(p('unknown'))

    expect(roots()).toEqual([p('weather')])
  })

  it(`keeps at most ${maxRecentProjects} projects`, () => {
    const recent = createRecentProjects(file())
    for (let index = 0; index <= maxRecentProjects; index++) recent.add(p(`${index}`), index)

    expect(roots()).toHaveLength(maxRecentProjects)
    expect(roots()[0]).toBe(p(`${maxRecentProjects}`))
    expect(roots()).not.toContain(p('0'))
  })

  it.each([
    ['is not JSON', '{"version": 1, "projects": ['],
    ['is empty', ''],
    ['holds null', 'null'],
    ['holds another shape', '{"projects": {"root": "/p/weather"}}'],
  ])('starts over when the file %s, and writes a good one', (_case, content) => {
    folder('data')
    writeFileSync(file(), content)

    const recent = createRecentProjects(file())

    expect(recent.entries()).toEqual([])
    recent.add(p('cash'), 1000)
    expect(roots()).toEqual([p('cash')])
  })

  it('keeps a copy of a file that cannot be read before it writes a new one (IDE-148)', () => {
    folder('data')
    writeFileSync(file(), '{"version": 1, "projects": [')

    const recent = createRecentProjects(file())
    recent.add(p('cash'), 1000)

    const copies = readdirSync(join(base, 'data')).filter((name) => name.includes('unreadable'))
    expect(copies).toHaveLength(1)
    expect(readFileSync(join(base, 'data', copies[0] ?? ''), 'utf8')).toBe(
      '{"version": 1, "projects": [',
    )
    expect(roots()).toEqual([p('cash')])
  })

  it('writes no copy for a first start', () => {
    createRecentProjects(file()).add(p('cash'), 1000)

    expect(readdirSync(join(base, 'data'))).toEqual(['recent-projects.json'])
  })

  it('skips entries that are not usable and keeps the rest', () => {
    folder('data')
    const projects = [
      null,
      'text',
      { root: 'relative/path', openedAt: 1 },
      { root: '/p/../etc', openedAt: 1 },
      { root: '/p/trailing/', openedAt: 1 },
      { root: '/p/no-time' },
      { root: '/p/bad-time', openedAt: 'yesterday' },
      { root: p('weather'), openedAt: 2000, extra: true },
      { root: p('cash'), openedAt: 3000 },
      { root: p('weather'), openedAt: 1000 },
    ]
    writeFileSync(file(), JSON.stringify({ version: 1, projects }))

    expect(createRecentProjects(file()).entries()).toEqual([
      { root: p('cash'), openedAt: 3000 },
      { root: p('weather'), openedAt: 2000 },
    ])
  })

  it('replaces the file as a whole instead of writing into it', () => {
    const recent = createRecentProjects(file())
    recent.add(p('weather'), 1000)
    const before = readFileSync(file(), 'utf8')
    // A second name for the same file: writing in place would change it too.
    const witness = join(base, 'witness.json')
    linkSync(file(), witness)

    recent.add(p('cash'), 2000)

    // The file is JSON, where a backslash is written twice.
    expect(readFileSync(file(), 'utf8')).toContain(JSON.stringify(p('cash')).slice(1, -1))
    expect(readFileSync(witness, 'utf8')).toBe(before)
    expect(readdirSync(join(base, 'data'))).toEqual(['recent-projects.json'])
  })

  it('goes on in memory when the file cannot be written', () => {
    // A folder where the file belongs: neither reading nor replacing works.
    mkdirSync(file(), { recursive: true })
    const recent = createRecentProjects(file())

    recent.add(p('weather'), 1000)

    expect(recent.entries()).toEqual([{ root: p('weather'), openedAt: 1000 }])
    expect(console.error).toHaveBeenCalled()
    expect(readdirSync(join(base, 'data'))).toEqual(['recent-projects.json'])
  })
})

// IDE-134: the name "git" must not lead into the folder of the project, whatever the PATH holds.
describe.skipIf(onWindows)('git of the start screen (not on Windows: a fake git that is a shell script)', () => {
  it('is started in the root folder, not in the folder it is asked about', async () => {
    const bin = folder('bin')
    const log = join(base, 'git.cwd')
    writeFileSync(join(bin, 'git'), `#!/bin/sh\npwd > '${log}'\n`, { mode: 0o755 })

    await readBranch(folder('weather'), { PATH: bin })

    expect(readFileSync(log, 'utf8').trim()).toBe('/')
  })
})

describe('branch of a recent project', () => {
  const repository = (name: string): string => {
    const root = folder(name)
    git(root, 'init', '--quiet', '--initial-branch=main')
    return root
  }

  it('is the checked out branch, also before the first commit', async () => {
    const root = repository('weather')
    expect(await readBranch(root, gitEnv())).toBe('main')

    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'first')
    git(root, 'switch', '--quiet', '-c', 'feature/export')

    expect(await readBranch(root, gitEnv())).toBe('feature/export')
  })

  it('is the short commit id for a detached HEAD', async () => {
    const root = repository('weather')
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'first')
    git(root, 'switch', '--quiet', '--detach')

    expect(await readBranch(root, gitEnv())).toBe(git(root, 'rev-parse', '--short', 'HEAD'))
  })

  it('is nothing for a folder without Git, or one that is gone', async () => {
    expect(await readBranch(folder('plain'), gitEnv())).toBeNull()
    expect(await readBranch(join(base, 'missing'), gitEnv())).toBeNull()
    // The same call does find a branch, so the null above means something.
    expect(await readBranch(repository('weather'), gitEnv())).toBe('main')
  })

  it('is asked of the folder, not of a repository that the environment names', async () => {
    const other = repository('other')
    git(other, 'switch', '--quiet', '-c', 'elsewhere')

    const env = { ...gitEnv(), GIT_DIR: join(other, '.git') }

    expect(await readBranch(repository('weather'), env)).toBe('main')
  })
})

describe('start domain in the main process', () => {
  let projects: ProjectRegistry
  let handlers: Map<string, { guards: readonly Guard<unknown>[]; run: (...a: unknown[]) => unknown }>
  let time: number
  const file = (): string => join(base, 'data', 'recent-projects.json')

  /** What an app run does at its start. */
  function start(
    branches: Record<string, string> = {},
    readBranchOf: (root: string) => Promise<string | null> = async (root) => branches[root] ?? null,
  ): void {
    projects = createProjectRegistry()
    handlers = new Map()
    const ipc: IpcRegistrar = {
      on: () => {},
      handle(channel, guards, handler) {
        handlers.set(channel, {
          guards: guards as readonly Guard<unknown>[],
          run: handler as (...a: unknown[]) => unknown,
        })
      },
    }
    registerStartHandlers(
      { ipc, projects, send: () => {} },
      {
        recent: createRecentProjects(file()),
        homeDir: join(base, 'users', 'someone'),
        now: () => ++time,
        readBranch: readBranchOf,
        environment: async () => gitEnv(),
        chooseCloneParent: async () => null,
        chooseNewProject: async () => null,
        askTrust: async () => false,
      },
    )
  }

  async function call<Result>(channel: string, ...args: unknown[]): Promise<Result> {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    return (await handler.run(...args)) as Result
  }
  const list = (): Promise<RecentProject[]> => call(startChannels.listRecent)

  beforeEach(() => {
    time = 0
  })

  it('offers a list, branches and removing, and nothing to add a folder', () => {
    start()

    expect([...handlers.keys()].sort()).toEqual([
      'start:cancel-clone',
      'start:choose-clone-folder',
      'start:clone',
      'start:create-project',
      'start:list-recent',
      'start:recent-branches',
      'start:remove-recent',
    ])
    const [guard] = handlers.get(startChannels.removeRecent)?.guards ?? []
    expect([guard?.('/p/weather'), guard?.(1)]).toEqual([true, false])
  })

  it('lists what was opened, the latest first, with a path to read', async () => {
    start()
    const weather = folder('users', 'someone', 'dev', 'weather')
    const outside = folder('users', 'someone-two', 'cash')

    await projects.open(weather)
    await projects.open(outside)

    expect(await list()).toEqual([
      { root: outside, name: 'cash', displayPath: outside, openedAt: 2, exists: true },
      { root: weather, name: 'weather', displayPath: join('~', 'dev', 'weather'), openedAt: 1, exists: true },
    ])
  })

  it('lets the UI open them again, in this run and the next', async () => {
    start()
    const weather = folder('weather')
    const project = await projects.open(weather)
    projects.close(project.id)

    await expect(projects.openAllowed(weather)).resolves.toMatchObject({ root: weather })

    start()
    expect(projects.list()).toEqual([])
    await expect(projects.openAllowed(weather)).resolves.toMatchObject({ root: weather })
  })

  it('allows nothing beyond the list', async () => {
    start()
    await projects.open(folder('weather'))

    start()

    await expect(projects.openAllowed(folder('never-opened'))).rejects.toThrow('not allowed')
    await expect(projects.openAllowed(base)).rejects.toThrow('not allowed')
    await expect(projects.openAllowed(join(base, 'weather'))).resolves.toBeDefined()
  })

  it('moves a project up when it is opened again', async () => {
    start()
    const first = await projects.open(folder('weather'))
    await projects.open(folder('cash'))
    projects.close(first.id)

    await expect(projects.openAllowed(first.root)).resolves.toBeDefined()

    expect((await list()).map(({ name, openedAt }) => [name, openedAt])).toEqual([
      ['weather', 3],
      ['cash', 2],
    ])
  })

  it('marks a folder that is gone, was replaced by a file, or is now a link', async () => {
    start()
    const [gone, file, linked, kept] = ['gone', 'file', 'linked', 'kept'].map((name) =>
      folder(name),
    ) as [string, string, string, string]
    for (const root of [gone, file, linked, kept]) await projects.open(root)

    rmSync(gone, { recursive: true })
    rmSync(file, { recursive: true })
    writeFileSync(file, '')
    renameSync(linked, join(base, 'moved'))
    symlinkSync(join(base, 'moved'), linked)

    start()
    expect((await list()).map(({ name, exists }) => [name, exists])).toEqual([
      ['kept', true],
      ['linked', false],
      ['file', false],
      ['gone', false],
    ])
    await expect(projects.openAllowed(linked)).rejects.toThrow('not allowed')

    // It comes back with the folder.
    mkdirSync(gone)
    expect((await list()).find((each) => each.name === 'gone')?.exists).toBe(true)
  })

  it('removes an entry for good', async () => {
    start()
    const weather = (await projects.open(folder('weather'))).root
    await projects.open(folder('cash'))

    await call(startChannels.removeRecent, weather)

    expect((await list()).map((each) => each.name)).toEqual(['cash'])
    start()
    expect((await list()).map((each) => each.name)).toEqual(['cash'])
    await expect(projects.openAllowed(weather)).rejects.toThrow('not allowed')
  })

  it('names the branches of the folders that are there', async () => {
    const weather = folder('weather')
    const plain = folder('plain')
    const gone = folder('gone')
    start({ [weather]: 'main', [gone]: 'stale' })
    for (const root of [weather, plain, gone]) await projects.open(root)
    rmSync(gone, { recursive: true })

    expect(await call(startChannels.recentBranches)).toEqual({ [weather]: 'main' })
  })

  it('asks for the branches of at most four folders at a time (IDE-180)', async () => {
    let running = 0
    let most = 0
    start({}, async (root) => {
      running++
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running--
      return `branch-of-${root.slice(root.lastIndexOf('/') + 1)}`
    })
    const roots = Array.from({ length: 30 }, (_, index) => folder('many', `p${index}`))
    for (const root of roots) await projects.open(root)

    const branches = await call<Record<string, string>>(startChannels.recentBranches)

    expect(Object.keys(branches)).toHaveLength(30)
    expect(most).toBe(4)
  })
})

describe('time of the last opening', () => {
  const now = new Date(2026, 10, 30, 14, 0, 0).getTime()
  const minute = 60_000
  const at = (year: number, month: number, day: number, hour: number, min = 0): number =>
    new Date(year, month, day, hour, min).getTime()

  it.each([
    [now, 'gerade eben'],
    [now + 5 * minute, 'gerade eben'],
    [now - 59_000, 'gerade eben'],
    [now - minute, 'vor 1 Minute'],
    [now - 5 * minute, 'vor 5 Minuten'],
    [now - 59 * minute, 'vor 59 Minuten'],
    [now - 60 * minute, 'heute'],
    [at(2026, 10, 30, 0), 'heute'],
    [at(2026, 10, 29, 23, 59), 'gestern'],
    [at(2026, 10, 29, 0), 'gestern'],
    [at(2026, 10, 28, 23, 59), 'vor 2 Tagen'],
    [at(2026, 10, 24, 9), 'vor 6 Tagen'],
    [at(2026, 10, 23, 9), 'letzte Woche'],
    [at(2026, 10, 17, 9), 'letzte Woche'],
    [at(2026, 10, 16, 9), 'vor 2 Wochen'],
    [at(2026, 10, 2, 9), 'vor 4 Wochen'],
    [at(2026, 10, 1, 9), '01.11.2026'],
    [at(2025, 0, 5, 9), '05.01.2025'],
  ])('%s reads as "%s"', (openedAt, text) => {
    expect(formatOpenedAt(openedAt, now)).toBe(text)
  })

  it('counts calendar days across the change of the clocks', () => {
    // 49 hours lie between these two noons in Europe in October, 47 in March.
    expect(formatOpenedAt(at(2026, 9, 24, 12), at(2026, 9, 26, 12))).toBe('vor 2 Tagen')
    expect(formatOpenedAt(at(2026, 2, 28, 12), at(2026, 2, 30, 12))).toBe('vor 2 Tagen')
  })
})

describe('search in the recent projects', () => {
  const project: RecentProject = {
    root: '/Users/p/dev/Wetterstation',
    name: 'Wetterstation',
    displayPath: '~/dev/Wetterstation',
    openedAt: 0,
    exists: true,
  }

  it.each(['', '   ', 'wetter', 'STATION', ' dev/wetter ', '~/dev', 'dev station'])(
    'finds by name and shown path: "%s"',
    (search) => expect(matchesSearch(project, search)).toBe(true),
  )

  it.each(['kasse', 'Users', 'wetter kasse'])('does not find "%s"', (search) => {
    expect(matchesSearch(project, search)).toBe(false)
  })

  it('does not care how an umlaut is encoded', () => {
    const umlaut = { ...project, name: 'Bücher', displayPath: '~/Bücher' }

    expect(matchesSearch(umlaut, 'büch')).toBe(true)
    expect(matchesSearch(umlaut, 'büro')).toBe(false)
  })
})

describe('start store', () => {
  type Bridge = { [K in keyof StartApi]: Mock<StartApi[K]> }
  let bridge: Bridge
  const entry = (name: string): RecentProject => ({
    root: `/p/${name}`,
    name,
    displayPath: `/p/${name}`,
    openedAt: 0,
    exists: true,
  })

  beforeEach(() => {
    setActivePinia(createPinia())
    const cancelled = async () => ({ status: 'cancelled' as const })
    bridge = {
      chooseCloneFolder: vi.fn(async () => null),
      clone: vi.fn(cancelled),
      cancelClone: vi.fn(async () => {}),
      createProject: vi.fn(cancelled),
      onCloneProgress: vi.fn(() => () => {}),
      listRecent: vi.fn(async () => [entry('weather')]),
      recentBranches: vi.fn(async (): Promise<Record<string, string>> => ({
        '/p/weather': 'main',
      })),
      removeRecent: vi.fn(async () => {}),
    }
    vi.stubGlobal('window', { endurance: { start: bridge } })
  })

  it('shows the list without waiting for the branches', async () => {
    let answer: (branches: Record<string, string>) => void = () => {}
    bridge.recentBranches.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const store = useStartStore()

    await store.load()

    expect(store.loaded).toBe(true)
    expect(store.recent).toEqual([entry('weather')])
    expect(store.branches).toEqual({})

    answer({ '/p/weather': 'main' })
    await vi.waitFor(() => expect(store.branches).toEqual({ '/p/weather': 'main' }))
  })

  it('says so when the list cannot be read, until it can', async () => {
    bridge.listRecent.mockRejectedValueOnce(new Error('blocked'))
    const store = useStartStore()

    await store.load()

    expect(store.loaded).toBe(true)
    expect(store.error).toBe('Die zuletzt geöffneten Projekte konnten nicht geladen werden.')
    await store.load()
    expect(store.error).toBeNull()
  })

  it('drops the failure of an older request when a newer one has given the list (IDE-148)', async () => {
    let fail: (error: Error) => void = () => {}
    bridge.listRecent
      .mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
      .mockResolvedValue([entry('cash')])
    const store = useStartStore()

    const older = store.load()
    await store.load()
    fail(new Error('late'))
    await older

    expect(store.recent).toEqual([entry('cash')])
    expect(store.error).toBeNull()
  })

  it('keeps the list when only the branches fail', async () => {
    bridge.recentBranches.mockRejectedValue(new Error('no git'))
    const store = useStartStore()

    await store.load()

    await vi.waitFor(() => expect(console.error).toHaveBeenCalled())
    expect(store.recent).toHaveLength(1)
    expect(store.error).toBeNull()
  })

  it('reads the list again after removing an entry', async () => {
    const store = useStartStore()
    await store.load()
    bridge.listRecent.mockResolvedValue([])

    await store.remove('/p/weather')

    expect(bridge.removeRecent).toHaveBeenCalledWith('/p/weather')
    expect(store.recent).toEqual([])
  })

  it('says so when an entry cannot be removed', async () => {
    bridge.removeRecent.mockRejectedValue(new Error('blocked'))
    const store = useStartStore()
    await store.load()

    await store.remove('/p/weather')

    expect(store.error).toBe('Der Eintrag konnte nicht entfernt werden.')
    expect(store.recent).toHaveLength(1)
  })
})
