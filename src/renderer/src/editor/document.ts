import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  isolateHistory,
} from '@codemirror/commands'
import { bracketMatching, indentOnInput, indentUnit } from '@codemirror/language'
import { diff } from '@codemirror/merge'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import {
  Compartment,
  EditorState,
  Text,
  type Extension,
  type TransactionSpec,
} from '@codemirror/state'
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view'
import type { FileText, LineEnding } from '../../../shared/editor'
import { baseName } from '../../../shared/paths'
import { t } from '../i18n'
import { cursorBlinkRate, prefersReducedMotion } from '../reduced-motion'
import { germanPhrases } from './german'
import { gitBlame } from './git-blame'
import { gitLineMarkers } from './git-lines'
import { languageSupport } from './language'
import { detectIndent, languageOf, syntaxOf } from './languages'
import { completionList } from './lsp/completion'
import { packageScripts } from './package-scripts'
import { werkbankTheme } from './theme'

/** The CodeMirror state of one file. */

/**
 * Normally every kind of line break separates lines, also in pasted text. A file that mixes
 * them is only split at "\n", so that each "\r" stays where it is.
 */
const separator = new Compartment()
const separatorFor = (eol: LineEnding) =>
  eol === 'mixed' ? EditorState.lineSeparator.of('\n') : []

/** What depends on the name of the file, which a rename changes. */
const byName = new Compartment()
const namedBy = (path: string) => [
  baseName(path) === 'package.json' ? packageScripts : [],
  EditorView.contentAttributes.of({
    'aria-label': baseName(path),
    // Tab indents here, so the way out has to be said (WCAG 2.1.2, IDE-170).
    'aria-description': t('keyboard.editor.description'),
    spellcheck: 'false',
  }),
]

/**
 * The syntax of the language of the file. A state is made at once, but the pack of a language is
 * loaded on demand (IDE-186): until it is there the state has none, and `syntaxUpdate` puts it in.
 */
const syntax = new Compartment()

/** Puts the loaded syntax of a language into the state. */
export const syntaxUpdate = (extension: Extension): TransactionSpec => ({
  effects: syntax.reconfigure(extension),
})

/**
 * For a file that has a new path. Text, cursor and history stay, so does the indentation. The
 * syntax of the new language is the one that is loaded; the caller loads it if it is not.
 */
export const renameDocument = (path: string): TransactionSpec => ({
  effects: [byName.reconfigure(namedBy(path)), syntax.reconfigure(syntaxOf(path))],
})

/**
 * How many reloads from outside (a file rewritten by another program) stay in the history of a
 * tab as steps of their own. Each holds the text it replaced: a 1 MB file that Claude rewrites
 * a hundred times held about 190 MB in its tab (measured, IDE-185). Undo goes back over this many
 * rewrites, then the history starts anew: about 40 MB for such a file.
 */
export const maxReloadSteps = 10

/** The undo history sits in a compartment, so that it can be dropped and started anew. */
const undoHistory = new Compartment()

/**
 * What empties the history of a state, one after the other: it has to be taken away before it
 * can be put back, or the same field would simply stay. Text, cursor and the rest stay.
 */
export const forgetHistory = (): TransactionSpec[] => [
  { effects: undoHistory.reconfigure([]) },
  { effects: undoHistory.reconfigure(history()) },
]

/** The text of a file as CodeMirror holds it. */
export const documentOf = ({ text }: FileText): Text => Text.of(text.split('\n'))

export function createEditorState(path: string, file: FileText): EditorState {
  const language = languageOf(path)
  return EditorState.create({
    doc: documentOf(file),
    extensions: [
      separator.of(separatorFor(file.eol)),
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      undoHistory.of(history()),
      // Read when the file is opened: a change of the setting reaches the files opened after it.
      drawSelection({ cursorBlinkRate: cursorBlinkRate(prefersReducedMotion()) }),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      EditorState.phrases.of(germanPhrases),
      indentUnit.of(detectIndent(file.text, language.indent)),
      EditorState.tabSize.of(4),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        indentWithTab,
      ]),
      byName.of(namedBy(path)),
      syntax.of(syntaxOf(path)),
      languageSupport.of([]),
      completionList,
      gitLineMarkers,
      gitBlame,
      werkbankTheme,
    ],
  })
}

/**
 * Turns the document into what the file holds now. Only what differs is replaced, so the cursor
 * and the places in the history keep their spots where possible. It is one step of its own in
 * the history: undo brings the text from before back.
 */
export function replaceDocument(
  state: EditorState,
  file: FileText,
): TransactionSpec & { changes: readonly { from: number; to: number; insert: Text }[] } {
  const before = state.doc.toString()
  const changes = diff(before, file.text, { scanLimit: 1000, timeout: 200 }).map((change) => ({
    from: change.fromA,
    to: change.toA,
    // As lines, so that no line separator gets a say in how the text is split.
    insert: Text.of(file.text.slice(change.fromB, change.toB).split('\n')),
  }))
  return {
    changes,
    effects: separator.reconfigure(separatorFor(file.eol)),
    annotations: isolateHistory.of('full'),
  }
}
