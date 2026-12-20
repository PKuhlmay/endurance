// What the main process says to the SCSS server and when, without the server: the settings that
// it asks for, and the file changes that it is told of. The real server is in
// `language-somesass.test.ts`.
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aliasTarget,
  createWatchedFilesForwarder,
  isStylePath,
  somesassSettings,
  type WatchedFileChange,
} from '../../src/main/language/scss'
import { settingFor } from '../../src/main/language/servers'
import { onWindows } from './mac-only'

// A project that does not exist; on Windows a path needs a drive.
const demo = onWindows ? 'C:\\p\\demo' : '/p/demo'

describe('the settings of the SCSS server', () => {
  it('give the server an object for both sections it asks for', () => {
    const settings = somesassSettings(demo, () => false)

    expect(settingFor(settings, 'somesass')).toEqual(expect.any(Object))
    expect(settingFor(settings, 'editor')).toEqual(expect.any(Object))
  })

  it('map ~/ and @/ to the folder of the sources, each key and value ending in a slash', () => {
    const nuxt4 = somesassSettings(demo, (path) => path === join(demo, 'app'))
    const flat = somesassSettings(demo, () => false)

    expect(settingFor(nuxt4, 'somesass.workspace.importAliases')).toEqual({ '~/': '/app/', '@/': '/app/' })
    expect(settingFor(flat, 'somesass.workspace.importAliases')).toEqual({ '~/': '/', '@/': '/' })
    expect(aliasTarget(demo, () => true)).toBe('/app/')
  })

  it('leave the build folders of Nuxt and node_modules out of the index', () => {
    const settings = somesassSettings(demo, () => false)

    expect(settingFor(settings, 'somesass.workspace.exclude')).toEqual(
      expect.arrayContaining(['**/node_modules/**', '**/.nuxt/**', '**/.output/**']),
    )
  })
})

describe('which changes matter to the SCSS server', () => {
  it('are stylesheets and Vue files, but not what is in a folder that is built or installed', () => {
    for (const path of ['a.scss', 'src/b.SASS', 'app/assets/c.css', 'components/D.vue']) {
      expect(isStylePath(path), path).toBe(true)
    }
    for (const path of ['a.ts', 'notes.md', 'node_modules/p/a.scss', '.nuxt/b.css', 'x/.git/c.scss']) {
      expect(isStylePath(path), path).toBe(false)
    }
  })
})

describe('the forwarder of file changes', () => {
  let sent: { projectId: string; changes: WatchedFileChange[] }[]
  let files: Set<string>
  let open: Set<string>
  let active: boolean

  const forwarder = () =>
    createWatchedFilesForwarder({
      isActive: () => active,
      projectRoot: (projectId) => (projectId === 'p' ? demo : undefined),
      isOpen: (_projectId, uri) => open.has(uri),
      send: (projectId, changes) => sent.push({ projectId, changes }),
      isFile: (path) => Promise.resolve(files.has(path)),
    })
  /** The path of a file of the project, and its URI. */
  const path = (name: string): string => join(demo, name)
  const uri = (name: string): string => pathToFileURL(path(name)).href

  beforeEach(() => {
    vi.useFakeTimers()
    sent = []
    files = new Set()
    open = new Set()
    active = true
  })
  afterEach(() => vi.useRealTimers())

  it('sends one message for a burst, once it is quiet, with each path once', async () => {
    files.add(path('a.scss'))
    const events = forwarder()

    events.onPath('p', 'a.scss')
    events.onPath('p', 'a.scss')
    events.onPath('p', 'b.css')
    await vi.advanceTimersByTimeAsync(100)
    expect(sent).toEqual([])
    await vi.advanceTimersByTimeAsync(100)

    expect(sent).toHaveLength(1)
    expect(sent[0]?.changes.map((change) => change.uri)).toEqual([
      uri('a.scss'),
      uri('a.scss'),
      uri('b.css'),
    ])
  })

  it('sends a burst after the one before it, also when that is still being looked at (IDE-147)', async () => {
    let finishSlow: (isThere: boolean) => void = () => undefined
    const events = createWatchedFilesForwarder({
      isActive: () => true,
      projectRoot: () => demo,
      isOpen: () => false,
      send: (projectId, changes) => sent.push({ projectId, changes }),
      isFile: (file) =>
        file === path('slow.scss')
          ? new Promise<boolean>((resolve) => {
              finishSlow = resolve
            })
          : Promise.resolve(true),
    })

    events.onPath('p', 'slow.scss')
    await vi.advanceTimersByTimeAsync(200)
    events.onPath('p', 'quick.scss')
    await vi.advanceTimersByTimeAsync(200)
    finishSlow(false)
    await vi.advanceTimersByTimeAsync(10)

    // The file that was deleted first is not told after the one that was created later.
    expect(sent.flatMap(({ changes }) => changes.map((change) => change.uri))).toEqual([
      uri('slow.scss'),
      uri('quick.scss'),
      uri('quick.scss'),
    ])
  })

  it('says a file that is gone was deleted', async () => {
    forwarder().onPath('p', 'gone.scss')
    await vi.advanceTimersByTimeAsync(200)

    expect(sent[0]?.changes).toEqual([{ uri: uri('gone.scss'), type: 3 }])
  })

  it('has the server read a file that is there and not open again: dropped, then created', async () => {
    files.add(path('a.scss'))
    forwarder().onPath('p', 'a.scss')
    await vi.advanceTimersByTimeAsync(200)

    expect(sent[0]?.changes).toEqual([
      { uri: uri('a.scss'), type: 3 },
      { uri: uri('a.scss'), type: 1 },
    ])
  })

  it('says changed for a file that the editor has open, so that the editor stays in charge', async () => {
    files.add(path('a.scss'))
    open.add(uri('a.scss'))
    forwarder().onPath('p', 'a.scss')
    await vi.advanceTimersByTimeAsync(200)

    expect(sent[0]?.changes).toEqual([{ uri: uri('a.scss'), type: 2 }])
  })

  it('ignores other files, unknown paths and projects without an SCSS server', async () => {
    const events = forwarder()
    events.onPath('p', 'a.ts')
    events.onPath('p', null)
    events.onPath('p', 'node_modules/x/y.scss')
    active = false
    events.onPath('p', 'a.scss')
    await vi.advanceTimersByTimeAsync(500)
    expect(sent).toEqual([])

    // The project closed while the events waited.
    active = true
    events.onPath('other', 'a.scss')
    await vi.advanceTimersByTimeAsync(500)
    expect(sent).toEqual([])
  })

  it('forgets what waits when it is closed', async () => {
    const events = forwarder()
    events.onPath('p', 'a.scss')

    events.close()
    await vi.advanceTimersByTimeAsync(500)

    expect(sent).toEqual([])
  })
})
