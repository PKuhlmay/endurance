import { describe, expect, it } from 'vitest'
import { createEditorState, renameDocument } from '../../src/renderer/src/editor/document'
import { findScriptLines, scriptLinesOf } from '../../src/renderer/src/editor/package-scripts'

const lineOf = (text: string, from: number): number => text.slice(0, from).split('\n').length

/** The names and line numbers (from 1) of the scripts that the editor offers to run. */
const found = (text: string): [string, number][] =>
  findScriptLines(text).map(({ name, from }) => [name, lineOf(text, from)])

const file = (text: string) => ({ text, eol: 'lf' as const, bom: false })
const sample = [
  '{',
  '  "name": "weather",',
  '  "scripts": {',
  '    "dev": "vite",',
  '    "build": "vite build && tsc",',
  '    "test": "vitest run"',
  '  },',
  '  "dependencies": {}',
  '}',
  '',
].join('\n')

describe('finding the scripts of a package.json', () => {
  it('takes every entry directly under the top-level "scripts", with its line', () => {
    expect(found(sample)).toEqual([
      ['dev', 4],
      ['build', 5],
      ['test', 6],
    ])
  })

  it('points at the opening quote of the name', () => {
    const [script] = findScriptLines(sample)
    expect(sample.slice(script?.from)).toMatch(/^"dev": "vite"/)
  })

  it('finds nothing in a file without scripts or with an empty block', () => {
    expect(found('{ "name": "a" }')).toEqual([])
    expect(found('{ "scripts": {} }')).toEqual([])
    expect(found('[]')).toEqual([])
    expect(found('"scripts"')).toEqual([])
  })

  it('does not take "scripts" blocks that are not at the top level', () => {
    const text = '{\n  "workspaces": {\n    "scripts": {\n      "a": "b"\n    }\n  }\n}'
    expect(found(text)).toEqual([])
  })

  it('does not take what is nested deeper inside the scripts block', () => {
    const text = '{\n  "scripts": {\n    "a": "b",\n    "nested": { "c": "d" }\n  }\n}'
    expect(found(text)).toEqual([['a', 3]])
  })

  it('takes a name with escapes and brackets in its text as it is', () => {
    const text = '{\n  "scripts": {\n    "te\\"st:{": "a, \\"b\\" } {",\n    "lint": "x"\n  }\n}'
    expect(found(text)).toEqual([
      ['te"st:{', 3],
      ['lint', 4],
    ])
  })

  it('takes only entries whose command is a text', () => {
    const text = '{\n  "scripts": {\n    "a": "x",\n    "b": 1,\n    "c": null,\n    "d": "y"\n  }\n}'
    expect(found(text)).toEqual([
      ['a', 3],
      ['d', 6],
    ])
  })

  it('has one icon per line when several scripts share one', () => {
    expect(found('{ "scripts": { "a": "x", "b": "y" } }')).toEqual([
      ['a', 1],
      ['b', 1],
    ])
  })

  it('finds nothing in text that is not valid JSON', () => {
    expect(found('{\n  "scripts": {\n    "a": "x",\n')).toEqual([])
    expect(found('{\n  "scripts": {\n    "a": "x",\n  }\n}')).toEqual([])
    expect(found('{ "scripts": { "a": "x" } } trailing')).toEqual([])
    expect(found('')).toEqual([])
  })

  it('counts positions after a wide character the way the editor does', () => {
    const text = '{\n  "emoji": "😀",\n  "scripts": {\n    "a": "x"\n  }\n}'
    const [script] = findScriptLines(text)
    expect(script && text.slice(script.from, script.from + 3)).toBe('"a"')
  })
})

describe('the scripts in the editor', () => {
  it('belong to a file named package.json, and no other', () => {
    expect(scriptLinesOf(createEditorState('/p/package.json', file(sample))).map((s) => s.name)).toEqual([
      'dev',
      'build',
      'test',
    ])
    expect(scriptLinesOf(createEditorState('/p/tsconfig.json', file(sample)))).toEqual([])
    expect(scriptLinesOf(createEditorState('/p/package.json.bak', file(sample)))).toEqual([])
    expect(scriptLinesOf(createEditorState('/p/sub/package-lock.json', file(sample)))).toEqual([])
  })

  it('follow a rename of the file', () => {
    let state = createEditorState('/p/a.json', file(sample))
    expect(scriptLinesOf(state)).toEqual([])

    state = state.update(renameDocument('/p/package.json')).state
    expect(scriptLinesOf(state)).toHaveLength(3)

    state = state.update(renameDocument('/p/b.json')).state
    expect(scriptLinesOf(state)).toEqual([])
  })

  it('follow the text while typing: a new script gets one, a deleted one loses it', () => {
    let state = createEditorState('/p/package.json', file(sample))
    const at = sample.indexOf('"build"')

    state = state.update({ changes: { from: at, insert: '"lint": "eslint .",\n    ' } }).state
    expect(scriptLinesOf(state).map((s) => s.name)).toEqual(['dev', 'lint', 'build', 'test'])

    const start = state.doc.toString().indexOf('"lint"')
    const end = state.doc.toString().indexOf('"build"')
    state = state.update({ changes: { from: start, to: end } }).state
    expect(scriptLinesOf(state).map((s) => s.name)).toEqual(['dev', 'build', 'test'])
  })

  it('go away while the text is not valid JSON, and come back with it', () => {
    let state = createEditorState('/p/package.json', file(sample))
    const comma = sample.indexOf('"vite",') + '"vite"'.length

    state = state.update({ changes: { from: comma, insert: ' oops' } }).state
    expect(scriptLinesOf(state)).toEqual([])

    state = state.update({ changes: { from: comma, to: comma + ' oops'.length } }).state
    expect(scriptLinesOf(state)).toHaveLength(3)
  })
})
