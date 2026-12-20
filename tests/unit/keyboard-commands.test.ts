import type { EditorState, TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { announce, announceDelay, liveText } from '../../src/renderer/src/a11y/announcer'
import { resizedBy, largeStep, smallStep } from '../../src/renderer/src/components/layout/window-size'
import { setBlame, showCommitAtCursor, showBlameColumn, blameCommitEvent } from '../../src/renderer/src/editor/git-blame'
import { createEditorState } from '../../src/renderer/src/editor/document'
import { runScriptAtCursor, runScriptEvent } from '../../src/renderer/src/editor/package-scripts'
import type { GitBlame } from '../../src/shared/git-blame'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  announce('')
  vi.useRealTimers()
})

/** The part of a view that the key commands use: its state and the element that events go from. */
function fakeView(state: EditorState): { view: EditorView; events: CustomEvent[] } {
  const events: CustomEvent[] = []
  const view = {
    state,
    dom: { dispatchEvent: (event: CustomEvent) => events.push(event) },
  } as unknown as EditorView
  return { view, events }
}

const file = (text: string) => ({ text, eol: 'lf' as const, bom: false })

describe('running the script of the line of the cursor (IDE-170)', () => {
  const text = '{\n  "scripts": {\n    "dev": "vite",\n    "build": "vite build"\n  }\n}\n'
  const at = (needle: string) => text.indexOf(needle)
  const stateAt = (position: number): EditorState =>
    createEditorState('/p/package.json', file(text)).update({ selection: { anchor: position } }).state

  it('asks for the script on that line, as the click on the play icon does', () => {
    const { view, events } = fakeView(stateAt(at('"build"') + 3))

    expect(runScriptAtCursor(view)).toBe(true)

    expect(events.map((event) => [event.type, event.detail])).toEqual([[runScriptEvent, { name: 'build' }]])
  })

  it('says so on a line without a script, and still is the key’s own', () => {
    const { view, events } = fakeView(stateAt(at('"scripts"')))

    expect(runScriptAtCursor(view)).toBe(true)

    expect(events).toEqual([])
    vi.advanceTimersByTime(announceDelay)
    expect(liveText.polite).toBe('In dieser Zeile steht kein Script.')
  })
})

describe('showing the commit of the line of the cursor (IDE-170)', () => {
  const first = 'a'.repeat(40)
  const blame: GitBlame = {
    commits: [{ id: first, author: 'Ada Lovelace', time: 1_700_000_000, summary: 'Add the engine' }],
    lines: [0, null],
  }
  const stateAt = (shown: boolean, position: number): EditorState => {
    const base = createEditorState('/p/a.ts', file('one\ntwo\n')).update({
      effects: setBlame.of(blame),
      selection: { anchor: position },
    }).state
    return shown ? withColumn(base) : base
  }

  it('says whose commit it is, and asks for it, when the column is shown', () => {
    const { view, events } = fakeView(stateAt(true, 1))

    expect(showCommitAtCursor(view)).toBe(true)

    expect(events.map((event) => [event.type, event.detail])).toEqual([[blameCommitEvent, { commit: first }]])
    vi.advanceTimersByTime(announceDelay)
    expect(liveText.polite).toContain('Ada Lovelace')
  })

  it('says so for a line without an entry, and for a column that is off', () => {
    const { view, events } = fakeView(stateAt(true, 5))
    expect(showCommitAtCursor(view)).toBe(true)
    expect(events).toEqual([])
    vi.advanceTimersByTime(announceDelay)
    expect(liveText.polite).toContain('Kein Blame')

    const off = fakeView(stateAt(false, 1))
    expect(showCommitAtCursor(off.view)).toBe(true)
    expect(off.events).toEqual([])
  })
})

/** The state with the column switched on, which a view does with a dispatch. */
function withColumn(state: EditorState): EditorState {
  let current = state
  const view = {
    get state() {
      return current
    },
    dispatch: (spec: TransactionSpec) => {
      current = current.update(spec).state
    },
  } as unknown as EditorView
  showBlameColumn(view, true)
  return current
}

describe('changing the size of a window with the arrow keys (IDE-170)', () => {
  const limits = { min: { width: 360, height: 240 }, max: { width: 1000, height: 700 } }
  const size = { width: 500, height: 400 }

  it('moves the bottom right corner: right and down enlarge, left and up shrink', () => {
    expect(resizedBy('ArrowRight', false, size, limits)).toEqual({ width: 500 + smallStep, height: 400 })
    expect(resizedBy('ArrowLeft', false, size, limits)).toEqual({ width: 500 - smallStep, height: 400 })
    expect(resizedBy('ArrowDown', false, size, limits)).toEqual({ width: 500, height: 400 + smallStep })
    expect(resizedBy('ArrowUp', false, size, limits)).toEqual({ width: 500, height: 400 - smallStep })
  })

  it('takes the large step with Umschalt', () => {
    expect(resizedBy('ArrowRight', true, size, limits)).toEqual({ width: 500 + largeStep, height: 400 })
  })

  it('stops at the smallest and the largest size, and for other keys', () => {
    expect(resizedBy('ArrowLeft', false, { width: 360, height: 400 }, limits)).toBeNull()
    expect(resizedBy('ArrowRight', true, { width: 990, height: 400 }, limits)).toEqual({ width: 1000, height: 400 })
    expect(resizedBy('ArrowDown', false, { width: 500, height: 700 }, limits)).toBeNull()
    expect(resizedBy('Enter', false, size, limits)).toBeNull()
  })
})
