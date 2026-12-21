// @vitest-environment jsdom
// The cursor of the editor does not blink under "reduce motion" (IDE-176). The terminal's cursor
// follows the setting already (IDE-164); the editor's is switched by an option of CodeMirror, which
// a style cannot reach.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorState } from '../../src/renderer/src/editor/document'

const file = { text: 'one\ntwo', eol: 'lf' as const, bom: false }

function cursorLayerDuration(reduced: boolean): string {
  vi.stubGlobal('matchMedia', () => ({
    matches: reduced,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  const parent = document.body.appendChild(document.createElement('div'))
  const view = new EditorView({ state: createEditorState('/p/a.ts', file), parent })
  view.focus()
  const layer = parent.querySelector<HTMLElement>('.cm-cursorLayer')
  const duration = layer?.style.animationDuration ?? 'no cursor layer'
  view.destroy()
  parent.remove()
  return duration
}

afterEach(() => vi.unstubAllGlobals())

describe('the cursor of the editor', () => {
  it('blinks by default', () => {
    expect(cursorLayerDuration(false)).toBe('1200ms')
  })

  it('stays steady under "reduce motion"', () => {
    expect(cursorLayerDuration(true)).toBe('0ms')
  })

  it('follows the setting in the comparison too', () => {
    const source = readFileSync(
      join(import.meta.dirname, '../../src/renderer/src/components/git/DiffEditors.vue'),
      'utf8',
    )
    expect(source).toContain('drawSelection({ cursorBlinkRate:')
  })
})
