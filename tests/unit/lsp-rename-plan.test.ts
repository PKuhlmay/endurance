// What a rename may change, as the server asks for it: all of it or nothing.
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { targetsOf } from '../../src/renderer/src/editor/lsp/definition'
import { isInNodeModules, pathOfUri } from '../../src/renderer/src/editor/lsp/paths'
import { planRename } from '../../src/renderer/src/editor/lsp/rename-plan'
import type { Range, TextEdit } from '../../src/renderer/src/editor/lsp/types'
import { fileUri } from '../../src/renderer/src/editor/language'
import { onWindows } from './mac-only'

const root = '/p/my app @1/ü+[x]'
const range = (line: number, from: number, to: number): Range => ({
  start: { line, character: from },
  end: { line, character: to },
})
const edit = (line: number, from: number, to: number, newText = 'b'): TextEdit => ({
  range: range(line, from, to),
  newText,
})
const uri = (path: string): string => fileUri(`${root}/${path}`)

describe('paths of URIs', () => {
  it('come back as the path, however the server spells the escapes', () => {
    const path = '/p/my app @1/ü+[x]/src/a b#c?d%e.ts'

    expect(pathOfUri(fileUri(path))).toBe(path)
    // Node leaves `@`, `+` and brackets as they are; vtsls and our own spelling do not. On
    // Windows Node needs a drive, or it adds the one of the working directory.
    const nodePath = onWindows ? 'C:\\p\\my app @1\\ü+[x]\\src\\a b#c?d%e.ts' : path
    expect(pathOfUri(pathToFileURL(nodePath).href)).toBe(nodePath)
    expect(pathOfUri('file:///p/my%20app%20@1/%C3%BC%2B%5Bx%5D/src/a%20b%23c%3Fd%25e.ts')).toBe(path)
  })

  it('are nothing for what is no file, or cannot be read', () => {
    expect(pathOfUri('https://example.com/a.ts')).toBeNull()
    expect(pathOfUri('untitled:Untitled-1')).toBeNull()
    expect(pathOfUri('file:///p/%E0%A4%A.ts')).toBeNull()
  })

  it('say whether a path is inside node_modules, and not for one that only looks like it', () => {
    expect(isInNodeModules('/p/node_modules/vue/index.d.ts')).toBe(true)
    expect(isInNodeModules('/p/src/node_modules_backup/a.ts')).toBe(false)
    expect(isInNodeModules('/p/src/a.ts')).toBe(false)
  })
})

describe('a rename that is allowed', () => {
  it('gives the files in order, each with its edits in order', () => {
    const plan = planRename(
      {
        changes: {
          [uri('src/b.ts')]: [edit(4, 2, 5), edit(1, 0, 3)],
          [uri('src/a.ts')]: [edit(0, 9, 12)],
        },
      },
      root,
    )

    expect(plan).toEqual({
      ok: true,
      files: [
        { path: `${root}/src/a.ts`, edits: [edit(0, 9, 12)] },
        { path: `${root}/src/b.ts`, edits: [edit(1, 0, 3), edit(4, 2, 5)] },
      ],
    })
  })

  it('reads documentChanges the same way, and joins the entries of one file', () => {
    const plan = planRename(
      {
        documentChanges: [
          { textDocument: { uri: uri('src/a.ts') }, edits: [edit(3, 0, 1)] },
          { textDocument: { uri: uri('src/a.ts') }, edits: [edit(0, 0, 1)] },
        ],
      },
      root,
    )

    expect(plan).toEqual({
      ok: true,
      files: [{ path: `${root}/src/a.ts`, edits: [edit(0, 0, 1), edit(3, 0, 1)] }],
    })
  })

  it('reads only documentChanges when an answer has both it and changes, as the protocol says (IDE-147)', () => {
    const same = [edit(0, 9, 12)]
    const plan = planRename(
      {
        documentChanges: [{ textDocument: { uri: uri('src/a.ts') }, edits: same }],
        changes: { [uri('src/a.ts')]: same },
      },
      root,
    )

    expect(plan).toEqual({ ok: true, files: [{ path: `${root}/src/a.ts`, edits: same }] })
  })

  it('lets edits that touch each other at a point stand', () => {
    const plan = planRename({ changes: { [uri('a.ts')]: [edit(0, 0, 2), edit(0, 2, 4)] } }, root)

    expect(plan.ok).toBe(true)
  })
})

describe('a rename that is refused', () => {
  const refused = (value: ReturnType<typeof planRename>): string =>
    value.ok ? 'was allowed' : value.message

  it('has nothing to change', () => {
    expect(refused(planRename(null, root))).toBe('Hier lässt sich nichts umbenennen.')
    expect(refused(planRename({ changes: {} }, root))).toBe('Hier lässt sich nichts umbenennen.')
  })

  it('would touch node_modules, even next to edits that are fine', () => {
    const plan = planRename(
      {
        changes: {
          [uri('src/a.ts')]: [edit(0, 0, 1)],
          [uri('node_modules/@vue/language-core/types/template-helpers.d.ts')]: [edit(2, 0, 1)],
        },
      },
      root,
    )

    expect(refused(plan)).toBe(
      'Die Umbenennung würde Dateien in node_modules ändern. Es wurde nichts geändert.',
    )
  })

  it('would touch a file outside the project', () => {
    const plan = planRename({ changes: { [fileUri('/p/other/a.ts')]: [edit(0, 0, 1)] } }, root)

    expect(refused(plan)).toBe(
      'Die Umbenennung würde Dateien außerhalb des Projekts ändern. Es wurde nichts geändert.',
    )
  })

  it('would create, move or delete a file', () => {
    for (const kind of ['create', 'rename', 'delete'] as const) {
      const plan = planRename(
        {
          documentChanges: [
            { textDocument: { uri: uri('src/a.ts') }, edits: [edit(0, 0, 1)] },
            { kind },
          ],
        },
        root,
      )
      expect(refused(plan), kind).toContain('anlegen, verschieben oder löschen')
    }
  })

  it('has edits that overlap', () => {
    const plan = planRename({ changes: { [uri('a.ts')]: [edit(0, 0, 3), edit(0, 2, 4)] } }, root)

    expect(refused(plan)).toBe('Die Änderungen des Servers überschneiden sich. Es wurde nichts geändert.')
  })

  it('names a file that is not on this machine', () => {
    const plan = planRename({ changes: { 'https://x.y/a.ts': [edit(0, 0, 1)] } }, root)

    expect(refused(plan)).toContain('nicht auf diesem Rechner')
  })
})

describe('the places of a definition', () => {
  it('are the names of the links, not their whole declarations', () => {
    const targets = targetsOf([
      {
        originSelectionRange: range(2, 16, 26),
        targetUri: uri('src/counter.ts'),
        targetRange: { start: { line: 9, character: 0 }, end: { line: 11, character: 1 } },
        targetSelectionRange: range(9, 16, 26),
      },
    ])

    expect(targets).toEqual([{ uri: uri('src/counter.ts'), range: range(9, 16, 26) }])
  })

  it('are taken from plain locations, one or several, and are none for no answer', () => {
    const one = { uri: uri('a.ts'), range: range(0, 1, 2) }

    expect(targetsOf(one)).toEqual([one])
    expect(targetsOf([one, one])).toEqual([one, one])
    expect(targetsOf(null)).toEqual([])
    expect(targetsOf([])).toEqual([])
  })
})
