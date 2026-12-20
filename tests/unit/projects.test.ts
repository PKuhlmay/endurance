import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { registerProjectsIpc, type ChooseFolders } from '../../src/main/projects'
import { createProjectRegistry, type ProjectRegistry } from '../../src/main/projects/registry'
import { createMemoryTrust, type ProjectTrust } from '../../src/main/projects/trust'
import { projectChannels } from '../../src/shared/projects'
import { onMac } from './mac-only'

let base: string

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-projects-')))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

function folder(...parts: string[]): string {
  const path = join(base, ...parts)
  mkdirSync(path, { recursive: true })
  return path
}

const caseInsensitive = existsSync(tmpdir().toUpperCase())

describe('project registry', () => {
  let registry: ProjectRegistry

  beforeEach(() => {
    registry = createProjectRegistry()
  })

  it('opens a folder as a project named after it', async () => {
    const root = folder('weather')

    const project = await registry.open(root)

    expect(project).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{16}$/),
      root,
      name: 'weather',
      trusted: false,
    })
    expect(registry.list()).toEqual([project])
  })

  it('gives the same folder the same id in every run, and other folders other ids', async () => {
    const root = folder('weather')
    const first = await registry.open(root)
    const other = await registry.open(folder('cash'))

    const nextRun = await createProjectRegistry().open(root)

    expect(first.id).not.toBe('')
    expect(nextRun.id).toBe(first.id)
    expect(other.id).not.toBe(first.id)
  })

  it('lists the projects in the order they were opened', async () => {
    for (const name of ['c', 'a', 'b']) await registry.open(folder(name))

    expect(registry.list().map((project) => project.name)).toEqual(['c', 'a', 'b'])
  })

  it.skipIf(!onMac)('opens the same folder only once, however it is reached (macOS paths)', async () => {
    const root = folder('weather')
    symlinkSync(root, join(base, 'alias'))
    const first = await registry.open(root)

    const spellings = [root, `${root}/`, join(base, 'alias')]
    if (caseInsensitive) spellings.push(join(base, 'WEATHER'))
    // The same folder under its second name on macOS.
    spellings.push(`/System/Volumes/Data${root}`)
    for (const spelling of spellings) {
      expect(await registry.open(spelling), spelling).toEqual(first)
    }

    expect(registry.list()).toEqual([first])
  })

  it('opens it only once when asked twice at the same time', async () => {
    const root = folder('weather')

    const [first, second] = await Promise.all([registry.open(root), registry.open(root)])

    expect(second).toEqual(first)
    expect(registry.list()).toHaveLength(1)
  })

  it('stores the root with links resolved', async () => {
    const root = folder('real', 'weather')
    symlinkSync(root, join(base, 'alias'))

    expect(await registry.open(join(base, 'alias'))).toMatchObject({ root, name: 'weather' })
  })

  it('names the whole disk after its path', async () => {
    // "/" alone means the drive of the working folder on Windows ("D:\"), which is the name then.
    const top = resolve('/')
    expect(await registry.open('/')).toMatchObject({ root: top, name: top })
  })

  it.each([
    ['a file', () => join(base, 'file.txt')],
    ['a folder that is not there', () => join(base, 'missing')],
  ])('refuses to open %s', async (_label, path) => {
    writeFileSync(join(base, 'file.txt'), '')

    await expect(registry.open(path())).rejects.toThrow()
    expect(registry.list()).toEqual([])
  })

  describe('opening on behalf of the UI', () => {
    it('refuses a folder that nothing has allowed, "/" included', async () => {
      const root = folder('weather')

      for (const path of ['/', root, base]) {
        await expect(registry.openAllowed(path), path).rejects.toThrow('not allowed')
      }
      expect(registry.list()).toEqual([])
    })

    it('opens a folder that was allowed, in any spelling that leads to it', async () => {
      const root = folder('weather')
      symlinkSync(root, join(base, 'alias'))
      registry.allow(root)

      const project = await registry.openAllowed(join(base, 'alias'))

      expect(project.root).toBe(root)
      expect(registry.list()).toEqual([project])
    })

    it('does not extend an allowed folder to its parent or its children', async () => {
      const root = folder('parent', 'weather')
      folder('parent', 'weather', 'child')
      registry.allow(root)

      await expect(registry.openAllowed(join(base, 'parent'))).rejects.toThrow('not allowed')
      await expect(registry.openAllowed(join(root, 'child'))).rejects.toThrow('not allowed')
      await expect(registry.openAllowed(root)).resolves.toMatchObject({ root })
    })

    it('does not follow an allowed folder that became a link to somewhere else', async () => {
      const root = folder('weather')
      registry.allow(root)
      renameSync(root, join(base, 'weather-before'))
      symlinkSync('/', root)

      await expect(registry.openAllowed(root)).rejects.toThrow('not allowed')
      expect(registry.list()).toEqual([])
    })

    it.each(['weather', '', '/tmp/../etc'])('refuses the unclean path "%s"', async (path) => {
      await expect(registry.openAllowed(path)).rejects.toThrow('not allowed')
    })

    it('only takes a clean absolute path as a folder to allow', () => {
      expect(() => registry.allow('weather')).toThrow('not a clean absolute path')
      expect(() => registry.allow('/a/../b')).toThrow('not a clean absolute path')
    })

    it('does not allow a folder just because it was open before', async () => {
      const project = await registry.open(folder('weather'))
      registry.close(project.id)

      await expect(registry.openAllowed(project.root)).rejects.toThrow('not allowed')
    })
  })

  describe('access to files', () => {
    it('resolves paths inside the project', async () => {
      const root = folder('weather')
      const { id } = await registry.open(root)

      await expect(registry.resolvePath(id, join(root, 'a.ts'))).resolves.toBe(join(root, 'a.ts'))
      await expect(registry.resolveEntry(id, join(root, 'a.ts'))).resolves.toBe(join(root, 'a.ts'))
    })

    it('rejects a path outside, also one inside another open project', async () => {
      const weather = await registry.open(folder('weather'))
      const cash = await registry.open(folder('cash'))

      for (const path of ['/etc/hosts', base, join(cash.root, 'a.ts')]) {
        await expect(registry.resolvePath(weather.id, path), path).rejects.toThrow('outside')
        await expect(registry.resolveEntry(weather.id, path), path).rejects.toThrow('outside')
      }
    })

    it('treats the root as content, but not as an entry to rename or delete', async () => {
      const { id, root } = await registry.open(folder('weather'))

      await expect(registry.resolvePath(id, root)).resolves.toBe(root)
      await expect(registry.resolveEntry(id, root)).rejects.toThrow('outside')
    })

    it('rejects every path once the project is closed, and for unknown ids', async () => {
      const { id, root } = await registry.open(folder('weather'))
      await expect(registry.resolvePath(id, root)).resolves.toBe(root)

      registry.close(id)

      await expect(registry.resolvePath(id, root)).rejects.toThrow('not open')
      await expect(registry.resolveEntry(id, join(root, 'a'))).rejects.toThrow('not open')
      await expect(registry.resolvePath('unknown', root)).rejects.toThrow('not open')
    })

    it('rejects a check that is still running when the project closes', async () => {
      const { id, root } = await registry.open(folder('weather'))

      const pending = registry.resolvePath(id, root)
      registry.close(id)

      await expect(pending).rejects.toThrow('not open')
    })

    it('keeps out a link that replaced the root after opening', async () => {
      const outside = folder('outside')
      const { id, root } = await registry.open(folder('weather'))
      renameSync(root, join(base, 'weather-before'))
      symlinkSync(outside, root)

      await expect(registry.resolvePath(id, join(root, 'x'))).rejects.toThrow('outside')
    })

    it('works again when the user opens a root that was deleted and created anew', async () => {
      const root = folder('weather')
      const before = await registry.open(root)
      renameSync(root, join(base, 'weather-before'))
      folder('weather')

      const again = await registry.open(root)

      expect(again).toEqual(before)
      expect(registry.list()).toHaveLength(1)
      await expect(registry.resolvePath(again.id, root)).resolves.toBe(root)
    })

    it('opens the new name of a renamed folder as another project', async () => {
      const before = await registry.open(folder('weather'))
      renameSync(before.root, join(base, 'climate'))

      const renamed = await registry.open(join(base, 'climate'))

      expect(renamed).toMatchObject({ name: 'climate', root: join(base, 'climate') })
      expect(registry.list()).toEqual([before, renamed])
    })
  })

  describe('trust (IDE-130)', () => {
    it('reports a folder as not trusted until the main process trusts it', async () => {
      const root = folder('weather')
      const project = await registry.open(root)
      const told: unknown[] = []
      registry.onDidChangeTrust((each) => told.push(each))

      expect([registry.isTrusted(project.id), registry.isFolderTrusted(root)]).toEqual([false, false])
      registry.trust(root)

      expect([registry.isTrusted(project.id), registry.isFolderTrusted(root)]).toEqual([true, true])
      expect(registry.list()).toEqual([{ ...project, trusted: true }])
      expect(told).toEqual([{ ...project, trusted: true }])
    })

    it('tells about a change once, and not for a folder that is not open', async () => {
      const root = folder('weather')
      await registry.open(root)
      const told = vi.fn()
      registry.onDidChangeTrust(told)

      registry.trust(folder('elsewhere'))
      registry.trust(root)
      registry.trust(root)

      expect(told).toHaveBeenCalledOnce()
    })

    it('takes trust back, tells the open project once, and does nothing for a folder that is not trusted', async () => {
      const root = folder('weather')
      const project = await registry.open(root)
      registry.trust(root)
      const told: unknown[] = []
      registry.onDidChangeTrust((each) => told.push(each))

      registry.revoke(folder('elsewhere'))
      registry.revoke(root)
      registry.revoke(root)

      expect(registry.isFolderTrusted(root)).toBe(false)
      expect(registry.list()).toEqual([{ ...project, trusted: false }])
      expect(told).toEqual([{ ...project, trusted: false }])
    })

    it('knows nothing about a project that is not open', () => {
      expect(registry.isTrusted('0123456789abcdef')).toBe(false)
    })

    it('opens a folder that the list trusts as trusted, also after a restart', async () => {
      const root = folder('weather')
      const trust = createMemoryTrust()
      await createProjectRegistry(trust).open(root)
      trust.grant(root)

      expect(await createProjectRegistry(trust).open(root)).toMatchObject({ trusted: true })
    })

    it('gives a folder made from a trusted project that project’s trust, and nothing from another', async () => {
      const [parent, copy, loose, other] = [
        folder('parent'),
        folder('copy'),
        folder('loose'),
        folder('other'),
      ]
      registry = createProjectRegistry(createMemoryTrust([parent]))
      const trusted = await registry.open(parent)
      const untrusted = await registry.open(other)
      for (const root of [copy, loose]) registry.allow(root)

      expect(await registry.openAllowed(copy, trusted.id)).toMatchObject({ trusted: true })
      expect(await registry.openAllowed(loose, untrusted.id)).toMatchObject({ trusted: false })
      expect(registry.isFolderTrusted(loose)).toBe(false)
    })

    it('does not trust a folder that is allowed to be opened from the UI', async () => {
      const root = folder('weather')
      registry.allow(root)

      expect(await registry.openAllowed(root)).toMatchObject({ trusted: false })
    })
  })

  describe('lifecycle', () => {
    it('reports each project once when it opens and once when it closes', async () => {
      const opened = vi.fn()
      const closed = vi.fn()
      registry.onDidOpen(opened)
      registry.onDidClose(closed)
      const root = folder('weather')

      const project = await registry.open(root)
      await registry.open(root)
      registry.close(project.id)
      registry.close(project.id)

      expect(opened).toHaveBeenCalledExactlyOnceWith(project)
      expect(closed).toHaveBeenCalledExactlyOnceWith(project)
      expect(registry.list()).toEqual([])
    })

    it('stops reporting to a listener that unsubscribed', async () => {
      const kept = vi.fn()
      const removed = vi.fn()
      registry.onDidOpen(kept)
      registry.onDidOpen(removed)()

      await registry.open(folder('weather'))

      expect(kept).toHaveBeenCalledOnce()
      expect(removed).not.toHaveBeenCalled()
    })

    it('carries on when a listener throws', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const second = vi.fn()
      registry.onDidClose(() => {
        throw new Error('broken listener')
      })
      registry.onDidClose(second)
      const { id } = await registry.open(folder('weather'))

      registry.close(id)

      expect(second).toHaveBeenCalledOnce()
      expect(registry.list()).toEqual([])
      expect(error).toHaveBeenCalledOnce()
      error.mockRestore()
    })
  })
})

// The data folder holds state.json, jira.json and recent-projects.json, from which the next start
// opens folders without asking. A project that contains it would let the page write there (IDE-142).
describe('the data folder of the app', () => {
  let registry: ProjectRegistry
  let data: string

  beforeEach(() => {
    data = folder('home', 'Library', 'data')
    registry = createProjectRegistry(undefined, { dataFolder: data })
    writeFileSync(join(data, 'state.json'), '{}')
    writeFileSync(join(base, 'home', 'notes.txt'), 'notes')
  })

  it('is out of reach for a project that has it inside, and the rest of the project is not', async () => {
    const project = await registry.open(join(base, 'home'))

    await expect(registry.resolvePath(project.id, join(base, 'home', 'notes.txt'))).resolves.toBe(
      join(base, 'home', 'notes.txt'),
    )
    await expect(registry.resolvePath(project.id, join(data, 'state.json'))).rejects.toThrow(/data folder/)
    await expect(registry.resolveEntry(project.id, join(data, 'state.json'))).rejects.toThrow(/data folder/)
    await expect(registry.resolvePath(project.id, data)).rejects.toThrow(/data folder/)
    await expect(
      registry.resolveEntry(project.id, join(data, 'new.json')),
      'a file that is not there yet',
    ).rejects.toThrow(/data folder/)
  })

  it.skipIf(process.platform === 'win32')('is out of reach through a link, too', async () => {
    const project = await registry.open(join(base, 'home'))
    symlinkSync(data, join(base, 'home', 'shortcut'))

    await expect(
      registry.resolvePath(project.id, join(base, 'home', 'shortcut', 'state.json')),
    ).rejects.toThrow()
  })

  it('is no project, and nothing in it is', async () => {
    await expect(registry.open(data)).rejects.toThrow(/data folder/)
    const inside = join(data, 'sub')
    mkdirSync(inside)
    await expect(registry.open(inside)).rejects.toThrow(/data folder/)
    expect(registry.list()).toEqual([])
  })

  it('is no folder that a start can reopen', async () => {
    registry.allow(data)

    await expect(registry.openAllowed(data)).rejects.toThrow()
  })

  it('does not change a registry that was told nothing', async () => {
    const plain = createProjectRegistry()

    const project = await plain.open(join(base, 'home'))

    await expect(plain.resolvePath(project.id, join(data, 'state.json'))).resolves.toBe(
      join(data, 'state.json'),
    )
  })
})

describe('projects domain, IPC', () => {
  function setup(
    chooseFolders: ChooseFolders = async () => [],
    askTrust: (root: string) => Promise<boolean> = async () => false,
    trust: ProjectTrust = createMemoryTrust(),
  ) {
    const sent: [string, unknown][] = []
    const handlers = new Map<string, { guards: Guard<unknown>[]; run: (...args: unknown[]) => unknown }>()
    const ipc: IpcRegistrar = {
      on: () => {},
      handle: (channel, guards, handler) => {
        handlers.set(channel, {
          guards: guards as Guard<unknown>[],
          run: handler as (...args: unknown[]) => unknown,
        })
      },
    }
    const registry = createProjectRegistry(trust)
    registerProjectsIpc(ipc, registry, chooseFolders, askTrust, (channel, payload) =>
      sent.push([channel, payload]),
    )
    const call = async (channel: string, ...args: unknown[]): Promise<unknown> => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`no handler for ${channel}`)
      return handler.run(...args)
    }
    return { registry, handlers, call, sent }
  }

  it('registers every channel, with a string for each path or id', () => {
    const { handlers } = setup()

    const guarded = [...handlers].map(([channel, { guards }]) => [
      channel,
      guards.map((guard) => [guard('a'), guard(1), guard(undefined), guard(['a'])]),
    ])

    expect(Object.fromEntries(guarded)).toEqual({
      [projectChannels.list]: [],
      // No argument: the UI cannot suggest a folder to the dialog.
      [projectChannels.openDialog]: [],
      [projectChannels.openPath]: [[true, false, false, false]],
      [projectChannels.close]: [[true, false, false, false]],
      [projectChannels.askTrust]: [[true, false, false, false]],
    })
  })

  describe('trust (IDE-130)', () => {
    it('asks about a chosen folder that is not trusted, and opens it restricted after "no"', async () => {
      const weather = folder('weather')
      const askTrust = vi.fn(async () => false)
      const { call, registry } = setup(async () => [weather], askTrust)

      const result = await call(projectChannels.openDialog)

      expect(askTrust).toHaveBeenCalledExactlyOnceWith(weather)
      expect(result).toMatchObject({ opened: [{ root: weather, trusted: false }] })
      expect(registry.isFolderTrusted(weather)).toBe(false)
    })

    it('trusts the folder after "yes", and tells the UI', async () => {
      const weather = folder('weather')
      const { call, registry, sent } = setup(async () => [weather], async () => true)

      const result = await call(projectChannels.openDialog)

      expect(result).toMatchObject({ opened: [{ root: weather, trusted: true }] })
      expect(registry.list()).toMatchObject([{ root: weather, trusted: true }])
      expect(sent).toEqual([
        [projectChannels.trustChanged, expect.objectContaining({ root: weather, trusted: true })],
      ])
    })

    it('does not ask about a folder that is trusted', async () => {
      const weather = folder('weather')
      const askTrust = vi.fn(async () => false)
      const { call } = setup(async () => [weather], askTrust, createMemoryTrust([weather]))

      const result = await call(projectChannels.openDialog)

      expect(askTrust).not.toHaveBeenCalled()
      expect(result).toMatchObject({ opened: [{ root: weather, trusted: true }] })
    })

    it('asks about an allowed path from the UI that is not trusted', async () => {
      const root = folder('weather')
      const askTrust = vi.fn(async () => true)
      const { call, registry } = setup(async () => [], askTrust)
      registry.allow(root)

      const project = await call(projectChannels.openPath, root)

      expect(askTrust).toHaveBeenCalledExactlyOnceWith(root)
      expect(project).toMatchObject({ root, trusted: true })
    })

    it('shows the question for an open project when the UI asks, and only one at a time', async () => {
      const weather = folder('weather')
      let answer: (trusted: boolean) => void = () => {}
      const askTrust = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)))
      const { call, registry } = setup(async () => [], askTrust)
      const { id } = await registry.open(weather)

      const first = call(projectChannels.askTrust, id)
      const second = call(projectChannels.askTrust, id)
      answer(true)

      expect(await Promise.all([first, second])).toEqual([true, true])
      expect(askTrust).toHaveBeenCalledOnce()
      expect(registry.isTrusted(id)).toBe(true)
    })

    it('answers false for a project that is not open, and keeps a refused folder restricted', async () => {
      const { call, registry } = setup(async () => [], async () => false)
      const { id } = await registry.open(folder('weather'))

      expect(await call(projectChannels.askTrust, 'unknown')).toBe(false)
      expect(await call(projectChannels.askTrust, id)).toBe(false)
      expect(registry.isTrusted(id)).toBe(false)
    })

    it('does not ask again for a project that is trusted already', async () => {
      const askTrust = vi.fn(async () => true)
      const weather = folder('weather')
      const { call, registry } = setup(async () => [], askTrust, createMemoryTrust([weather]))
      const { id } = await registry.open(weather)

      expect(await call(projectChannels.askTrust, id)).toBe(true)
      expect(askTrust).not.toHaveBeenCalled()
    })
  })

  it('opens what the user chose in the dialog, and lists it', async () => {
    const [weather, cash] = [folder('weather'), folder('cash')]
    const { call } = setup(async () => [weather, cash])

    const result = await call(projectChannels.openDialog)

    expect(result).toMatchObject({ opened: [{ root: weather }, { root: cash }], failed: [] })
    expect(await call(projectChannels.list)).toMatchObject([{ root: weather }, { root: cash }])
  })

  it('opens the others when one chosen folder cannot be opened', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const weather = folder('weather')
    const missing = join(base, 'missing')
    const { call } = setup(async () => [missing, weather])

    const result = await call(projectChannels.openDialog)

    expect(result).toMatchObject({
      opened: [{ root: weather }],
      failed: [{ path: missing, reason: 'missing' }],
    })
    error.mockRestore()
  })

  it('names why a chosen path could not be opened, per path (IDE-195)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const file = join(base, 'plain.txt')
    writeFileSync(file, 'text')
    const { call } = setup(async () => [file, join(base, 'gone')])

    const result = await call(projectChannels.openDialog)

    expect(result).toEqual({
      opened: [],
      failed: [
        { path: file, reason: 'not-a-folder' },
        { path: join(base, 'gone'), reason: 'missing' },
      ],
    })
    error.mockRestore()
  })

  it('rejects openPath with the reason at the end of the message (IDE-195)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { call } = setup()

    await expect(call(projectChannels.openPath, join(base, 'gone'))).rejects.toThrow(
      'open-failed:missing',
    )
    error.mockRestore()
  })

  it('shows one dialog at a time', async () => {
    let answer: (folders: string[]) => void = () => {}
    const chooseFolders = vi.fn(() => new Promise<string[]>((resolve) => (answer = resolve)))
    const { call } = setup(chooseFolders)
    const weather = folder('weather')

    const first = call(projectChannels.openDialog)
    const second = await call(projectChannels.openDialog)
    answer([weather])

    expect(second).toEqual({ opened: [], failed: [] })
    expect(await first).toMatchObject({ opened: [{ root: weather }] })
    expect(chooseFolders).toHaveBeenCalledOnce()
  })

  it('shows the dialog again after one that failed', async () => {
    const chooseFolders = vi
      .fn<ChooseFolders>()
      .mockRejectedValueOnce(new Error('no window'))
      .mockResolvedValueOnce([])
    const { call } = setup(chooseFolders)

    await expect(call(projectChannels.openDialog)).rejects.toThrow('no window')
    await expect(call(projectChannels.openDialog)).resolves.toEqual({ opened: [], failed: [] })
    expect(chooseFolders).toHaveBeenCalledTimes(2)
  })

  it('does not let a path from the UI open a folder that is not allowed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { call, registry } = setup()

    await expect(call(projectChannels.openPath, '/')).rejects.toThrow('open-failed:denied')
    error.mockRestore()
    expect(registry.list()).toEqual([])
  })

  it('opens an allowed path and closes by id', async () => {
    const root = folder('weather')
    const { call, registry } = setup()
    registry.allow(root)

    const project = (await call(projectChannels.openPath, root)) as { id: string }
    expect(registry.list()).toHaveLength(1)
    await call(projectChannels.close, project.id)

    expect(registry.list()).toEqual([])
  })
})
