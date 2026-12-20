import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readProjectFile } from '../../src/main/editor/disk'
import {
  createExternalOpener,
  maxAddressLength,
  openLimit,
  openWebAddress,
  webAddress,
} from '../../src/main/editor/link'
import { createProjectRegistry } from '../../src/main/projects/registry'
import { renderedViewOf } from '../../src/renderer/src/editor/rendered-view'
import { useEditorStore } from '../../src/renderer/src/stores/editor'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { EditorApi } from '../../src/shared/editor'
import type { Project } from '../../src/shared/projects'

const electron = vi.hoisted(() => ({ openExternal: vi.fn(async () => undefined) }))
vi.mock('electron', () => ({ shell: { openExternal: electron.openExternal } }))

describe('which files have a rendered view', () => {
  it('offers a preview for Markdown and an image for SVG, and nothing for other files', () => {
    expect(renderedViewOf('/p/README.md')).toEqual({ kind: 'markdown', label: 'Vorschau' })
    expect(renderedViewOf('/p/notes.MARKDOWN')).toEqual({ kind: 'markdown', label: 'Vorschau' })
    expect(renderedViewOf('/p/logo.svg')).toEqual({ kind: 'image', label: 'Bild' })
    for (const path of ['/p/a.ts', '/p/a.md.txt', '/p/md', '/p/a.mdx', '/p/logo.png']) {
      expect(renderedViewOf(path), path).toBeNull()
    }
  })
})

describe('opening a link of the preview in the browser', () => {
  beforeEach(() => electron.openExternal.mockClear())

  it('takes http and https addresses only', async () => {
    expect(webAddress('https://example.com/a b')).toBe('https://example.com/a%20b')
    expect(webAddress('http://example.com')).toBe('http://example.com/')
    for (const value of ['file:///etc/passwd', 'ssh://host', 'javascript:alert(1)', 'mailto:a@b.de', 'x', '']) {
      expect(webAddress(value), value).toBeNull()
    }
  })

  it('hands the system an address, and only a web address', async () => {
    expect(await openWebAddress('https://example.com/docs')).toBe(true)
    expect(electron.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.com/docs')

    expect(await openWebAddress('file:///Applications')).toBe(false)
    expect(await openWebAddress('zoommtg://zoom.us/join')).toBe(false)
    expect(electron.openExternal).toHaveBeenCalledOnce()
  })
})

// A page that does what it should needs a link now and then. One that is taken over could carry
// what it has read out in the address, so the way is narrow (IDE-142).
describe('how often and how much the page may open in the browser', () => {
  const opener = (clock: { now: number }) => {
    const open = vi.fn(async () => undefined)
    return { open, openWebAddress: createExternalOpener(open, () => clock.now) }
  }

  it('lets the page open a few addresses, then waits, then lets it go on', async () => {
    const clock = { now: 0 }
    const { open, openWebAddress: opens } = opener(clock)

    for (let index = 0; index < openLimit.count; index++) {
      expect(await opens(`https://example.com/${index}`), `${index}`).toBe(true)
    }
    expect(await opens('https://example.com/more')).toBe(false)
    expect(open).toHaveBeenCalledTimes(openLimit.count)

    clock.now += openLimit.windowMs
    expect(await opens('https://example.com/later')).toBe(true)
  })

  it('does not count what was refused for another reason', async () => {
    const { open, openWebAddress: opens } = opener({ now: 0 })

    for (let index = 0; index < openLimit.count * 2; index++) await opens('file:///etc/passwd')
    expect(await opens('https://example.com/')).toBe(true)
    expect(open).toHaveBeenCalledOnce()
  })

  it('refuses an address that is long enough to carry a file', async () => {
    const { open, openWebAddress: opens } = opener({ now: 0 })

    expect(await opens(`https://example.com/?d=${'a'.repeat(maxAddressLength)}`)).toBe(false)
    expect(open).not.toHaveBeenCalled()
    expect(await opens(`https://example.com/?d=${'a'.repeat(100)}`)).toBe(true)
  })
})

describe('the choice between text and rendered view, in the store', () => {
  let base: string
  let project: Project
  let registry: ReturnType<typeof createProjectRegistry>

  beforeEach(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-preview-')))
    const root = join(base, 'project')
    mkdirSync(root)
    registry = createProjectRegistry()
    project = await registry.open(root)
    writeFileSync(join(root, 'notes.md'), '# One\n')
    const bridge: EditorApi = {
      read: (id, path) => readProjectFile(registry, id, path),
      readImage: vi.fn(),
      openExternal: vi.fn(),
      write: vi.fn(),
      watch: async () => {},
      focus: () => {},
      onChanged: () => () => {},
      onCloseTab: () => () => {},
      reportUnsaved: () => {},
      onSaveAll: () => () => {},
      answerSaveAll: () => {},
    }
    setActivePinia(createPinia())
    vi.stubGlobal('document', { querySelector: () => null })
    vi.stubGlobal('window', {
      endurance: { editor: bridge, projects: { close: async () => {} } },
      addEventListener: () => {},
      removeEventListener: () => {},
    })
    useProjectsStore().show([project])
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    rmSync(base, { recursive: true, force: true })
  })

  const path = (): string => join(project.root, 'notes.md')

  it('starts with the text, and remembers the choice for the tab', async () => {
    const store = useEditorStore()
    store.openFile(project.id, path())
    const buffer = store.ensureBuffer(project.id, path())
    await vi.waitFor(() => expect(buffer?.status).toBe('ready'))

    expect(buffer?.rendered).toBe(false)
    expect(store.sessionOf(project.id).files).toEqual([
      expect.not.objectContaining({ rendered: expect.anything() as unknown }),
    ])

    store.setRendered(project.id, path(), true)

    expect(buffer?.rendered).toBe(true)
    expect(store.sessionOf(project.id).files[0]).toMatchObject({ path: path(), rendered: true })
  })

  it('brings the choice back with the tab after a restart, before the file is read', async () => {
    const store = useEditorStore()
    store.restoreTabs(
      project.id,
      [{ path: path(), cursor: null, scroll: null, rendered: true }],
      path(),
    )

    expect(store.sessionOf(project.id).files[0]).toMatchObject({ rendered: true })
    const buffer = store.ensureBuffer(project.id, path())
    await vi.waitFor(() => expect(buffer?.status).toBe('ready'))
    expect(buffer?.rendered).toBe(true)
  })

  it('counts every change of the text for the views that render it', async () => {
    const store = useEditorStore()
    store.openFile(project.id, path())
    const buffer = store.ensureBuffer(project.id, path())
    await vi.waitFor(() => expect(buffer?.status).toBe('ready'))
    const before = buffer?.revision ?? -1

    store.editText(buffer as NonNullable<typeof buffer>, { changes: { from: 0, insert: 'x' } })

    expect(buffer?.revision).toBe(before + 1)
  })
})
