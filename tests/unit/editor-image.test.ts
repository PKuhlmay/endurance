import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readProjectFile } from '../../src/main/editor/disk'
import { readProjectImage } from '../../src/main/editor/image'
import { createProjectRegistry } from '../../src/main/projects/registry'
import { imageName, infoLine, formatBytes } from '../../src/renderer/src/editor/image-info'
import {
  clampScale,
  fitScale,
  maxScale,
  minScale,
  percentOf,
  scaleByWheel,
  zoomIn,
  zoomOut,
} from '../../src/renderer/src/editor/image-zoom'
import { useEditorStore, type FileBuffer } from '../../src/renderer/src/stores/editor'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { EditorApi, WatchedFile } from '../../src/shared/editor'
import { imageTypeOf, isPicture, isSvg, maxImageBytes } from '../../src/shared/images'
import type { Project } from '../../src/shared/projects'

describe('the image formats', () => {
  it('knows an image by the extension of its file, in any case', () => {
    expect(imageTypeOf('/p/a.png')).toEqual({ mime: 'image/png', label: 'PNG' })
    expect(imageTypeOf('/p/a.JPG')?.mime).toBe('image/jpeg')
    expect(imageTypeOf('/p/a.jpeg')?.label).toBe('JPEG')
    for (const extension of ['gif', 'webp', 'avif', 'bmp', 'ico', 'svg']) {
      expect(imageTypeOf(`/p/a.${extension}`), extension).not.toBeNull()
    }
    expect(imageTypeOf('/p/a.txt')).toBeNull()
    expect(imageTypeOf('/p/png')).toBeNull()
    expect(imageTypeOf('/p/.png'), 'a name that only is a dot and an extension').toBeNull()
    expect(imageTypeOf('/p.png/readme')).toBeNull()
  })

  it('opens every format but SVG as a picture; SVG stays text', () => {
    expect(isPicture('/p/a.png')).toBe(true)
    expect(isPicture('/p/a.ICO')).toBe(true)
    expect(isPicture('/p/a.svg')).toBe(false)
    expect(isPicture('/p/a.ts')).toBe(false)
    expect(isSvg('/p/logo.SVG')).toBe(true)
    expect(isSvg('/p/logo.png')).toBe(false)
  })
})

describe('the zoom of the image view', () => {
  it('fits an image into the viewport, but never enlarges it', () => {
    expect(fitScale({ width: 400, height: 200 }, { width: 800, height: 600 })).toBe(1)
    expect(fitScale({ width: 1600, height: 200 }, { width: 800, height: 600 })).toBe(0.5)
    expect(fitScale({ width: 400, height: 1200 }, { width: 800, height: 600 })).toBe(0.5)
    expect(fitScale({ width: 400, height: 200 }, { width: 0, height: 0 }), 'not measured').toBe(1)
  })

  it('steps through the zoom levels, and stops at both ends', () => {
    expect(zoomIn(1)).toBe(1.5)
    expect(zoomIn(0.8)).toBe(1)
    expect(zoomOut(1)).toBe(0.75)
    expect(zoomOut(0.3)).toBe(0.25)
    expect(zoomIn(maxScale)).toBe(maxScale)
    expect(zoomOut(minScale)).toBe(minScale)
    expect(zoomIn(0.03), 'below the smallest level').toBe(0.05)
    expect(zoomOut(0.03), 'below the smallest level').toBe(0.03)
  })

  it('zooms smoothly with the wheel, within the limits', () => {
    expect(scaleByWheel(1, -100)).toBeGreaterThan(1)
    expect(scaleByWheel(1, 100)).toBeLessThan(1)
    expect(scaleByWheel(1, 0)).toBe(1)
    expect(scaleByWheel(maxScale, -1000)).toBe(maxScale)
    expect(scaleByWheel(minScale, 1000)).toBe(minScale)
    expect(clampScale(100)).toBe(maxScale)
    expect(clampScale(0)).toBe(minScale)
  })

  it('names a zoom level in percent', () => {
    expect(percentOf(1)).toBe('100 %')
    expect(percentOf(0.333)).toBe('33 %')
    expect(percentOf(1.5)).toBe('150 %')
  })
})

describe('the texts about an image', () => {
  it('writes the size of a file the German way', () => {
    expect(formatBytes(812)).toBe('812 B')
    expect(formatBytes(1536)).toBe('1,5 KB')
    expect(formatBytes(2 * 1024 * 1024)).toBe('2 MB')
  })

  it('gives pixels, file size and format in one line', () => {
    expect(infoLine({ width: 640, height: 480 }, 1536, 'PNG')).toBe('640 × 480 px · 1,5 KB · PNG')
    expect(infoLine(null, 1536, 'PNG'), 'before the image is decoded').toBe('1,5 KB · PNG')
  })

  it('names the image for a screen reader', () => {
    expect(imageName('logo.png', { width: 640, height: 480 })).toBe('Bild logo.png, 640 × 480 Pixel')
    expect(imageName('logo.png', null)).toBe('Bild logo.png')
  })
})

// --- Reading, against real files ---------------------------------------------------------

/** A PNG that is just its signature; the main process does not look inside. */
const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

interface Sandbox {
  registry: ReturnType<typeof createProjectRegistry>
  project: Project
  path(name: string): string
  put(name: string, content: string | Buffer): string
  outside: string
  dispose(): void
}

async function createSandbox(): Promise<Sandbox> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-image-')))
  const root = join(base, 'project')
  const outside = join(base, 'outside')
  mkdirSync(root)
  mkdirSync(outside)
  const registry = createProjectRegistry()
  const project = await registry.open(root)
  const path = (name: string): string => join(root, name)
  return {
    registry,
    project,
    path,
    outside,
    put(name, content) {
      mkdirSync(dirname(path(name)), { recursive: true })
      writeFileSync(path(name), content)
      return path(name)
    },
    dispose: () => rmSync(base, { recursive: true, force: true }),
  }
}

describe('reading an image in the main process', () => {
  let box: Sandbox
  beforeEach(async () => {
    box = await createSandbox()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    box.dispose()
    vi.restoreAllMocks()
  })

  const read = (path: string) => readProjectImage(box.registry, box.project.id, path)

  it('hands over the bytes as a data URL, with a version that changes with them', async () => {
    box.put('a.png', pngBytes)

    const first = await read(box.path('a.png'))
    const again = await read(box.path('a.png'))
    box.put('a.png', Buffer.concat([pngBytes, Buffer.from([4])]))
    const changed = await read(box.path('a.png'))

    expect(first).toMatchObject({
      kind: 'image',
      bytes: pngBytes.length,
      url: `data:image/png;base64,${pngBytes.toString('base64')}`,
    })
    expect(again).toEqual(first)
    expect(changed).toMatchObject({ kind: 'image', bytes: pngBytes.length + 1 })
    expect((changed as { version: string }).version).not.toBe((first as { version: string }).version)
  })

  it('takes the type from the name, so that an SVG is an image/svg+xml', async () => {
    box.put('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')

    expect(await read(box.path('a.svg'))).toMatchObject({
      kind: 'image',
      url: expect.stringMatching(/^data:image\/svg\+xml;base64,/) as string,
    })
  })

  it('refuses what is no image by name, so that it is no way to read any file', async () => {
    box.put('secret.txt', 'secret')

    expect(await read(box.path('secret.txt'))).toEqual({ kind: 'refused', reason: 'not-an-image' })
  })

  it('refuses images over 20 MB without reading them', async () => {
    box.put('big.png', Buffer.alloc(maxImageBytes + 1))
    box.put('edge.png', Buffer.alloc(maxImageBytes))

    expect(await read(box.path('big.png'))).toEqual({ kind: 'refused', reason: 'too-large' })
    expect(await read(box.path('edge.png'))).toMatchObject({ kind: 'image' })
  })

  it('says when the file is gone, is a folder or lies outside of the project', async () => {
    mkdirSync(box.path('folder.png'))
    writeFileSync(join(box.outside, 'o.png'), pngBytes)
    symlinkSync(join(box.outside, 'o.png'), box.path('link.png'))

    expect(await read(box.path('nothing.png'))).toEqual({ kind: 'missing' })
    expect(await read(box.path('folder.png'))).toEqual({ kind: 'refused', reason: 'not-a-file' })
    expect(await read(join(box.outside, 'o.png'))).toEqual({ kind: 'refused', reason: 'no-access' })
    expect(await read(box.path('link.png')), 'a link that leaves the project').toEqual({
      kind: 'refused',
      reason: 'no-access',
    })
    expect(await read(`${box.path('')}/../outside/o.png`), 'a path with ..').toEqual({
      kind: 'refused',
      reason: 'no-access',
    })
  })

  it('is told apart from the text reader, which calls a picture binary', async () => {
    box.put('a.png', Buffer.concat([pngBytes, Buffer.from([0])]))

    expect(await readProjectFile(box.registry, box.project.id, box.path('a.png'))).toMatchObject({
      kind: 'refused',
      reason: 'binary',
    })
  })
})

// --- The store ---------------------------------------------------------------------------

describe('a picture in the editor store', () => {
  let box: Sandbox
  let changed: (file: WatchedFile) => void
  let readImage: ReturnType<typeof vi.fn<EditorApi['readImage']>>

  beforeEach(async () => {
    box = await createSandbox()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    readImage = vi.fn<EditorApi['readImage']>((id, path) => readProjectImage(box.registry, id, path))
    const bridge: EditorApi = {
      read: (id, path) => readProjectFile(box.registry, id, path),
      readImage,
      openExternal: vi.fn(),
      write: vi.fn(),
      watch: async () => {},
      focus: () => {},
      onChanged: (listener) => {
        changed = listener
        return () => {}
      },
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
    useProjectsStore().show([box.project])
    useEditorStore().connect()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    box.dispose()
  })

  async function open(name: string): Promise<FileBuffer> {
    const store = useEditorStore()
    store.openFile(box.project.id, box.path(name))
    const buffer = store.ensureBuffer(box.project.id, box.path(name))
    if (!buffer) throw new Error('no buffer')
    await vi.waitFor(() => expect(buffer.status).not.toBe('loading'))
    return buffer
  }

  it('shows a picture file as an image, not as a refused binary file', async () => {
    box.put('a.png', pngBytes)

    const buffer = await open('a.png')

    expect(buffer.status).toBe('image')
    expect(buffer.image).toMatchObject({ bytes: pngBytes.length })
    expect(buffer.image?.url).toMatch(/^data:image\/png;base64,/)
    expect(useEditorStore().stateOfBuffer(buffer)).toBeUndefined()
  })

  it('loads the picture again when the file changes, and keeps it when only the date does', async () => {
    box.put('a.png', pngBytes)
    const buffer = await open('a.png')
    const before = buffer.image

    changed({ projectId: buffer.projectId, path: buffer.path })
    await vi.waitFor(() => expect(readImage).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(buffer.image, 'the same bytes: the same object, so the view keeps its zoom').toBe(before)

    box.put('a.png', Buffer.concat([pngBytes, Buffer.from([9, 9])]))
    changed({ projectId: buffer.projectId, path: buffer.path })
    await vi.waitFor(() => expect(buffer.image?.bytes).toBe(pngBytes.length + 2))
    expect(buffer.status).toBe('image')
  })

  it('says so when the file is deleted, and shows the picture again when it is back', async () => {
    box.put('a.png', pngBytes)
    const buffer = await open('a.png')

    rmSync(box.path('a.png'))
    changed({ projectId: buffer.projectId, path: buffer.path })
    await vi.waitFor(() => expect(buffer).toMatchObject({ status: 'refused', refusal: 'missing' }))
    expect(buffer.image).toBeNull()

    box.put('a.png', pngBytes)
    changed({ projectId: buffer.projectId, path: buffer.path })
    await vi.waitFor(() => expect(buffer.status).toBe('image'))
  })

  describe('with many pictures open (IDE-185)', () => {
    const big = 30 * 1024 * 1024

    /** Pictures that count as 30 MB each, whatever the file holds. */
    function bigPictures(): void {
      readImage.mockImplementation(async (_id, path) => ({
        kind: 'image',
        version: `v-${path}`,
        bytes: big,
        url: `data:image/png;base64,${path}`,
      }))
    }

    it('lets go of the data of the pictures that were shown longest ago, not of the one in front', async () => {
      bigPictures()
      const buffers: FileBuffer[] = []
      for (const name of ['a.png', 'b.png', 'c.png', 'd.png']) buffers.push(await open(name))
      const [a, b, c, d] = buffers as [FileBuffer, FileBuffer, FileBuffer, FileBuffer]

      expect([a, b, c, d].map((each) => each.image !== null)).toEqual([false, false, true, true])
      // The tab is still a picture; it is read again when it is shown.
      expect(a).toMatchObject({ status: 'image', image: null })
      expect(readImage).toHaveBeenCalledTimes(4)
    })

    it('reads a picture again when its tab is shown, and lets go of the oldest instead', async () => {
      bigPictures()
      const store = useEditorStore()
      const [a, , c, d] = [
        await open('a.png'),
        await open('b.png'),
        await open('c.png'),
        await open('d.png'),
      ] as [FileBuffer, FileBuffer, FileBuffer, FileBuffer]

      store.openFile(box.project.id, a.path)
      store.ensureBuffer(box.project.id, a.path)
      await vi.waitFor(() => expect(a.image).not.toBeNull())

      expect(readImage).toHaveBeenCalledTimes(5)
      expect([a, c, d].map((each) => each.image !== null)).toEqual([true, false, true])
    })

    it('does not read a picture that nobody sees when its file changes', async () => {
      bigPictures()
      const a = await open('a.png')
      await open('b.png')
      await open('c.png')
      expect(a.image).toBeNull()
      const reads = readImage.mock.calls.length

      changed({ projectId: a.projectId, path: a.path })
      await new Promise((resolve) => setTimeout(resolve, 30))

      expect(readImage).toHaveBeenCalledTimes(reads)
      expect(a.image).toBeNull()
    })
  })

  it('refuses a picture over 20 MB with the reason', async () => {
    box.put('big.png', Buffer.alloc(maxImageBytes + 1))

    const buffer = await open('big.png')

    expect(buffer).toMatchObject({ status: 'refused', refusal: 'too-large', image: null })
  })

  it('still refuses other binary files, and opens an SVG as text', async () => {
    box.put('a.bin', Buffer.from([0, 1, 2]))
    box.put('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')

    expect(await open('a.bin')).toMatchObject({ status: 'refused', refusal: 'binary' })
    expect(await open('a.svg')).toMatchObject({ status: 'ready' })
    expect(readImage).not.toHaveBeenCalled()
  })

  it('counts the changes of the text, so that a view that renders it can follow', async () => {
    box.put('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
    const buffer = await open('a.svg')
    expect(buffer.revision).toBe(0)

    box.put('a.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="3"/>')
    changed({ projectId: buffer.projectId, path: buffer.path })
    await vi.waitFor(() => expect(buffer.revision).toBe(1))
  })
})
