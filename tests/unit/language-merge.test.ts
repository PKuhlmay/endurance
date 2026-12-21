// How the answers of the two servers become one (`merge.ts`), without any server.
import { describe, expect, it } from 'vitest'
import {
  firstAnswer,
  mergeCompletion,
  mergeDiagnostics,
  mergeHover,
  mergeLocations,
  mergeReferences,
  mergeRename,
} from '../../src/main/language/merge'
import { onWindows } from './mac-only'

// A file URI on Windows has a drive, and the spelling of the app escapes the `@` that Node leaves.
const drive = onWindows ? 'C:/' : ''
const atSign = onWindows ? '%40' : '@'

const at =(line: number, character: number): { line: number; character: number } => ({ line, character })
const range = (a: [number, number], b: [number, number]): object => ({
  start: at(...a),
  end: at(...b),
})

describe('completion', () => {
  it('writes the defaults of each list into its items, and keeps the lists apart', () => {
    const merged = mergeCompletion([
      {
        answer: {
          isIncomplete: false,
          itemDefaults: { insertTextFormat: 1, editRange: range([1, 0], [1, 2]), data: 'one' },
          items: [{ label: 'a' }, { label: 'b', textEditText: 'bb', insertTextFormat: 2 }],
        },
        tag: false,
      },
      {
        answer: { isIncomplete: true, itemDefaults: { commitCharacters: ['>'], insertTextMode: 2 }, items: [{ label: 'c' }] },
        tag: false,
      },
    ])

    expect(merged).toEqual({
      isIncomplete: true,
      items: [
        { label: 'a', insertTextFormat: 1, textEdit: { range: range([1, 0], [1, 2]), newText: 'a' }, data: 'one' },
        { label: 'b', insertTextFormat: 2, textEdit: { range: range([1, 0], [1, 2]), newText: 'bb' }, data: 'one' },
        { label: 'c', commitCharacters: ['>'], insertTextMode: 2 },
      ],
    })
  })

  it('takes the insert range of an item default that has insert and replace', () => {
    const [item] = mergeCompletion([
      {
        answer: {
          isIncomplete: false,
          itemDefaults: { editRange: { insert: range([0, 0], [0, 1]), replace: range([0, 0], [0, 3]) } },
          items: [{ label: 'x' }],
        },
        tag: false,
      },
    ]).items

    expect(item?.textEdit).toEqual({ range: range([0, 0], [0, 1]), newText: 'x' })
  })

  it('takes a plain array, and skips a server that said nothing', () => {
    expect(
      mergeCompletion([
        { answer: null, tag: false },
        { answer: [{ label: 'a' }], tag: false },
      ]),
    ).toEqual({ isIncomplete: false, items: [{ label: 'a' }] })
  })

  it('marks the items of the tagged server, with the data it gave', () => {
    const { items } = mergeCompletion([{ answer: [{ label: 'a', data: { n: 1 } }, { label: 'b' }], tag: true }])

    expect(items).toEqual([
      { label: 'a', data: { enduranceServer: 'vue', data: { n: 1 } } },
      { label: 'b', data: { enduranceServer: 'vue', data: undefined } },
    ])
  })
})

describe('definition', () => {
  const link = (uri: string, selection: [number, number]): object => ({
    targetUri: uri,
    targetRange: range([0, 0], [9, 0]),
    targetSelectionRange: range(selection, [selection[0], selection[1] + 3]),
  })

  it('keeps links as links, once, and spells the file as Node does', () => {
    const merged = mergeLocations([
      [link(`file:///${drive}p/a%40b.ts`, [3, 1])],
      [link(`file:///${drive}p/a@b.ts`, [3, 1]), link(`file:///${drive}p/c.vue`, [0, 0])],
    ])

    expect(merged).toEqual([
      link(`file:///${drive}p/a${atSign}b.ts`, [3, 1]),
      link(`file:///${drive}p/c.vue`, [0, 0]),
    ])
  })

  it('turns everything into locations of the name once one answer is a location', () => {
    const merged = mergeLocations([
      [link('file:///p/a.ts', [3, 1])],
      { uri: 'file:///p/a.ts', range: range([3, 1], [3, 4]) },
    ])

    expect(merged).toEqual([{ uri: 'file:///p/a.ts', range: range([3, 1], [3, 4]) }])
  })

  it('has nothing if neither server knows the place', () => {
    expect(mergeLocations([null, []])).toBeNull()
  })
})

describe('rename', () => {
  const edit = (text: string): { range: object; newText: string } => ({ range: range([0, 0], [0, 1]), newText: text })

  it('puts the edits of both servers together, once each, in `changes`', () => {
    const merged = mergeRename([
      { changes: { [`file:///${drive}p/a%40.ts`]: [edit('x')] } },
      {
        documentChanges: [{ textDocument: { uri: `file:///${drive}p/a@.ts` }, edits: [edit('x'), edit('y')] }],
        changes: { [`file:///${drive}p/b.vue`]: [edit('z')] },
      },
    ])

    expect(merged).toEqual({
      changes: {
        [`file:///${drive}p/a${atSign}.ts`]: [edit('x'), edit('y')],
        [`file:///${drive}p/b.vue`]: [edit('z')],
      },
    })
  })

  it('has nothing to change if neither server renames', () => {
    expect(mergeRename([null, { changes: {} }])).toBeNull()
  })

  it('refuses file operations', () => {
    expect(() => mergeRename([{ documentChanges: [{ kind: 'rename' }] }])).toThrow(
      'Umbenennen abgebrochen',
    )
  })

  it('refuses to change a library', () => {
    expect(() => mergeRename([{ changes: { 'file:///p/node_modules/vue/x.d.ts': [edit('x')] } }])).toThrow(
      'node_modules',
    )
  })
})

describe('hover, references, the rest', () => {
  it('puts different infos one below the other, and the same one once', () => {
    expect(mergeHover([{ contents: 'a' }, { contents: { kind: 'markdown', value: 'b' } }])).toEqual({
      contents: { kind: 'markdown', value: 'a\n\n---\n\nb' },
    })
    expect(mergeHover([{ contents: 'a' }, { contents: { kind: 'markdown', value: 'a' } }])).toEqual({
      contents: { kind: 'markdown', value: 'a' },
    })
    expect(mergeHover([{ contents: [{ language: 'ts', value: 'x' }, 'y'] }, { contents: 'z' }])).toEqual({
      contents: { kind: 'markdown', value: '```ts\nx\n```\n\ny\n\n---\n\nz' },
    })
  })

  it('passes the info of one server as it is, and nothing if there is none', () => {
    const hover = { contents: 'a', range: range([0, 0], [0, 1]) }
    expect(mergeHover([hover, null])).toBe(hover)
    expect(mergeHover([null, null])).toBeNull()
  })

  it('lists a usage once, however the servers spell the file', () => {
    const place = (uri: string): object => ({ uri, range: range([1, 1], [1, 2]) })

    expect(
      mergeReferences([
        [place(`file:///${drive}a%40.ts`)],
        [place(`file:///${drive}a@.ts`), place(`file:///${drive}b.ts`)],
      ]),
    ).toEqual([place(`file:///${drive}a${atSign}.ts`), place(`file:///${drive}b.ts`)])
    expect(mergeReferences([null, []])).toBeNull()
  })

  it('takes the first answer there is', () => {
    expect(firstAnswer([null, { a: 1 }, { a: 2 }])).toEqual({ a: 1 })
    expect(firstAnswer([null, undefined])).toBeNull()
  })

  it('puts the diagnostics of vtsls before those of the Vue server', () => {
    expect(mergeDiagnostics({ vue: ['v'], typescript: ['t'] })).toEqual(['t', 'v'])
    expect(mergeDiagnostics({ vue: ['v'] })).toEqual(['v'])
  })
})
