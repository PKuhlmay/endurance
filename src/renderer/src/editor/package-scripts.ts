/**
 * Run buttons for the scripts of a package.json (IDE-79): a green play icon in the gutter next to
 * every entry directly under the top-level "scripts". This extension belongs to files named
 * package.json only (`namedBy` in document.ts adds it, and drops it again on a rename).
 *
 * The icons follow the text: the lines are found again after every change, from the whole
 * document. A text that is not valid JSON has none. A click does not run anything itself: it
 * sends `runScriptEvent` from the editor, and `CodeView` asks the terminal for the script.
 * What runs is decided in the main process, from the file as it is saved.
 */
import {
  Prec,
  RangeSet,
  RangeSetBuilder,
  StateField,
  type EditorState,
  type Extension,
} from '@codemirror/state'
import { EditorView, GutterMarker, gutter, keymap } from '@codemirror/view'
import { announce } from '../a11y/announcer'
import { t } from '../i18n'

export interface ScriptLine {
  name: string
  /** Position of the opening quote of the name. */
  from: number
}

/** Sent by the editor's element when the user clicks a play icon. */
export const runScriptEvent = 'endurance:run-script'

export interface RunScriptDetail {
  name: string
}

/** Documents over this size are not searched on every keystroke. */
const scanLimit = 1_000_000

const isSpace = (char: string | undefined): boolean =>
  char === ' ' || char === '\t' || char === '\n' || char === '\r'

const skipSpace = (text: string, from: number): number => {
  let at = from
  while (isSpace(text[at])) at++
  return at
}

/** The position after the string that starts at `from`. The text is known to be valid. */
function stringEnd(text: string, from: number): number {
  let at = from + 1
  while (text[at] !== '"') at += text[at] === '\\' ? 2 : 1
  return at + 1
}

/** The position after the value that starts at `from`. */
function valueEnd(text: string, from: number): number {
  if (text[from] === '"') return stringEnd(text, from)
  if (text[from] === '{' || text[from] === '[') {
    let depth = 0
    for (let at = from; at < text.length; at++) {
      const char = text[at]
      if (char === '"') at = stringEnd(text, at) - 1
      else if (char === '{' || char === '[') depth++
      else if (char === '}' || char === ']') {
        depth--
        if (depth === 0) return at + 1
      }
    }
  }
  // A number or a literal.
  let at = from
  while (at < text.length && !isSpace(text[at]) && !',}]'.includes(text[at] ?? '')) at++
  return at
}

/** Calls `visit` for each member of the object that starts at `from`: name, where it starts, value. */
function eachMember(
  text: string,
  from: number,
  visit: (name: string, at: number, valueAt: number) => void,
): void {
  let at = skipSpace(text, from + 1)
  while (text[at] === '"') {
    const keyEnd = stringEnd(text, at)
    const name = JSON.parse(text.slice(at, keyEnd)) as string
    const valueAt = skipSpace(text, skipSpace(text, keyEnd) + 1)
    visit(name, at, valueAt)
    at = skipSpace(text, valueEnd(text, valueAt))
    if (text[at] === ',') at = skipSpace(text, at + 1)
  }
}

/**
 * The entries directly under the top-level "scripts" whose command is a text. Nothing for text
 * that is not valid JSON. Like `JSON.parse`, the last "scripts" counts if there are several.
 */
export function findScriptLines(text: string): ScriptLine[] {
  try {
    JSON.parse(text)
  } catch {
    return []
  }
  const start = skipSpace(text, 0)
  let lines: ScriptLine[] = []
  if (text[start] !== '{') return lines
  eachMember(text, start, (name, _at, valueAt) => {
    if (name !== 'scripts') return
    lines = []
    if (text[valueAt] !== '{') return
    eachMember(text, valueAt, (script, from, commandAt) => {
      if (text[commandAt] === '"') lines.push({ name: script, from })
    })
  })
  return lines
}

const playIcon = 'M3 1.8v8.4a.6.6 0 0 0 .9.5l7-4.2a.6.6 0 0 0 0-1L3.9 1.3A.6.6 0 0 0 3 1.8z'

class ScriptMarker extends GutterMarker {
  constructor(readonly name: string) {
    super()
  }

  override eq(other: GutterMarker): boolean {
    return other instanceof ScriptMarker && other.name === this.name
  }

  override toDOM(): Node {
    const label = t('editor.packageScripts.run', { name: this.name })
    const icon = document.createElement('span')
    icon.className = 'cm-runScript'
    icon.setAttribute('role', 'button')
    icon.setAttribute('aria-label', label)
    icon.title = label
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 14 12')
    svg.setAttribute('width', '12')
    svg.setAttribute('height', '12')
    svg.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', playIcon)
    path.setAttribute('fill', 'currentColor')
    svg.append(path)
    icon.append(svg)
    return icon
  }
}

interface Scripts {
  lines: readonly ScriptLine[]
  markers: RangeSet<GutterMarker>
}

function scan(state: EditorState): Scripts {
  const { doc } = state
  const lines = doc.length > scanLimit ? [] : findScriptLines(doc.toString())
  const markers = new RangeSetBuilder<GutterMarker>()
  let done = -1
  for (const { name, from } of lines) {
    const start = doc.lineAt(from).from
    // One icon per line, for the first script on it.
    if (start === done) continue
    markers.add(start, start, new ScriptMarker(name))
    done = start
  }
  return { lines, markers: markers.finish() }
}

const field = StateField.define<Scripts>({
  create: scan,
  update: (value, transaction) => (transaction.docChanged ? scan(transaction.state) : value),
})

/** The scripts that have a play icon now, in the order of the text. */
export const scriptLinesOf = (state: EditorState): readonly ScriptLine[] =>
  state.field(field, false)?.lines ?? []

/** Asks for the script of the line that starts at `lineFrom`. Says whether the line has one. */
function runScriptOfLine(view: EditorView, lineFrom: number): boolean {
  const { lines } = view.state.field(field)
  const script = lines.find(({ from }) => view.state.doc.lineAt(from).from === lineFrom)
  if (!script) return false
  const detail: RunScriptDetail = { name: script.name }
  view.dom.dispatchEvent(new CustomEvent(runScriptEvent, { bubbles: true, detail }))
  return true
}

const runGutter = gutter({
  class: 'cm-runGutter',
  markers: (view) => view.state.field(field).markers,
  domEventHandlers: {
    click: (view, line) => runScriptOfLine(view, line.from),
  },
})

/**
 * The play icon sits in a gutter that is hidden from the keyboard and from screen readers, so
 * the key does what the click does for the line of the cursor (IDE-170). A line without a script
 * says so; it is still the key's, so that the menu does not report it as not possible.
 */
export function runScriptAtCursor(view: EditorView): boolean {
  if (!runScriptOfLine(view, view.state.doc.lineAt(view.state.selection.main.head).from)) {
    announce(t('keyboard.runScript.none'))
  }
  return true
}

const look = EditorView.theme({
  '.cm-runGutter': { width: '24px' },
  '.cm-runGutter .cm-gutterElement': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  '.cm-runScript': {
    display: 'flex',
    color: 'var(--color-run)',
    cursor: 'pointer',
    opacity: '0.85',
  },
  '.cm-runScript:hover': { opacity: '1' },
})

export const packageScripts: Extension = [
  field,
  keymap.of([{ key: 'Mod-Shift-F10', preventDefault: true, run: runScriptAtCursor }]),
  // Before the line numbers, so that the numbers stay beside the text.
  Prec.high(runGutter),
  look,
]
