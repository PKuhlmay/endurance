import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import {
  blameEntries,
  gitBlame,
  isBlameColumnShown,
  setBlame,
} from '../../src/renderer/src/editor/git-blame'
import { blameHint, blameLabel, blameText } from '../../src/renderer/src/git/blame-text'
import { tabMenuItems } from '../../src/renderer/src/components/editor/tab-menu'
import type { GitBlame } from '../../src/shared/git-blame'

const first = 'a'.repeat(40)
const second = 'b'.repeat(40)
// 14 Nov 2023, 22:13 UTC.
const time = 1_700_000_000

const blame: GitBlame = {
  commits: [
    { id: first, author: 'Ada Lovelace', time, summary: 'Add the engine' },
    { id: second, author: 'Grace', time: time + 86_400, summary: 'Fix the second line' },
  ],
  // The first two lines are Ada's, then a line without a commit, then Grace's, then Ada's again.
  lines: [0, 0, null, 1, 0],
}

const text = 'one\ntwo\nthree\nfour\nfive\n'

const withBlame = (state: EditorState, entries: GitBlame | null): EditorState =>
  state.update({ effects: setBlame.of(entries) }).state

const stateWith = (entries: GitBlame | null, doc = text): EditorState =>
  withBlame(EditorState.create({ doc, extensions: [gitBlame] }), entries)

describe('blame entries in the editor state', () => {
  it('puts an entry at the start of each line that a commit has, and marks the first line of a run', () => {
    const state = stateWith(blame)

    expect(blameEntries(state)).toEqual([
      { from: 0, commit: first, first: true },
      { from: 4, commit: first, first: false },
      // Nothing for "three", which no commit has.
      { from: 14, commit: second, first: true },
      { from: 19, commit: first, first: true },
    ])
  })

  it('has no entry for lines past the end of the text, and none without blame', () => {
    expect(blameEntries(stateWith(blame, 'one\ntwo')).map((entry) => entry.from)).toEqual([0, 4])
    expect(blameEntries(stateWith(null))).toEqual([])
    expect(blameEntries(withBlame(stateWith(blame), null))).toEqual([])
  })

  it('keeps the entries with their lines when text is typed above them', () => {
    const state = stateWith(blame).update({ changes: { from: 0, insert: 'zero\n' } }).state

    expect(blameEntries(state).map((entry) => [entry.from, entry.commit === first])).toEqual([
      [5, true],
      [9, true],
      [19, false],
      [24, true],
    ])
  })

  it('gives a line that is typed no entry, and the line that is pushed down keeps its own', () => {
    // A line break at the start of "four" (Grace's): the new empty line has none.
    const state = stateWith(blame).update({ changes: { from: 14, insert: '\n' } }).state

    expect(state.doc.line(4).text).toBe('')
    expect(blameEntries(state).find((entry) => entry.commit === second)?.from).toBe(
      state.doc.line(5).from,
    )
  })

  it('drops the entries of lines that were deleted', () => {
    // "two" and its line break.
    const state = stateWith(blame).update({ changes: { from: 4, to: 8 } }).state

    expect(blameEntries(state).map((entry) => entry.commit === first)).toEqual([true, false, true])
  })

  it('drops the entry of a line whose text was replaced, until blame is read again', () => {
    // "four" (Grace's) becomes "FOUR".
    const state = stateWith(blame).update({ changes: { from: 14, to: 18, insert: 'FOUR' } }).state

    expect(blameEntries(state).map((entry) => entry.commit === first)).toEqual([true, true, true])
  })

  it('starts out with the column switched off', () => {
    expect(isBlameColumnShown(stateWith(blame))).toBe(false)
  })
})

describe('what the column says', () => {
  it('shows the day and the author, and tells everything in the tooltip', () => {
    const commit = blame.commits[0]
    if (!commit) throw new Error('no commit')

    expect(blameText(commit)).toBe('14.11.23 Ada Lovelace')
    expect(blameHint(commit)).toBe(`aaaaaaa · Ada Lovelace · 14.11.2023, ${hourOf(time)}\nAdd the engine`)
    expect(blameLabel(commit)).toBe(
      `Blame: Ada Lovelace, 14.11.2023, ${hourOf(time)}, Commit aaaaaaa: Add the engine`,
    )
  })
})

/** The time of day as the machine's zone writes it, which the tests run in. */
function hourOf(seconds: number): string {
  return new Intl.DateTimeFormat('de-DE', { timeStyle: 'short' }).format(new Date(seconds * 1000))
}

describe('the menu of a file tab', () => {
  it('has the entry for the blame column after the three that close, and only if it is asked for', () => {
    expect(tabMenuItems(3).map((item) => item.action)).toEqual(['close', 'close-others', 'close-all'])

    const items = tabMenuItems(3, { label: 'Blame anzeigen', disabled: false })
    expect(items.map((item) => [item.action, item.label, item.disabled])).toEqual([
      ['close', 'Schließen', false],
      ['close-others', 'Andere schließen', false],
      ['close-all', 'Alle schließen', false],
      ['blame', 'Blame anzeigen', false],
    ])
    expect(tabMenuItems(1, { label: 'Blame anzeigen', disabled: true }).at(-1)?.disabled).toBe(true)
  })
})
