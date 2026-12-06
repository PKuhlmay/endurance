/**
 * New and changed lines in the editor (IDE-32): the lines that differ from the last commit get a
 * tinted background, also in the line number column. This extension is part of every editor
 * state. It holds what the document is compared with (`showGitBase` sets it) and the runs of
 * lines that differ.
 *
 * Typing moves the runs along with the text at once and finds the exact lines again a moment
 * later, so that a large file stays fast. Only the lines in sight get a decoration.
 */
import {
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
  type Text,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutterLineClass,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { changedLines } from '../git/line-diff'

/** From the start of the first line to the end of the last line of a run of changed lines. */
export interface ChangedBlock {
  from: number
  to: number
}

interface GitLines {
  /** The text that the document is compared with. Null if there is nothing to compare with. */
  text: string | null
  lines: readonly string[]
  blocks: readonly ChangedBlock[]
  gutter: RangeSet<GutterMarker>
  /** The document has changed since the blocks were found; they were only moved along. */
  stale: boolean
}

/** After typing, the lines are looked for again at most this often. */
const settleMs = 150

/** Sets the text that the document is compared with; null for nothing. */
export const setGitBase = StateEffect.define<string | null>()
/** Finds the exact lines again, after they were only moved along with typing. */
export const settleGitLines = StateEffect.define<null>()

class ChangedLineMarker extends GutterMarker {
  override elementClass = 'cm-gitLine'
}
const gutterMarker = new ChangedLineMarker()
const lineDecoration = Decoration.line({ class: 'cm-gitLine' })

const nothingChanged: GitLines = {
  text: null,
  lines: [],
  blocks: [],
  gutter: RangeSet.empty,
  stale: false,
}

function compare(text: string | null, lines: readonly string[], doc: Text): GitLines {
  if (text === null) return nothingChanged
  const ranges = changedLines(lines, doc.toJSON())
  const blocks: ChangedBlock[] = []
  const markers = new RangeSetBuilder<GutterMarker>()
  for (const { from, to } of ranges) {
    const first = doc.line(from + 1)
    blocks.push({ from: first.from, to: doc.line(to).to })
    for (let line = first; ; line = doc.line(line.number + 1)) {
      markers.add(line.from, line.from, gutterMarker)
      if (line.number === to) break
    }
  }
  return { text, lines, blocks, gutter: markers.finish(), stale: false }
}

/** Moves the blocks along with the text. What was typed into a block belongs to it. */
function moveAlong(blocks: readonly ChangedBlock[], changes: ChangeDesc): ChangedBlock[] {
  const moved: ChangedBlock[] = []
  for (const block of blocks) {
    const from = changes.mapPos(block.from, -1)
    const to = changes.mapPos(block.to, 1)
    // Everything in it was deleted.
    if (from === to && block.from !== block.to) continue
    const last = moved.at(-1)
    if (last && from <= last.to) last.to = Math.max(last.to, to)
    else moved.push({ from, to })
  }
  return moved
}

const field = StateField.define<GitLines>({
  create: () => nothingChanged,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setGitBase)) {
        const text = effect.value
        return compare(text, text === null ? [] : text.split('\n'), transaction.state.doc)
      }
      if (effect.is(settleGitLines)) return compare(value.text, value.lines, transaction.state.doc)
    }
    if (!transaction.docChanged || value.text === null) return value
    return {
      ...value,
      blocks: moveAlong(value.blocks, transaction.changes),
      gutter: value.gutter.map(transaction.changes),
      stale: true,
    }
  },
  provide: () => [],
})

/** Tells the editor what to compare the document with; null for nothing. */
export function showGitBase(view: EditorView, text: string | null): void {
  if (view.state.field(field).text !== text) view.dispatch({ effects: setGitBase.of(text) })
}

/** The runs of lines that differ from the last commit, as the editor knows them now. */
export const changedBlocks = (state: EditorState): readonly ChangedBlock[] =>
  state.field(field).blocks

/** The lines of the blocks that are in sight. */
function decorationsFor(view: EditorView): DecorationSet {
  const { blocks } = view.state.field(field)
  if (blocks.length === 0) return Decoration.none
  const { doc } = view.state
  const { from, to } = view.viewport
  // The first block that is not entirely above.
  let low = 0
  let high = blocks.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((blocks[middle]?.to ?? 0) < from) low = middle + 1
    else high = middle
  }
  const builder = new RangeSetBuilder<Decoration>()
  let done = -1
  for (let i = low; i < blocks.length; i++) {
    const block = blocks[i]
    if (!block || block.from > to) break
    const end = Math.min(block.to, to)
    for (let line = doc.lineAt(Math.max(block.from, from)); ; line = doc.line(line.number + 1)) {
      if (line.from > done) {
        builder.add(line.from, line.from, lineDecoration)
        done = line.from
      }
      if (line.to >= end || line.number === doc.lines) break
    }
  }
  return builder.finish()
}

const changedLinesView = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    private timer: ReturnType<typeof setTimeout> | undefined

    constructor(private readonly view: EditorView) {
      this.decorations = decorationsFor(view)
      this.settleSoon()
    }

    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.startState.field(field) !== update.state.field(field)
      ) {
        this.decorations = decorationsFor(update.view)
      }
      this.settleSoon()
    }

    /** Finds the exact lines again, once, a moment after the typing. */
    private settleSoon(): void {
      if (this.timer !== undefined || !this.view.state.field(field).stale) return
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.view.dispatch({ effects: settleGitLines.of(null) })
      }, settleMs)
    }

    destroy(): void {
      clearTimeout(this.timer)
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

/**
 * The tint is translucent: the selection is drawn beneath the lines. On the line of the cursor
 * the two tints lie on top of each other.
 */
const look = EditorView.theme({
  '.cm-line.cm-gitLine': { backgroundColor: 'var(--color-git-line)' },
  '.cm-line.cm-gitLine.cm-activeLine': {
    backgroundImage: 'linear-gradient(var(--color-active-line), var(--color-active-line))',
  },
  '.cm-gutterElement.cm-gitLine': { backgroundColor: 'var(--color-git-line)' },
  '.cm-gutterElement.cm-gitLine.cm-activeLineGutter': {
    backgroundImage: 'linear-gradient(var(--color-active-line), var(--color-active-line))',
  },
})

export const gitLineMarkers: Extension = [
  field,
  gutterLineClass.from(field, (value) => value.gutter),
  changedLinesView,
  look,
]
