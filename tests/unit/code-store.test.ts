// A rename across files is carried out whole or not at all: open files change in the editor,
// the others on disk, and a failure puts back what was already written.
import { undo } from '@codemirror/commands'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readProjectFile, writeProjectFile } from '../../src/main/editor/disk'
import { createProjectRegistry } from '../../src/main/projects/registry'
import type { FileEdits } from '../../src/renderer/src/editor/lsp/rename-plan'
import type { TextEdit } from '../../src/renderer/src/editor/lsp/types'
import { useCodeStore } from '../../src/renderer/src/stores/code'
import { useEditorStore, type FileBuffer } from '../../src/renderer/src/stores/editor'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { EditorApi } from '../../src/shared/editor'
import type { Project } from '../../src/shared/projects'

let base: string
let project: Project
let write: ReturnType<typeof vi.fn<EditorApi['write']>>

const path = (name: string): string => join(project.root, name)
const put = (name: string, text: string): void => {
  mkdirSync(dirname(path(name)), { recursive: true })
  writeFileSync(path(name), text)
}
const disk = (name: string): string => readFileSync(path(name), 'utf8')

/** One edit that replaces `length` characters at the start of a line with `newText`. */
const edit = (line: number, character: number, length: number, newText: string): TextEdit => ({
  range: { start: { line, character }, end: { line, character: character + length } },
  newText,
})
const of = (name: string, ...edits: TextEdit[]): FileEdits => ({ path: path(name), edits })

beforeEach(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-code-')))
  const root = join(base, 'project')
  mkdirSync(root)
  const registry = createProjectRegistry()
  project = await registry.open(root)
  write = vi.fn<EditorApi['write']>((id, file, content, expected) =>
    writeProjectFile(registry, id, file, content, expected),
  )
  setActivePinia(createPinia())
  vi.stubGlobal('document', { querySelector: () => null })
  vi.stubGlobal('window', {
    endurance: {
      editor: {
        read: (id: string, file: string) => readProjectFile(registry, id, file),
        write,
        watch: async () => {},
      },
      projects: { close: async () => {} },
    },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([project])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  rmSync(base, { recursive: true, force: true })
})

/** Opens a tab and waits until its file is there. */
async function open(name: string): Promise<FileBuffer> {
  const editor = useEditorStore()
  editor.openFile(project.id, path(name))
  const buffer = editor.ensureBuffer(project.id, path(name))
  if (!buffer) throw new Error('no buffer')
  await vi.waitFor(() => expect(buffer.status).not.toBe('loading'))
  return buffer
}
const textOf = (buffer: FileBuffer): string | undefined =>
  useEditorStore().stateOfBuffer(buffer)?.doc.toString()
/** What typing does. */
function type(buffer: FileBuffer, insert: string): void {
  const state = useEditorStore().stateOfBuffer(buffer)
  if (!state) throw new Error('not loaded')
  useEditorStore().sync(buffer, state.update({ changes: { from: 0, insert } }).state)
}

describe('files that are not open', () => {
  it('are written, in the format they have', async () => {
    put('a.ts', '﻿export const old = 1\r\nold + 1\r\n')
    put('b.ts', 'import { old } from "./a"\n')

    const applied = await useCodeStore().applyEdits(project.id, [
      of('a.ts', edit(0, 13, 3, 'next'), edit(1, 0, 3, 'next')),
      of('b.ts', edit(0, 9, 3, 'next')),
    ])

    expect(applied).toEqual({ ok: true, files: 2, unsaved: false })
    expect(disk('a.ts')).toBe('﻿export const next = 1\r\nnext + 1\r\n')
    expect(disk('b.ts')).toBe('import { next } from "./a"\n')
  })

  it('stay as they were if one of them cannot be written, also the ones written before', async () => {
    put('a.ts', 'old\n')
    put('b.ts', 'old\n')
    put('c.ts', 'old\n')
    const real = write.getMockImplementation()
    write.mockImplementation((id, file, content, expected) =>
      file === path('c.ts')
        ? Promise.resolve({ kind: 'failed', reason: 'read-only' })
        : (real?.(id, file, content, expected) ?? Promise.reject(new Error('no write'))),
    )

    const applied = await useCodeStore().applyEdits(project.id, [
      of('a.ts', edit(0, 0, 3, 'new')),
      of('b.ts', edit(0, 0, 3, 'new')),
      of('c.ts', edit(0, 0, 3, 'new')),
    ])

    expect(applied).toEqual({
      ok: false,
      message: '„c.ts“ lässt sich nicht schreiben. Die Umbenennung wurde abgebrochen.',
    })
    expect([disk('a.ts'), disk('b.ts'), disk('c.ts')]).toEqual(['old\n', 'old\n', 'old\n'])
  })

  it('say so when something written cannot be put back', async () => {
    put('a.ts', 'old\n')
    put('b.ts', 'old\n')
    const real = write.getMockImplementation()
    let writes = 0
    write.mockImplementation((id, file, content, expected) => {
      writes++
      // The second write fails, and so does the one that puts the first file back.
      return writes === 2 || writes === 3
        ? Promise.resolve({ kind: 'failed', reason: 'disk-full' })
        : (real?.(id, file, content, expected) ?? Promise.reject(new Error('no write')))
    })

    const applied = await useCodeStore().applyEdits(project.id, [
      of('a.ts', edit(0, 0, 3, 'new')),
      of('b.ts', edit(0, 0, 3, 'new')),
    ])

    expect(applied).toEqual({
      ok: false,
      message:
        '„b.ts“ lässt sich nicht schreiben. Die Umbenennung wurde abgebrochen. Nicht zurückgesetzt: a.ts.',
    })
    expect(disk('a.ts')).toBe('new\n')
  })

  it('are not touched when the positions of the server do not fit their text', async () => {
    put('a.ts', 'old\n')
    put('b.ts', 'old\n')

    const applied = await useCodeStore().applyEdits(project.id, [
      of('a.ts', edit(0, 0, 3, 'new')),
      of('b.ts', edit(0, 0, 9, 'new')),
    ])

    expect(applied).toEqual({
      ok: false,
      message: 'Die Antwort des Servers passt nicht zum Text von „b.ts“. Es wurde nichts geändert.',
    })
    expect(write).not.toHaveBeenCalled()
    expect([disk('a.ts'), disk('b.ts')]).toEqual(['old\n', 'old\n'])
  })

  it('are not replaced after they changed meanwhile', async () => {
    put('a.ts', 'old\n')
    // Someone writes the file between our read and our write.
    const real = write.getMockImplementation()
    write.mockImplementationOnce((id, file, content, expected) => {
      writeFileSync(path('a.ts'), 'someone else\n')
      return real?.(id, file, content, expected) ?? Promise.reject(new Error('no write'))
    })

    const applied = await useCodeStore().applyEdits(project.id, [of('a.ts', edit(0, 0, 3, 'new'))])

    expect(applied).toEqual({
      ok: false,
      message: '„a.ts“ wurde währenddessen geändert. Die Umbenennung wurde abgebrochen.',
    })
    expect(disk('a.ts')).toBe('someone else\n')
  })
})

describe('files that are open', () => {
  it('change in the editor, can be undone there, and are not written', async () => {
    put('a.ts', 'old\n')
    put('b.ts', 'old\n')
    const buffer = await open('a.ts')

    const applied = await useCodeStore().applyEdits(project.id, [
      of('a.ts', edit(0, 0, 3, 'new')),
      of('b.ts', edit(0, 0, 3, 'new')),
    ])

    expect(applied).toEqual({ ok: true, files: 2, unsaved: true })
    expect(textOf(buffer)).toBe('new\n')
    expect(buffer.dirty).toBe(true)
    expect(disk('a.ts')).toBe('old\n')
    expect(disk('b.ts')).toBe('new\n')
    const state = useEditorStore().stateOfBuffer(buffer)
    if (!state) throw new Error('not loaded')
    undo({ state, dispatch: (transaction) => useEditorStore().sync(buffer, transaction.state) })
    expect(textOf(buffer)).toBe('old\n')
    expect(buffer.dirty).toBe(false)
  })

  it('make a rename that cannot know their text refuse to start', async () => {
    put('a.ts', 'old\n')
    put('b.ts', 'old\n')
    const buffer = await open('b.ts')
    type(buffer, 'typed ')

    const applied = await useCodeStore().applyEdits(project.id, [
      of('a.ts', edit(0, 0, 3, 'new')),
      of('b.ts', edit(0, 6, 3, 'new')),
    ])

    expect(applied).toEqual({
      ok: false,
      message:
        '„b.ts“ hat Änderungen im Editor, die der Server nicht kennt. Speichere die Datei zuerst oder schließe sie. Es wurde nichts geändert.',
    })
    expect(write).not.toHaveBeenCalled()
    expect(disk('a.ts')).toBe('old\n')
    expect(textOf(buffer)).toBe('typed old\n')
  })

  it('stop the rename, and bring back the files written, if typed into while it runs', async () => {
    put('a.ts', 'old\n')
    put('b.ts', 'old\n')
    const buffer = await open('a.ts')
    const real = write.getMockImplementation()
    write.mockImplementationOnce((id, file, content, expected) => {
      type(buffer, 'x')
      return real?.(id, file, content, expected) ?? Promise.reject(new Error('no write'))
    })

    const applied = await useCodeStore().applyEdits(project.id, [
      of('a.ts', edit(0, 0, 3, 'new')),
      of('b.ts', edit(0, 0, 3, 'new')),
    ])

    expect(applied).toEqual({
      ok: false,
      message: '„a.ts“ hat sich währenddessen geändert. Die Umbenennung wurde abgebrochen.',
    })
    expect(disk('b.ts')).toBe('old\n')
    expect(textOf(buffer)).toBe('xold\n')
  })
})

describe('going back after "Gehe zu Definition" (IDE-196)', () => {
  const place = (line: number, column: number) => ({ line, column, length: 0 })

  it('returns to the places that were left, the last one first, and says when there is none', () => {
    const showFile = vi.spyOn(useEditorStore(), 'showFile').mockImplementation(() => {})
    const code = useCodeStore()

    code.rememberPlace(project.id, path('a.ts'), 3, 5)
    code.rememberPlace(project.id, path('b.ts'), 1, 1)
    code.goBack(project.id)
    code.goBack(project.id)

    expect(showFile.mock.calls).toEqual([
      [project.id, path('b.ts'), place(1, 1)],
      [project.id, path('a.ts'), place(3, 5)],
    ])
    expect(code.stateOf(project.id)?.notice).toBeNull()

    code.goBack(project.id)

    expect(showFile).toHaveBeenCalledTimes(2)
    expect(code.stateOf(project.id)?.notice).toEqual({
      tone: 'info',
      text: 'Keine frühere Position, zu der es zurückgeht.',
      details: null,
    })
  })

  it('keeps the places of each project apart, and only the last 50', async () => {
    const other = await createProjectRegistry().open(base)
    useProjectsStore().show([project, other])
    const showFile = vi.spyOn(useEditorStore(), 'showFile').mockImplementation(() => {})
    const code = useCodeStore()

    for (let line = 1; line <= 60; line++) code.rememberPlace(project.id, path('a.ts'), line, 1)
    code.goBack(other.id)
    expect(showFile).not.toHaveBeenCalled()

    for (let each = 0; each < 60; each++) code.goBack(project.id)

    expect(showFile).toHaveBeenCalledTimes(50)
    expect(showFile.mock.calls[0]?.[2]).toMatchObject({ line: 60 })
    expect(showFile.mock.calls.at(-1)?.[2]).toMatchObject({ line: 11 })
  })
})
