import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcRegistrar } from '../../src/main/ipc/handle'
import { createProjectRegistry } from '../../src/main/projects/registry'
import {
  emptyState,
  openStateFile,
  type SavedState,
  type SavedWindow,
} from '../../src/main/state/file'
import { registerStateHandlers } from '../../src/main/state/ipc'
import {
  createSessionStore,
  maxSaveDelayMs,
  saveDelayMs,
} from '../../src/main/state/session'
import {
  followWindow,
  restoreWindowMode,
  windowPlacement,
  type FollowedWindow,
} from '../../src/main/state/window'
import { resolve as german, type LocalizedText } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'
import { stateChannels, stateLimits, type ProjectSession } from '../../src/shared/state'
import { onWindows } from './mac-only'

/** What a notice says in German, as the UI writes it. */
const said = (text: LocalizedText | null | undefined): string =>
  text === null || text === undefined ? '' : german('de', text)

let base: string

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-state-')))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  rmSync(base, { recursive: true, force: true })
})

function folder(...parts: string[]): string {
  const path = join(base, ...parts)
  mkdirSync(path, { recursive: true })
  return path
}

const dataFolder = (): string => join(base, 'data')
const stateFile = (): string => join(dataFolder(), 'state.json')
const dataFiles = (): string[] => readdirSync(dataFolder()).sort()
function written(): unknown {
  expect(existsSync(stateFile()), 'the state file is there').toBe(true)
  return JSON.parse(readFileSync(stateFile(), 'utf8'))
}
const moment = (): Date => new Date('2026-12-01T10:20:30.400Z')

function put(content: string): void {
  folder('data')
  writeFileSync(stateFile(), content)
}

/** "/p/<name>", which on Windows gets the drive that makes it an absolute path. */
const p = (name: string): string => resolve('/p', name)

const full: SavedState = {
  restoreOnStart: false,
  window: { x: 40, y: 60, width: 1100, height: 700, maximized: true, fullScreen: false },
  panes: { left: 300, right: 400, bottom: 200 },
  bottomShown: { terminal: true, gitLog: false },
  foldedColumns: { left: true, right: false },
  fonts: { editor: 16, terminal: 11 },
  activeProject: p('cash'),
  projects: [
    { root: p('weather'), files: [], activeFile: null },
    {
      root: p('cash'),
      files: [
        { path: 'src/a.ts', cursor: { line: 3, column: 5 }, scroll: { line: 2, offset: 7.5 } },
        { path: 'b.ts', cursor: null, scroll: null },
      ],
      activeFile: 'b.ts',
    },
  ],
}

describe('state file', () => {
  it('is empty without a file, which is nothing to report', () => {
    const file = openStateFile(stateFile())

    expect(file.initial).toEqual(emptyState())
    expect(file.notice).toBeNull()
  })

  it('keeps everything across runs, with a schema version', () => {
    openStateFile(stateFile()).write(full)

    expect(written()).toEqual({ version: 1, ...full })
    const again = openStateFile(stateFile())
    expect(again.initial).toEqual(full)
    expect(again.notice).toBeNull()
    expect(dataFiles()).toEqual(['state.json'])
  })

  it('replaces the file as a whole and leaves it alone when nothing changed', () => {
    const file = openStateFile(stateFile())
    file.write(full)
    const first = JSON.stringify(written())
    // A change made behind its back shows whether it wrote again.
    writeFileSync(stateFile(), 'untouched')

    file.write(structuredClone(full))
    expect(readFileSync(stateFile(), 'utf8')).toBe('untouched')

    file.write({ ...full, restoreOnStart: true })
    expect(JSON.stringify(written())).not.toBe(first)
    expect(dataFiles()).toEqual(['state.json'])
  })

  it('tries again after a write that failed', () => {
    const file = openStateFile(stateFile())
    mkdirSync(stateFile(), { recursive: true })

    file.write(full)
    rmSync(stateFile(), { recursive: true })
    file.write(full)

    expect(written()).toEqual({ version: 1, ...full })
    expect(dataFiles()).toEqual(['state.json'])
  })

  it.each([
    ['is not JSON', '{"version": 1, "projects": ['],
    ['is empty', ''],
    ['holds null', 'null'],
    ['has no version', '{"projects": []}'],
    ['has a version that is no number', '{"version": "1"}'],
  ])('starts over when the file %s, and keeps a copy of it', (_case, content) => {
    put(content)

    const file = openStateFile(stateFile(), moment)

    const copy = 'state.unreadable-2026-12-01T10-20-30-400Z.json'
    expect(file.initial).toEqual(emptyState())
    expect(said(file.notice)).toBe(
      `Der gespeicherte Zustand war nicht lesbar. Eine Kopie liegt unter ${join(dataFolder(), copy)}`,
    )
    expect(readFileSync(join(dataFolder(), copy), 'utf8')).toBe(content)
    file.write(full)
    expect(written()).toEqual({ version: 1, ...full })
    expect(readFileSync(join(dataFolder(), copy), 'utf8')).toBe(content)
  })

  it('does not take over a file of a newer version, and keeps a copy of it', () => {
    const content = JSON.stringify({ version: 2, projects: [{ root: '/p/weather' }], more: 1 })
    put(content)

    const file = openStateFile(stateFile(), moment)

    const copy = join(dataFolder(), 'state.newer-2026-12-01T10-20-30-400Z.json')
    expect(file.initial).toEqual(emptyState())
    expect(said(file.notice)).toContain('neueren Version')
    expect(said(file.notice)).toContain(copy)
    expect(readFileSync(copy, 'utf8')).toBe(content)
  })

  it('never replaces a copy that is there already', () => {
    put('first')
    openStateFile(stateFile(), moment)
    put('second')

    openStateFile(stateFile(), moment)

    const copies = dataFiles().filter((name) => name !== 'state.json')
    expect(copies).toHaveLength(2)
    expect(copies.map((name) => readFileSync(join(dataFolder(), name), 'utf8')).sort()).toEqual([
      'first',
      'second',
    ])
  })

  it.skipIf(onWindows)('moves a file aside that it may not even read (not on Windows: chmod 000 does not hide a file)', () => {
    put('secret')
    chmodSync(stateFile(), 0o000)

    const file = openStateFile(stateFile(), moment)
    file.write(full)

    const copy = join(dataFolder(), 'state.unreadable-2026-12-01T10-20-30-400Z.json')
    expect(said(file.notice)).toContain(copy)
    expect(written()).toEqual({ version: 1, ...full })
    chmodSync(copy, 0o600)
    expect(readFileSync(copy, 'utf8')).toBe('secret')
  })

  it.skipIf(onWindows)('writes nothing in this run if it cannot keep a copy (not on Windows: chmod does not lock a folder)', () => {
    put('broken')
    chmodSync(dataFolder(), 0o500)
    try {
      const file = openStateFile(stateFile(), moment)
      chmodSync(dataFolder(), 0o700)

      file.write(full)

      expect(readFileSync(stateFile(), 'utf8')).toBe('broken')
      expect(said(file.notice)).toContain('wird nichts gespeichert')
      expect(said(file.notice)).toContain(stateFile())
    } finally {
      chmodSync(dataFolder(), 0o700)
    }
  })

  it('takes what is usable from a partly invalid file, and keeps a copy of all of it', () => {
    const good = { path: 'a.ts', cursor: { line: 2, column: 1 }, scroll: null }
    const content = JSON.stringify({
      version: 1,
      restoreOnStart: 'yes',
      window: { x: 0, y: 0, width: -5, height: 700, maximized: false, fullScreen: false },
      panes: { left: 300, right: 'wide', bottom: 200 },
      bottomShown: { terminal: 'yes', gitLog: false },
      foldedColumns: { left: 1, right: false },
      fonts: { editor: 400, terminal: 13 },
      activeProject: 7,
      projects: [
        null,
        { root: 'relative', files: [] },
        { root: '/p/../etc', files: [] },
        {
          root: p('weather'),
          files: [
            good,
            'text',
            { path: '/etc/passwd' },
            { path: '../outside.ts' },
            { path: 'src/../../outside.ts' },
            { path: 'src//a.ts' },
            { path: './a.ts' },
            { path: '' },
            { path: 'nul\u0000.ts' },
            { path: 'a.ts' },
            { path: 'b.ts', cursor: { line: 0, column: 1 }, scroll: { line: 1, offset: 'x' } },
          ],
          activeFile: '../outside.ts',
        },
        { root: p('weather'), files: [] },
        { root: p('cash'), files: 'none' },
      ],
    })
    put(content)

    const file = openStateFile(stateFile(), moment)

    expect(file.initial).toEqual({
      ...emptyState(),
      projects: [
        {
          root: p('weather'),
          files: [good, { path: 'b.ts', cursor: null, scroll: null }],
          activeFile: null,
        },
        { root: p('cash'), files: [], activeFile: null },
      ],
    })
    const copy = join(dataFolder(), 'state.partly-invalid-2026-12-01T10-20-30-400Z.json')
    expect(said(file.notice)).toContain(copy)
    expect(readFileSync(copy, 'utf8')).toBe(content)
  })

  it('reads a file that an editor has put a byte order mark in front of (IDE-148)', () => {
    put(`\uFEFF${JSON.stringify({ version: 1, ...full })}`)

    const file = openStateFile(stateFile())

    expect(file.initial).toEqual(full)
    expect(file.notice).toBeNull()
    expect(dataFiles()).toEqual(['state.json'])
  })

  it('reads a file with less or more than it knows without complaint', () => {
    put(
      JSON.stringify({
        version: 1,
        // A later ticket adds its own data without a new version.
        projects: [{ root: p('weather'), files: [{ path: 'a.ts' }], claude: { sessions: [] } }],
        extra: true,
      }),
    )

    const file = openStateFile(stateFile())

    expect(file.initial).toEqual({
      ...emptyState(),
      projects: [
        {
          root: p('weather'),
          files: [{ path: 'a.ts', cursor: null, scroll: null }],
          activeFile: null,
        },
      ],
    })
    expect(file.notice).toBeNull()
    expect(dataFiles()).toEqual(['state.json'])
  })

  it('reads which projects are parked; a file from before has none (IDE-127)', () => {
    put(
      JSON.stringify({
        version: 1,
        projects: [
          { root: p('weather'), files: [], parked: true },
          { root: p('cash'), files: [] },
          { root: p('photos'), files: [], parked: 'yes' },
        ],
      }),
    )

    const file = openStateFile(stateFile())

    expect(file.initial.projects.map(({ root, parked }) => [root, parked])).toEqual([
      [p('weather'), true],
      [p('cash'), undefined],
      [p('photos'), undefined],
    ])
  })
})

describe('state file: the view of a project (IDE-196)', () => {
  const read = (view: unknown) => {
    put(JSON.stringify({ version: 1, projects: [{ root: p('weather'), files: [], view }] }))
    return openStateFile(stateFile())
  }

  it('keeps the unfolded folders and the left view across runs', () => {
    const view = { folders: ['src', 'src/lib'], leftView: 'search' as const }
    openStateFile(stateFile()).write({
      ...emptyState(),
      projects: [{ root: p('weather'), files: [], activeFile: null, view }],
    })

    const again = openStateFile(stateFile())

    expect(again.initial.projects[0]?.view).toEqual(view)
    expect(again.notice).toBeNull()
  })

  it('reads a file from before, which has no view, without a word', () => {
    const file = read(undefined)

    expect(file.initial.projects[0]).not.toHaveProperty('view')
    expect(file.notice).toBeNull()
  })

  it('leaves out folders that name anything outside of the project, and notes it', () => {
    const file = read({
      folders: ['src', '../outside', '/etc', 'a//b', 3, 'src', 'x'.repeat(stateLimits.pathLength + 1)],
      leftView: 'usages',
    })

    expect(file.initial.projects[0]?.view).toEqual({ folders: ['src'], leftView: 'files' })
    expect(file.notice).not.toBeNull()
  })

  it('reads a view that is no record, or has no folders, as no view or an empty one', () => {
    expect(read('text').initial.projects[0]).not.toHaveProperty('view')
    expect(read({ leftView: 'search' }).initial.projects[0]?.view).toEqual({
      folders: [],
      leftView: 'search',
    })
    expect(read({ folders: 'src' }).initial.projects[0]?.view?.folders).toEqual([])
  })

  it('takes at most the limit of folders', () => {
    const folders = Array.from({ length: stateLimits.folders + 5 }, (_, index) => `d${index}`)

    const view = read({ folders, leftView: 'files' }).initial.projects[0]?.view

    expect(view?.folders).toEqual(folders.slice(0, stateLimits.folders))
  })
})

// --- The session of a run -----------------------------------------------------------------

/** A project folder with these files, as `Project.root` would name it. */
function project(name: string, ...files: string[]): string {
  const root = folder('projects', name)
  for (const file of files) {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), `${file}\n`)
  }
  return root
}

const savedProject = (root: string, ...paths: string[]) => ({
  root,
  files: paths.map((path) => ({ path, cursor: { line: 1, column: 1 }, scroll: null })),
  activeFile: paths[0] ?? null,
})

/** One run of the app: its registry and its session, on the state file of this test. */
function run() {
  const projects = createProjectRegistry()
  const file = openStateFile(stateFile())
  const session = createSessionStore(file, projects)
  return { projects, session }
}

const saved = (): SavedState => written() as SavedState
const savedRoots = (): string[] => saved().projects.map((each) => each.root)

function save(state: Partial<SavedState>): void {
  put(JSON.stringify({ version: 1, ...emptyState(), ...state }))
}

describe('session: restoring', () => {
  it('opens the saved projects in their order, with their tabs as absolute paths', async () => {
    const weather = project('weather', 'a.ts', 'src/b.ts')
    const cash = project('cash', 'c.ts')
    const photos = project('photos')
    save({
      panes: { left: 300, right: 400, bottom: 200 },
      activeProject: cash,
      projects: [
        {
          root: weather,
          files: [
            { path: 'src/b.ts', cursor: { line: 4, column: 2 }, scroll: { line: 3, offset: 5 } },
            { path: 'a.ts', cursor: null, scroll: null },
          ],
          activeFile: 'a.ts',
        },
        savedProject(cash, 'c.ts'),
        savedProject(photos),
      ],
    })
    const { projects, session } = run()
    expect(projects.list(), 'nothing is open before the UI asks').toEqual([])

    const loaded = await session.load()

    expect(projects.list().map((each) => each.root)).toEqual([weather, cash, photos])
    const [first, second, third] = projects.list().map((each) => each.id)
    expect(loaded).toEqual({
      restoreOnStart: true,
      activeProjectId: second,
      panes: { left: 300, right: 400, bottom: 200 },
      notices: [],
      projects: [
        {
          projectId: first,
          files: [
            {
              path: join(weather, 'src/b.ts'),
              cursor: { line: 4, column: 2 },
              scroll: { line: 3, offset: 5 },
            },
            { path: join(weather, 'a.ts'), cursor: null, scroll: null },
          ],
          activeFile: join(weather, 'a.ts'),
        },
        {
          projectId: second,
          files: [{ path: join(cash, 'c.ts'), cursor: { line: 1, column: 1 }, scroll: null }],
          activeFile: join(cash, 'c.ts'),
        },
        { projectId: third, files: [], activeFile: null },
      ],
    })
  })

  it('restores which projects are parked; a state without the flag has none (IDE-127)', async () => {
    const weather = project('weather')
    const cash = project('cash')
    const photos = project('photos')
    save({
      projects: [
        { ...savedProject(weather), parked: true },
        savedProject(cash),
        { ...savedProject(photos), parked: true },
      ],
    })
    const { projects, session } = run()

    const loaded = await session.load()

    const ids = projects.list().map((each) => each.id)
    expect(loaded.projects.map((each) => [each.projectId, each.parked])).toEqual([
      [ids[0], true],
      [ids[1], undefined],
      [ids[2], true],
    ])

    // A file without the flag, as older versions wrote it: nothing is parked.
    save({ projects: [savedProject(weather), savedProject(cash)] })
    const old = await run().session.load()
    expect(old.projects.map((each) => each.parked)).toEqual([undefined, undefined])
  })

  it('restores only once, also when the UI asks again or twice at a time', async () => {
    const weather = project('weather')
    save({ projects: [savedProject(weather)] })
    const { projects, session } = run()

    await Promise.all([session.load(), session.load()])
    const [open] = projects.list()
    projects.close(open?.id ?? '')

    expect((await session.load()).projects).toEqual([])
    expect(projects.list()).toEqual([])
  })

  it('skips projects that are gone, says so, and takes the one next to the active one', async () => {
    const weather = project('weather')
    const photos = project('photos')
    const gone = join(base, 'projects', 'gone')
    const nowAFile = join(base, 'projects', 'file')
    writeFileSync(nowAFile, '')
    save({
      activeProject: gone,
      projects: [savedProject(weather), savedProject(gone), savedProject(nowAFile), savedProject(photos)],
    })
    const { projects, session } = run()

    const loaded = await session.load()

    expect(projects.list().map((each) => each.root)).toEqual([weather, photos])
    expect(loaded.activeProjectId).toBe(projects.list()[1]?.id)
    expect(loaded.notices.map(said)).toEqual([`Nicht wiederhergestellt: ${gone}, ${nowAFile}`])
  })

  it('does not follow a link that has taken the place of a saved project', async () => {
    const weather = project('weather')
    const elsewhere = project('elsewhere')
    save({ projects: [savedProject(weather)] })
    rmSync(weather, { recursive: true })
    symlinkSync(elsewhere, weather)
    const { projects, session } = run()

    await session.load()

    expect(projects.list()).toEqual([])
    await expect(projects.openAllowed(elsewhere)).rejects.toThrow('not allowed')
  })

  it('skips files that are gone, are folders now or lead outside of the project', async () => {
    const weather = project('weather', 'a.ts', 'd.ts', 'folder/x')
    writeFileSync(join(base, 'secret'), 'secret')
    symlinkSync(join(base, 'secret'), join(weather, 'link.ts'))
    symlinkSync(base, join(weather, 'up'))
    save({
      projects: [
        {
          ...savedProject(weather, 'a.ts', 'gone.ts', 'folder', 'link.ts', 'up/secret', 'd.ts'),
          activeFile: 'link.ts',
        },
      ],
    })
    const { session } = run()

    const [restored] = (await session.load()).projects

    expect(restored?.files.map((file) => file.path)).toEqual([
      join(weather, 'a.ts'),
      join(weather, 'd.ts'),
    ])
    // The next one to the right of what is gone moves into its place.
    expect(restored?.activeFile).toBe(join(weather, 'd.ts'))
  })

  it('restores nothing when the user does not want it, and goes on saving', async () => {
    const weather = project('weather', 'a.ts')
    save({
      restoreOnStart: false,
      window: { x: 1, y: 2, width: 1000, height: 700, maximized: false, fullScreen: false },
      panes: { left: 300, right: 400, bottom: 200 },
      activeProject: weather,
      projects: [savedProject(weather, 'a.ts')],
    })
    const { projects, session } = run()

    expect(session.restoredWindow).toBeNull()
    const loaded = await session.load()

    expect(loaded).toEqual({
      restoreOnStart: false,
      activeProjectId: null,
      projects: [],
      panes: null,
      notices: [],
    })
    expect(projects.list()).toEqual([])
    const cash = await projects.open(project('cash'))
    session.flush()
    expect(savedRoots()).toEqual([cash.root])
    expect(saved().restoreOnStart).toBe(false)
  })

  it('keeps the font sizes even when the projects are not restored (IDE-175)', async () => {
    save({ restoreOnStart: false, fonts: { editor: 18, terminal: 10 } })
    const { session } = run()

    expect((await session.load()).fonts).toEqual({ editor: 18, terminal: 10 })
  })

  it.each([
    ['too small', { editor: 7, terminal: 13 }],
    ['too large', { editor: 13, terminal: 33 }],
    ['not whole', { editor: 13.5, terminal: 13 }],
    ['not a number', { editor: '13', terminal: 13 }],
    ['one missing', { editor: 13 }],
  ])('does not take a font size that is %s, and says the file was not all usable', (_, fonts) => {
    put(JSON.stringify({ version: 1, restoreOnStart: true, fonts }))

    const file = openStateFile(stateFile(), moment)

    expect(file.initial.fonts).toBeUndefined()
    expect(file.notice).not.toBeNull()
  })

  it('hands the window of the last run over', () => {
    const window = { x: 1, y: 2, width: 1000, height: 700, maximized: false, fullScreen: true }
    save({ window })

    expect(run().session.restoredWindow).toEqual(window)
  })

  it('passes on what was wrong with the file', async () => {
    put('{')

    const loaded = await run().session.load()

    expect(loaded.notices).toHaveLength(1)
    expect(said(loaded.notices[0])).toContain('nicht lesbar')
  })

  it('tells what was wrong with the file once, not again after every reload of the page (IDE-148)', async () => {
    put('{')
    const { session } = run()

    expect((await session.load()).notices).toHaveLength(1)
    expect((await session.load()).notices).toEqual([])
  })

  it('tries to restore again after a failure, and writes nothing until it has worked (IDE-148)', async () => {
    const weather = project('weather')
    const id = '11111111-1111-4111-8111-111111111111'
    const claude = {
      sessions: [{ id, claudeSessionId: id, title: 'Sitzung', folder: weather }],
      activeSession: id,
    }
    save({ projects: [{ ...savedProject(weather), claude }] })
    const { session } = run()
    const restore = vi
      .fn<(id: string, saved: unknown) => void>()
      .mockImplementationOnce(() => {
        throw new Error('not now')
      })
    session.keepClaudeSessions({ savedOf: () => undefined, restore })
    const before = readFileSync(stateFile(), 'utf8')

    await expect(session.load()).rejects.toThrow('not now')
    session.flush()
    expect(readFileSync(stateFile(), 'utf8')).toBe(before)

    expect((await session.load()).projects.map((each) => each.projectId)).toHaveLength(1)
    expect(restore).toHaveBeenCalledTimes(2)
  })
})

describe('session: saving', () => {
  const none = { activeProjectId: null, projects: [], panes: null }

  /** A run that has restored (nothing), with these projects open. */
  async function running(...names: string[]) {
    const started = run()
    await started.session.load()
    const opened = []
    for (const name of names) opened.push(await started.projects.open(project(name, 'a.ts')))
    return { ...started, opened }
  }

  const tabs = (open: Project, ...names: string[]) => ({
    projectId: open.id,
    files: names.map((name) => ({ path: join(open.root, name), cursor: null, scroll: null })),
    activeFile: names[0] === undefined ? null : join(open.root, names[0]),
  })

  it('saves what the UI reports, with files relative to their project', async () => {
    const { session, opened } = await running('weather', 'cash')
    const [weather, cash] = opened as [Project, Project]

    session.report({
      activeProjectId: cash.id,
      panes: { left: 200, right: 300, bottom: 150 },
      projects: [
        {
          projectId: cash.id,
          files: [
            {
              path: join(cash.root, 'src/b.ts'),
              cursor: { line: 9, column: 3 },
              scroll: { line: 5, offset: 2 },
            },
            { path: join(cash.root, 'a.ts'), cursor: null, scroll: null },
          ],
          activeFile: join(cash.root, 'a.ts'),
        },
        tabs(weather, 'a.ts'),
      ],
    })
    session.flush()

    expect(saved()).toEqual({
      version: 1,
      restoreOnStart: true,
      window: null,
      panes: { left: 200, right: 300, bottom: 150 },
      activeProject: cash.root,
      // The tab order is the one of the UI.
      projects: [
        {
          root: cash.root,
          files: [
            { path: 'src/b.ts', cursor: { line: 9, column: 3 }, scroll: { line: 5, offset: 2 } },
            { path: 'a.ts', cursor: null, scroll: null },
          ],
          activeFile: 'a.ts',
        },
        {
          root: weather.root,
          files: [{ path: 'a.ts', cursor: null, scroll: null }],
          activeFile: 'a.ts',
        },
      ],
    })
  })

  it('saves the tab order and the parked ones, and forgets them on close (IDE-127)', async () => {
    const { session, projects, opened } = await running('weather', 'cash', 'photos')
    const [weather, cash, photos] = opened as [Project, Project, Project]

    session.report({
      activeProjectId: cash.id,
      panes: null,
      projects: [
        { ...tabs(photos), parked: true },
        tabs(cash),
        { ...tabs(weather), parked: true },
      ],
    })
    session.flush()

    expect(saved().projects.map((each) => [each.root, each.parked])).toEqual([
      [photos.root, true],
      [cash.root, undefined],
      [weather.root, true],
    ])
    const loaded = await session.load()
    expect(loaded.projects.map((each) => [each.projectId, each.parked])).toEqual([
      [photos.id, true],
      [cash.id, undefined],
      [weather.id, true],
    ])

    // A flag that is not a plain true is no choice; a project that closes takes it along.
    session.report({
      activeProjectId: cash.id,
      panes: null,
      projects: [{ ...tabs(photos), parked: 'yes' } as unknown as ProjectSession, tabs(cash)],
    })
    session.flush()
    expect(saved().projects.map((each) => each.parked)).toEqual([undefined, undefined, undefined])

    session.report({
      activeProjectId: null,
      panes: null,
      projects: [{ ...tabs(weather), parked: true }],
    })
    await projects.close(weather.id)
    await projects.open(weather.root)
    session.flush()
    expect(saved().projects.find((each) => each.root === weather.root)?.parked).toBeUndefined()
  })

  it('keeps which tabs show the rendered view, and nothing else about it', async () => {
    const { session, opened } = await running('weather')
    const [weather] = opened as [Project]
    const reported = (rendered: unknown) => ({
      projectId: weather.id,
      files: [
        { path: join(weather.root, 'a.ts'), cursor: null, scroll: null },
        { path: join(weather.root, 'notes.md'), cursor: null, scroll: null, rendered },
      ],
      activeFile: join(weather.root, 'notes.md'),
    })

    session.report({
      activeProjectId: weather.id,
      panes: null,
      projects: [reported(true) as ProjectSession],
    })
    session.flush()

    expect(saved().projects[0]?.files).toEqual([
      { path: 'a.ts', cursor: null, scroll: null },
      { path: 'notes.md', cursor: null, scroll: null, rendered: true },
    ])
    // Another run restores it.
    writeFileSync(join(weather.root, 'notes.md'), '# Notes\n')
    const next = run()
    const loaded = await next.session.load()
    expect(loaded.projects[0]?.files.map((file) => file.rendered)).toEqual([undefined, true])

    // Anything but `true` is no choice for the rendered view.
    session.report({
      activeProjectId: weather.id,
      panes: null,
      projects: [reported('yes') as ProjectSession],
    })
    session.flush()
    expect(saved().projects[0]?.files[1]).toEqual({ path: 'notes.md', cursor: null, scroll: null })
  })

  it('never takes a folder or a path outside of a project from the UI', async () => {
    const { projects, session, opened } = await running('weather')
    const [weather] = opened as [Project]
    const secret = project('secret', 'key')
    const outside = [
      join(secret, 'key'),
      `${weather.root}/../secret/key`,
      `${weather.root}-more/a.ts`,
      weather.root,
      `${weather.root}/`,
      'a.ts',
      '/',
    ]

    session.report({
      activeProjectId: 'made-up',
      panes: null,
      projects: [
        {
          projectId: weather.id,
          files: outside.map((path) => ({ path, cursor: null, scroll: null })),
          activeFile: join(secret, 'key'),
        },
        // A project that is not open, however it is named.
        { projectId: 'made-up', files: [], activeFile: null },
        { projectId: secret, files: [], activeFile: null },
      ],
    })
    session.flush()

    expect(saved().projects).toEqual([{ root: weather.root, files: [], activeFile: null }])
    expect(saved().activeProject).toBeNull()
    expect(readFileSync(stateFile(), 'utf8')).not.toContain('secret')
    expect(projects.list().map((each) => each.root)).toEqual([weather.root])
  })

  it('leaves out unusable positions and what is beyond the limits', async () => {
    const { session, opened } = await running('weather')
    const [weather] = opened as [Project]
    const many = Array.from({ length: stateLimits.files + 5 }, (_, index) => ({
      path: join(weather.root, `${index}.ts`),
      cursor: { line: 0, column: 1.5 },
      scroll: { line: -1, offset: Number.NaN },
    }))

    session.report({ ...none, projects: [{ projectId: weather.id, files: many, activeFile: null }] })
    session.flush()

    const files = saved().projects[0]?.files ?? []
    expect(files).toHaveLength(stateLimits.files)
    expect(files[0]).toEqual({ path: '0.ts', cursor: null, scroll: null })
    // What was written can be read back without complaint.
    expect(openStateFile(stateFile()).notice).toBeNull()
  })

  it('writes no more projects than it takes over when reading (IDE-148)', async () => {
    const names = Array.from({ length: stateLimits.projects + 3 }, (_, index) => `p${index}`)
    const { session } = await running(...names)

    session.flush()

    expect(saved().projects).toHaveLength(stateLimits.projects)
    expect(openStateFile(stateFile()).notice).toBeNull()
  })

  describe('the view of a project (IDE-196)', () => {
    const reportView = (
      session: ReturnType<typeof run>['session'],
      open: Project,
      view?: { folders: string[]; leftView: 'files' | 'search' },
    ): void =>
      session.report({
        activeProjectId: open.id,
        panes: null,
        projects: [{ ...tabs(open), ...(view ? { view } : {}) }],
      })

    it('saves the unfolded folders relative to the project, and hands them back as they were', async () => {
      const { session, opened } = await running('weather')
      const [weather] = opened as [Project]

      reportView(session, weather, {
        folders: [join(weather.root, 'src'), join(weather.root, 'src/lib')],
        leftView: 'search',
      })
      session.flush()

      expect(saved().projects[0]?.view).toEqual({ folders: ['src', 'src/lib'], leftView: 'search' })
      expect(session.viewOf(weather.id)).toEqual({
        folders: [join(weather.root, 'src'), join(weather.root, 'src/lib')],
        leftView: 'search',
      })
    })

    it('takes no folder outside of the project and no more than the limit', async () => {
      const { session, opened } = await running('weather')
      const [weather] = opened as [Project]
      const inside = Array.from({ length: stateLimits.folders + 10 }, (_, index) =>
        join(weather.root, `d${index}`),
      )

      reportView(session, weather, {
        folders: [resolve('/etc'), join(weather.root, '..', 'cash'), weather.root, ...inside],
        leftView: 'files',
      })
      session.flush()

      expect(saved().projects[0]?.view?.folders).toEqual(
        inside.slice(0, stateLimits.folders).map((path) => path.slice(weather.root.length + 1)),
      )
    })

    it('keeps what it has for a project whose view the UI has not built yet', async () => {
      const { session, opened } = await running('weather')
      const [weather] = opened as [Project]
      reportView(session, weather, { folders: [join(weather.root, 'src')], leftView: 'search' })

      reportView(session, weather)
      session.flush()

      expect(saved().projects[0]?.view).toEqual({ folders: ['src'], leftView: 'search' })
    })

    it('knows nothing of a project without a view, or one that is not open', async () => {
      const { session, opened } = await running('weather')
      const [weather] = opened as [Project]

      expect(session.viewOf(weather.id)).toBeNull()
      expect(session.viewOf('nobody')).toBeNull()
    })

    it('brings the view back when the project is closed and opened again', async () => {
      const { session, projects, opened } = await running('weather')
      const [weather] = opened as [Project]
      reportView(session, weather, { folders: [join(weather.root, 'src')], leftView: 'search' })

      await projects.close(weather.id)
      const again = await projects.open(weather.root)

      expect(session.viewOf(again.id)).toEqual({
        folders: [join(weather.root, 'src')],
        leftView: 'search',
      })
    })

    it('forgets the oldest closed project after the limit', async () => {
      const { session, projects } = await running()
      const roots = Array.from({ length: stateLimits.closedProjects + 1 }, (_, index) =>
        project(`p${index}`),
      )
      for (const root of roots) {
        const open = await projects.open(root)
        reportView(session, open, { folders: [join(root, 'src')], leftView: 'search' })
        await projects.close(open.id)
      }

      const first = await projects.open(roots[0] as string)
      const last = await projects.open(roots[roots.length - 1] as string)

      expect(session.viewOf(first.id)).toBeNull()
      expect(session.viewOf(last.id)?.leftView).toBe('search')
    })

    it('restores the view of the last run, for the UI to ask for once a project is shown', async () => {
      const weather = project('weather')
      save({
        projects: [
          {
            ...savedProject(weather),
            view: { folders: ['src', 'src/lib'], leftView: 'search' },
          },
        ],
      })
      const { session, projects } = run()

      const loaded = await session.load()

      const [open] = projects.list()
      expect(loaded.projects[0], 'not part of the load').not.toHaveProperty('view')
      expect(session.viewOf(open?.id ?? '')).toEqual({
        folders: [join(weather, 'src'), join(weather, 'src/lib')],
        leftView: 'search',
      })
    })
  })

  it('saves by itself after a moment, and keeps projects that the UI has not named yet', async () => {
    const { session, opened } = await running('weather')
    vi.useFakeTimers()
    const [weather] = opened as [Project]

    session.report({ ...none, activeProjectId: weather.id, projects: [tabs(weather, 'a.ts')] })
    expect(existsSync(stateFile()), 'not at once').toBe(false)
    vi.advanceTimersByTime(saveDelayMs)

    expect(saved().projects[0]?.files).toHaveLength(1)
    session.report({ ...none, projects: [] })
    vi.advanceTimersByTime(saveDelayMs)
    expect(saved().projects[0]?.files).toHaveLength(1)
  })

  it('does not put saving off for ever while changes keep coming', async () => {
    const { session } = await running('weather')
    vi.useFakeTimers()

    let waited = 0
    while (!existsSync(stateFile()) && waited < 2 * maxSaveDelayMs) {
      session.report({ ...none, panes: { left: waited, right: 300, bottom: 200 } })
      vi.advanceTimersByTime(saveDelayMs / 2)
      waited += saveDelayMs / 2
    }

    expect(waited).toBeLessThanOrEqual(maxSaveDelayMs)
    expect(existsSync(stateFile())).toBe(true)
  })

  it('saves opening, closing and the window without a report', async () => {
    const { projects, session, opened } = await running('weather', 'cash')
    vi.useFakeTimers()
    const [weather, cash] = opened as [Project, Project]
    session.report({ ...none, projects: [tabs(weather, 'a.ts'), tabs(cash, 'a.ts')] })
    session.flush()

    projects.close(weather.id)
    vi.advanceTimersByTime(saveDelayMs)
    expect(savedRoots()).toEqual([cash.root])

    // Opened again, it starts without the tabs from before.
    await projects.open(weather.root)
    vi.advanceTimersByTime(saveDelayMs)
    expect(saved().projects).toEqual([
      expect.objectContaining({ root: cash.root }),
      { root: weather.root, files: [], activeFile: null },
    ])

    const window = { x: 5, y: 6, width: 999, height: 700, maximized: true, fullScreen: false }
    session.setWindow(window)
    vi.advanceTimersByTime(saveDelayMs)
    expect(saved().window).toEqual(window)
  })

  it('keeps the file as it is until the projects are restored', async () => {
    const weather = project('weather', 'a.ts')
    save({ projects: [savedProject(weather, 'a.ts')] })
    const before = readFileSync(stateFile(), 'utf8')
    const { session } = run()
    vi.useFakeTimers()

    // The window can move, close and the app quit before the UI is there.
    session.setWindow({ x: 5, y: 6, width: 999, height: 700, maximized: false, fullScreen: false })
    session.flush()
    vi.advanceTimersByTime(maxSaveDelayMs)
    expect(readFileSync(stateFile(), 'utf8')).toBe(before)

    vi.useRealTimers()
    await session.load()
    session.flush()
    expect(saved().projects).toEqual([savedProject(weather, 'a.ts')])
    expect(saved().window?.width).toBe(999)
  })

  it('writes the switch for restoring at once', async () => {
    const { session } = await running()

    session.setRestoreOnStart(false)

    expect(saved().restoreOnStart).toBe(false)
    expect((await session.load()).restoreOnStart).toBe(false)
  })

  it('tells at once whether the next start reopens the projects (IDE-194)', async () => {
    const { session } = await running()
    expect(session.restoresOnStart()).toBe(true)

    session.setRestoreOnStart(false)
    expect(session.restoresOnStart()).toBe(false)

    session.setRestoreOnStart(true)
    expect(session.restoresOnStart()).toBe(true)
  })

  it('shows the UI what it had again, as after a reload of the page', async () => {
    const { session, opened } = await running('weather', 'cash')
    const [weather, cash] = opened as [Project, Project]
    const panes = { left: 200, right: 300, bottom: 150 }
    const reported = {
      activeProjectId: cash.id,
      panes,
      bottomShown: { terminal: false, gitLog: true },
      foldedColumns: { left: false, right: true },
      projects: [tabs(weather, 'a.ts'), tabs(cash)],
    }

    session.report(reported)

    expect(await session.load()).toEqual({ ...reported, restoreOnStart: true, notices: [] })
  })
})

describe('the IPC of the state', () => {
  function register() {
    const channels = new Map<
      string,
      { guards: ((value: unknown) => boolean)[]; handler: (...args: unknown[]) => unknown }
    >()
    const session = {
      keepClaudeSessions: vi.fn(),
      restoredWindow: null,
      setWindow: vi.fn(),
      load: vi.fn(),
      report: vi.fn(),
      setRestoreOnStart: vi.fn(),
      restoresOnStart: vi.fn(() => true),
      viewOf: vi.fn(() => null),
      flush: vi.fn(),
    }
    registerStateHandlers(
      {
        handle: (channel: string, guards: unknown, handler: unknown) => {
          channels.set(channel, { guards, handler } as never)
        },
      } as unknown as IpcRegistrar,
      session,
    )
    return { channels, session }
  }

  const accepts = (channel: string, value: unknown): boolean | undefined =>
    register().channels.get(channel)?.guards[0]?.(value)

  const good = {
    activeProjectId: null,
    panes: { left: 1, right: 2, bottom: 3 },
    projects: [
      {
        projectId: 'a',
        files: [{ path: '/p/a', cursor: { line: 1, column: 1 }, scroll: null }],
        activeFile: '/p/a',
      },
    ],
  }

  it('offers nothing that names a folder to restore', () => {
    expect([...register().channels.keys()].sort()).toEqual(Object.values(stateChannels).sort())
  })

  it('takes a session of the right shape only', () => {
    expect(accepts(stateChannels.report, good)).toBe(true)
    expect(accepts(stateChannels.report, { ...good, panes: null })).toBe(true)
    expect(
      accepts(stateChannels.report, { ...good, foldedColumns: { left: true, right: false } }),
    ).toBe(true)
    expect(accepts(stateChannels.report, { ...good, fonts: { editor: 14, terminal: 12 } })).toBe(true)
    const [one] = good.projects
    expect(accepts(stateChannels.report, { ...good, projects: [{ ...one, parked: true }] })).toBe(
      true,
    )
    for (const bad of [
      null,
      'text',
      [],
      {},
      { ...good, activeProjectId: 1 },
      { ...good, panes: { left: 1, right: 2 } },
      { ...good, foldedColumns: { left: true } },
      { ...good, foldedColumns: { left: 1, right: 0 } },
      { ...good, fonts: { editor: 13 } },
      { ...good, fonts: 13 },
      { ...good, projects: {} },
      { ...good, projects: [null] },
      { ...good, projects: [{ ...one, projectId: 1 }] },
      { ...good, projects: [{ ...one, files: 'a' }] },
      { ...good, projects: [{ ...one, files: [{ path: 1, cursor: null, scroll: null }] }] },
      { ...good, projects: [{ ...one, files: [{ path: '/p/a', cursor: 1, scroll: null }] }] },
      { ...good, projects: [{ ...one, files: [{ path: '/p/a', cursor: null, scroll: {} }] }] },
      { ...good, projects: [{ ...one, activeFile: 3 }] },
      { ...good, projects: [{ ...one, parked: 'yes' }] },
      { ...good, projects: [{ ...one, parked: false }] },
    ]) {
      expect(accepts(stateChannels.report, bad), JSON.stringify(bad)).toBe(false)
    }
  })

  // The session keeps the first `stateLimits.*`; what is far beyond is not a session but work for
  // the main process to do for nothing (IDE-142).
  it('takes no session of absurd size', () => {
    const [one] = good.projects
    const file = { path: '/p/a', cursor: null, scroll: null }
    const projectsOf = (count: number) => ({ ...good, projects: Array.from({ length: count }, () => one) })
    const filesOf = (count: number) => ({
      ...good,
      projects: [{ ...one, files: Array.from({ length: count }, () => file) }],
    })

    expect(accepts(stateChannels.report, projectsOf(stateLimits.projects * 10))).toBe(true)
    expect(accepts(stateChannels.report, projectsOf(stateLimits.projects * 10 + 1))).toBe(false)
    expect(accepts(stateChannels.report, filesOf(stateLimits.files * 10))).toBe(true)
    expect(accepts(stateChannels.report, filesOf(stateLimits.files * 10 + 1))).toBe(false)
    const long = `/${'a'.repeat(stateLimits.pathLength)}`
    expect(accepts(stateChannels.report, { ...good, projects: [{ ...one, activeFile: long }] })).toBe(false)
    expect(accepts(stateChannels.report, filesOf(1))).toBe(true)
    expect(
      accepts(stateChannels.report, { ...good, projects: [{ ...one, files: [{ ...file, path: long }] }] }),
    ).toBe(false)
  })

  it('takes a view of folders and a left view, and nothing else (IDE-196)', () => {
    const [one] = good.projects
    const view = { folders: ['/p/a/src'], leftView: 'search' }
    expect(accepts(stateChannels.report, { ...good, projects: [{ ...one, view }] })).toBe(true)
    for (const bad of [
      null,
      'text',
      { ...view, folders: 'src' },
      { ...view, folders: [3] },
      { ...view, folders: [`/${'a'.repeat(stateLimits.pathLength)}`] },
      { ...view, folders: Array.from({ length: stateLimits.folders * 10 + 1 }, () => '/p/a/x') },
      { ...view, leftView: 'usages' },
      { folders: [] },
    ]) {
      expect(
        accepts(stateChannels.report, { ...good, projects: [{ ...one, view: bad }] }),
        JSON.stringify(bad),
      ).toBe(false)
    }
  })

  it('asks for the view of a project by its id', () => {
    expect(accepts(stateChannels.viewOf, 'id-1')).toBe(true)
    expect(accepts(stateChannels.viewOf, 1)).toBe(false)
  })

  it('takes only a boolean for the switch', () => {
    expect(accepts(stateChannels.setRestoreOnStart, false)).toBe(true)
    expect(accepts(stateChannels.setRestoreOnStart, 'false')).toBe(false)
  })
})

describe('the window of the last run', () => {
  /** A laptop display with its menu bar, and a larger one to the left of it. */
  const laptop = { x: 0, y: 25, width: 1512, height: 920 }
  const left = { x: -2560, y: 0, width: 2560, height: 1415 }
  const displays = [laptop, left]
  const normal = { maximized: false, fullScreen: false }
  const at = (x: number, y: number, width = 1100, height = 700): SavedWindow => ({
    x,
    y,
    width,
    height,
    ...normal,
  })

  it('is the default one without a saved window', () => {
    expect(windowPlacement(null, displays)).toEqual({ width: 1280, height: 800 })
  })

  it.each([
    ['on the main display', at(100, 80)],
    ['on a second display', at(-2000, 200, 1800, 1200)],
    ['partly off the screen, its title bar still within reach', at(1300, 80)],
  ])('comes back where it was %s', (_case, window) => {
    const { x, y, width, height } = window
    expect(windowPlacement(window, displays)).toEqual({ x, y, width, height })
  })

  it.each([
    ['on a display that is gone', at(3000, 100)],
    ['below every display', at(100, 2000)],
    ['above every display', at(100, -900)],
    ['with only a sliver in sight', at(1500, 80)],
  ])('keeps its size but not its place if it was %s', (_case, window) => {
    expect(windowPlacement(window, displays)).toEqual({ width: 1100, height: 700 })
  })

  it('shrinks to the display it is on, but not below the smallest window', () => {
    expect(windowPlacement(at(10, 30, 4000, 3000), displays)).toEqual({
      x: 10,
      y: 30,
      width: 1512,
      height: 920,
    })
    expect(windowPlacement(at(5000, 30, 4000, 3000), displays)).toEqual({
      width: 1512,
      height: 920,
    })
    expect(windowPlacement(at(10, 30, 100, 50), displays)).toEqual({
      x: 10,
      y: 30,
      width: 960,
      height: 600,
    })
    expect(windowPlacement(at(0, 0), [{ x: 0, y: 0, width: 800, height: 500 }])).toEqual({
      x: 0,
      y: 0,
      width: 960,
      height: 600,
    })
  })

  const modes = () => ({ maximize: vi.fn(), setFullScreen: vi.fn() })

  it.each([
    ['a normal window', normal, 0, 0],
    ['a maximized one', { maximized: true, fullScreen: false }, 1, 0],
    ['one in full screen', { maximized: false, fullScreen: true }, 0, 1],
    // macOS counts a window that fills the screen as maximized too.
    ['one in full screen that counts as maximized', { maximized: true, fullScreen: true }, 0, 1],
  ])('is %s again', (_case, mode, maximized, fullScreen) => {
    const window = modes()

    restoreWindowMode(window, { ...at(0, 30), ...mode }, false)

    expect(window.maximize).toHaveBeenCalledTimes(maximized)
    expect(window.setFullScreen).toHaveBeenCalledTimes(fullScreen)
  })

  it('never changes the mode of a window that must not be seen: that would show it', () => {
    const window = modes()

    restoreWindowMode(window, { ...at(0, 30), maximized: true, fullScreen: false }, true)
    restoreWindowMode(window, { ...at(0, 30), maximized: false, fullScreen: true }, true)

    expect(window.maximize).not.toHaveBeenCalled()
    expect(window.setFullScreen).not.toHaveBeenCalled()
  })

  function followed() {
    const listeners = new Map<string, () => void>()
    const now = { bounds: { x: 1, y: 30, width: 1000, height: 700 }, ...normal, destroyed: false }
    const window = {
      on: (name: string, listener: () => void) => {
        listeners.set(name, listener)
      },
      getNormalBounds: () => now.bounds,
      isMaximized: () => now.maximized,
      isFullScreen: () => now.fullScreen,
      isDestroyed: () => now.destroyed,
    }
    const steps: unknown[] = []
    const session = {
      setWindow: (saved: SavedWindow) => void steps.push(saved),
      flush: () => void steps.push('flush'),
    }
    followWindow(window as unknown as FollowedWindow, session)
    return { now, steps, emit: (name: string) => listeners.get(name)?.() }
  }

  it('is taken over from the start and after every change', () => {
    const { now, steps, emit } = followed()
    expect(steps).toEqual([{ ...now.bounds, ...normal }])

    for (const name of [
      'resize',
      'move',
      'maximize',
      'unmaximize',
      'enter-full-screen',
      'leave-full-screen',
    ]) {
      steps.length = 0
      now.bounds = { ...now.bounds, x: now.bounds.x + 1 }
      now.maximized = !now.maximized
      emit(name)
      expect(steps, name).toEqual([
        { ...now.bounds, maximized: now.maximized, fullScreen: false },
      ])
    }
  })

  it('is written at once when the window closes', () => {
    const { now, steps, emit } = followed()
    steps.length = 0
    now.fullScreen = true

    emit('close')

    expect(steps).toEqual([{ ...now.bounds, maximized: false, fullScreen: true }, 'flush'])
  })

  it('is left alone once the window is gone', () => {
    const { now, steps, emit } = followed()
    steps.length = 0
    now.destroyed = true

    emit('resize')

    expect(steps).toEqual([])
  })
})
