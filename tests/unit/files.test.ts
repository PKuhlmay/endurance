import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFolder } from '../../src/main/files/listing'
import {
  copyEntryPath,
  createEntry,
  openInBrowser,
  renameEntry,
  revealEntry,
  trashEntry,
  type TrashActions,
} from '../../src/main/files/operations'
import { registerFileHandlers } from '../../src/main/files/service'
import { createProjectWatcher, type WatchTree } from '../../src/main/files/watcher'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { createProjectRegistry, type ProjectRegistry } from '../../src/main/projects/registry'
import {
  childPath,
  filesChannels,
  isAtOrBelowPath,
  isHtmlPath,
  parentPath,
  relativePath,
} from '../../src/shared/files'
import type { Project } from '../../src/shared/projects'
import { onWindows } from './mac-only'

let base: string
let root: string
let outside: string
let projects: ProjectRegistry
let project: Project

const caseInsensitive = existsSync(tmpdir().toUpperCase())

beforeEach(async () => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-files-')))
  root = join(base, 'project')
  outside = join(base, 'outside')
  mkdirSync(root)
  mkdirSync(outside)
  writeFileSync(join(outside, 'secret.txt'), 'secret')
  projects = createProjectRegistry()
  project = await projects.open(root)
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const at = (...parts: string[]): string => join(root, ...parts)
function file(path: string, content = ''): string {
  mkdirSync(dirname(at(path)), { recursive: true })
  writeFileSync(at(path), content)
  return at(path)
}
function folder(path: string): string {
  mkdirSync(at(path), { recursive: true })
  return at(path)
}
const names = (path = root): string[] => readdirSync(path).sort()
const read = (path: string): string => readFileSync(path, 'utf8')

describe('path spelling helpers', () => {
  it('joins and splits paths, also at the file system root', () => {
    expect([childPath('/a', 'b'), childPath('/', 'b')]).toEqual(['/a/b', '/b'])
    expect([parentPath('/a/b'), parentPath('/a')]).toEqual(['/a', '/'])
  })

  it('spells the way from the project folder with slashes and no leading "./"', () => {
    expect([
      relativePath('/p', '/p/src/main/git/log.ts'),
      relativePath('/p/', '/p/a.ts'),
      relativePath('/', '/a.ts'),
      relativePath('/p', '/p/a b/ä#?.html'),
    ]).toEqual(['src/main/git/log.ts', 'a.ts', 'a.ts', 'a b/ä#?.html'])
  })

  it('takes .html and .htm for pages, in any case, and no dotfile or longer ending', () => {
    expect(
      ['/p/a.html', '/p/a.htm', '/p/A.HTML', '/p/x/a b.Htm'].map(isHtmlPath),
    ).toEqual([true, true, true, true])
    expect(
      ['/p/a.txt', '/p/a.html.txt', '/p/.html', '/p/a.xhtml', '/p/html', '/p/a.html/'].map(
        isHtmlPath,
      ),
    ).toEqual([false, false, false, false, false, false])
  })

  it('has no relative path for the folder itself or for what is not below it', () => {
    expect([relativePath('/p', '/p'), relativePath('/p', '/pq/a.ts'), relativePath('/p', '/x')]).toEqual([
      null,
      null,
      null,
    ])
  })

  it('knows what is below a folder, and that a longer name is not', () => {
    expect(
      ['/a/bc', '/a/bc/d', '/a/bcd', '/a/b'].map((path) => isAtOrBelowPath(path, '/a/bc')),
    ).toEqual([true, true, false, false])
  })
})

describe('listing a folder', () => {
  const list = async (path = root) =>
    readFolder(projects, project.id, path, await projects.resolvePath(project.id, path))

  it('shows folders first, each group in natural order without regard to case', async () => {
    for (const name of ['b.txt', 'A.txt', 'file10', 'file9', '.env']) file(name)
    for (const name of ['zeta', 'Alpha', 'node_modules']) folder(name)

    const entries = await list()

    expect(entries?.map((entry) => entry.name)).toEqual([
      'Alpha',
      'node_modules',
      'zeta',
      '.env',
      'A.txt',
      'b.txt',
      'file9',
      'file10',
    ])
    expect(entries?.[0]).toEqual({ name: 'Alpha', kind: 'folder', link: false })
    expect(entries?.[3]).toEqual({ name: '.env', kind: 'file', link: false })
  })

  it('leaves out .git and .DS_Store', async () => {
    file('.git/HEAD')
    file('.DS_Store')
    file('.gitignore')

    expect((await list())?.map((entry) => entry.name)).toEqual(['.gitignore'])
  })

  it('reads only the folder asked for', async () => {
    file('src/deep/main.ts')

    expect(await list()).toEqual([{ name: 'src', kind: 'folder', link: false }])
  })

  it('describes links by their target, and gives nothing away about targets outside', async () => {
    file('src/main.ts')
    symlinkSync(at('src'), at('folder-in'))
    symlinkSync(at('src', 'main.ts'), at('file-in'))
    symlinkSync(outside, at('folder-out'))
    symlinkSync(join(outside, 'secret.txt'), at('file-out'))
    symlinkSync(at('nowhere'), at('dangling'))
    symlinkSync(at('loop'), at('loop'))

    const entries = await list()

    expect(entries?.map(({ name, kind, link }) => [name, kind, link])).toEqual([
      ['folder-in', 'folder', true],
      ['src', 'folder', false],
      ['dangling', 'unavailable', true],
      ['file-in', 'file', true],
      ['file-out', 'unavailable', true],
      ['folder-out', 'unavailable', true],
      ['loop', 'unavailable', true],
    ])
  })

  it('is null when there is no folder', async () => {
    file('a.txt')

    expect(await list(at('gone'))).toBeNull()
    expect(await list(at('a.txt'))).toBeNull()
  })
})

describe('creating', () => {
  const create = (path: string, name: string, kind: 'file' | 'folder' = 'file') =>
    createEntry(projects, project.id, path, name, kind)

  it('creates an empty file and a folder', async () => {
    await expect(create(root, 'new.ts')).resolves.toEqual({ ok: true })
    await expect(create(root, 'new', 'folder')).resolves.toEqual({ ok: true })

    expect(read(at('new.ts'))).toBe('')
    expect(lstatSync(at('new')).isDirectory()).toBe(true)
  })

  it.each([
    ['file', 'file'],
    ['file', 'folder'],
    ['folder', 'file'],
    ['folder', 'folder'],
  ] as const)('never replaces a %s by a new %s', async (existing, kind) => {
    if (existing === 'file') file('taken', 'content')
    else file('taken/inside', 'content')

    await expect(create(root, 'taken', kind)).resolves.toEqual({ ok: false, reason: 'exists' })

    expect(read(existing === 'file' ? at('taken') : at('taken', 'inside'))).toBe('content')
  })

  it.runIf(caseInsensitive)('treats another spelling in case as taken', async () => {
    file('Readme.md', 'content')

    await expect(create(root, 'README.md')).resolves.toEqual({ ok: false, reason: 'exists' })
    expect(read(at('Readme.md'))).toBe('content')
  })

  it('does not write through a link that leads nowhere', async () => {
    symlinkSync(join(outside, 'not-yet'), at('dangling'))

    await expect(create(root, 'dangling')).resolves.toEqual({ ok: false, reason: 'exists' })
    expect(existsSync(join(outside, 'not-yet'))).toBe(false)
  })

  it.each(['', '.', '..', 'a/b', '../up', 'nul\0', 'x'.repeat(300)])(
    'refuses the name %j',
    async (name) => {
      await expect(create(root, name)).resolves.toEqual({ ok: false, reason: 'invalid-name' })
      expect(names()).toEqual([])
      expect(names(base)).toEqual(['outside', 'project'])
    },
  )

  it('rejects a folder outside of the project, also through a link', async () => {
    symlinkSync(outside, at('out'))

    await expect(create(outside, 'x')).rejects.toThrow('outside of the project')
    await expect(create(at('out'), 'x')).rejects.toThrow('outside of the project')
    expect(names(outside)).toEqual(['secret.txt'])
  })

  it('reports a folder that is gone', async () => {
    await expect(create(at('gone'), 'x')).resolves.toEqual({ ok: false, reason: 'missing' })
  })
})

describe('renaming', () => {
  const rename = (path: string, name: string) => renameEntry(projects, project.id, path, name)

  it('renames a file and keeps its content', async () => {
    file('old.ts', 'content')

    await expect(rename(at('old.ts'), 'new.ts')).resolves.toEqual({ ok: true })

    expect(names()).toEqual(['new.ts'])
    expect(read(at('new.ts'))).toBe('content')
  })

  it('renames a folder with what is in it', async () => {
    file('old/inside', 'content')

    await expect(rename(at('old'), 'new')).resolves.toEqual({ ok: true })

    expect(names()).toEqual(['new'])
    expect(read(at('new', 'inside'))).toBe('content')
  })

  it.each(['file', 'folder'] as const)('changes only the case of a %s name', async (kind) => {
    if (kind === 'file') file('name', 'content')
    else file('name/inside', 'content')

    await expect(rename(at('name'), 'Name')).resolves.toEqual({ ok: true })

    expect(names()).toEqual(['Name'])
    expect(read(kind === 'file' ? at('Name') : at('Name', 'inside'))).toBe('content')
  })

  it('does nothing for the same name', async () => {
    file('name', 'content')

    await expect(rename(at('name'), 'name')).resolves.toEqual({ ok: true })
    expect(names()).toEqual(['name'])
  })

  it.each([
    ['file', 'file'],
    ['file', 'empty folder'],
    ['folder', 'file'],
    ['folder', 'empty folder'],
    ['folder', 'full folder'],
  ] as const)('never renames a %s onto a %s', async (source, target) => {
    if (source === 'file') file('source', 'source')
    else file('source/inside', 'source')
    if (target === 'file') file('target', 'target')
    else if (target === 'empty folder') folder('target')
    else file('target/inside', 'target')
    const before = lstatSync(at('target')).ino

    await expect(rename(at('source'), 'target')).resolves.toEqual({ ok: false, reason: 'exists' })

    expect(names()).toEqual(['source', 'target'])
    expect(lstatSync(at('target')).ino).toBe(before)
  })

  it.runIf(caseInsensitive)('never renames onto another file that differs in case', async () => {
    file('a.txt', 'a')
    file('B.txt', 'b')

    await expect(rename(at('a.txt'), 'b.txt')).resolves.toEqual({ ok: false, reason: 'exists' })
    expect(read(at('B.txt'))).toBe('b')
    expect(read(at('a.txt'))).toBe('a')
  })

  it('treats a second hard link of the same file as taken', async () => {
    file('a', 'content')
    linkSync(at('a'), at('b'))

    await expect(rename(at('a'), 'b')).resolves.toEqual({ ok: false, reason: 'exists' })
    expect(names()).toEqual(['a', 'b'])
  })

  it('renames a link itself, not its target', async () => {
    symlinkSync(join(outside, 'secret.txt'), at('link'))

    await expect(rename(at('link'), 'renamed')).resolves.toEqual({ ok: true })

    expect(names()).toEqual(['renamed'])
    expect(readlinkSync(at('renamed'))).toBe(join(outside, 'secret.txt'))
    expect(names(outside)).toEqual(['secret.txt'])
  })

  it('does not replace a link that leads nowhere', async () => {
    file('a', 'content')
    symlinkSync(at('nowhere'), at('link'))

    await expect(rename(at('a'), 'link')).resolves.toEqual({ ok: false, reason: 'exists' })
    expect(lstatSync(at('link')).isSymbolicLink()).toBe(true)
  })

  it.each(['', '..', '../outside/stolen', 'sub/name'])('refuses the name %j', async (name) => {
    file('a')

    await expect(rename(at('a'), name)).resolves.toEqual({ ok: false, reason: 'invalid-name' })
    expect(names()).toEqual(['a'])
  })

  it('rejects paths outside of the project, and the project folder itself', async () => {
    await expect(rename(join(outside, 'secret.txt'), 'x')).rejects.toThrow('outside')
    await expect(rename(root, 'x')).rejects.toThrow('outside')
    expect(names(outside)).toEqual(['secret.txt'])
    expect(existsSync(root)).toBe(true)
  })

  it('reports an entry that is gone', async () => {
    await expect(rename(at('gone'), 'x')).resolves.toEqual({ ok: false, reason: 'missing' })
  })
})

describe('moving to the Trash', () => {
  function actions(confirmed = true) {
    return {
      confirmTrash: vi.fn<TrashActions['confirmTrash']>(async () => confirmed),
      trashItem: vi.fn<TrashActions['trashItem']>(async () => {}),
    }
  }
  const trash = (path: string, using: TrashActions, unsaved: string[] = []) =>
    trashEntry(projects, project.id, path, using, unsaved)

  it.each([
    ['file', 'file'],
    ['folder', 'folder'],
  ] as const)('asks first, then trashes the %s', async (_label, kind) => {
    const path = kind === 'file' ? file('entry') : folder('entry')
    const using = actions()

    await expect(trash(path, using)).resolves.toEqual({ ok: true })

    expect(using.confirmTrash).toHaveBeenCalledExactlyOnceWith({ name: 'entry', kind, unsaved: [] })
    expect(using.trashItem).toHaveBeenCalledExactlyOnceWith(path)
  })

  it('hands the open files with typed text to the question (IDE-189)', async () => {
    const using = actions()

    await trash(folder('entry'), using, ['entry/a.ts', 'entry/b.ts'])

    expect(using.confirmTrash).toHaveBeenCalledExactlyOnceWith({
      name: 'entry',
      kind: 'folder',
      unsaved: ['entry/a.ts', 'entry/b.ts'],
    })
  })

  it('trashes a link itself, wherever it leads', async () => {
    symlinkSync(outside, at('link'))
    const using = actions()

    await expect(trash(at('link'), using)).resolves.toEqual({ ok: true })

    expect(using.confirmTrash).toHaveBeenCalledWith({ name: 'link', kind: 'link', unsaved: [] })
    expect(using.trashItem).toHaveBeenCalledExactlyOnceWith(at('link'))
  })

  it('keeps the entry when the user says no', async () => {
    const using = actions(false)

    await expect(trash(file('a'), using)).resolves.toEqual({ ok: false, reason: 'cancelled' })
    expect(using.trashItem).not.toHaveBeenCalled()
  })

  it('does not ask about what is gone, outside, or the project folder', async () => {
    const using = actions()

    await expect(trash(at('gone'), using)).resolves.toEqual({ ok: false, reason: 'missing' })
    await expect(trash(root, using)).rejects.toThrow('outside')
    await expect(trash(join(outside, 'secret.txt'), using)).rejects.toThrow('outside')
    expect(using.confirmTrash).not.toHaveBeenCalled()
    expect(using.trashItem).not.toHaveBeenCalled()
  })

  it('deletes nothing when the project is closed while the user decides', async () => {
    const using = actions()
    using.confirmTrash.mockImplementation(async () => {
      projects.close(project.id)
      return true
    })

    await expect(trash(file('a'), using)).rejects.toThrow('not open')
    expect(using.trashItem).not.toHaveBeenCalled()
  })

  it('reports a failure of the Trash', async () => {
    const using = actions()
    using.trashItem.mockRejectedValue(new Error('no trash here'))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(trash(file('a'), using)).resolves.toEqual({ ok: false, reason: 'failed' })
  })
})

describe('project watcher: what it reports', () => {
  let emit: (filename: string | null) => void
  let changes: string[][]
  let closed: number

  const watchTree: WatchTree = (_root, onEvent) => {
    emit = onEvent
    return { close: () => closed++ }
  }
  function watcher() {
    const created = createProjectWatcher('/real/app', (folders) => changes.push(folders), () => {}, watchTree)
    created.add('/ui/app', '/real/app')
    created.add('/ui/app/src', '/real/app/src')
    created.add('/ui/app/src/lib', '/real/app/src/lib')
    return created
  }
  const settle = (): void => {
    vi.advanceTimersByTime(1000)
  }
  const reported = (): string[] => [...new Set(changes.flat())].sort()

  beforeEach(() => {
    vi.useFakeTimers()
    changes = []
    closed = 0
  })
  afterEach(() => vi.useRealTimers())

  it('reports the shown folder that holds what changed', () => {
    watcher()

    emit('src/main.ts')
    settle()

    expect(changes).toEqual([['/ui/app/src']])
  })

  it('tells every path to the listener of other domains, also of folders that are not shown', () => {
    const paths: (string | null)[] = []
    createProjectWatcher('/real/app', () => {}, () => {}, watchTree, (relative) => paths.push(relative))

    emit('node_modules/vue/index.js')
    emit('src/styles/main.scss')
    emit(null)
    settle()

    expect(paths).toEqual(['node_modules/vue/index.js', 'src/styles/main.scss', null])
  })

  it('reports nothing for what happens in folders that are not shown', () => {
    watcher()

    emit('node_modules/vue/index.js')
    emit('.git/index')
    emit('src/other/deep/file')
    settle()

    expect(changes).toEqual([])
  })

  it('reports the folder and all below it when a shown folder itself changes', () => {
    watcher()

    emit('src')
    settle()

    expect(reported()).toEqual(['/ui/app', '/ui/app/src', '/ui/app/src/lib'])
  })

  it('reports every shown folder when the project folder itself is renamed or deleted', () => {
    watcher()

    emit('app')
    settle()

    expect(reported()).toEqual(['/ui/app', '/ui/app/src', '/ui/app/src/lib'])
  })

  it('reports every shown folder when the system names none', () => {
    watcher()

    emit(null)
    settle()

    expect(reported()).toEqual(['/ui/app', '/ui/app/src', '/ui/app/src/lib'])
  })

  it('reports a linked folder under the names the tree shows', () => {
    const created = watcher()
    created.add('/ui/app/shortcut', '/real/app/packages/ui')

    emit('packages/ui/button.vue')
    settle()
    expect(changes).toEqual([['/ui/app/shortcut']])

    changes = []
    emit('packages')
    settle()
    expect(reported()).toEqual(['/ui/app', '/ui/app/shortcut'])
  })

  it('ends the reports for a released folder and everything below it', () => {
    const created = watcher()

    created.release('/ui/app/src')
    emit('src/main.ts')
    emit('src/lib/a.ts')
    emit('package.json')
    settle()

    expect(changes).toEqual([['/ui/app']])
  })

  it('collects a burst into one report', () => {
    watcher()

    for (let index = 0; index < 50; index++) {
      emit(`src/file-${index}`)
      vi.advanceTimersByTime(5)
    }
    settle()

    expect(changes).toEqual([['/ui/app/src']])
  })

  it('does not wait forever while a burst goes on', () => {
    watcher()

    for (let time = 0; time < 1200; time += 20) {
      emit('src/log.txt')
      vi.advanceTimersByTime(20)
    }

    expect(changes.length).toBeGreaterThanOrEqual(2)
    expect(changes.length).toBeLessThanOrEqual(3)
  })

  it('looks at all shown folders after a storm, in case events were dropped', () => {
    watcher()

    for (let index = 0; index < 600; index++) emit(`node_modules/pkg/file-${index}`)
    settle()

    expect(changes).toHaveLength(1)
    expect(reported()).toEqual(['/ui/app', '/ui/app/src', '/ui/app/src/lib'])
  })

  it('keeps a storm quiet until it is over', () => {
    watcher()

    for (let time = 0; time < 2000; time += 10) {
      for (let index = 0; index < 100; index++) emit('node_modules/pkg/file')
      vi.advanceTimersByTime(10)
    }
    expect(changes).toEqual([])
    settle()

    expect(changes).toHaveLength(1)
  })

  it('keeps reporting while a steady writer runs for a long time (IDE-149)', () => {
    watcher()

    // A log file: about 50 events a second, never 100 ms of quiet, far more than 500 in all.
    for (let time = 0; time < 30_000; time += 20) {
      emit('src/log.txt')
      vi.advanceTimersByTime(20)
    }

    // Reported about every 500 ms, also after the 500th event.
    expect(changes.length).toBeGreaterThanOrEqual(50)
    const before = changes.length
    for (let time = 0; time < 5000; time += 20) {
      emit('src/log.txt')
      vi.advanceTimersByTime(20)
    }
    expect(changes.length - before).toBeGreaterThanOrEqual(8)
  })

  it('does not add up quiet single events to a storm', () => {
    watcher()

    for (let index = 0; index < 600; index++) {
      emit('node_modules/pkg/file')
      vi.advanceTimersByTime(200)
    }
    settle()

    expect(changes).toEqual([])
  })

  it('stops watching and reports nothing after close', () => {
    const created = watcher()
    emit('src/main.ts')

    created.close()
    emit('src/main.ts')
    settle()

    expect(closed).toBe(1)
    expect(changes).toEqual([])
  })
})

describe('project watcher on the real file system', () => {
  let changes: string[][]
  let stop: (() => void) | undefined

  beforeEach(() => {
    changes = []
  })
  afterEach(() => stop?.())

  const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
  const sees = (path: string) =>
    vi.waitFor(() => expect(changes.flat()).toContain(path), { timeout: 5000, interval: 20 })

  async function watch(...shown: string[]): Promise<void> {
    const watcher = createProjectWatcher(root, (folders) => changes.push(folders), () => {})
    stop = () => watcher.close()
    for (const path of [root, ...shown]) watcher.add(path, path)
    // macOS may still report what happened just before the watch began.
    await pause(500)
    changes = []
  }

  it('keeps reporting a shown folder through delete, recreate and rename', async () => {
    const src = folder('src')
    await watch(src)

    rmSync(src, { recursive: true })
    await sees(src)

    await pause(300)
    changes = []
    mkdirSync(src)
    await sees(root)

    await pause(700)
    changes = []
    writeFileSync(join(src, 'again.ts'), '')
    await sees(src)

    await pause(700)
    changes = []
    renameSync(src, at('moved'))
    await sees(root)
    await sees(src)
  })

  it('sees the project folder being renamed', async () => {
    await watch()

    renameSync(root, `${root}-away`)

    await sees(root)
    renameSync(`${root}-away`, root)
  })

  it.skipIf(onWindows)('stays silent for changes inside node_modules and .git (not on Windows: it reports the changed folders themselves as a change of the project folder)', async () => {
    file('node_modules/pkg/index.js')
    file('.git/index')
    await watch()

    for (let index = 0; index < 40; index++) {
      file(`node_modules/pkg/file-${index}`)
      file(`.git/object-${index}`)
    }
    await pause(1000)

    expect(changes).toEqual([])
  })
})

describe('file channels', () => {
  type Handler = (...args: unknown[]) => unknown
  let handlers: Map<string, { guards: Guard<unknown>[]; handler: Handler }>
  let sent: { channel: string; payload: unknown }[]
  let watches: {
    root: string
    emit: (filename: string) => void
    fail: (error: Error) => void
    closed: boolean
  }[]
  let dispose: () => void

  const watchTree: WatchTree = (watched, onEvent, onError) => {
    const entry = { root: watched, emit: onEvent, fail: onError, closed: false }
    watches.push(entry)
    return {
      close: () => {
        entry.closed = true
      },
    }
  }

  const call = async (channel: string, ...args: unknown[]): Promise<unknown> => {
    const registered = handlers.get(channel)
    if (!registered) throw new Error(`No handler for ${channel}`)
    const accepted =
      args.length === registered.guards.length &&
      registered.guards.every((guard, index) => guard(args[index]))
    if (!accepted) throw new Error('invalid arguments')
    return registered.handler(...args)
  }

  beforeEach(() => {
    handlers = new Map()
    sent = []
    watches = []
    const ipc: IpcRegistrar = {
      on: () => {},
      handle: (channel, guards, handler) => {
        handlers.set(channel, {
          guards: guards as Guard<unknown>[],
          handler: handler as unknown as Handler,
        })
      },
    }
    dispose = registerFileHandlers(
      { ipc, projects, send: (channel, payload) => sent.push({ channel, payload }) },
      {
        confirmTrash: async () => false,
        trashItem: async () => {},
        showInFinder: () => {},
        copyText: () => {},
        openExternal: async () => {},
      },
      watchTree,
    )
  })
  afterEach(() => dispose())

  const nextFlush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 250))

  it('says that there is no folder, not "outside", once the project folder is gone', async () => {
    folder('src')
    rmSync(root, { recursive: true })

    await expect(call(filesChannels.list, project.id, root)).resolves.toBeNull()
    // An error, not "no folder": the tree would otherwise forget that the folder was expanded, and
    // it has to be open again when the project folder comes back.
    await expect(call(filesChannels.list, project.id, at('src'))).rejects.toThrow()
    await expect(call(filesChannels.list, project.id, outside)).rejects.toThrow('outside')
    expect(watches).toEqual([])
  })

  it('watches a project once, from its first listing, and reports what was listed', async () => {
    folder('src')
    expect(watches).toEqual([])

    await call(filesChannels.list, project.id, root)
    await call(filesChannels.list, project.id, at('src'))
    watches[0]?.emit('src/a.ts')
    await nextFlush()

    expect(watches.map((watch) => watch.root)).toEqual([root])
    expect(sent).toEqual([
      { channel: filesChannels.changed, payload: { projectId: project.id, folders: [at('src')] } },
    ])
  })

  it('takes the shown folders along to the new watcher after an error, and lists them again (IDE-149)', async () => {
    folder('src')
    folder('docs')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await call(filesChannels.list, project.id, root)
    await call(filesChannels.list, project.id, at('src'))
    await call(filesChannels.list, project.id, at('docs'))
    await call(filesChannels.release, project.id, at('docs'))

    watches[0]?.fail(new Error('EMFILE'))
    expect(watches.map((watch) => watch.closed)).toEqual([true])
    // The next listing starts the new watcher, which knows what was shown before.
    await call(filesChannels.list, project.id, root)
    await nextFlush()
    expect(sent).toEqual([
      {
        channel: filesChannels.changed,
        payload: { projectId: project.id, folders: [root, at('src')] },
      },
    ])
    sent.length = 0
    watches[1]?.emit('src/a.ts')
    await nextFlush()

    expect(watches.map((watch) => watch.closed)).toEqual([true, false])
    expect(sent).toEqual([
      { channel: filesChannels.changed, payload: { projectId: project.id, folders: [at('src')] } },
    ])
  })

  it('does not report a folder that is released, also while its listing is on the way', async () => {
    folder('src')
    await call(filesChannels.list, project.id, root)

    const listing = call(filesChannels.list, project.id, at('src'))
    await call(filesChannels.release, project.id, at('src'))
    await listing
    watches[0]?.emit('src/a.ts')
    await nextFlush()

    expect(sent).toEqual([])
  })

  it('stops watching when the project closes, and starts anew when it is opened again', async () => {
    await call(filesChannels.list, project.id, root)

    projects.close(project.id)

    expect(watches.map((watch) => watch.closed)).toEqual([true])
    await projects.open(root)
    await call(filesChannels.list, project.id, root)
    expect(watches.map((watch) => watch.closed)).toEqual([true, false])
  })

  it('does not start to watch for a listing that the close overtakes', async () => {
    const listing = call(filesChannels.list, project.id, root)
    projects.close(project.id)

    await expect(listing).rejects.toThrow('not open')
    expect(watches.filter((watch) => !watch.closed)).toEqual([])
  })

  it('stops all watching on dispose', async () => {
    const other = await projects.open(outside)
    await call(filesChannels.list, project.id, root)
    await call(filesChannels.list, other.id, outside)

    dispose()

    expect(watches.map((watch) => watch.closed)).toEqual([true, true])
  })

  it('rejects listing outside of the project, also through a link', async () => {
    symlinkSync(outside, at('out'))

    await expect(call(filesChannels.list, project.id, outside)).rejects.toThrow('outside')
    await expect(call(filesChannels.list, project.id, at('out'))).rejects.toThrow('outside')
    await expect(call(filesChannels.list, project.id, `${root}/../outside`)).rejects.toThrow(
      'outside',
    )
  })

  it('checks the shape of the arguments', async () => {
    await expect(call(filesChannels.create, project.id, root, 'x', 'link')).rejects.toThrow(
      'invalid arguments',
    )
    await expect(call(filesChannels.list, project.id, 7)).rejects.toThrow('invalid arguments')
    await expect(call(filesChannels.create, project.id, root, 'x', 'file')).resolves.toEqual({
      ok: true,
    })
    await expect(call(filesChannels.rename, project.id, at('x'), 'y')).resolves.toEqual({ ok: true })
    await expect(call(filesChannels.trash, project.id, at('y'), [7])).rejects.toThrow(
      'invalid arguments',
    )
    await expect(call(filesChannels.trash, project.id, at('y'), [])).resolves.toEqual({
      ok: false,
      reason: 'cancelled',
    })
  })
})

describe('showing in the Finder', () => {
  const show = vi.fn<(path: string) => void>()
  beforeEach(() => show.mockClear())
  const reveal = (path: string) => revealEntry(projects, project.id, path, show)

  it('shows a file, a folder and the project folder itself', async () => {
    const path = file('a.txt')
    const sub = folder('sub')

    await expect(reveal(path)).resolves.toEqual({ ok: true })
    await expect(reveal(sub)).resolves.toEqual({ ok: true })
    await expect(reveal(root)).resolves.toEqual({ ok: true })

    expect(show.mock.calls).toEqual([[path], [sub], [root]])
  })

  it('shows a link itself, not what it leads to', async () => {
    symlinkSync(outside, at('link'))

    await expect(reveal(at('link'))).resolves.toEqual({ ok: true })

    expect(show).toHaveBeenCalledExactlyOnceWith(at('link'))
  })

  it('reports an entry that is gone, and shows nothing outside of the project', async () => {
    await expect(reveal(at('gone'))).resolves.toEqual({ ok: false, reason: 'missing' })
    await expect(reveal(join(outside, 'secret.txt'))).rejects.toThrow('outside')
    expect(show).not.toHaveBeenCalled()
  })
})

describe('opening in the browser', () => {
  const open = vi.fn<(url: string) => Promise<void>>(async () => {})
  beforeEach(() => open.mockClear())
  const openIn = (path: string) => openInBrowser(projects, project.id, path, open)
  /** "file:///C:/..." on Windows, "file:///..." elsewhere. */
  const rootUrl = (): string => pathToFileURL(root).href

  it('opens the file as a file:// address, also for .htm and any case', async () => {
    const page = file('report.html')
    const old = file('old/index.HTM')

    await expect(openIn(page)).resolves.toEqual({ ok: true })
    await expect(openIn(old)).resolves.toEqual({ ok: true })

    expect(open.mock.calls).toEqual([[`${rootUrl()}/report.html`], [`${rootUrl()}/old/index.HTM`]])
  })

  it.skipIf(onWindows)('escapes spaces, umlauts, # and ? so that they stay in the path (not on Windows: a file name with ? cannot be created)', async () => {
    const page = file('Ärger & Spaß/a b#1?.html')

    await openIn(page)

    expect(open).toHaveBeenCalledExactlyOnceWith(
      `${rootUrl()}/%C3%84rger%20&%20Spa%C3%9F/a%20b%231%3F.html`,
    )
    // The browser reads the address back as the same file.
    const [url] = open.mock.calls[0] ?? []
    expect(fileURLToPath(url ?? '')).toBe(page)
  })

  it('opens what a link inside the project leads to, and nothing that leads out', async () => {
    const page = file('page.html')
    symlinkSync(page, at('inner.html'))
    symlinkSync(join(outside, 'secret.html'), at('out.html'))
    writeFileSync(join(outside, 'secret.html'), '<p>secret</p>')

    await expect(openIn(at('inner.html'))).resolves.toEqual({ ok: true })
    expect(open).toHaveBeenCalledExactlyOnceWith(`${rootUrl()}/page.html`)

    open.mockClear()
    await expect(openIn(at('out.html'))).rejects.toThrow('outside')
    await expect(openIn(join(outside, 'secret.html'))).rejects.toThrow('outside')
    expect(open).not.toHaveBeenCalled()
  })

  it('says that a file is missing, and opens nothing that is not a page', async () => {
    file('notes.txt')
    folder('docs.html')
    symlinkSync(at('notes.txt'), at('page.html'))

    await expect(openIn(at('gone.html'))).resolves.toEqual({ ok: false, reason: 'missing' })
    await expect(openIn(at('docs.html'))).resolves.toEqual({ ok: false, reason: 'missing' })
    await expect(openIn(at('notes.txt'))).rejects.toThrow('Not an HTML file')
    // A page that is a link to something else is no page either.
    await expect(openIn(at('page.html'))).rejects.toThrow('Not an HTML file')
    expect(open).not.toHaveBeenCalled()
  })

  it('reports it when the system cannot open the address', async () => {
    const page = file('page.html')
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    open.mockRejectedValueOnce(new Error('no browser'))

    await expect(openIn(page)).resolves.toEqual({ ok: false, reason: 'failed' })
  })
})

describe('copying a path', () => {
  const copy = vi.fn<(text: string) => void>()
  beforeEach(() => copy.mockClear())
  const copyOf = (path: string, kind: 'relative' | 'absolute') =>
    copyEntryPath(projects, project.id, path, kind, copy)

  it('copies the path from the project folder, with slashes and no leading "./"', async () => {
    const path = file('src/main/git/log.ts')

    await expect(copyOf(path, 'relative')).resolves.toEqual({ ok: true })

    expect(copy).toHaveBeenCalledExactlyOnceWith('src/main/git/log.ts')
  })

  it('copies the absolute path of a file, a folder and the project folder itself', async () => {
    const path = file('src/a.ts')

    await copyOf(path, 'absolute')
    await copyOf(at('src'), 'absolute')
    await copyOf(root, 'absolute')

    expect(copy.mock.calls).toEqual([[path], [at('src')], [root]])
  })

  it('has no relative path for the project folder', async () => {
    await expect(copyOf(root, 'relative')).rejects.toThrow()
    expect(copy).not.toHaveBeenCalled()
  })

  it('copies the path of an entry that is gone, such as the file of an open tab', async () => {
    await expect(copyOf(at('gone/x.ts'), 'relative')).resolves.toEqual({ ok: true })
    expect(copy).toHaveBeenCalledExactlyOnceWith('gone/x.ts')
  })

  it('spells a link as the tree does and copies nothing outside of the project', async () => {
    symlinkSync(outside, at('out'))
    symlinkSync(join(outside, 'secret.txt'), at('inner-link'))

    await expect(copyOf(at('out/secret.txt'), 'absolute')).rejects.toThrow('outside')
    await expect(copyOf(join(outside, 'secret.txt'), 'relative')).rejects.toThrow('outside')
    expect(copy).not.toHaveBeenCalled()
    // A link is an entry of its own, whatever it leads to.
    await expect(copyOf(at('inner-link'), 'relative')).resolves.toEqual({ ok: true })
    expect(copy).toHaveBeenCalledExactlyOnceWith('inner-link')
  })
})
