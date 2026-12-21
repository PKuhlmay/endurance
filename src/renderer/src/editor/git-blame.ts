/**
 * The blame column (IDE-84): a gutter left of the text that says, per line, who last changed it
 * and when. The extension is part of every editor state, but only draws while the column is
 * switched on (`showBlameColumn`, a compartment, so the choice stays with the buffer's state).
 *
 * The entries are gutter markers at the start of the lines. Typing moves them along with the
 * text at once (a new line has none, a line that moves keeps its entry), and `CodeView` reads
 * blame again a moment later, which then replaces them all. A click sends `blameCommitEvent`
 * from the editor with the commit's id; what to do with it is not decided here.
 */
import {
  Compartment,
  MapMode,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Text,
} from '@codemirror/state'
import { EditorView, GutterMarker, ViewPlugin, gutter, keymap } from '@codemirror/view'
import type { BlameCommit, GitBlame } from '../../../shared/git-blame'
import { announce } from '../a11y/announcer'
import { blameHint, blameLabel, blameText } from '../git/blame-text'
import { t } from '../i18n'

/** Sent by the editor's element when the user clicks an entry. */
export const blameCommitEvent = 'endurance:blame-commit'

export interface BlameCommitDetail {
  /** The full id of the commit. */
  commit: string
}

class BlameMarker extends GutterMarker {
  // The entry belongs to the text of its line: a line break typed at the start of the line
  // pushes it down with that text, and deleting the first character of the line takes it away.
  override startSide = 1
  override endSide = 1
  override mapMode = MapMode.TrackAfter

  constructor(
    readonly commit: BlameCommit,
    /** Only the first line of a run of lines of the same commit says who and when. */
    readonly first: boolean,
  ) {
    super()
  }

  override eq(other: GutterMarker): boolean {
    return other instanceof BlameMarker && other.commit === this.commit && other.first === this.first
  }

  override toDOM(): Node {
    const entry = document.createElement('span')
    entry.className = 'cm-blame'
    entry.setAttribute('role', 'button')
    entry.setAttribute('aria-label', blameLabel(this.commit))
    entry.title = blameHint(this.commit)
    if (this.first) entry.textContent = blameText(this.commit)
    return entry
  }
}

/** The entries for the lines of `doc`: nothing for a line without a commit, or past the end. */
function markersFor(blame: GitBlame | null, doc: Text): RangeSet<GutterMarker> {
  const builder = new RangeSetBuilder<GutterMarker>()
  if (blame === null) return builder.finish()
  const last = Math.min(blame.lines.length, doc.lines)
  for (let index = 0; index < last; index++) {
    const entry = blame.lines[index]
    const commit = entry === null || entry === undefined ? undefined : blame.commits[entry]
    if (!commit) continue
    const { from } = doc.line(index + 1)
    builder.add(from, from, new BlameMarker(commit, index === 0 || blame.lines[index - 1] !== entry))
  }
  return builder.finish()
}

/** Replaces the entries; null takes them all away. */
export const setBlame = StateEffect.define<GitBlame | null>()

const field = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(markers, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setBlame)) return markersFor(effect.value, transaction.state.doc)
    }
    return transaction.docChanged ? markers.map(transaction.changes) : markers
  },
})

/** The entries as the editor holds them now, by the position of their line. */
export function blameEntries(state: EditorState): { from: number; commit: string; first: boolean }[] {
  const entries: { from: number; commit: string; first: boolean }[] = []
  for (const cursor = state.field(field).iter(); cursor.value; cursor.next()) {
    const { commit, first } = cursor.value as BlameMarker
    entries.push({ from: cursor.from, commit: commit.id, first })
  }
  return entries
}

/** The commit of the entry on the line `from`–`to`, if the line has one. */
function commitOfLine(state: EditorState, from: number, to: number): BlameCommit | undefined {
  let commit: BlameCommit | undefined
  state.field(field).between(from, to, (_from, _to, value) => {
    commit = (value as BlameMarker).commit
    return false
  })
  return commit
}

/** Asks for the commit; `CodeView` lets the history show it. */
function requestCommit(view: EditorView, commit: BlameCommit): void {
  const detail: BlameCommitDetail = { commit: commit.id }
  view.dom.dispatchEvent(new CustomEvent(blameCommitEvent, { bubbles: true, detail }))
}

const column = gutter({
  class: 'cm-blameGutter',
  markers: (view) => view.state.field(field),
  domEventHandlers: {
    click(view, line) {
      const commit = commitOfLine(view.state, line.from, line.to)
      if (commit === undefined) return false
      requestCommit(view, commit)
      return true
    },
  },
})

/**
 * The entries are in a gutter that the keyboard and screen readers do not reach, so a key does
 * what the click does for the line of the cursor (IDE-170), and says whose commit it is. A line
 * with no entry says so; the key is still its own, so that the menu does not report it as not
 * possible.
 */
export function showCommitAtCursor(view: EditorView): boolean {
  const line = view.state.doc.lineAt(view.state.selection.main.head)
  const commit = isBlameColumnShown(view.state) ? commitOfLine(view.state, line.from, line.to) : undefined
  if (commit === undefined) {
    announce(t('keyboard.blameCommit.none'))
  } else {
    announce(blameLabel(commit))
    requestCommit(view, commit)
  }
  return true
}

/** Gives the gutter a name, which CodeMirror's gutter option has no place for. */
const named = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      this.name(view)
    }

    update(update: { view: EditorView }): void {
      this.name(update.view)
    }

    private name(view: EditorView): void {
      const element = view.dom.querySelector('.cm-blameGutter')
      if (!element || element.hasAttribute('aria-label')) return
      element.setAttribute('role', 'group')
      element.setAttribute('aria-label', t('editor.blame.label'))
    }
  },
)

const look = EditorView.theme({
  '.cm-blameGutter': { width: '168px' },
  '.cm-blame': {
    display: 'block',
    // Also the entries without text cover their line: tooltip and click work there.
    minHeight: 'var(--code-line-height)',
    padding: '0 var(--space-2)',
    overflow: 'hidden',
    color: 'var(--color-text-muted)',
    fontFamily: 'var(--font-ui)',
    fontSize: 'var(--font-size-small)',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
  },
  '.cm-blame:hover': { color: 'var(--color-text)' },
})

const off: Extension = []
const on: Extension = [column, named]
const switchable = new Compartment()

/** Part of every editor state. Draws nothing until `showBlameColumn` switches it on. */
export const gitBlame: Extension = [
  field,
  look,
  switchable.of(off),
  keymap.of([{ key: 'Mod-Shift-F9', preventDefault: true, run: showCommitAtCursor }]),
]

/** Whether the column is drawn for the state. */
export const isBlameColumnShown = (state: EditorState): boolean => switchable.get(state) === on

/** Switches the column on or off, with the entries as they are. */
export function showBlameColumn(view: EditorView, shown: boolean): void {
  if (isBlameColumnShown(view.state) === shown) return
  view.dispatch({ effects: switchable.reconfigure(shown ? on : off) })
}

/** The entries to draw; null for none. */
export function setBlameEntries(view: EditorView, blame: GitBlame | null): void {
  view.dispatch({ effects: setBlame.of(blame) })
}
